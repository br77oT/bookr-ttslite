/**
 * Per-voice metadata kept by the audition page: a description, free-form
 * notes, a quality rating, a gain offset (dB) folded into every render of
 * that voice, and a `hidden` flag that removes the voice from /api/voices
 * (and so from every picker in the reader) without touching the model files.
 *
 * One JSON file, TTSServer/data/voice-meta.json, keyed by voice id:
 *   { "en_GB-cori-high": { description, notes:[{ts,text}], rating, gainDb, hidden } }
 */

const fs = require('fs');
const path = require('path');

const RATINGS = new Set(['good', 'ok', 'bad']);
const GAIN_MIN = -18;
const GAIN_MAX = 18;

let filePath = null;
let meta = {};

function init(dataDir) {
    filePath = path.join(dataDir, 'voice-meta.json');
    try {
        meta = JSON.parse(fs.readFileSync(filePath, 'utf8')) || {};
    } catch {
        meta = {};
    }
}

function save() {
    if (!filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(meta, null, 2));
    fs.renameSync(tmp, filePath);
}

function all() {
    return meta;
}

function get(voiceId) {
    return meta[voiceId] || null;
}

function isHidden(voiceId) {
    return !!(meta[voiceId] && meta[voiceId].hidden);
}

/** Gain offset in dB for a voice; 0 when unset. */
function gainDb(voiceId) {
    const g = meta[voiceId] && meta[voiceId].gainDb;
    return Number.isFinite(g) ? g : 0;
}

function clampGain(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.min(GAIN_MAX, Math.max(GAIN_MIN, Math.round(n * 2) / 2));
}

/**
 * Shallow-merge a patch into a voice's entry. Only known fields are taken and
 * each is normalised; unknown keys are ignored. Returns the new entry.
 */
function update(voiceId, patch = {}) {
    const cur = { ...(meta[voiceId] || {}) };
    if ('description' in patch) cur.description = String(patch.description || '').slice(0, 2000);
    if ('rating' in patch) cur.rating = RATINGS.has(patch.rating) ? patch.rating : null;
    if ('gainDb' in patch) cur.gainDb = clampGain(patch.gainDb);
    if ('hidden' in patch) cur.hidden = !!patch.hidden;
    meta[voiceId] = cur;
    save();
    return cur;
}

function addNote(voiceId, text) {
    const body = String(text || '').trim().slice(0, 4000);
    if (!body) return null;
    const cur = meta[voiceId] || (meta[voiceId] = {});
    const note = { ts: Date.now(), text: body };
    cur.notes = [...(cur.notes || []), note];
    save();
    return note;
}

function deleteNote(voiceId, ts) {
    const cur = meta[voiceId];
    if (!cur || !Array.isArray(cur.notes)) return false;
    const before = cur.notes.length;
    cur.notes = cur.notes.filter(n => n.ts !== Number(ts));
    if (cur.notes.length === before) return false;
    save();
    return true;
}

module.exports = { init, all, get, isHidden, gainDb, update, addNote, deleteNote, GAIN_MIN, GAIN_MAX };
