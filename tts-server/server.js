const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { execSync } = require('child_process');
const path = require('path');
const config = require('./config');

// Import modules
const engines = require('./lib/engines');
const cache = require('./lib/cache');
const effects = require('./lib/effects');
const voiceMeta = require('./lib/voiceMeta');

// Configuration from config file
const PORT = process.env.PORT || config.port;

// Initialize modules
engines.init(config);
cache.init(config.cacheDir);
effects.init(config.ffmpegPath, config.effects);
voiceMeta.init(path.join(__dirname, 'data'));

// Kill any existing process on the port before starting
function killExistingServer() {
    try {
        execSync(`fuser -k ${PORT}/tcp 2>/dev/null`, { stdio: 'ignore' });
        console.log(`Killed existing process on port ${PORT}`);
    } catch {
        try {
            const pid = execSync(`lsof -t -i:${PORT} 2>/dev/null`, { encoding: 'utf-8' }).trim();
            if (pid) {
                execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
                console.log(`Killed existing process (PID ${pid}) on port ${PORT}`);
            }
        } catch {
            // No process found - that's fine
        }
    }
}

killExistingServer();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: '*' }
});

/**
 * Normalize quotes and other characters for TTS
 * Replaces curly quotes with straight quotes to avoid strange TTS pronunciation
 */
function normalizeTextForTTS(text) {
    if (!text) return text;
    return text
        .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')  // Curly double quotes → straight
        .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")  // Curly single quotes → straight
        .replace(/[\u2013\u2014]/g, '-')  // En-dash, em-dash → hyphen
        .replace(/\u2026/g, '...');  // Ellipsis character → three dots
}

// Generate TTS audio. Normalizes text, then dispatches to whichever engine
// (Piper or Kokoro) owns the requested voice. Always returns a WAV buffer so
// the downstream effects/MP3 pipeline is engine-agnostic.
function generateTTS(text, voice, speed = 1.0, volume = 1.0) {
    const normalizedText = normalizeTextForTTS(text);
    return engines.synthesize(normalizedText, voice, speed, volume);
}

// Render one clip end-to-end: synth -> optional smooth split-speed -> effects ->
// mp3. In smooth mode the engine is asked for at most nativeSpeedCap and the
// remaining speed-up is a pitch-preserving ffmpeg time-stretch, which keeps
// words from slurring together the way model-native speed does at high rates.
async function renderAudio({ text, voice, speed, volume, outputFormat, effectName, smooth, gainDb = 0 }) {
    const cap = config.nativeSpeedCap || 1.5;
    let nativeSpeed = speed;
    let residual = 1;
    if (smooth && speed > cap) {
        nativeSpeed = cap;
        residual = speed / cap;
    }

    let audioBuffer = await generateTTS(text, voice, nativeSpeed, volume);
    if (residual > 1.0001) {
        audioBuffer = await effects.applyTempo(audioBuffer, residual, 'wav');
    }
    // Preset and per-voice gain offset share one ffmpeg pass.
    const preset = effectName !== 'none' ? effects.getEffect(effectName) : null;
    audioBuffer = await effects.applyFilterChain(audioBuffer, [preset && preset.filter, effects.gainFilter(gainDb)], 'wav');
    if (outputFormat === 'mp3') {
        audioBuffer = await effects.convertToMp3(audioBuffer, config.mp3Bitrate);
    }
    return audioBuffer;
}

/**
 * Shared /api/tts handler for the GET and POST forms. `p` carries the raw
 * request params (query or body); strings and numbers are both accepted.
 *
 * The per-voice gain offset from the audition page (voiceMeta.gainDb) is
 * applied to every render of that voice; a `gainDb` param overrides it for
 * one request so the page can preview a level before saving it. The
 * effective offset is folded into the cache key's `volume` slot, so voices
 * with no offset keep their existing cache entries.
 */
async function handleTts(p, res) {
    const text = p.text;
    if (!text) {
        return res.status(400).json({ error: 'Text is required' });
    }

    const outputFormat = (p.format === 'mp3') ? 'mp3' : 'wav';
    const effectsParam = p.effects == null ? 'none' : String(p.effects);
    const effectName = effects.isValidEffect(effectsParam) ? effectsParam : 'none';
    const smooth = p.smoothSpeed === true || p.smoothSpeed === 1 || p.smoothSpeed === 'true' || p.smoothSpeed === '1';
    const useCache = !(p.useCache === false || p.useCache === 'false' || p.useCache === '0');
    const speed = parseFloat(p.speed) || 1.0;
    const volume = parseFloat(p.volume) || 1.0;
    const selectedVoice = p.voice || (engines.getDefaultVoice()?.id);

    if (!selectedVoice) {
        return res.status(400).json({ error: 'No voice available' });
    }

    const gainDb = p.gainDb != null && p.gainDb !== '' && Number.isFinite(parseFloat(p.gainDb))
        ? parseFloat(p.gainDb)
        : voiceMeta.gainDb(selectedVoice);
    // Only voices with an offset get a distinct key; everything else hashes as before.
    const volumeKey = Math.abs(gainDb) < 0.05 ? volume : `${volume}@${gainDb.toFixed(1)}dB`;
    const cacheKey = cache.getCacheKey(text, selectedVoice, speed, volumeKey, outputFormat, effectName, smooth);

    const sendAudio = (audioBuffer, hit) => {
        res.set('Content-Type', outputFormat === 'mp3' ? 'audio/mpeg' : 'audio/wav');
        res.set('X-Cache', hit ? 'HIT' : 'MISS');
        res.set('X-Format', outputFormat);
        res.set('X-Effects', effectName);
        res.set('X-Voice', selectedVoice);
        res.set('X-Gain-Db', gainDb.toFixed(1));
        res.set('Access-Control-Expose-Headers', 'X-Cache, X-Format, X-Effects, X-Voice, X-Gain-Db');
        res.send(audioBuffer);
    };

    try {
        if (useCache && cache.isCached(cacheKey, outputFormat)) {
            console.log(`Cache hit: ${cacheKey}.${outputFormat}`);
            return sendAudio(cache.readCache(cacheKey, outputFormat), true);
        }

        console.log(`Generating TTS: "${String(text).substring(0, 50)}..." voice=${selectedVoice} speed=${speed}${smooth ? ' (smooth)' : ''} format=${outputFormat} effects=${effectName}${gainDb ? ` gain=${gainDb}dB` : ''}`);
        const audioBuffer = await renderAudio({ text, voice: selectedVoice, speed, volume, outputFormat, effectName, smooth, gainDb });

        if (useCache) {
            cache.writeCache(cacheKey, audioBuffer, outputFormat);
            console.log(`Cached: ${cacheKey}.${outputFormat}`);
        }
        sendAudio(audioBuffer, false);
    } catch (error) {
        if (error.code === 'ENGINE_DOWN') {
            console.error(`TTS error: ${error.message}`);
            return res.status(503).json({ error: error.message, code: 'engine_down', engine: error.engine });
        }
        console.error('TTS error:', error);
        res.status(500).json({ error: error.message });
    }
}

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// CORS
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// Health check endpoint
app.get('/api/health', async (req, res) => {
    // ?probe=1 also asks each sidecar (Kokoro) whether it is answering.
    const info = req.query.probe ? await engines.probeEngines() : engines.getEngineInfo();
    res.json({ status: 'ok', port: PORT, engines: info });
});

// API Routes

// Get server config (public info only)
app.get('/api/config', (req, res) => {
    res.json({
        port: PORT,
        cacheDir: cache.getCacheDir(),
        voicesDir: config.voicesDir,
        defaultSpeed: config.defaultSpeed,
        defaultVolume: config.defaultVolume,
        defaultVoice: engines.getDefaultVoice()?.id || null,
        defaultFormat: config.defaultFormat,
        sampleRate: config.sampleRate,
        numChannels: config.numChannels,
        bitsPerSample: config.bitsPerSample,
        mp3Bitrate: config.mp3Bitrate,
        effects: effects.getAvailableEffects(),
        engines: engines.getEngineInfo()
    });
});

// Get available effects
app.get('/api/effects', (req, res) => {
    res.json(effects.getAvailableEffects());
});

// Get available voices. ?includeHidden=1 also returns voices nuked on the
// audition page (each carries hidden:true) so they can be restored.
app.get('/api/voices', (req, res) => {
    const includeHidden = req.query.includeHidden === '1' || req.query.includeHidden === 'true';
    const list = engines.getAvailableVoices({ includeHidden }).map(v => {
        const { path: _path, ...pub } = v; // never leak model paths to the browser
        return includeHidden && voiceMeta.isHidden(v.id) ? { ...pub, hidden: true } : pub;
    });
    res.json(list);
});

// ---- Per-voice metadata (audition page): description, notes, rating, gain, hidden
app.get('/api/voice-meta', (req, res) => {
    res.json(voiceMeta.all());
});

app.put('/api/voice-meta/:id', (req, res) => {
    const patch = req.body;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return res.status(400).json({ error: 'JSON object body required' });
    }
    res.json(voiceMeta.update(req.params.id, patch));
});

app.post('/api/voice-meta/:id/notes', (req, res) => {
    const note = voiceMeta.addNote(req.params.id, req.body && req.body.text);
    if (!note) return res.status(400).json({ error: 'Note text required' });
    res.json(note);
});

app.delete('/api/voice-meta/:id/notes/:ts', (req, res) => {
    if (!voiceMeta.deleteNote(req.params.id, req.params.ts)) {
        return res.status(404).json({ error: 'Note not found' });
    }
    res.json({ success: true });
});

// Generate TTS (HTTP endpoint)
app.post('/api/tts', (req, res) => handleTts(req.body || {}, res));

// Get TTS via GET (for easy testing/embedding)
app.get('/api/tts', (req, res) => handleTts(req.query || {}, res));

// Cache management
app.get('/api/cache/stats', (req, res) => {
    res.json(cache.getStats());
});

app.delete('/api/cache', (req, res) => {
    const deleted = cache.clearAll();
    res.json({ success: true, deleted });
});

// Socket.IO for real-time TTS
io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);

    socket.on('tts', async (data) => {
        const { text, voice, speed = 1.0, volume = 1.0, useCache = true, format = config.defaultFormat, effects: effectsParam = 'none', requestId } = data;

        if (!text) {
            return socket.emit('tts:error', { requestId, error: 'Text is required' });
        }

        const outputFormat = (format === 'mp3') ? 'mp3' : 'wav';
        const effectName = effects.isValidEffect(effectsParam) ? effectsParam : 'none';
        const selectedVoice = voice || (engines.getDefaultVoice()?.id);
        const gainDb = voiceMeta.gainDb(selectedVoice);
        const volumeKey = Math.abs(gainDb) < 0.05 ? volume : `${volume}@${gainDb.toFixed(1)}dB`;
        const cacheKey = cache.getCacheKey(text, selectedVoice, speed, volumeKey, outputFormat, effectName);

        try {
            let audioBuffer;
            let cacheHit = false;

            if (useCache && cache.isCached(cacheKey, outputFormat)) {
                audioBuffer = cache.readCache(cacheKey, outputFormat);
                cacheHit = true;
                console.log(`Socket cache hit: ${cacheKey}.${outputFormat}`);
            } else {
                console.log(`Socket generating TTS: "${text.substring(0, 50)}..." format=${outputFormat} effects=${effectName}`);
                audioBuffer = await renderAudio({ text, voice: selectedVoice, speed, volume, outputFormat, effectName, smooth: false, gainDb });

                if (useCache) {
                    cache.writeCache(cacheKey, audioBuffer, outputFormat);
                }
            }

            socket.emit('tts:audio', {
                requestId,
                audio: audioBuffer.toString('base64'),
                format: outputFormat,
                effects: effectName,
                cacheHit,
                cacheKey
            });

        } catch (error) {
            console.error('Socket TTS error:', error);
            socket.emit('tts:error', { requestId, error: error.message });
        }
    });

    socket.on('voices', () => {
        socket.emit('voices:list', engines.getAvailableVoices());
    });

    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

// Start server
server.listen(PORT, () => {
    const availableVoices = engines.getAvailableVoices();
    const availableEffects = effects.getAvailableEffects();
    console.log(`TTS Server running at http://localhost:${PORT}`);
    const engineSummary = engines.getEngineInfo().map(e => `${e.id}${e.enabled ? '' : ' (disabled)'}`).join(', ');
    console.log(`Engines: ${engineSummary}`);
    console.log(`Available voices: ${availableVoices.map(v => v.id).join(', ') || 'none'}`);
    console.log(`Default voice: ${engines.getDefaultVoice()?.id || 'none'}`);
    console.log(`Available effects: ${availableEffects.map(e => e.id).join(', ')}`);
    console.log(`Cache directory: ${cache.getCacheDir()}`);
    console.log(`\nEndpoints:`);
    console.log(`  GET  /api/voices       - List available voices (?includeHidden=1)`);
    console.log(`  GET  /api/voice-meta   - Per-voice notes/rating/gain/hidden (PUT /api/voice-meta/:id)`);
    console.log(`  GET  /api/effects      - List available effects`);
    console.log(`  POST /api/tts          - Generate TTS`);
    console.log(`  GET  /api/tts?text=... - Generate TTS (query params)`);
    console.log(`  GET  /api/cache/stats  - Cache statistics`);
    console.log(`  DELETE /api/cache      - Clear cache`);
});
