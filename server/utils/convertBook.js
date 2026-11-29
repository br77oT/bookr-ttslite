// Format dispatch for a book import: take the source file sitting in `bookPath`
// and turn it into the on-disk chapter/sentence structure the reader wants.
//
// Deliberately knows nothing about metadata.json, the library record, or the
// HTTP layer — it is the half of the old convertAndRegisterBook() that is pure
// filesystem work, split out so it can run inside a forked worker
// (utils/import-worker.js). Everything here is free to block: it owns its
// process. Do not call it on the server's event loop — go through
// utils/importQueue.js instead.

const fs = require('fs');
const path = require('path');

const txtConverter = require('./converters/txt');
const epubConverter = require('./converters/epub');
const pdfConverter = require('./converters/pdf');
const pdf2htmlexConverter = require('./converters/pdf2htmlex');
const rtfConverter = require('./converters/rtf');
const mobiConverter = require('./converters/mobi');
const mdConverter = require('./converters/md');
const htmlConverter = require('./converters/html');
const sentenceProcessor = require('./post-processing/sentenceProcessor');
const bookStructure = require('./book-structure');
const { step } = require('./progress');

// Returns the converter `result` bag ({ title, toc, pageCount, ... }) — the
// same shape the individual converters return, plus `structure` when the
// format has one. Must stay JSON-serialisable: it crosses an IPC channel on
// its way back to the server.
//
// hooks.onPartial(result): optional. A converter that reaches a readable state
// before it is fully done (chapters + manifests on disk, slow cosmetic work
// still pending) reports that early result here, so the server can register
// the book and let the reader open it while the tail end keeps running.
async function convertBook(args, hooks = {}) {
    const result = await runConverter(args, hooks);

    // Where the book's parts actually are — the contents page, each chapter's
    // page, and the first page of real content — resolved against the book's
    // own text and written to structure.json. Purely additive: a failure here
    // leaves the import exactly as it was (see utils/book-structure.js).
    step('Locating contents and chapter pages');
    const structure = await bookStructure.detectAndSave({
        bookPath: args.bookPath,
        sourcePath: args.filePath,
        ext: path.extname(args.originalName).toLowerCase(),
        result
    });
    return structure ? { ...result, structure } : result;
}

async function runConverter({ filePath, originalName, bookPath, pdfConverterChoice = 'pdf2htmlex' }, hooks = {}) {
    const ext = path.extname(originalName).toLowerCase();

    switch (ext) {
        case '.txt':
            return txtConverter.convert(filePath, bookPath);
        case '.md':
        case '.markdown':
            return mdConverter.convert(filePath, bookPath);
        case '.epub':
            return epubConverter.convert(filePath, bookPath);
        case '.mobi':
        case '.azw3':
            return mobiConverter.convert(filePath, bookPath);
        case '.pdf':
            if (pdfConverterChoice === 'pdf2htmlex') {
                console.log('Using pdf2htmlEX converter');
                return pdf2htmlexConverter.convert(filePath, bookPath, hooks.onPartial);
            }
            console.log('Using pdftohtml converter');
            return pdfConverter.convert(filePath, bookPath);
        case '.rtf':
            return rtfConverter.convert(filePath, bookPath);
        case '.html':
        case '.htm':
        case '.xhtml':
            // A saved web page is a whole page: <head>, scripts, navigation,
            // share bars and all. The converter keeps the article and throws
            // the furniture away — feeding the file in whole put the site's
            // chrome (and the text of every <script>) into the reader as
            // content and read it aloud.
            return htmlConverter.convert(filePath, bookPath);
        default:
            throw new Error('Unsupported file type');
    }
}

module.exports = { convertBook };
