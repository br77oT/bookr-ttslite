# TTS Server

A Node.js text-to-speech server using [Piper TTS](https://github.com/rhasspy/piper) for high-quality offline speech synthesis. Supports HTTP and WebSocket APIs with automatic caching.

## Features

- **Offline TTS** - Uses Piper for fast, local neural text-to-speech
- **Multiple Voices** - Support for any Piper ONNX voice model
- **Caching** - Automatic file-based caching for repeated requests
- **Multiple Formats** - Output as WAV or MP3
- **HTTP & WebSocket** - Flexible API options
- **Configurable** - Speed, volume, voice, and format options

## Installation

```bash
# Install dependencies
npm install

# Install Piper and download voices (optional - if not already installed)
npm run install-piper
```

## Configuration

Edit `config.js` to customize settings:

```javascript
module.exports = {
    port: 4006,
    cacheDir: '~/trash/ttsServerFiles',
    voicesDir: '/path/to/piper-voices',
    defaultFormat: 'wav',  // 'wav' or 'mp3'
    mp3Bitrate: 128,       // kbps
    // ...
};
```

## Usage

```bash
# Start the server
npm start

# Development mode (auto-reload)
npm run dev
```

Server runs at `http://localhost:4006`

---

## TTS Engines

The server supports pluggable TTS engines. Each voice is tagged with the engine
that produces it, and synthesis is dispatched to the engine that owns the
requested voice. Engines are configured under `engines` in `config.js`.

### Piper (default, built-in)

Local, offline neural TTS via the `piper` binary and `.onnx` voice models. This
is enabled by default and needs no extra services.

### Kokoro (optional, higher quality)

[Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) is a more natural-sounding
model. It runs as a **separate HTTP sidecar** that exposes an OpenAI-compatible
`/v1/audio/speech` API — this server proxies to it, so no extra ML dependencies
are added to the Node process.

**1. Run the sidecar** (Kokoro-FastAPI).

Easiest — use the bundled script, which auto-detects GPU/CPU, pulls the image,
starts a named container, and waits for it to become healthy:

```bash
npm run install-kokoro          # or: ./scripts/install-kokoro.sh
./scripts/install-kokoro.sh --status   # check status
./scripts/install-kokoro.sh --stop     # stop & remove
```

Or run Docker directly:

```bash
# GPU (much faster; needs the NVIDIA Container Toolkit)
docker run --gpus all -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-gpu:latest
# CPU
docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
```

**2. Enable it** in `config.js` (or via env vars):

```javascript
engines: {
    kokoro: {
        enabled: true,                     // or set KOKORO_ENABLED=true
        baseUrl: 'http://localhost:8880',  // or KOKORO_URL
        defaultVoice: 'af_heart',          // or KOKORO_DEFAULT_VOICE
        voices: [],                        // empty = auto-discover from the sidecar
        timeoutMs: 30000
    }
}
```

To make the whole app use Kokoro by default, set the top-level `defaultVoice` to
a Kokoro voice id (e.g. `'af_heart'`) and/or `defaultEngine: 'kokoro'`.

Kokoro voice ids encode language + gender in their prefix (e.g. `af_heart` =
American female, `bm_george` = British male). Voices are listed under their
engine in `GET /api/voices` and grouped by engine in the test page.

Verify both engines are live:

```bash
curl http://localhost:4006/api/health   # -> engines: [{piper, enabled}, {kokoro, enabled}]
curl http://localhost:4006/api/voices    # voices tagged with their engine
```

In the reader app, the transport bar has a **Voice** selector listing every
available voice grouped by engine; the choice is saved per browser. "Server
default" defers to the `defaultVoice` configured here.

### Testing the engines

```bash
npm run test:engines
```

Exercises both generators through the engine registry. Piper is synthesized via
the local binary (skipped if not installed). Kokoro is tested against a live
sidecar if one is reachable, otherwise against an in-process mock that validates
the HTTP request contract and WAV handling. Set `OUT_DIR=./out` to save the
generated audio for manual listening, or `KOKORO_URL=...` to target a specific
sidecar.

---

## API Reference

### Get Available Voices

```bash
curl http://localhost:4006/api/voices
```

Response:
```json
[
  {"id": "en_US-lessac-medium", "name": "en_US-lessac-medium", "path": "/path/to/voice.onnx"},
  {"id": "en_US-ryan-medium", "name": "en_US-ryan-medium", "path": "/path/to/voice.onnx"}
]
```

### Get Server Config

```bash
curl http://localhost:4006/api/config
```

---

## Generate Speech

### HTTP POST (recommended)

```bash
curl -X POST http://localhost:4006/api/tts \
  -H "Content-Type: application/json" \
  -d '{
    "text": "Hello, this is a test.",
    "voice": "en_US-lessac-medium",
    "speed": 1.0,
    "volume": 1.0,
    "format": "wav",
    "useCache": true
  }' \
  --output speech.wav
```

### HTTP GET (simple)

```bash
# Basic
curl "http://localhost:4006/api/tts?text=Hello%20world" --output speech.wav

# With options
curl "http://localhost:4006/api/tts?text=Hello&voice=en_US-ryan-medium&speed=1.25&format=mp3" --output speech.mp3
```

### Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `text` | string | required | Text to convert to speech |
| `voice` | string | first available | Voice ID from `/api/voices` |
| `speed` | number | 1.0 | Speech speed (0.5 = slow, 2.0 = fast) |
| `volume` | number | 1.0 | Volume level (0.5 - 1.0) |
| `format` | string | "wav" | Output format: "wav" or "mp3" |
| `useCache` | boolean | true | Use cached audio if available |

### Response Headers

| Header | Description |
|--------|-------------|
| `X-Cache` | "HIT" if served from cache, "MISS" if generated |
| `X-Format` | Output format ("wav" or "mp3") |
| `Content-Type` | "audio/wav" or "audio/mpeg" |

---

## WebSocket API

Connect to `http://localhost:4006` with Socket.IO.

### Generate Speech

```javascript
const io = require('socket.io-client');
const socket = io('http://localhost:4006');

// Request TTS
socket.emit('tts', {
    text: 'Hello, world!',
    voice: 'en_US-lessac-medium',
    speed: 1.0,
    volume: 1.0,
    format: 'wav',
    useCache: true,
    requestId: 'unique-id-123'
});

// Receive audio
socket.on('tts:audio', (data) => {
    console.log('Request ID:', data.requestId);
    console.log('Cache hit:', data.cacheHit);
    console.log('Format:', data.format);

    // data.audio is base64 encoded
    const audioBuffer = Buffer.from(data.audio, 'base64');
    fs.writeFileSync('speech.wav', audioBuffer);
});

// Handle errors
socket.on('tts:error', (data) => {
    console.error('Error:', data.error);
});
```

### Get Voices

```javascript
socket.emit('voices');
socket.on('voices:list', (voices) => {
    console.log('Available voices:', voices);
});
```

---

## Cache Management

### Get Cache Stats

```bash
curl http://localhost:4006/api/cache/stats
```

Response:
```json
{
  "count": 15,
  "wavCount": 10,
  "mp3Count": 5,
  "totalSize": 1548234,
  "totalSizeMB": "1.48"
}
```

### Clear Cache

```bash
curl -X DELETE http://localhost:4006/api/cache
```

---

## Code Examples

### Node.js

```javascript
const https = require('http');
const fs = require('fs');

const postData = JSON.stringify({
    text: 'Welcome to the text to speech server.',
    voice: 'en_US-lessac-medium',
    format: 'mp3'
});

const req = http.request({
    hostname: 'localhost',
    port: 4006,
    path: '/api/tts',
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        'Content-Length': postData.length
    }
}, (res) => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => {
        fs.writeFileSync('output.mp3', Buffer.concat(chunks));
        console.log('Saved to output.mp3');
    });
});

req.write(postData);
req.end();
```

### Python

```python
import requests

response = requests.post('http://localhost:4006/api/tts', json={
    'text': 'Hello from Python!',
    'voice': 'en_US-lessac-medium',
    'speed': 1.0,
    'format': 'mp3'
})

with open('speech.mp3', 'wb') as f:
    f.write(response.content)

print(f"Cache: {response.headers.get('X-Cache')}")
```

### JavaScript (Browser)

```javascript
async function speak(text) {
    const response = await fetch('http://localhost:4006/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            text: text,
            voice: 'en_US-lessac-medium',
            format: 'mp3'
        })
    });

    const blob = await response.blob();
    const audio = new Audio(URL.createObjectURL(blob));
    audio.play();
}

speak('Hello from the browser!');
```

### cURL (Batch Processing)

```bash
#!/bin/bash
# Generate multiple audio files

sentences=(
    "Welcome to chapter one."
    "This is the introduction."
    "Let us begin our journey."
)

for i in "${!sentences[@]}"; do
    curl -s -X POST http://localhost:4006/api/tts \
        -H "Content-Type: application/json" \
        -d "{\"text\": \"${sentences[$i]}\", \"format\": \"mp3\"}" \
        --output "sentence_$i.mp3"
    echo "Generated sentence_$i.mp3"
done
```

---

## Web Interface

Open `http://localhost:4006` in your browser for the built-in test interface:

- View server configuration
- Monitor cache statistics
- Test TTS with different voices and settings
- Auto-play generated audio

---

## Running Tests

```bash
# Run cache test (generates 10 files, verifies caching)
npm test
```

---

## Troubleshooting

### Port already in use

The server automatically kills any existing process on the configured port.

### No voices found

1. Check `voicesDir` in `config.js` points to correct directory
2. Run `npm run install-piper` to download voices
3. Ensure `.onnx` and `.onnx.json` files exist for each voice

### Piper not found

```bash
# Install via pip
pip install piper-tts

# Or specify path in config.js
piperPath: '/path/to/piper'
```

### MP3 conversion fails

Ensure ffmpeg is installed:
```bash
sudo apt install ffmpeg
```

---

## License

MIT
