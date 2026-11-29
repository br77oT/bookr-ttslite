#!/usr/bin/env node

/**
 * Import Books
 *
 * Converts and imports all books from the examples directory into the library.
 * Uses the unified converter with sentence processing.
 *
 * Usage:
 *   ./import-books.js                  # Import without audio
 *   ./import-books.js --with-audio     # Import and generate MP3 audio
 */

const fs = require('fs');
const path = require('path');
const sanitize = require('sanitize-filename');
const { stripLibraryTags } = require('./utils/clean-filename');
const { topLevelToc } = require('./utils/toc-summary');
const { convert } = require('./utils/convert');

// Audio generator (lazy loaded)
let audioGenerator = null;
function getAudioGenerator() {
    if (!audioGenerator) {
        try {
            audioGenerator = require('./utils/audio/generateChapterAudio');
        } catch (err) {
            console.error('Audio generator not available:', err.message);
        }
    }
    return audioGenerator;
}

const EXAMPLES_PATH = path.join(__dirname, '..', 'examples');
const LIBRARY_PATH = path.join(__dirname, 'library');
const METADATA_FILE = path.join(LIBRARY_PATH, 'metadata.json');

// Supported file types
const SUPPORTED_EXTENSIONS = ['.txt', '.pdf', '.epub', '.mobi', '.azw3', '.rtf', '.html', '.htm'];

// Ensure library exists
if (!fs.existsSync(LIBRARY_PATH)) {
    fs.mkdirSync(LIBRARY_PATH, { recursive: true });
}

function getMetadata() {
    if (!fs.existsSync(METADATA_FILE)) {
        return { books: [] };
    }
    try {
        return JSON.parse(fs.readFileSync(METADATA_FILE, 'utf-8'));
    } catch {
        return { books: [] };
    }
}

function saveMetadata(metadata) {
    fs.writeFileSync(METADATA_FILE, JSON.stringify(metadata, null, 2));
}

function generateBookDir(filename) {
    const baseName = sanitize(stripLibraryTags(path.basename(filename, path.extname(filename))));
    const timestamp = Date.now();
    return `${baseName}_${timestamp}`;
}

// Find existing book by original filename
function findExistingBook(filename) {
    const metadata = getMetadata();
    return metadata.books.find(b => b.originalFilename === filename);
}

async function importBook(filePath, options = {}) {
    const { generateAudio = false, voiceId = null, keepWavFiles = false, keepSentenceCache = false, forceNew = false } = options;
    const filename = path.basename(filePath);
    const ext = path.extname(filename).toLowerCase();

    // Check for existing book (unless forceNew is set)
    const existingBook = !forceNew ? findExistingBook(filename) : null;

    if (existingBook) {
        console.log(`\nFound existing book: ${existingBook.title} (${existingBook.id})`);

        // If audio generation requested, continue from where we left off
        if (generateAudio && existingBook.chapterCount > 0) {
            const gen = getAudioGenerator();
            if (gen && gen.isPiperAvailable()) {
                const bookDir = existingBook.id;
                console.log(`    Continuing audio generation...`);
                const chapterResults = [];
                const audioOptions = { keepWavFiles, keepSentenceCache };

                for (let i = 0; i < existingBook.chapterCount; i++) {
                    try {
                        process.stdout.write(`\r    WAV: Chapter ${i + 1}/${existingBook.chapterCount}...`);
                        const result = await gen.generateChapterAudio(bookDir, i, voiceId, null, audioOptions);
                        chapterResults.push(result);
                    } catch (err) {
                        console.error(`\n    Audio error chapter ${i}: ${err.message}`);
                    }
                }

                if (chapterResults.length > 0) {
                    const newChapters = chapterResults.filter(r => !r.skipped);
                    if (newChapters.length > 0) {
                        console.log(`\n    Converting ${newChapters.length} new chapters to MP3...`);
                        gen.convertAllWavsToMp3(newChapters, { keepWavFiles });
                    } else {
                        console.log(`\n    All chapters already generated`);
                    }

                    const audioChapters = chapterResults.map(r => r.chapterIndex);
                    existingBook.hasAudio = true;
                    existingBook.audioChapters = audioChapters;
                    gen.updateBookMetadata(bookDir, audioChapters);
                    console.log(`    ✓ Audio: ${audioChapters.length}/${existingBook.chapterCount} chapters`);
                }
            }
        }

        return existingBook;
    }

    console.log(`\nImporting: ${filename}`);

    const bookDir = generateBookDir(filename);
    const bookPath = path.join(LIBRARY_PATH, bookDir);
    fs.mkdirSync(bookPath, { recursive: true });

    // Copy original file
    fs.copyFileSync(filePath, path.join(bookPath, filename));

    try {
        // Convert using unified converter with sentence processing
        const result = await convert(filePath, bookPath, {
            markAttributions: true
        });

        const book = {
            id: bookDir,
            title: stripLibraryTags(result.title || path.basename(filename, ext)),
            author: result.author || '',
            type: ext.substring(1),
            originalFilename: filename,
            dateAdded: new Date().toISOString(),
            lastOpened: new Date().toISOString(),
            tocAvailable: result.toc && result.toc.length > 0,
            // First few top-level TOC entries, for a quick sense of what
            // the book covers without reading toc.json
            tocTop: topLevelToc(result.toc),
            pageCount: result.pageCount || 0,
            sentenceCount: result.sentenceCount || 0,
            chapterCount: result.chapters?.length || 0
        };

        console.log(`  ✓ Imported: ${book.title}`);
        console.log(`    Sentences: ${book.sentenceCount}`);
        console.log(`    Chapters: ${book.chapterCount}`);
        if (book.tocAvailable) {
            console.log(`    TOC entries: ${result.toc.length}`);
        }

        // Generate audio if requested
        if (generateAudio && book.chapterCount > 0) {
            const gen = getAudioGenerator();
            if (gen && gen.isPiperAvailable()) {
                console.log(`    Generating audio (WAV)...`);
                const chapterResults = [];
                const audioOptions = { keepWavFiles, keepSentenceCache };

                // Generate all WAVs first
                for (let i = 0; i < book.chapterCount; i++) {
                    try {
                        process.stdout.write(`\r    WAV: Chapter ${i + 1}/${book.chapterCount}...`);
                        const result = await gen.generateChapterAudio(bookDir, i, voiceId, null, audioOptions);
                        chapterResults.push(result);
                    } catch (err) {
                        console.error(`\n    Audio error chapter ${i}: ${err.message}`);
                    }
                }

                // Batch convert all WAVs to MP3
                if (chapterResults.length > 0) {
                    console.log(`\n    Converting to MP3...`);
                    gen.convertAllWavsToMp3(chapterResults, { keepWavFiles });

                    const audioChapters = chapterResults.map(r => r.chapterIndex);
                    book.hasAudio = true;
                    book.audioChapters = audioChapters;
                    gen.updateBookMetadata(bookDir, audioChapters);
                    console.log(`    ✓ Audio: ${audioChapters.length}/${book.chapterCount} chapters`);
                }
            } else {
                console.log(`    ⚠ Piper TTS not available, skipping audio`);
            }
        }

        return book;

    } catch (err) {
        console.error(`  ✗ Error: ${err.message}`);
        // Clean up on failure
        try {
            fs.rmSync(bookPath, { recursive: true });
        } catch {}
        return null;
    }
}

async function importAll(options = {}) {
    const { generateAudio = false, voiceId = null } = options;

    console.log('='.repeat(50));
    console.log('Import Books - Convert & Process');
    console.log('='.repeat(50));
    console.log(`\nExamples: ${EXAMPLES_PATH}`);
    console.log(`Library:  ${LIBRARY_PATH}`);
    console.log(`Audio:    ${generateAudio ? 'Yes (MP3 generation enabled)' : 'No'}`);

    if (!fs.existsSync(EXAMPLES_PATH)) {
        console.error('\nError: Examples directory not found!');
        console.log(`Expected: ${EXAMPLES_PATH}`);
        console.log('\nCreate the directory and add some books (txt, pdf, epub, rtf, html).');
        process.exit(1);
    }

    const files = fs.readdirSync(EXAMPLES_PATH)
        .filter(f => !f.startsWith('.'))
        .filter(f => SUPPORTED_EXTENSIONS.includes(path.extname(f).toLowerCase()))
        .map(f => path.join(EXAMPLES_PATH, f))
        .filter(f => fs.statSync(f).isFile());

    if (files.length === 0) {
        console.log('\nNo supported files found in examples directory.');
        console.log(`Supported formats: ${SUPPORTED_EXTENSIONS.join(', ')}`);
        return;
    }

    console.log(`\nFound ${files.length} file(s) to import:`);
    files.forEach(f => console.log(`  - ${path.basename(f)}`));

    const metadata = getMetadata();
    let added = 0;
    let failed = 0;

    for (const filePath of files) {
        const book = await importBook(filePath, { generateAudio, voiceId });
        if (book) {
            metadata.books.push(book);
            added++;
        } else {
            failed++;
        }
    }

    saveMetadata(metadata);

    console.log('\n' + '='.repeat(50));
    console.log(`Done! Added ${added} book(s) to library.`);
    if (failed > 0) {
        console.log(`Failed: ${failed} book(s)`);
    }
    console.log('='.repeat(50));
    console.log('\nRun `node server.js` to start the server.');
}

/**
 * Import a single file (for use as a module)
 */
async function importSingleFile(filePath, options = {}) {
    const { generateAudio = false, keepWavFiles = false, keepSentenceCache = false } = options;

    if (!fs.existsSync(filePath)) {
        throw new Error(`File not found: ${filePath}`);
    }

    console.log('='.repeat(50));
    console.log('Import Book - Convert & Process');
    console.log('='.repeat(50));
    console.log(`\nFile:     ${filePath}`);
    console.log(`Library:  ${LIBRARY_PATH}`);
    console.log(`Audio:    ${generateAudio ? 'Yes (MP3 generation enabled)' : 'No'}`);
    if (keepWavFiles) console.log(`Keep WAV: Yes`);
    if (keepSentenceCache) console.log(`Keep Cache: Yes`);

    const metadata = getMetadata();
    const book = await importBook(filePath, options);

    if (book) {
        metadata.books.push(book);
        saveMetadata(metadata);
        console.log('\n' + '='.repeat(50));
        console.log('Done!');
        console.log('='.repeat(50));
        return book;
    } else {
        throw new Error('Import failed');
    }
}

// Export for use as module
module.exports = { importBook, importAll, importSingleFile };

// CLI entry point - only run when executed directly
if (require.main === module) {
    const args = process.argv.slice(2);

    if (args.includes('--help') || args.includes('-h')) {
        console.log(`
Import Books - Convert & Process

Usage: ./import-books.js [options]

Options:
  --with-audio        Generate MP3 audio for all chapters (requires Piper TTS)
  --voice <id>        Voice ID to use for audio (e.g., en_US-joe-medium)
  -h, --help          Show this help

Imports all books from the examples directory, converts them to HTML,
processes sentences for TTS (with attribution marking), and adds them
to the library.

Supported formats: ${SUPPORTED_EXTENSIONS.join(', ')}

Examples:
  ./import-books.js                              # Import without audio
  ./import-books.js --with-audio                 # Import with audio
  ./import-books.js --with-audio --voice en_US-joe-medium
`);
        process.exit(0);
    }

    const generateAudio = args.includes('--with-audio');
    const voiceIndex = args.indexOf('--voice');
    const voiceId = voiceIndex !== -1 ? args[voiceIndex + 1] : null;

    importAll({ generateAudio, voiceId }).catch(err => {
        console.error('\nImport failed:', err);
        process.exit(1);
    });
}
