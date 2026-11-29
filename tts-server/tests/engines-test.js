/**
 * TTS Engine Test — exercises BOTH server generators (Piper and Kokoro)
 * through the engine registry, validating that each produces real audio.
 *
 * Run with:
 *   node tests/engines-test.js
 *
 * Piper:
 *   Synthesizes directly via the local `piper` binary. Skipped (not failed) if
 *   Piper or its voices aren't installed.
 *
 * Kokoro:
 *   If a Kokoro sidecar is reachable at config.engines.kokoro.baseUrl (or
 *   $KOKORO_URL), it is tested for real. Otherwise an in-process MOCK sidecar
 *   is started so the HTTP integration is still validated end-to-end. The mode
 *   (REAL vs MOCK) is printed for each run.
 *
 * Options (env vars):
 *   TEST_TEXT   text to synthesize (default: a short sentence)
 *   OUT_DIR     if set, generated audio is written here for manual listening
 *   KOKORO_URL  override the Kokoro sidecar base URL
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const config = require('../config');
const engines = require('../lib/engines');
const piper = require('../lib/engines/piper');
const kokoro = require('../lib/engines/kokoro');

const TEXT = process.env.TEST_TEXT || 'The quick brown fox jumps over the lazy dog.';
const OUT_DIR = process.env.OUT_DIR || null;

// ---------- helpers ----------

function isValidWav(buf) {
    return Buffer.isBuffer(buf)
        && buf.length > 44
        && buf.toString('ascii', 0, 4) === 'RIFF'
        && buf.toString('ascii', 8, 12) === 'WAVE';
}

async function reachable(url, timeoutMs = 2000) {
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        return res.ok;
    } catch {
        return false;
    }
}

// Build a short, valid WAV (sine tone) so the mock returns real audio bytes.
function makeToneWav(seconds = 0.25, rate = 24000, freq = 220) {
    const numSamples = Math.floor(seconds * rate);
    const pcm = Buffer.alloc(numSamples * 2);
    for (let i = 0; i < numSamples; i++) {
        const sample = Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 12000);
        pcm.writeInt16LE(sample, i * 2);
    }
    return piper.createWavBuffer(pcm, rate, 1, 16);
}

// Minimal stand-in for Kokoro-FastAPI's OpenAI-compatible endpoints.
function startMockKokoro() {
    const captured = {};
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
            if (req.url === '/v1/audio/voices') {
                res.setHeader('Content-Type', 'application/json');
                // Mirror Kokoro-FastAPI's real shape: array of { id, name } objects.
                return res.end(JSON.stringify({
                    voices: [
                        { id: 'af_heart', name: 'af_heart' },
                        { id: 'am_michael', name: 'am_michael' },
                        { id: 'bf_emma', name: 'bf_emma' }
                    ]
                }));
            }
            if (req.url === '/v1/audio/speech' && req.method === 'POST') {
                captured.body = JSON.parse(body || '{}');
                captured.auth = req.headers.authorization;
                res.setHeader('Content-Type', 'audio/wav');
                return res.end(makeToneWav());
            }
            res.statusCode = 404;
            res.end();
        });
    });
    return new Promise((resolve) => {
        server.listen(0, () => {
            const { port } = server.address();
            resolve({
                url: `http://localhost:${port}`,
                captured,
                close: () => server.close()
            });
        });
    });
}

function writeOut(name, buf) {
    if (!OUT_DIR) return;
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const file = path.join(OUT_DIR, name);
    fs.writeFileSync(file, buf);
    console.log(`      wrote ${file} (${buf.length} bytes)`);
}

// ---------- test runner ----------

const results = [];
function record(name, status, detail) {
    results.push({ name, status, detail });
    const icon = status === 'PASS' ? '✓' : status === 'SKIP' ? '–' : '✗';
    console.log(`  ${icon} ${name}: ${status}${detail ? ` — ${detail}` : ''}`);
}

async function testPiper() {
    console.log('\nPiper engine:');
    const piperVoices = engines.getAvailableVoices().filter((v) => v.engine === 'piper');
    if (piperVoices.length === 0) {
        return record('piper synth', 'SKIP', 'no Piper voices installed');
    }
    const voice = (engines.getDefaultVoice() && engines.getDefaultVoice().engine === 'piper')
        ? engines.getDefaultVoice().id
        : piperVoices[0].id;
    try {
        if (engines.resolveEngine(voice).id !== 'piper') {
            return record('piper routing', 'FAIL', `voice ${voice} did not route to piper`);
        }
        const buf = await engines.synthesize(TEXT, voice, 1.0);
        if (!isValidWav(buf)) {
            return record('piper synth', 'FAIL', 'output is not a valid WAV');
        }
        writeOut('piper.wav', buf);
        record('piper synth', 'PASS', `voice=${voice}, ${buf.length} bytes`);
    } catch (err) {
        record('piper synth', 'FAIL', err.message);
    }
}

async function testKokoro() {
    console.log('\nKokoro engine:');
    const kcfg = config.engines && config.engines.kokoro ? config.engines.kokoro : {};
    let baseUrl = process.env.KOKORO_URL || kcfg.baseUrl || 'http://localhost:8880';
    let mode = 'REAL';
    let mock = null;

    if (!(await reachable(`${baseUrl.replace(/\/+$/, '')}/v1/audio/voices`))) {
        mock = await startMockKokoro();
        baseUrl = mock.url;
        mode = 'MOCK';
    }
    console.log(`  mode: ${mode} (${baseUrl})`);

    try {
        // Re-init the registry with Kokoro enabled and pointed at our target.
        const testConfig = JSON.parse(JSON.stringify(config));
        testConfig.engines = testConfig.engines || {};
        testConfig.engines.kokoro = { ...kcfg, enabled: true, baseUrl };
        engines.init(testConfig);
        await kokoro.refreshVoices().catch(() => {});

        const kVoices = engines.getAvailableVoices().filter((v) => v.engine === 'kokoro');
        if (kVoices.length === 0) {
            return record('kokoro voices', 'FAIL', 'no voices returned by sidecar');
        }
        record('kokoro voices', 'PASS', `${kVoices.length} voices (${kVoices.slice(0, 3).map((v) => v.id).join(', ')}…)`);

        const voice = kcfg.defaultVoice && kVoices.some((v) => v.id === kcfg.defaultVoice)
            ? kcfg.defaultVoice
            : kVoices[0].id;

        if (engines.resolveEngine(voice).id !== 'kokoro') {
            return record('kokoro routing', 'FAIL', `voice ${voice} did not route to kokoro`);
        }

        const buf = await engines.synthesize(TEXT, voice, 1.25);
        if (!isValidWav(buf)) {
            return record('kokoro synth', 'FAIL', 'output is not a valid WAV');
        }

        // When mocked, also assert the request contract is correct.
        if (mock) {
            const b = mock.captured.body || {};
            if (b.input !== TEXT || b.voice !== voice || b.response_format !== 'wav' || b.speed !== 1.25) {
                return record('kokoro request', 'FAIL', `unexpected body: ${JSON.stringify(b)}`);
            }
            record('kokoro request', 'PASS', 'OpenAI-compatible body verified');
        }

        writeOut('kokoro.wav', buf);
        record('kokoro synth', 'PASS', `mode=${mode}, voice=${voice}, ${buf.length} bytes`);
    } catch (err) {
        record('kokoro synth', 'FAIL', err.message);
    } finally {
        if (mock) mock.close();
    }
}

(async () => {
    console.log('TTS engine test — Piper + Kokoro');
    console.log(`text: "${TEXT}"`);

    engines.init(config);
    await testPiper();
    await testKokoro();

    const failed = results.filter((r) => r.status === 'FAIL');
    const passed = results.filter((r) => r.status === 'PASS');
    const skipped = results.filter((r) => r.status === 'SKIP');

    console.log(`\nSummary: ${passed.length} passed, ${failed.length} failed, ${skipped.length} skipped`);
    process.exit(failed.length ? 1 : 0);
})();
