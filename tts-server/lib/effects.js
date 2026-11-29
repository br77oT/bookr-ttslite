/**
 * Audio effects processing functions
 */

const { spawn, spawnSync } = require('child_process');

let ffmpegPath = 'ffmpeg';
let effectsConfig = {};
let hasRubberband = false; // probed once at init — rubberband stretches speech far cleaner than atempo

/**
 * Initialize effects module with config
 * @param {string} ffmpeg - Path to ffmpeg binary
 * @param {Object} effects - Effects configuration object
 */
function init(ffmpeg, effects) {
    ffmpegPath = ffmpeg;
    effectsConfig = effects || {};
    try {
        const probe = spawnSync(ffmpegPath, ['-hide_banner', '-filters'], { encoding: 'utf8' });
        hasRubberband = /(^|\s)rubberband(\s|$)/m.test(probe.stdout || '');
    } catch {
        hasRubberband = false;
    }
}

/**
 * Build an ffmpeg audio-filter string that changes tempo by `factor` (>1 faster)
 * without altering pitch. Prefers rubberband; falls back to a chain of atempo
 * stages (each kept in atempo's safe 0.5–2.0 range).
 */
function tempoFilter(factor) {
    if (hasRubberband) {
        // transients=crisp keeps consonant onsets sharp, which is exactly what
        // stops words running together at speed.
        return `rubberband=tempo=${factor.toFixed(4)}:transients=crisp:pitchq=quality`;
    }
    const stages = [];
    let remaining = factor;
    while (remaining > 2.0) { stages.push('atempo=2.0'); remaining /= 2.0; }
    while (remaining < 0.5) { stages.push('atempo=0.5'); remaining /= 0.5; }
    stages.push(`atempo=${remaining.toFixed(4)}`);
    return stages.join(',');
}

/**
 * Time-stretch audio by `factor` (pitch preserved). factor ~1 is a no-op.
 * @param {Buffer} audioBuffer - Input audio (wav)
 * @param {number} factor - Tempo multiplier (>1 = faster)
 * @param {string} inputFormat - Input/output container (default: wav)
 * @returns {Promise<Buffer>}
 */
function applyTempo(audioBuffer, factor, inputFormat = 'wav') {
    return new Promise((resolve, reject) => {
        if (!(factor > 1.0001) && !(factor < 0.9999)) return resolve(audioBuffer);

        const ffmpeg = spawn(ffmpegPath, [
            '-i', 'pipe:0',
            '-af', tempoFilter(factor),
            '-f', inputFormat,
            '-y',
            'pipe:1'
        ]);

        const chunks = [];
        ffmpeg.stdout.on('data', (d) => chunks.push(d));
        ffmpeg.stderr.on('data', () => { /* progress noise */ });
        ffmpeg.on('close', (code) => {
            if (code !== 0) return reject(new Error(`ffmpeg tempo exited with code ${code}`));
            resolve(Buffer.concat(chunks));
        });
        ffmpeg.on('error', reject);
        ffmpeg.stdin.write(audioBuffer);
        ffmpeg.stdin.end();
    });
}

/**
 * Get list of available effects
 * @returns {Array<{id: string, name: string, description: string}>}
 */
function getAvailableEffects() {
    return Object.entries(effectsConfig).map(([id, effect]) => ({
        id,
        name: effect.name,
        description: effect.description || ''
    }));
}

/**
 * Get effect configuration by ID
 * @param {string} effectId - Effect ID
 * @returns {Object|null} Effect config or null
 */
function getEffect(effectId) {
    return effectsConfig[effectId] || null;
}

/**
 * Check if an effect ID is valid
 * @param {string} effectId - Effect ID
 * @returns {boolean}
 */
function isValidEffect(effectId) {
    return effectId in effectsConfig;
}

/**
 * Apply audio effects using ffmpeg
 * @param {Buffer} audioBuffer - Input audio buffer
 * @param {string} effectName - Effect preset name
 * @param {string} inputFormat - Input format (default: wav)
 * @returns {Promise<Buffer>} Processed audio buffer
 */
function applyEffects(audioBuffer, effectName, inputFormat = 'wav') {
    const effect = effectsConfig[effectName];
    return applyFilterChain(audioBuffer, [effect && effect.filter], inputFormat);
}

/** ffmpeg `volume=` filter for a dB offset, or null when it would be a no-op. */
function gainFilter(gainDb) {
    const g = Number(gainDb);
    if (!Number.isFinite(g) || Math.abs(g) < 0.05) return null;
    return `volume=${g.toFixed(2)}dB`;
}

/**
 * Run one ffmpeg pass over a list of -af filter strings (falsy entries are
 * skipped). An empty chain returns the input untouched. Used so a preset and a
 * per-voice gain offset cost a single process instead of two.
 */
function applyFilterChain(audioBuffer, filters, inputFormat = 'wav') {
    return new Promise((resolve, reject) => {
        const chain = (filters || []).filter(Boolean).join(',');
        if (!chain) return resolve(audioBuffer);

        const ffmpeg = spawn(ffmpegPath, [
            '-i', 'pipe:0',
            '-af', chain,
            '-f', inputFormat,
            '-y',
            'pipe:1'
        ]);

        const chunks = [];

        ffmpeg.stdout.on('data', (data) => {
            chunks.push(data);
        });

        ffmpeg.stderr.on('data', (data) => {
            // ffmpeg outputs progress to stderr, ignore it
        });

        ffmpeg.on('close', (code) => {
            if (code !== 0) {
                return reject(new Error(`ffmpeg effects exited with code ${code}`));
            }
            resolve(Buffer.concat(chunks));
        });

        ffmpeg.on('error', (err) => {
            reject(err);
        });

        ffmpeg.stdin.write(audioBuffer);
        ffmpeg.stdin.end();
    });
}

/**
 * Convert WAV buffer to MP3 using ffmpeg
 * @param {Buffer} wavBuffer - WAV audio buffer
 * @param {number} bitrate - MP3 bitrate in kbps
 * @returns {Promise<Buffer>} MP3 audio buffer
 */
function convertToMp3(wavBuffer, bitrate = 128) {
    return new Promise((resolve, reject) => {
        const ffmpeg = spawn(ffmpegPath, [
            '-i', 'pipe:0',
            '-f', 'mp3',
            '-b:a', `${bitrate}k`,
            '-y',
            'pipe:1'
        ]);

        const chunks = [];

        ffmpeg.stdout.on('data', (data) => {
            chunks.push(data);
        });

        ffmpeg.stderr.on('data', (data) => {
            // ffmpeg outputs progress to stderr, ignore it
        });

        ffmpeg.on('close', (code) => {
            if (code !== 0) {
                return reject(new Error(`ffmpeg mp3 conversion exited with code ${code}`));
            }
            resolve(Buffer.concat(chunks));
        });

        ffmpeg.on('error', (err) => {
            reject(err);
        });

        ffmpeg.stdin.write(wavBuffer);
        ffmpeg.stdin.end();
    });
}

module.exports = {
    init,
    gainFilter,
    applyFilterChain,
    getAvailableEffects,
    getEffect,
    isValidEffect,
    applyEffects,
    applyTempo,
    convertToMp3
};
