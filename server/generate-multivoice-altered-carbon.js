#!/usr/bin/env node
/**
 * Generate Multi-Voice Audio for Altered Carbon
 *
 * Creates MP3 files with different voices for different speakers.
 * Outputs: audio_X_multivoice.mp3 (does NOT touch existing audio_X.mp3)
 */

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Configuration
const LIBRARY_PATH = path.join(__dirname, 'library');
const VOICES_DIR = process.env.PIPER_VOICES_DIR || path.join(require('os').homedir(), '.local/share/piper-voices');
const PIPER_PATH = process.env.PIPER_PATH || 'piper';
const FFMPEG_PATH = process.env.FFMPEG_PATH || 'ffmpeg';
const SAMPLE_RATE = 22050;
const NUM_CHANNELS = 1;
const BITS_PER_SAMPLE = 16;
const PARALLEL_LIMIT = 2;

// Book ID for Altered Carbon
const BOOK_ID = '[Altered Carbon 1 ] Morgan, Richard K - Altered Carbon (2008, Victor Gollancz Limited) - libgen.li_1769547340226';

// Import dialogue processor
const { processSentences, extractCharacters, tagSentencesFromHtml } = require('./utils/post-processing/dialogueProcessor');

// Voice assignments for Altered Carbon characters
// Using HIGH quality voices where available for better audio
const VOICE_ASSIGNMENTS = {
    // Main character - narrator (HIGH QUALITY)
    'Kovacs': { voiceId: 'en_US-lessac-high', gender: 'male' },
    'Takeshi': { voiceId: 'en_US-lessac-high', gender: 'male' },

    // The Hotel AI (keep medium - distinctive voice)
    'The Hotel': { voiceId: 'en_GB-northern_english_male-medium', gender: 'neutral' },
    'Hotel': { voiceId: 'en_GB-northern_english_male-medium', gender: 'neutral' },

    // Female characters (HIGH QUALITY where available)
    'Ortega': { voiceId: 'en_GB-cori-high', gender: 'female' },
    'Kristin': { voiceId: 'en_GB-cori-high', gender: 'female' },
    'Miriam': { voiceId: 'en_GB-alba-medium', gender: 'female' },
    'Bancroft': { voiceId: 'en_GB-alba-medium', gender: 'female' },  // Mrs. Bancroft
    'Virginia': { voiceId: 'en_GB-cori-high', gender: 'female' },
    'Vidaura': { voiceId: 'en_GB-cori-high', gender: 'female' },
    'Trepp': { voiceId: 'en_GB-semaine-medium', gender: 'female' },

    // Male characters (using libritts-high multi-speaker for variety)
    'Laurens': { voiceId: 'en_US-libritts-high', speaker: 0, gender: 'male' },  // Laurens Bancroft
    'Kadmin': { voiceId: 'en_US-libritts-high', speaker: 5, gender: 'male' },
    'Kawahara': { voiceId: 'en_US-libritts-high', speaker: 10, gender: 'male' },
    'Riker': { voiceId: 'en_US-libritts-high', speaker: 15, gender: 'male' },
    'Curtis': { voiceId: 'en_US-libritts-high', speaker: 15, gender: 'male' },
    'Elliott': { voiceId: 'en_US-libritts-high', speaker: 20, gender: 'male' },

    // Default/Unknown (HIGH QUALITY)
    'Unknown': { voiceId: 'en_US-lessac-high', gender: 'unknown' },
    'Narrator': { voiceId: 'en_US-lessac-high', gender: 'male' },
    'I': { voiceId: 'en_US-lessac-high', gender: 'male' }
};

// Default narrator voice (for non-dialogue text)
const NARRATOR_VOICE = 'en_US-lessac-high';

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

function isPiperAvailable() {
    try {
        execSync(`${PIPER_PATH} --help`, { stdio: 'pipe' });
        return true;
    } catch {
        return false;
    }
}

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

function generateTTS(text, voicePath, speed = 1.0, speaker = null) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        const lengthScale = 1.0 / speed;

        // Normalize quotes and special characters for TTS
        const normalizedText = normalizeTextForTTS(text);

        const args = [
            '--model', voicePath,
            '--output_raw',
            '--length_scale', lengthScale.toString()
        ];

        // Add speaker parameter for multi-speaker voices
        if (speaker !== null && speaker !== undefined) {
            args.push('--speaker', speaker.toString());
        }

        const piper = spawn(PIPER_PATH, args);

        piper.stdin.write(normalizedText);
        piper.stdin.end();

        piper.stdout.on('data', (data) => {
            chunks.push(data);
        });

        piper.stderr.on('data', () => {});

        piper.on('close', (code) => {
            if (code !== 0) {
                return reject(new Error(`Piper exited with code ${code}`));
            }
            resolve(Buffer.concat(chunks));
        });

        piper.on('error', reject);
    });
}

function createWavHeader(dataSize) {
    const header = Buffer.alloc(44);
    const byteRate = SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8);
    const blockAlign = NUM_CHANNELS * (BITS_PER_SAMPLE / 8);

    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataSize, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(NUM_CHANNELS, 22);
    header.writeUInt32LE(SAMPLE_RATE, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(BITS_PER_SAMPLE, 34);
    header.write('data', 36);
    header.writeUInt32LE(dataSize, 40);

    return header;
}

function calculateDuration(pcmSize) {
    const bytesPerSample = BITS_PER_SAMPLE / 8;
    const samplesPerSecond = SAMPLE_RATE * NUM_CHANNELS;
    return pcmSize / (samplesPerSecond * bytesPerSample);
}

function convertWavToMp3(wavFile, mp3File) {
    try {
        execSync(`${FFMPEG_PATH} -y -i "${wavFile}" -codec:a libmp3lame -b:a 128k "${mp3File}"`, {
            stdio: 'pipe'
        });
        try { fs.unlinkSync(wavFile); } catch {}
        return true;
    } catch (err) {
        console.error(`  FFmpeg error: ${err.message}`);
        return false;
    }
}

/**
 * Tag sentences with speaker information using dialogue processor
 * @param {Array} sentences - Array of sentence objects
 * @param {string} fullChapterText - Full chapter text for better context
 */
function tagSentencesWithSpeakers(sentences, fullChapterText) {
    // Use full chapter text for context if provided, otherwise build from sentences
    const fullText = fullChapterText || sentences.map(s => s.text || s.textForSpeech || '').join(' ');

    // Extract characters from the full text first
    const characters = extractCharacters(fullText);
    const characterNames = Array.from(characters.keys());
    console.log(`    Found characters: ${characterNames.join(', ') || 'none'}`);

    // Process sentences to identify speakers
    const result = processSentences(sentences, fullText);

    // For Altered Carbon, the narrator is Kovacs (first person)
    // Check if this is first-person narrative
    const firstPersonIndicators = (fullText.match(/\bI\s+(said|asked|replied|thought|knew|felt|saw|heard|looked|turned)/gi) || []).length;
    const isFirstPerson = firstPersonIndicators >= 2;

    return result.sentences.map(s => {
        // Get speaker from dialogue info
        let speaker = 'Narrator';
        if (s.dialogue && s.dialogue.isDialogue && s.dialogue.speaker) {
            speaker = s.dialogue.speaker;
            // Map "I" to Kovacs for first-person narrative
            if (speaker === 'I' && isFirstPerson) {
                speaker = 'Kovacs';
            }
        }

        return {
            ...s,
            speaker
        };
    });
}

/**
 * Generate multi-voice audio for a single chapter
 */
async function generateMultivoiceChapter(bookId, chapterIndex, voices, options = {}) {
    const { forceRegenerate = false } = options;

    const bookPath = path.join(LIBRARY_PATH, bookId);
    const chaptersPath = path.join(bookPath, 'chapters');
    const mp3File = path.join(chaptersPath, `audio_${chapterIndex}_multivoice.mp3`);
    const timestampsFile = path.join(chaptersPath, `audio_${chapterIndex}_multivoice_timestamps.json`);

    // Check if already generated
    if (!forceRegenerate && fs.existsSync(mp3File) && fs.existsSync(timestampsFile)) {
        const mp3Stats = fs.statSync(mp3File);
        console.log(`  Chapter ${chapterIndex} multivoice already exists, skipping (${(mp3Stats.size / 1024 / 1024).toFixed(1)} MB)`);
        return { skipped: true, chapterIndex };
    }

    const sentencesFile = path.join(chaptersPath, `sentences_${chapterIndex}.json`);
    if (!fs.existsSync(sentencesFile)) {
        console.log(`  Sentences file not found for chapter ${chapterIndex}, skipping`);
        return { skipped: true, chapterIndex, error: 'no sentences' };
    }

    const rawSentences = JSON.parse(fs.readFileSync(sentencesFile, 'utf-8'));
    console.log(`  Chapter ${chapterIndex}: ${rawSentences.length} sentences`);

    // Read chapter HTML for full context (better character detection)
    let fullChapterText = null;
    let chapterHtml = null;
    const chapterHtmlFile = path.join(chaptersPath, `chapter_${chapterIndex}.html`);
    if (fs.existsSync(chapterHtmlFile)) {
        chapterHtml = fs.readFileSync(chapterHtmlFile, 'utf-8');
        // Strip HTML tags to get plain text
        fullChapterText = chapterHtml
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    // Tag sentences with speakers. Prefer the rich paragraph-aware HTML pipeline
    // (processHTML) when the chapter HTML with sentence spans is available;
    // otherwise fall back to the flat-text tagger.
    let sentences;
    if (chapterHtml && /data-sentence=/.test(chapterHtml)) {
        const tagged = tagSentencesFromHtml(chapterHtml, rawSentences);
        const speakerByIdx = new Map(tagged.map(t => [t.index, t.speaker]));
        sentences = rawSentences.map(s => ({ ...s, speaker: speakerByIdx.get(s.index) || 'Narrator' }));
    } else {
        sentences = tagSentencesWithSpeakers(rawSentences, fullChapterText);
    }

    // Count speakers
    const speakerCounts = {};
    for (const s of sentences) {
        speakerCounts[s.speaker] = (speakerCounts[s.speaker] || 0) + 1;
    }
    console.log(`  Speakers: ${Object.entries(speakerCounts).map(([k,v]) => `${k}(${v})`).join(', ')}`);

    // Build voice map
    const voiceMap = {};
    for (const [speaker, config] of Object.entries(VOICE_ASSIGNMENTS)) {
        const voice = voices.find(v => v.id === config.voiceId);
        if (voice) {
            // Include speaker number for multi-speaker voices
            voiceMap[speaker] = {
                ...voice,
                speakerNum: config.speaker !== undefined ? config.speaker : null
            };
        }
    }

    // Default voice for narrator/unknown
    const defaultVoice = voices.find(v => v.id === NARRATOR_VOICE) || voices[0];

    // Temp directory for caching
    const tempDir = path.join(require('os').homedir(), 'trash', 'conversionFiles');
    const cacheDir = path.join(tempDir, `${bookId}_ch${chapterIndex}_multivoice`);
    if (!fs.existsSync(cacheDir)) {
        fs.mkdirSync(cacheDir, { recursive: true });
    }

    const results = new Array(sentences.length);
    let cached = 0;

    async function processSentence(i) {
        const sentence = sentences[i];
        const text = sentence.textForSpeech || sentence.text;
        const speaker = sentence.speaker || 'Narrator';
        const voice = voiceMap[speaker] || defaultVoice;

        // Cache key includes voice ID for multi-voice
        const cacheFile = path.join(cacheDir, `s${i}_${voice.id}.pcm`);

        if (!text || text.trim().length < 2) {
            const silenceDuration = 0.1;
            const silenceSize = Math.floor(SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8) * silenceDuration);
            return {
                index: i,
                pcmData: Buffer.alloc(silenceSize, 0),
                duration: silenceDuration,
                timestamp: {
                    index: sentence.index,
                    duration: silenceDuration,
                    text: '',
                    speaker,
                    voiceId: voice.id
                }
            };
        }

        // Check cache
        if (fs.existsSync(cacheFile)) {
            const pcmData = fs.readFileSync(cacheFile);
            const duration = calculateDuration(pcmData.length);
            cached++;
            return {
                index: i,
                pcmData,
                duration,
                timestamp: {
                    index: sentence.index,
                    duration,
                    text: text.substring(0, 100),
                    speaker,
                    voiceId: voice.id
                },
                fromCache: true
            };
        }

        try {
            const pcmData = await generateTTS(text, voice.path, 1.0, voice.speakerNum);
            const duration = calculateDuration(pcmData.length);

            // Save to cache
            fs.writeFileSync(cacheFile, pcmData);

            return {
                index: i,
                pcmData,
                duration,
                timestamp: {
                    index: sentence.index,
                    duration,
                    text: text.substring(0, 100),
                    speaker,
                    voiceId: voice.id
                }
            };
        } catch (err) {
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
                    speaker,
                    voiceId: voice.id,
                    error: true
                }
            };
        }
    }

    // Process in parallel batches
    for (let batchStart = 0; batchStart < sentences.length; batchStart += PARALLEL_LIMIT) {
        const batchEnd = Math.min(batchStart + PARALLEL_LIMIT, sentences.length);
        const batchIndices = [];

        for (let i = batchStart; i < batchEnd; i++) {
            batchIndices.push(i);
        }

        process.stdout.write(`\r    Generating ${batchStart + 1}-${batchEnd}/${sentences.length}...`.padEnd(60));

        const batchResults = await Promise.all(batchIndices.map(i => processSentence(i)));

        for (const result of batchResults) {
            results[result.index] = result;
        }
    }

    // Combine results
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

        if (!result.timestamp.error && result.duration > 0.2) {
            pcmChunks.push(pause);
            currentTime += pauseDuration;
        }
    }

    if (cached > 0) {
        console.log(`\n    Loaded ${cached}/${sentences.length} from cache`);
    }
    console.log('    Combining audio...');

    // Combine and create WAV
    const combinedPcm = Buffer.concat(pcmChunks);
    const wavHeader = createWavHeader(combinedPcm.length);
    const wavBuffer = Buffer.concat([wavHeader, combinedPcm]);

    const wavFile = path.join(tempDir, `chapter_${chapterIndex}_multivoice.wav`);
    fs.writeFileSync(wavFile, wavBuffer);

    // Save timestamps
    const timestampData = {
        chapterIndex,
        multivoice: true,
        totalDuration: currentTime,
        sentenceCount: sentences.length,
        speakerCounts,
        generatedAt: new Date().toISOString(),
        sentences: timestamps
    };
    fs.writeFileSync(timestampsFile, JSON.stringify(timestampData, null, 2));

    // Convert to MP3
    console.log('    Converting to MP3...');
    convertWavToMp3(wavFile, mp3File);

    // Clean up cache
    try { fs.rmSync(cacheDir, { recursive: true }); } catch {}

    const mp3Stats = fs.statSync(mp3File);
    console.log(`    Done: ${(currentTime / 60).toFixed(1)} min, ${(mp3Stats.size / 1024 / 1024).toFixed(1)} MB`);

    return {
        chapterIndex,
        mp3File,
        timestampsFile,
        totalDuration: currentTime,
        sentenceCount: sentences.length,
        speakerCounts
    };
}

async function main() {
    console.log('\n=== Generate Multi-Voice Audio for Altered Carbon ===\n');

    // Check prerequisites
    if (!isPiperAvailable()) {
        console.error('Piper TTS is not available. Install it first.');
        process.exit(1);
    }

    const voices = getAvailableVoices();
    if (voices.length === 0) {
        console.error('No Piper voices found.');
        process.exit(1);
    }

    console.log(`Found ${voices.length} voices: ${voices.map(v => v.id).join(', ')}`);

    const bookPath = path.join(LIBRARY_PATH, BOOK_ID);
    if (!fs.existsSync(bookPath)) {
        console.error(`Book not found: ${BOOK_ID}`);
        process.exit(1);
    }

    // Save voice assignments to book folder
    const voiceAssignmentsFile = path.join(bookPath, 'voice-assignments.json');
    fs.writeFileSync(voiceAssignmentsFile, JSON.stringify({
        voiceAssignments: VOICE_ASSIGNMENTS,
        narratorVoice: NARRATOR_VOICE,
        generatedAt: new Date().toISOString()
    }, null, 2));
    console.log(`Saved voice assignments to ${voiceAssignmentsFile}`);

    // Get chapters
    const chaptersFile = path.join(bookPath, 'chapters.json');
    if (!fs.existsSync(chaptersFile)) {
        console.error('chapters.json not found');
        process.exit(1);
    }

    const chapters = JSON.parse(fs.readFileSync(chaptersFile, 'utf-8'));
    console.log(`\nProcessing ${chapters.length} chapters...\n`);

    const results = [];

    for (let i = 0; i < chapters.length; i++) {
        console.log(`\n--- Chapter ${i}: ${chapters[i].title || 'Untitled'} ---`);
        try {
            const result = await generateMultivoiceChapter(BOOK_ID, i, voices);
            results.push(result);
        } catch (err) {
            console.error(`  Error: ${err.message}`);
            results.push({ chapterIndex: i, error: err.message });
        }
    }

    // Update book metadata
    const metadataFile = path.join(LIBRARY_PATH, 'metadata.json');
    if (fs.existsSync(metadataFile)) {
        const metadata = JSON.parse(fs.readFileSync(metadataFile, 'utf-8'));
        const book = metadata.books.find(b => b.id === BOOK_ID);
        if (book) {
            book.hasMultivoiceAudio = true;
            book.multivoiceChapters = results.filter(r => !r.skipped && !r.error).map(r => r.chapterIndex);
            book.multivoiceGeneratedAt = new Date().toISOString();
            fs.writeFileSync(metadataFile, JSON.stringify(metadata, null, 2));
            console.log(`\nUpdated metadata: hasMultivoiceAudio=true`);
        }
    }

    // Summary
    const generated = results.filter(r => !r.skipped && !r.error).length;
    const skipped = results.filter(r => r.skipped).length;
    const errors = results.filter(r => r.error).length;

    console.log('\n=== Summary ===');
    console.log(`Generated: ${generated}`);
    console.log(`Skipped: ${skipped}`);
    console.log(`Errors: ${errors}`);
    console.log('\n=== Done ===\n');
}

main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});
