/**
 * Piper TTS engine (local, ONNX models via the `piper` binary).
 *
 * Wraps the original in-process Piper synthesis so it can sit behind the
 * engine registry alongside other backends. Voice enumeration is delegated to
 * the existing voices module.
 */

const { spawn } = require('child_process');
const voices = require('../voices');

const ID = 'piper';

let piperPath = 'piper';
let audio = { sampleRate: 22050, numChannels: 1, bitsPerSample: 16 };
let enabled = true;

/**
 * @param {Object} cfg
 * @param {string} cfg.piperPath - path to the piper binary
 * @param {string} cfg.voicesDir - directory of .onnx voices
 * @param {string} cfg.defaultVoice - configured default voice id
 * @param {Object} cfg.audio - { sampleRate, numChannels, bitsPerSample }
 * @param {boolean} cfg.enabled
 */
function init(cfg = {}) {
    piperPath = cfg.piperPath || 'piper';
    enabled = cfg.enabled !== false;
    if (cfg.audio) audio = { ...audio, ...cfg.audio };
    voices.init(cfg.voicesDir, cfg.defaultVoice);
}

function isEnabled() {
    return enabled;
}

/**
 * List Piper voices (synchronous filesystem scan), each tagged with engine id.
 * @returns {Array<Object>}
 */
function listVoices() {
    if (!enabled) return [];
    return voices.getAvailableVoices().map(v => ({ ...v, engine: ID }));
}

/** Default Piper voice (or null). */
function getDefaultVoice() {
    if (!enabled) return null;
    const v = voices.getDefaultVoice();
    return v ? { ...v, engine: ID } : null;
}

/** Whether this engine recognises the given voice id. */
function ownsVoice(voiceId) {
    if (!enabled || !voiceId) return false;
    return !!voices.getVoice(voiceId);
}

/**
 * Synthesize text to a WAV buffer using Piper.
 * @param {Object} opts
 * @param {string} opts.text - already-normalized text
 * @param {string} opts.voice - voice id
 * @param {number} opts.speed - 1.0 = normal (higher = faster)
 * @returns {Promise<Buffer>} WAV buffer
 */
function synthesize({ text, voice, speed = 1.0 }) {
    return new Promise((resolve, reject) => {
        const selectedVoice = voices.getVoice(voice) || voices.getDefaultVoice();
        if (!selectedVoice) {
            return reject(new Error('No Piper voices available'));
        }

        const chunks = [];
        // Speed is controlled via --length_scale (lower = faster, 1.0 = normal)
        const lengthScale = 1.0 / (speed || 1.0);

        const piper = spawn(piperPath, [
            '--model', selectedVoice.path,
            '--output_raw',
            '--length_scale', lengthScale.toString()
        ]);

        piper.stdin.write(text);
        piper.stdin.end();

        piper.stdout.on('data', (data) => chunks.push(data));
        piper.stderr.on('data', (data) => console.log('Piper:', data.toString().trim()));

        piper.on('close', (code) => {
            if (code !== 0) {
                return reject(new Error(`Piper exited with code ${code}`));
            }
            const rawAudio = Buffer.concat(chunks);
            resolve(createWavBuffer(rawAudio, audio.sampleRate, audio.numChannels, audio.bitsPerSample));
        });

        piper.on('error', (err) => reject(err));
    });
}

// Create a WAV file (with header) from raw PCM data
function createWavBuffer(pcmData, sampleRate, numChannels, bitsPerSample) {
    const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
    const blockAlign = numChannels * (bitsPerSample / 8);
    const dataSize = pcmData.length;
    const headerSize = 44;
    const fileSize = dataSize + headerSize - 8;

    const buffer = Buffer.alloc(headerSize + dataSize);
    let offset = 0;

    buffer.write('RIFF', offset); offset += 4;
    buffer.writeUInt32LE(fileSize, offset); offset += 4;
    buffer.write('WAVE', offset); offset += 4;

    buffer.write('fmt ', offset); offset += 4;
    buffer.writeUInt32LE(16, offset); offset += 4;
    buffer.writeUInt16LE(1, offset); offset += 2;
    buffer.writeUInt16LE(numChannels, offset); offset += 2;
    buffer.writeUInt32LE(sampleRate, offset); offset += 4;
    buffer.writeUInt32LE(byteRate, offset); offset += 4;
    buffer.writeUInt16LE(blockAlign, offset); offset += 2;
    buffer.writeUInt16LE(bitsPerSample, offset); offset += 2;

    buffer.write('data', offset); offset += 4;
    buffer.writeUInt32LE(dataSize, offset); offset += 4;

    pcmData.copy(buffer, offset);
    return buffer;
}

module.exports = {
    id: ID,
    init,
    isEnabled,
    listVoices,
    getDefaultVoice,
    ownsVoice,
    synthesize,
    createWavBuffer
};
