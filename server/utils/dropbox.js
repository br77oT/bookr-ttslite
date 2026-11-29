// Minimal Dropbox API client using the refresh-token OAuth flow.
// Credentials live in data/dropbox.json: { appKey, appSecret, refreshToken }.
// The refresh token is obtained once via exchangeCode(); short-lived access
// tokens are minted from it on demand and cached in memory.

const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '..', 'data', 'dropbox.json');
let cached = null;   // { accessToken, expiresAt }

function loadConfig() {
    try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8')); } catch { return {}; }
}

function saveConfig(cfg) {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

function status() {
    const cfg = loadConfig();
    return {
        configured: !!(cfg.appKey && cfg.appSecret),
        connected: !!cfg.refreshToken,
        authUrl: cfg.appKey
            ? `https://www.dropbox.com/oauth2/authorize?client_id=${cfg.appKey}&response_type=code&token_access_type=offline`
            : null
    };
}

async function tokenRequest(params) {
    const cfg = loadConfig();
    if (!cfg.appKey || !cfg.appSecret) throw new Error('Dropbox app key/secret not configured');
    const body = new URLSearchParams({ ...params, client_id: cfg.appKey, client_secret: cfg.appSecret });
    const resp = await fetch('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error_description || data.error || `HTTP ${resp.status}`);
    return data;
}

function cacheToken(data) {
    cached = { accessToken: data.access_token, expiresAt: Date.now() + (data.expires_in - 60) * 1000 };
}

// One-time: trade the code from the authorize page for a refresh token
async function exchangeCode(code) {
    const data = await tokenRequest({ code: code.trim(), grant_type: 'authorization_code' });
    if (!data.refresh_token) throw new Error('Dropbox did not return a refresh token');
    const cfg = loadConfig();
    cfg.refreshToken = data.refresh_token;
    saveConfig(cfg);
    cacheToken(data);
    return status();
}

async function getAccessToken() {
    const cfg = loadConfig();
    if (!cfg.refreshToken) throw new Error('Dropbox is not connected yet');
    if (cached && Date.now() < cached.expiresAt) return cached.accessToken;
    cacheToken(await tokenRequest({ grant_type: 'refresh_token', refresh_token: cfg.refreshToken }));
    return cached.accessToken;
}

async function rpc(endpoint, arg) {
    const token = await getAccessToken();
    const resp = await fetch(`https://api.dropboxapi.com/2/${endpoint}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(arg)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error_summary || `Dropbox ${endpoint}: HTTP ${resp.status}`);
    return data;
}

async function getMetadata(dbxPath) {
    return rpc('files/get_metadata', { path: dbxPath });
}

// Every file and folder under a Dropbox folder ('' = the whole Dropbox)
async function listFolderRecursive(dbxPath) {
    const entries = [];
    let data = await rpc('files/list_folder', { path: dbxPath === '/' ? '' : dbxPath, recursive: true, limit: 2000 });
    entries.push(...data.entries);
    while (data.has_more) {
        data = await rpc('files/list_folder/continue', { cursor: data.cursor });
        entries.push(...data.entries);
    }
    return entries;
}

// Dropbox-API-Arg headers must be ASCII — escape anything above 0x7e
function apiArg(obj) {
    return JSON.stringify(obj).replace(/[\u007f-\uffff]/g,
        c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

async function download(dbxPath, destPath) {
    const token = await getAccessToken();
    const resp = await fetch('https://content.dropboxapi.com/2/files/download', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Dropbox-API-Arg': apiArg({ path: dbxPath }) }
    });
    if (!resp.ok) {
        let msg = `HTTP ${resp.status}`;
        try { msg = (await resp.json()).error_summary || msg; } catch {}
        throw new Error(`Dropbox download failed: ${msg}`);
    }
    // Stream to disk — buffering whole books in memory adds up under concurrency
    const { Readable } = require('stream');
    const { pipeline } = require('stream/promises');
    await pipeline(Readable.fromWeb(resp.body), fs.createWriteStream(destPath));
}

module.exports = { loadConfig, saveConfig, status, exchangeCode, getMetadata, listFolderRecursive, download };
