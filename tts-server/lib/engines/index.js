/**
 * TTS engine registry.
 *
 * Aggregates voices from every enabled engine and dispatches synthesis to the
 * engine that owns the requested voice. Engines are pluggable: each exposes
 * { id, isEnabled, listVoices, getDefaultVoice, ownsVoice, synthesize }.
 *
 * Piper is the built-in local engine; Kokoro is an optional HTTP sidecar an
 * admin enables in config.js.
 */

const piper = require('./piper');
const kokoro = require('./kokoro');
const voiceMeta = require('../voiceMeta');

// Registration order also defines voice-resolution precedence.
const ENGINES = [piper, kokoro];

let defaultEngineId = 'piper';
let configDefaultVoice = null;

/**
 * Initialize all engines from the server config.
 * @param {Object} config - the TTSServer config object
 */
function init(config) {
    const eng = config.engines || {};
    defaultEngineId = config.defaultEngine || 'piper';
    configDefaultVoice = config.defaultVoice || null;

    piper.init({
        enabled: eng.piper ? eng.piper.enabled !== false : true,
        piperPath: config.piperPath,
        voicesDir: config.voicesDir,
        defaultVoice: config.defaultVoice,
        audio: {
            sampleRate: config.sampleRate,
            numChannels: config.numChannels,
            bitsPerSample: config.bitsPerSample
        }
    });

    kokoro.init({ ...(eng.kokoro || {}), enabled: !!(eng.kokoro && eng.kokoro.enabled) });
}

/** Engines that are currently enabled, in precedence order. */
function enabledEngines() {
    return ENGINES.filter(e => e.isEnabled());
}

/** Summary of engine availability (for /api/config and health). */
function getEngineInfo() {
    return ENGINES.map(e => ({ id: e.id, enabled: e.isEnabled() }));
}

/** getEngineInfo plus `up`: whether each enabled engine with a sidecar answers. */
async function probeEngines() {
    return Promise.all(ENGINES.map(async e => ({
        id: e.id,
        enabled: e.isEnabled(),
        up: e.isEnabled() ? (e.probe ? await e.probe() : true) : false
    })));
}

/**
 * Aggregated voice list across all enabled engines. Voices "nuked" on the
 * audition page (voiceMeta.hidden) are left out unless includeHidden is set,
 * so the reader's pickers never offer them.
 */
function getAvailableVoices({ includeHidden = false } = {}) {
    const all = [];
    for (const e of enabledEngines()) {
        all.push(...e.listVoices());
    }
    return includeHidden ? all : all.filter(v => !voiceMeta.isHidden(v.id));
}

/**
 * Resolve the overall default voice. Honors config.defaultVoice if any engine
 * owns it; otherwise falls back to the configured default engine, then the
 * first available voice.
 */
function getDefaultVoice() {
    if (configDefaultVoice) {
        const owner = resolveEngine(configDefaultVoice);
        if (owner) {
            const match = owner.listVoices().find(v => v.id === configDefaultVoice)
                || owner.getDefaultVoice();
            if (match) return match;
        }
    }
    const preferred = ENGINES.find(e => e.id === defaultEngineId && e.isEnabled());
    if (preferred) {
        const d = preferred.getDefaultVoice();
        if (d) return d;
    }
    for (const e of enabledEngines()) {
        const d = e.getDefaultVoice();
        if (d) return d;
    }
    return null;
}

/**
 * Find the engine that owns a voice id. Falls back to the default engine so a
 * request never dead-ends when a voice can't be classified.
 */
function resolveEngine(voiceId) {
    for (const e of enabledEngines()) {
        if (e.ownsVoice(voiceId)) return e;
    }
    return ENGINES.find(e => e.id === defaultEngineId && e.isEnabled()) || enabledEngines()[0] || null;
}

/**
 * Synthesize text to a WAV buffer using whichever engine owns the voice.
 * @returns {Promise<Buffer>} WAV buffer
 */
async function synthesize(text, voiceId, speed = 1.0, volume = 1.0) {
    const engine = resolveEngine(voiceId);
    if (!engine) throw new Error('No TTS engine available');
    return engine.synthesize({ text, voice: voiceId, speed, volume });
}

module.exports = {
    init,
    getEngineInfo,
    probeEngines,
    getAvailableVoices,
    getDefaultVoice,
    resolveEngine,
    synthesize
};
