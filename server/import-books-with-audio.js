#!/usr/bin/env node

/**
 * Import Books WITH Audio
 *
 * Same as import-books.js but generates MP3 audio for all chapters.
 * Requires Piper TTS to be installed.
 */

// Just run import-books with --with-audio flag
process.argv.push('--with-audio');
require('./import-books.js');
