const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const epubConverter = require('./epub');

const execFileAsync = promisify(execFile);

// Convert a MOBI/AZW3 file to EPUB using Calibre's ebook-convert, writing the
// EPUB into outputDir alongside the original. Metadata (title, author, ISBN)
// carries over from the MOBI's EXTH headers, so the downstream EPUB converter
// picks it up as usual.
async function toEpub(inputPath, outputDir) {
    const base = path.basename(inputPath, path.extname(inputPath));
    const epubPath = path.join(outputDir, `${base}.epub`);

    try {
        await execFileAsync('ebook-convert', [inputPath, epubPath], {
            timeout: 5 * 60 * 1000,
            maxBuffer: 10 * 1024 * 1024
        });
    } catch (err) {
        if (err.code === 'ENOENT') {
            throw new Error('ebook-convert not found — install Calibre to import MOBI/AZW3 files');
        }
        throw new Error(`ebook-convert failed: ${err.message}`);
    }

    if (!fs.existsSync(epubPath)) {
        throw new Error('ebook-convert did not produce an EPUB file');
    }

    return epubPath;
}

async function convert(inputPath, outputDir) {
    const epubPath = await toEpub(inputPath, outputDir);
    return epubConverter.convert(epubPath, outputDir);
}

module.exports = { convert, toEpub };
