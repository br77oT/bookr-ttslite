/**
 * Generate Chapter Audio
 *
 * Takes a chapter's sentences, generates WAV files using Piper TTS,
 * combines them into a single WAV, converts to MP3, and creates
 * a timestamps JSON file for seeking.
 *
 * Usage:
 *   node generateChapterAudio.js <bookId> <chapterIndex> [voiceId]
 *   node generateChapterAudio.js <bookId> --all [voiceId]
 */

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Configuration
const LIBRARY_PATH = process.env.LIBRARY_PATH || path.join(__dirname, '../../library');
const VOICES_DIR = process.env.PIPER_VOICES_DIR || path.join(require('os').homedir(), '.local/share/piper-voices');
const PIPER_PATH = process.env.PIPER_PATH || 'piper';
const FFMPEG_PATH = process.env.FFMPEG_PATH || 'ffmpeg';
// TTS server that fronts the Kokoro engine (and Piper). Used for non-Piper voices.
const TTS_SERVER_URL = (process.env.TTS_SERVER_URL || 'http://localhost:4006').replace(/\/+$/, '');
const SAMPLE_RATE = 22050;
const NUM_CHANNELS = 1;
const BITS_PER_SAMPLE = 16;

// Check if piper is available
function isPiperAvailable() {
    try {
        execSync(`${PIPER_PATH} --help`, { stdio: 'pipe' });
        return true;
    } catch {
        return false;
    }
}

// Get available voices
function getAvailableVoices() {
    const voices = [];
    if (fs.existsSync(VOICES_DIR)) {
        const files = fs.readdirSync(VOICES_DIR);
        for (const file of files) {
            if (file.endsWith('.onnx')) {
                const name = file.replace('.onnx', '');
                voices.push({
                    id: name,
                    path: path.join(VOICES_DIR, file)
                });
            }
        }
    }
    return voices;
}

// Generate TTS audio for a single sentence
function generateTTS(text, voicePath, speed = 1.0, speaker = null) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        const lengthScale = 1.0 / speed;

        const args = [
            '--model', voicePath,
            '--output_raw',
            '--length_scale', lengthScale.toString()
        ];
        // Speaker id for multi-speaker Piper models (e.g. libritts)
        if (speaker !== null && speaker !== undefined) {
            args.push('--speaker', speaker.toString());
        }

        const piper = spawn(PIPER_PATH, args);

        piper.stdin.write(text);
        piper.stdin.end();

        piper.stdout.on('data', (data) => {
            chunks.push(data);
        });

        piper.stderr.on('data', (data) => {
            // Suppress piper output unless error
        });

        piper.on('close', (code) => {
            if (code !== 0) {
                return reject(new Error(`Piper exited with code ${code}`));
            }
            resolve(Buffer.concat(chunks));
        });

        piper.on('error', (err) => {
            reject(err);
        });
    });
}

// Convert an arbitrary audio buffer (e.g. a WAV from the TTS server) to raw
// PCM matching this pipeline's format (mono, 16-bit, SAMPLE_RATE). This lets
// audio from any engine slot into the same timestamp/combine logic.
function toPipelinePcm(inputBuffer) {
    return new Promise((resolve, reject) => {
        const out = [];
        const errBuf = [];
        const ff = spawn(FFMPEG_PATH, [
            '-i', 'pipe:0',
            '-f', 's16le',
            '-acodec', 'pcm_s16le',
            '-ac', String(NUM_CHANNELS),
            '-ar', String(SAMPLE_RATE),
            'pipe:1'
        ]);
        ff.stdout.on('data', d => out.push(d));
        ff.stderr.on('data', d => errBuf.push(d));
        ff.on('close', code => {
            if (code !== 0) {
                return reject(new Error(`ffmpeg resample failed (${code}): ${Buffer.concat(errBuf).toString().slice(-200)}`));
            }
            resolve(Buffer.concat(out));
        });
        ff.on('error', reject);
        ff.stdin.on('error', () => {}); // ignore EPIPE if ffmpeg exits early
        ff.stdin.write(inputBuffer);
        ff.stdin.end();
    });
}

// Generate TTS for a single sentence via the TTS server (Kokoro engine).
// Returns raw PCM in the pipeline's format.
async function generateTTSViaServer(text, voiceId, speed = 1.0) {
    const res = await fetch(`${TTS_SERVER_URL}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            text,
            voice: voiceId || undefined,
            speed,
            format: 'wav',
            useCache: false
        })
    });
    if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`TTS server error ${res.status}${detail ? `: ${detail.slice(0, 150)}` : ''}`);
    }
    const wav = Buffer.from(await res.arrayBuffer());
    return toPipelinePcm(wav);
}

// Quick reachability check for the TTS server (used before Kokoro generation)
async function isTtsServerReachable() {
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
        const res = await fetch(`${TTS_SERVER_URL}/api/health`, { signal: controller.signal });
        clearTimeout(timer);
        return res.ok;
    } catch {
        return false;
    }
}

// Create WAV header
function createWavHeader(dataSize) {
    const header = Buffer.alloc(44);
    const byteRate = SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8);
    const blockAlign = NUM_CHANNELS * (BITS_PER_SAMPLE / 8);

    // RIFF header
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataSize, 4);
    header.write('WAVE', 8);

    // fmt chunk
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16); // fmt chunk size
    header.writeUInt16LE(1, 20); // audio format (PCM)
    header.writeUInt16LE(NUM_CHANNELS, 22);
    header.writeUInt32LE(SAMPLE_RATE, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(BITS_PER_SAMPLE, 34);

    // data chunk
    header.write('data', 36);
    header.writeUInt32LE(dataSize, 40);

    return header;
}

// Calculate duration from PCM data size
function calculateDuration(pcmSize) {
    const bytesPerSample = BITS_PER_SAMPLE / 8;
    const samplesPerSecond = SAMPLE_RATE * NUM_CHANNELS;
    return pcmSize / (samplesPerSecond * bytesPerSample);
}

// Generate audio for a chapter
async function generateChapterAudio(bookId, chapterIndex, voiceId = null, voiceAssignments = null, options = {}) {
    const { forceRegenerate = false, keepWavFiles = false, keepSentenceCache = false,
        mode: modeOpt = null, quoteVoiceId = null } = options;

    // Audio mode:
    //   'single'     — the whole chapter in one narrator voice
    //   'quote'      — narration in the narrator voice, any non-Narrator
    //                  sentence in one shared dialogue voice (written to the
    //                  single-voice slot, so it replaces plain single audio)
    //   'multivoice' — each character in their assigned voice
    // Back-compat: a truthy voiceAssignments still means multivoice.
    const mode = modeOpt || (voiceAssignments ? 'multivoice' : 'single');

    const bookPath = path.join(LIBRARY_PATH, bookId);
    const chaptersPath = path.join(bookPath, 'chapters');

    // Resolve a voice id to a concrete engine target. A voiceId matching a local
    // Piper .onnx model uses Piper; any other id (e.g. a Kokoro voice) routes
    // through the TTS server. speakerNum applies to multi-speaker Piper models.
    const voices = getAvailableVoices();
    function resolveVoice(id, speakerNum = null) {
        const p = id ? voices.find(v => v.id === id) : null;
        if (p) return { id: p.id, engine: 'piper', path: p.path, speakerNum };
        if (id) return { id, engine: 'kokoro', speakerNum: null };
        if (voices[0]) return { id: voices[0].id, engine: 'piper', path: voices[0].path, speakerNum: null };
        return null;
    }

    // Load per-speaker voice assignments if requested (multi-voice mode).
    // Assignments may reference Piper OR Kokoro voice ids — they're resolved
    // per-sentence to the right engine, so a book can mix engines.
    const speakerVoices = {};
    if (mode === 'multivoice') {
        const assignmentFile = path.join(bookPath, 'voice-assignments.json');
        if (fs.existsSync(assignmentFile)) {
            const assignments = JSON.parse(fs.readFileSync(assignmentFile, 'utf-8'));
            Object.entries(assignments.voiceAssignments || {}).forEach(([speaker, info]) => {
                const resolved = resolveVoice(info.voiceId, info.speaker);
                if (resolved) speakerVoices[speaker] = resolved;
            });
            console.log(`Loaded voice assignments for ${Object.keys(speakerVoices).length} speakers`);
        }
    }
    const multiVoice = mode === 'multivoice';
    // Both multivoice and quote mode need per-sentence speaker tags
    const needsSpeakerTags = mode === 'multivoice' || mode === 'quote';

    // Only multivoice gets its own file; single and quote share the single slot
    const suffix = multiVoice ? '_multivoice' : '';
    const mp3File = path.join(chaptersPath, `audio_${chapterIndex}${suffix}.mp3`);
    const timestampsFile = path.join(chaptersPath, `audio_${chapterIndex}${suffix}_timestamps.json`);

    const defaultVoice = resolveVoice(voiceId);
    const effectiveVoiceId = defaultVoice ? defaultVoice.id : 'default';
    const engine = defaultVoice ? defaultVoice.engine : 'piper';

    // Quote mode: one shared dialogue voice for every non-Narrator sentence
    const quoteVoice = mode === 'quote' ? resolveVoice(quoteVoiceId || voiceId) : null;
    const quoteVoiceEffective = quoteVoice ? quoteVoice.id : null;
    function voiceForSpeaker(speaker) {
        if (mode === 'multivoice') return speakerVoices[speaker] || defaultVoice;
        if (mode === 'quote') {
            return (speaker && speaker !== 'Narrator') ? (quoteVoice || defaultVoice) : defaultVoice;
        }
        return defaultVoice;
    }

    // Which engines does this run actually use (default + speaker/quote voices)?
    const enginesUsed = new Set([engine,
        ...Object.values(speakerVoices).map(v => v.engine),
        ...(quoteVoice ? [quoteVoice.engine] : [])]);

    // Skip if already generated with the same default voice (single-voice) or
    // if the multi-voice file already exists. A different voice regenerates.
    if (!forceRegenerate && fs.existsSync(mp3File) && fs.existsSync(timestampsFile)) {
        const timestampData = JSON.parse(fs.readFileSync(timestampsFile, 'utf-8'));
        // The single slot can hold either 'single' or 'quote' audio, so match on
        // the stored mode and (for quote) the dialogue voice too, not just the
        // narrator voice — otherwise switching flavour would silently no-op.
        const storedMode = timestampData.audioMode || (timestampData.multiVoice ? 'multivoice' : 'single');
        const sameFlavour = storedMode === mode &&
            (mode !== 'quote' || timestampData.quoteVoiceId === quoteVoiceEffective);
        if (multiVoice || (timestampData.voiceId === effectiveVoiceId && sameFlavour)) {
            const mp3Stats = fs.statSync(mp3File);
            console.log(`Chapter ${chapterIndex}${suffix} already generated, skipping (${(mp3Stats.size / 1024).toFixed(0)} KB)`);
            return {
                chapterIndex,
                mp3File,
                mp3Size: mp3Stats.size,
                timestampsFile,
                totalDuration: timestampData.totalDuration,
                sentenceCount: timestampData.sentenceCount,
                skipped: true
            };
        }
        console.log(`Chapter ${chapterIndex} exists with a different voice (${timestampData.voiceId} -> ${effectiveVoiceId}), regenerating`);
    }

    // Engine-specific availability checks (only for engines this run uses)
    if (enginesUsed.has('kokoro') && !(await isTtsServerReachable())) {
        throw new Error(`TTS server not reachable at ${TTS_SERVER_URL} for Kokoro voices. Start it (and the Kokoro sidecar) first.`);
    }
    if (enginesUsed.has('piper')) {
        if (!isPiperAvailable()) {
            throw new Error('Piper TTS is not installed or not in PATH. Run install-piper.sh first.');
        }
        if (voices.length === 0) {
            throw new Error('No Piper voices available. Install piper voices first.');
        }
    }

    const sentencesFile = path.join(chaptersPath, `sentences_${chapterIndex}.json`);

    if (!fs.existsSync(sentencesFile)) {
        throw new Error(`Sentences file not found: ${sentencesFile}`);
    }

    const sentences = JSON.parse(fs.readFileSync(sentencesFile, 'utf-8'));

    // Multivoice and quote mode both tag each sentence with its speaker using
    // the rich paragraph-aware attribution from the chapter's HTML, so the
    // per-speaker (or dialogue) voice is applied to the right sentences.
    if (needsSpeakerTags) {
        const chapterHtmlPath = path.join(chaptersPath, `chapter_${chapterIndex}.html`);
        if (fs.existsSync(chapterHtmlPath)) {
            try {
                const { tagSentencesFromHtml, genderHintsForChaptersDir } = require('../post-processing/dialogueProcessor');
                const html = fs.readFileSync(chapterHtmlPath, 'utf-8');
                if (/data-sentence=/.test(html)) {
                    const tagged = tagSentencesFromHtml(html, sentences, { genderHints: genderHintsForChaptersDir(chaptersPath) });
                    const speakerByIdx = new Map(tagged.map(t => [t.index, t.speaker]));
                    sentences.forEach(s => { s.speaker = speakerByIdx.get(s.index) || s.speaker || 'Narrator'; });
                    const uniq = [...new Set(sentences.map(s => s.speaker))];
                    console.log(`  Tagged speakers: ${uniq.join(', ')}`);
                }
            } catch (err) {
                console.log(`  Speaker tagging failed (${err.message}); using existing/Narrator`);
            }
        }
    }

    console.log(`Processing chapter ${chapterIndex} with ${sentences.length} sentences (${multiVoice ? 'multi-voice, ' : ''}engines: ${[...enginesUsed].join('+')}, default: ${effectiveVoiceId})`);

    // Create temp directory for intermediate files
    const tempDir = path.join(require('os').homedir(), 'trash', 'conversionFiles');
    if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
    }

    // Generate audio for each sentence (parallel processing with caching)
    const PARALLEL_LIMIT = 2;
    const results = new Array(sentences.length);
    let completed = 0;
    let cached = 0;

    // Cache directory for this chapter's sentences
    const cacheDir = path.join(tempDir, `${bookId}_ch${chapterIndex}`);
    if (!fs.existsSync(cacheDir)) {
        fs.mkdirSync(cacheDir, { recursive: true });
    }
    const voiceTag = (v) => String(v && v.id ? v.id : 'default').replace(/[^a-z0-9_-]/gi, '_')
        + (v && v.speakerNum != null ? `_sp${v.speakerNum}` : '');

    // Process a single sentence (with caching)
    async function processSentence(i) {
        const sentence = sentences[i];
        const text = sentence.textForSpeech || sentence.text;
        const speaker = sentence.speaker || 'Narrator';
        const voice = voiceForSpeaker(speaker);
        // Per-voice cache key so different voices don't reuse each other's PCM
        const cacheFile = path.join(cacheDir, `s${i}__${voiceTag(voice)}.pcm`);

        if (!text || text.trim().length < 2) {
            // Empty sentence - return silence
            const silenceDuration = 0.1;
            const silenceSize = Math.floor(SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8) * silenceDuration);
            return {
                index: i,
                pcmData: Buffer.alloc(silenceSize, 0),
                duration: silenceDuration,
                timestamp: {
                    index: sentence.index,
                    duration: silenceDuration,
                    text: text || ''
                }
            };
        }

        // Check cache first
        if (fs.existsSync(cacheFile)) {
            const pcmData = fs.readFileSync(cacheFile);
            const duration = calculateDuration(pcmData.length);
            cached++;
            return {
                index: i,
                pcmData: pcmData,
                duration: duration,
                timestamp: {
                    index: sentence.index,
                    duration: duration,
                    text: text.substring(0, 100),
                    speaker: speaker
                },
                fromCache: true
            };
        }

        try {
            // Route each sentence to its voice's engine: Piper (local model) or
            // the TTS server (Kokoro). Multi-voice books can mix both.
            const pcmData = voice && voice.engine === 'kokoro'
                ? await generateTTSViaServer(text, voice.id)
                : await generateTTS(text, voice.path, 1.0, voice ? voice.speakerNum : null);
            const duration = calculateDuration(pcmData.length);

            // Save to cache
            fs.writeFileSync(cacheFile, pcmData);

            return {
                index: i,
                pcmData: pcmData,
                duration: duration,
                timestamp: {
                    index: sentence.index,
                    duration: duration,
                    text: text.substring(0, 100),
                    speaker: speaker
                }
            };
        } catch (err) {
            // Failed - return silence
            const silenceDuration = 0.5;
            const silenceSize = Math.floor(SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8) * silenceDuration);
            return {
                index: i,
                pcmData: Buffer.alloc(silenceSize, 0),
                duration: silenceDuration,
                timestamp: {
                    index: sentence.index,
                    duration: silenceDuration,
                    text: text.substring(0, 100),
                    error: true
                }
            };
        }
    }

    // Process in batches of PARALLEL_LIMIT
    for (let batchStart = 0; batchStart < sentences.length; batchStart += PARALLEL_LIMIT) {
        const batchEnd = Math.min(batchStart + PARALLEL_LIMIT, sentences.length);
        const batchIndices = [];

        for (let i = batchStart; i < batchEnd; i++) {
            batchIndices.push(i);
        }

        process.stdout.write(`\r  Generating ${batchStart + 1}-${batchEnd}/${sentences.length}...`.padEnd(60));

        const batchResults = await Promise.all(batchIndices.map(i => processSentence(i)));

        for (const result of batchResults) {
            results[result.index] = result;
            completed++;
        }
    }

    // Combine results in order
    const timestamps = [];
    const pcmChunks = [];
    let currentTime = 0;
    const pauseDuration = 0.3;
    const pauseSize = Math.floor(SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8) * pauseDuration);
    const pause = Buffer.alloc(pauseSize, 0);

    for (let i = 0; i < results.length; i++) {
        const result = results[i];

        pcmChunks.push(result.pcmData);

        timestamps.push({
            ...result.timestamp,
            start: currentTime,
            end: currentTime + result.duration
        });

        currentTime += result.duration;

        // Add pause between sentences (except for empty/error ones)
        if (!result.timestamp.error && result.duration > 0.2) {
            pcmChunks.push(pause);
            currentTime += pauseDuration;
        }
    }

    if (cached > 0) {
        console.log(`\n  Loaded ${cached}/${sentences.length} from cache`);
    }
    console.log('  Combining audio...');

    // Combine all PCM data
    const combinedPcm = Buffer.concat(pcmChunks);
    const wavHeader = createWavHeader(combinedPcm.length);
    const wavBuffer = Buffer.concat([wavHeader, combinedPcm]);

    // Save combined WAV
    const wavFile = path.join(tempDir, `chapter_${chapterIndex}${suffix}.wav`);
    fs.writeFileSync(wavFile, wavBuffer);
    console.log(`  WAV file: ${wavFile} (${(wavBuffer.length / 1024 / 1024).toFixed(2)} MB)`);

    // Save timestamps
    const timestampData = {
        chapterIndex: chapterIndex,
        voiceId: effectiveVoiceId,
        engine: engine,
        multiVoice: multiVoice,
        audioMode: mode,
        quoteVoiceId: quoteVoiceEffective,
        totalDuration: currentTime,
        sentenceCount: sentences.length,
        generatedAt: new Date().toISOString(),
        sentences: timestamps
    };
    fs.writeFileSync(timestampsFile, JSON.stringify(timestampData, null, 2));

    // Clean up sentence cache (unless keepSentenceCache is set)
    if (!keepSentenceCache) {
        try { fs.rmSync(cacheDir, { recursive: true }); } catch {}
    } else {
        console.log(`  Keeping sentence cache: ${cacheDir}`);
    }

    return {
        chapterIndex,
        wavFile,
        mp3File,
        timestampsFile,
        totalDuration: currentTime,
        sentenceCount: sentences.length
    };
}

// Convert a single WAV to MP3
function convertWavToMp3(wavFile, mp3File, keepWav = false) {
    try {
        // VBR -q:a 7, mono: ~3x smaller than the old 128k CBR with no audible
        // difference for 22kHz TTS speech.
        execSync(`${FFMPEG_PATH} -y -i "${wavFile}" -codec:a libmp3lame -q:a 7 -ac 1 "${mp3File}"`, {
            stdio: 'pipe'
        });
        // Delete WAV after successful conversion (unless keepWav is set)
        if (!keepWav) {
            try { fs.unlinkSync(wavFile); } catch {}
        }
        return true;
    } catch (err) {
        console.error(`  FFmpeg error for ${wavFile}: ${err.message}`);
        return false;
    }
}

// Batch convert all WAVs to MP3
function convertAllWavsToMp3(chapters, options = {}) {
    const { keepWavFiles = false } = options;
    console.log(`\nConverting ${chapters.length} chapters to MP3...`);
    let success = 0;
    for (const ch of chapters) {
        if (ch.wavFile && fs.existsSync(ch.wavFile)) {
            process.stdout.write(`\r  Converting chapter ${ch.chapterIndex}...`.padEnd(40));
            if (convertWavToMp3(ch.wavFile, ch.mp3File, keepWavFiles)) {
                success++;
            }
        }
    }
    console.log(`\r  Converted ${success}/${chapters.length} chapters to MP3`.padEnd(40));
    if (keepWavFiles) {
        console.log(`  WAV files kept in: ~/trash/conversionFiles/`);
    }
    return success;
}

// Update book metadata to indicate audio is available
function updateBookMetadata(bookId, audioChapters) {
    const metadataFile = path.join(LIBRARY_PATH, 'metadata.json');

    if (!fs.existsSync(metadataFile)) {
        console.error('Metadata file not found');
        return;
    }

    const metadata = JSON.parse(fs.readFileSync(metadataFile, 'utf-8'));
    const book = metadata.books.find(b => b.id === bookId);

    if (!book) {
        console.error('Book not found in metadata');
        return;
    }

    book.audioChapters = audioChapters;
    book.hasAudio = audioChapters.length > 0;
    book.audioGeneratedAt = new Date().toISOString();

    fs.writeFileSync(metadataFile, JSON.stringify(metadata, null, 2));
    console.log(`Updated book metadata: hasAudio=${book.hasAudio}, chapters=${audioChapters.join(', ')}`);
}

// Main
async function main() {
    const args = process.argv.slice(2);

    // --multivoice uses per-speaker voices from the book's voice-assignments.json
    const multivoice = args.includes('--multivoice');
    const positional = args.filter(a => a !== '--multivoice');

    if (positional.length < 2) {
        console.log('Usage:');
        console.log('  node generateChapterAudio.js <bookId> <chapterIndex> [voiceId] [--multivoice]');
        console.log('  node generateChapterAudio.js <bookId> --all [voiceId] [--multivoice]');
        console.log('');
        console.log('Examples:');
        console.log('  node generateChapterAudio.js MyBook_123456 0');
        console.log('  node generateChapterAudio.js MyBook_123456 --all af_heart          # Kokoro, single voice');
        console.log('  node generateChapterAudio.js MyBook_123456 --all --multivoice       # per-speaker voices');
        process.exit(1);
    }

    const bookId = positional[0];
    const chapterArg = positional[1];
    const voiceId = positional[2] || null;

    // Generate one chapter and convert its WAV to the MP3 the reader loads
    async function generateAndConvert(idx) {
        const result = await generateChapterAudio(bookId, idx, voiceId, multivoice);
        if (result && result.wavFile && result.mp3File && fs.existsSync(result.wavFile)) {
            convertWavToMp3(result.wavFile, result.mp3File);
        }
        return result;
    }

    const bookPath = path.join(LIBRARY_PATH, bookId);
    if (!fs.existsSync(bookPath)) {
        console.error(`Book not found: ${bookPath}`);
        process.exit(1);
    }

    console.log(`\n=== Generating Audio for Book: ${bookId} ===\n`);

    const audioChapters = [];

    if (chapterArg === '--all') {
        // Process all chapters
        const chaptersFile = path.join(bookPath, 'chapters.json');
        if (!fs.existsSync(chaptersFile)) {
            console.error('chapters.json not found');
            process.exit(1);
        }

        const chapters = JSON.parse(fs.readFileSync(chaptersFile, 'utf-8'));
        console.log(`Processing ${chapters.length} chapters...\n`);

        for (let i = 0; i < chapters.length; i++) {
            try {
                console.log(`\n--- Chapter ${i} ---`);
                const result = await generateAndConvert(i);
                if (fs.existsSync(result.mp3File)) audioChapters.push(i);
                console.log(`  Duration: ${(result.totalDuration / 60).toFixed(1)} minutes`);
            } catch (err) {
                console.error(`Error processing chapter ${i}: ${err.message}`);
            }
        }
    } else {
        // Process single chapter
        const chapterIndex = parseInt(chapterArg);
        if (isNaN(chapterIndex)) {
            console.error('Invalid chapter index');
            process.exit(1);
        }

        try {
            const result = await generateAndConvert(chapterIndex);
            if (fs.existsSync(result.mp3File)) audioChapters.push(chapterIndex);
            console.log(`\nDuration: ${(result.totalDuration / 60).toFixed(1)} minutes`);
        } catch (err) {
            console.error(`Error: ${err.message}`);
            process.exit(1);
        }
    }

    // Update book metadata
    if (audioChapters.length > 0) {
        updateBookMetadata(bookId, audioChapters);
    }

    console.log('\n=== Done ===\n');
}

// Only run main() when executed directly, not when required as a module
if (require.main === module) {
    main().catch(err => {
        console.error('Fatal error:', err);
        process.exit(1);
    });
}

module.exports = { generateChapterAudio, convertWavToMp3, convertAllWavsToMp3, updateBookMetadata, isPiperAvailable, getAvailableVoices };
