const path = require('path');
const os = require('os');

module.exports = {
    // Server settings
    port: 4006,

    // Cache directory for generated audio files
    cacheDir: path.join(os.homedir(), 'trash', 'ttsServerFiles'),

    // Piper TTS settings
    piperPath: process.env.PIPER_PATH || 'piper',
    voicesDir: process.env.PIPER_VOICES_DIR || path.join(os.homedir(), '.local/share/piper-voices'),

    // Default voice (used when no voice parameter is provided)
    // Available: en_GB-alba-medium, en_GB-aru-medium, en_GB-cori-high, en_GB-cori-medium,
    //   en_GB-jenny_dioco-medium, en_GB-northern_english_male-medium, en_GB-semaine-medium,
    //   en_US-joe-medium, en_US-kusal-medium, en_US-lessac-high, en_US-libritts-high,
    //   en_US-libritts_r-medium, en_US-ryan-medium
    // May also be a Kokoro voice id (e.g. 'af_heart') when the Kokoro engine is enabled.
    defaultVoice: 'af_heart',

    // Which engine's default voice wins when `defaultVoice` above isn't owned by
    // any engine. One of the engine ids below ('piper' or 'kokoro').
    defaultEngine: 'kokoro',

    // TTS engines. Piper is the built-in local engine. Kokoro is an optional,
    // higher-quality backend an admin can enable; it runs as a separate HTTP
    // sidecar (e.g. Kokoro-FastAPI) that this server proxies to — no extra ML
    // dependencies are added to this Node process.
    engines: {
        piper: {
            enabled: true
        },
        kokoro: {
            // Enabled by default; set KOKORO_ENABLED=false to turn it off.
            // Requires the Kokoro sidecar to be running (see scripts/install-kokoro.sh).
            enabled: process.env.KOKORO_ENABLED !== 'false',
            // Base URL of the Kokoro server's OpenAI-compatible API.
            //   GPU: docker run --gpus all -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-gpu:latest
            //   CPU: docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
            baseUrl: process.env.KOKORO_URL || 'http://localhost:8880',
            // Optional bearer token for OpenAI-compatible gateways (Kokoro-FastAPI ignores it).
            apiKey: process.env.KOKORO_API_KEY || 'not-needed',
            // OpenAI "model" name the sidecar expects.
            model: process.env.KOKORO_MODEL || 'kokoro',
            // Default Kokoro voice (American English female "heart").
            defaultVoice: process.env.KOKORO_DEFAULT_VOICE || 'af_heart',
            // Optionally pin a static voice list; leave empty to auto-discover
            // from the sidecar's /v1/audio/voices endpoint.
            voices: [],
            // Per-request HTTP timeout (ms).
            timeoutMs: 30000
        }
    },

    // Audio settings
    defaultSpeed: 1.0,
    defaultVolume: 1.0,
    // "Smooth speed" (opt-in per request via smoothSpeed=1): the engine is asked
    // for at most this speed, and any remainder is applied as a pitch-preserving
    // ffmpeg time-stretch (rubberband, atempo fallback). Keeps word boundaries
    // from dissolving the way model-native speed-up does past ~1.5x.
    nativeSpeedCap: 1.5,
    defaultFormat: 'wav', // 'wav' or 'mp3'
    sampleRate: 22050,
    numChannels: 1,
    bitsPerSample: 16,

    // MP3 settings
    mp3Bitrate: 128, // kbps
    ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg',

    // Audio effect presets
    effects: {
        none: {
            name: 'None',
            filter: null
        },
        warm: {
            name: 'Warm',
            description: 'Adds bass warmth',
            filter: 'bass=g=4:f=100:w=0.6,treble=g=-1'
        },
        bright: {
            name: 'Bright',
            description: 'Clearer, more present',
            filter: 'treble=g=3:f=3000,bass=g=1'
        },
        room: {
            name: 'Room',
            description: 'Subtle room ambience',
            filter: 'aecho=0.8:0.88:40:0.3'
        },
        hall: {
            name: 'Hall',
            description: 'Larger space reverb',
            filter: 'aecho=0.8:0.9:60|80:0.3|0.2'
        },
        chorus: {
            name: 'Chorus',
            description: 'Richer, fuller voice',
            filter: 'chorus=0.5:0.9:50|60:0.4|0.3:0.25|0.2:2|1.5'
        },
        radio: {
            name: 'Radio',
            description: 'Broadcast style compression',
            filter: 'compand=attacks=0.1:decays=0.3:points=-80/-80|-45/-15|-27/-9|0/-7,bass=g=2,treble=g=1'
        },
        podcast: {
            name: 'Podcast',
            description: 'Warm, compressed, professional',
            filter: 'compand=attacks=0.2:decays=0.5:points=-80/-80|-50/-20|-30/-10|0/-5,bass=g=3:f=100,aecho=0.8:0.9:30:0.2'
        },
        audiobook: {
            name: 'Audiobook',
            description: 'Clear, gentle warmth',
            filter: 'bass=g=2:f=80,treble=g=1:f=4000,aecho=0.8:0.9:25:0.15'
        },
        // Pitch shifts (rubberband keeps the tempo). Useful on the audition
        // page to see whether a voice that is nearly right just sits too high
        // or too low.
        deeper: {
            name: 'Deeper',
            description: 'Pitch down ~1.5 semitones',
            filter: 'rubberband=pitch=0.917:pitchq=quality'
        },
        higher: {
            name: 'Higher',
            description: 'Pitch up ~1.5 semitones',
            filter: 'rubberband=pitch=1.09:pitchq=quality'
        }
    }
};
