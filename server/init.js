#!/usr/bin/env node

// Initialize library with example files

const fs = require('fs');
const path = require('path');
const sanitize = require('sanitize-filename');
const { stripLibraryTags } = require('./utils/clean-filename');
const { topLevelToc } = require('./utils/toc-summary');

const txtConverter = require('./utils/converters/txt');
const epubConverter = require('./utils/converters/epub');
const pdfConverter = require('./utils/converters/pdf');
const rtfConverter = require('./utils/converters/rtf');

const EXAMPLES_PATH = path.join(__dirname, '..', 'examples');
const LIBRARY_PATH = path.join(__dirname, 'library');
const METADATA_FILE = path.join(LIBRARY_PATH, 'metadata.json');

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

async function convertFile(filePath) {
    const filename = path.basename(filePath);
    const ext = path.extname(filename).toLowerCase();

    console.log(`Converting: ${filename}`);

    const bookDir = generateBookDir(filename);
    const bookPath = path.join(LIBRARY_PATH, bookDir);
    fs.mkdirSync(bookPath, { recursive: true });

    // Copy original file
    fs.copyFileSync(filePath, path.join(bookPath, filename));

    let result;
    const inputPath = path.join(bookPath, filename);

    try {
        switch (ext) {
            case '.txt':
                result = await txtConverter.convert(inputPath, bookPath);
                break;
            case '.epub':
                result = await epubConverter.convert(inputPath, bookPath);
                break;
            case '.pdf':
                result = await pdfConverter.convert(inputPath, bookPath);
                break;
            case '.rtf':
                result = await rtfConverter.convert(inputPath, bookPath);
                break;
            case '.html':
            case '.htm':
                const htmlContent = fs.readFileSync(inputPath, 'utf-8');
                fs.writeFileSync(path.join(bookPath, 'content.html'), htmlContent);
                fs.writeFileSync(path.join(bookPath, 'toc.json'), '[]');
                result = {
                    title: path.basename(filename, ext),
                    toc: [],
                    pageCount: 1
                };
                break;
            default:
                console.log(`  Skipping unsupported type: ${ext}`);
                fs.rmSync(bookPath, { recursive: true });
                return null;
        }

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
            pageCount: result.pageCount || 0
        };

        console.log(`  ✓ Converted: ${book.title}`);
        if (book.tocAvailable) {
            console.log(`    TOC entries: ${result.toc.length}`);
        }

        return book;

    } catch (err) {
        console.error(`  ✗ Error: ${err.message}`);
        fs.rmSync(bookPath, { recursive: true });
        return null;
    }
}

async function init() {
    console.log('TTS Lite - Initializing Library\n');
    console.log(`Examples: ${EXAMPLES_PATH}`);
    console.log(`Library:  ${LIBRARY_PATH}\n`);

    if (!fs.existsSync(EXAMPLES_PATH)) {
        console.error('Examples directory not found!');
        process.exit(1);
    }

    const files = fs.readdirSync(EXAMPLES_PATH)
        .filter(f => !f.startsWith('.'))
        .map(f => path.join(EXAMPLES_PATH, f))
        .filter(f => fs.statSync(f).isFile());

    if (files.length === 0) {
        console.log('No files found in examples directory.');
        return;
    }

    console.log(`Found ${files.length} file(s) to convert:\n`);

    const metadata = getMetadata();
    let added = 0;

    for (const filePath of files) {
        const book = await convertFile(filePath);
        if (book) {
            metadata.books.push(book);
            added++;
        }
    }

    saveMetadata(metadata);

    console.log(`\n✓ Done! Added ${added} book(s) to library.`);
    console.log('\nRun `npm start` to start the server.');
}

init().catch(err => {
    console.error('Init failed:', err);
    process.exit(1);
});
