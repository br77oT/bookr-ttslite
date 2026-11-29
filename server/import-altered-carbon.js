#!/usr/bin/env node

/**
 * Import Altered Carbon with Audio
 */

const path = require('path');
const { importSingleFile } = require('./import-books');

const bookPath = path.join(__dirname, '..', 'examples', '[Altered Carbon 1 ] Morgan, Richard K - Altered Carbon (2008, Victor Gollancz Limited) - libgen.li.epub');

// Options - edit these as needed
const options = {
    generateAudio: true,
    keepWavFiles: true,
    keepSentenceCache: true
};

importSingleFile(bookPath, options).catch(err => {
    console.error('Import failed:', err.message);
    process.exit(1);
});
