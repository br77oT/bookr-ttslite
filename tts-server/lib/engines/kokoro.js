/**
 * Kokoro TTS engine (HTTP sidecar).
 *
 * Talks to an external Kokoro server that exposes an OpenAI-compatible
 * `/v1/audio/speech` endpoint (e.g. Kokoro-FastAPI). This keeps all heavy ML
 * dependencies out of the Node process — the admin runs the sidecar separately
 * and points `config.engines.kokoro.baseUrl` at it.
 *
 * Enable via config.js:
 *   engines: { kokoro: { enabled: true, baseUrl: 'http://localhost:8880', defaultVoice: 'af_heart' } }
 */

const ID = 'kokoro';

let cfg = {
    enabled: false,
    baseUrl: 'http://localhost:8880',
    apiKey: 'not-needed',
    model: 'kokoro',
    defaultVoice: 'af_heart',
    voices: [],          // optional static voice id list; if empty, fetched from the sidecar
    timeoutMs: 30000
};

// Cached, enriched voice objects (refreshed from the sidecar in the background)
let voiceCache = [];

/**
 * Kokoro voice ids encode language + gender in their first two letters, e.g.
 * `af_heart` = American (a) female (f), `bm_george` = British (b) male (m).
 */
const LANG_MAP = { a: { language: 'en', region: 'US' }, b: { language: 'en', region: 'GB' },
    e: { language: 'es', region: '' }, f: { language: 'fr', region: '' }, h: { language: 'hi', region: '' },
    i: { language: 'it', region: '' }, j: { language: 'ja', region: '' }, p: { language: 'pt', region: 'BR' },
    z: { language: 'zh', region: '' } };

function describeVoice(id) {
    const m = /^([a-z])([fm])_/.exec(id);
    const lang = m ? (LANG_MAP[m[1]] || { language: 'en', region: '' }) : { language: 'en', region: '' };
    const gender = m ? (m[2] === 'f' ? 'female' : 'male') : 'unknown';
    const speaker = id.includes('_') ? id.split('_').slice(1).join('_') : id;
    return {
        id,
        name: id,
        engine: ID,
        gender,
        language: lang.language,
        region: lang.region,
        speaker,
        quality: 'high'
    };
}

function init(options = {}) {
    cfg = { ...cfg, ...options };
    // Seed cache from any statically configured voices so the engine is usable
    // immediately, even before the sidecar responds.
    if (Array.isArray(cfg.voices) && cfg.voices.length) {
        voiceCache = cfg.voices.map(v => (typeof v === 'string' ? describeVoice(v) : { ...describeVoice(v.id), ...v, engine: ID }));
    }
    if (cfg.enabled) {
        // Refresh from the sidecar in the background; failures are non-fatal.
        refreshVoices().catch(err => console.log(`Kokoro: could not load voices (${err.message})`));
    }
}

function isEnabled() {
    return !!cfg.enabled;
}

function getBaseUrl() {
    return (cfg.baseUrl || '').replace(/\/+$/, '');
}

/** Fetch the live voice list from the sidecar and update the cache. */
async function refreshVoices() {
    if (!cfg.enabled) return voiceCache;
    const url = `${getBaseUrl()}/v1/audio/voices`;
    const res = await fetchWithTimeout(url, { headers: authHeaders() }, cfg.timeoutMs);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    // Kokoro-FastAPI returns { voices: [...] }; tolerate a bare array too.
    // Each entry may be a string id or an object like { id, name }.
    const list = Array.isArray(data) ? data : (data.voices || []);
    const ids = list
        .map(v => (typeof v === 'string' ? v : (v && (v.id || v.name))))
        .filter(Boolean);
    if (ids.length) {
        voiceCache = ids.map(describeVoice);
    }
    return voiceCache;
}

/** Cached voice list (synchronous), each tagged with engine id. */
function listVoices() {
    return cfg.enabled ? voiceCache.slice() : [];
}

function getDefaultVoice() {
    if (!cfg.enabled) return null;
    const want = cfg.defaultVoice;
    const found = voiceCache.find(v => v.id === want);
    if (found) return found;
    return want ? describeVoice(want) : (voiceCache[0] || null);
}

function ownsVoice(voiceId) {
    if (!cfg.enabled || !voiceId) return false;
    if (voiceCache.some(v => v.id === voiceId)) return true;
    // Fall back to the naming pattern so requests work before the cache loads.
    return /^[a-z][fm]_[a-z]/i.test(voiceId);
}

/**
 * Synthesize text to a WAV buffer via the Kokoro sidecar.
 * @param {Object} opts
 * @param {string} opts.text
 * @param {string} opts.voice
 * @param {number} opts.speed - 1.0 = normal
 * @returns {Promise<Buffer>} WAV buffer (sidecar returns a complete WAV file)
 */
async function synthesize({ text, voice, speed = 1.0 }) {
    if (!cfg.enabled) throw new Error('Kokoro engine is not enabled');

    const url = `${getBaseUrl()}/v1/audio/speech`;
    const body = {
        model: cfg.model || 'kokoro',
        input: text,
        voice: voice || cfg.defaultVoice,
        response_format: 'wav',
        speed: clampSpeed(speed)
    };

    let res;
    try {
        res = await fetchWithTimeout(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify(body)
        }, cfg.timeoutMs);
    } catch (err) {
        // Nothing listening (container stopped) or no answer in time: the
        // reader shows this message and pauses instead of skipping sentences.
        const down = new Error(`The Kokoro voice engine at ${getBaseUrl()} is not running. Start it with the button below, or the second dot in the transport bar.`);
        down.code = 'ENGINE_DOWN';
        down.engine = ID;
        down.cause = err;
        throw down;
    }

    if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`Kokoro sidecar error: HTTP ${res.status}${detail ? ` - ${detail.slice(0, 200)}` : ''}`);
    }

    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
}

function clampSpeed(speed) {
    const s = Number(speed) || 1.0;
    return Math.min(4.0, Math.max(0.25, s));
}

function authHeaders() {
    // Kokoro-FastAPI ignores auth, but send a bearer token for OpenAI-compatible setups.
    return cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
}

async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 30000);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

/** True when the sidecar answers within 1.5 s (health check with ?probe=1). */
async function probe() {
    if (!cfg.enabled) return false;
    try {
        const res = await fetchWithTimeout(`${getBaseUrl()}/v1/audio/voices`, { headers: authHeaders() }, 1500);
        return res.ok;
    } catch {
        return false;
    }
}

module.exports = {
    id: ID,
    init,
    probe,
    isEnabled,
    listVoices,
    getDefaultVoice,
    ownsVoice,
    synthesize,
    refreshVoices
};
