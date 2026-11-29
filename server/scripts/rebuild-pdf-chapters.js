#!/usr/bin/env node
// Rebuild the chapter HTML + sentence files of an already-imported pdf2htmlEX
// book from its raw pages/ output.
//
// The import keeps pdf2htmlEX's per-page HTML in pages/, so when the text
// clean-up changes (page furniture, hidden index anchors such as
// "idx_baad5ac6" that the PDF draws at zero size and transparent) the book
// can be re-sentenced without re-converting the PDF. This re-runs exactly the
// import's chapter step (buildChapters), rewrites chapters.json and
// content.html, re-applies the page-image markers from library/metadata.json
// and refreshes the book's sentence/word totals there.
//
//   node scripts/rebuild-pdf-chapters.js <bookId | --all> [--dry-run]
//
// --all processes every pdf2htmlex book in the library.
// --dry-run rebuilds into a scratch copy and reports the change in sentence
// count and in hidden-text tokens, writing nothing to the library.
//
// Sentence ids stay per-chapter (as the import numbers them), but a chapter
// whose sentence count changes shifts every id after the change, so bookmarks
// and notes in that chapter can land a sentence or two off.

const fs = require('fs');
const path = require('path');
const os = require('os');

const { buildChapters } = require('../utils/converters/pdf2htmlex');
const { markPageImagePages } = require('../utils/converters/rasterize-bg');
const { markFigures } = require('../utils/converters/pdf-figures');

const LIBRARY = path.join(__dirname, '..', 'library');
const META = path.join(LIBRARY, 'metadata.json');

function listPageFiles(pagesDir) {
    return fs.readdirSync(pagesDir)
        .filter(f => /^page-\d+\.html$/.test(f))
        .sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));
}

function countHiddenTokens(chaptersDir, chapters) {
    let n = 0;
    for (const ch of chapters) {
        const file = path.join(chaptersDir, ch.sentencesFile || `sentences_${ch.index}.json`);
        try {
            for (const s of JSON.parse(fs.readFileSync(file, 'utf-8'))) {
                n += (s.text.match(/\bidx_[0-9a-f]{6,}\b/g) || []).length;
            }
        } catch {}
    }
    return n;
}

function rebuildOne(book, dryRun) {
    const bookDir = path.join(LIBRARY, book.id);
    const pagesDir = path.join(bookDir, 'pages');
    if (!fs.existsSync(pagesDir)) return console.log(`SKIP ${book.id}: no pages/ dir`), null;
    const pageFiles = listPageFiles(pagesDir);
    if (pageFiles.length === 0) return console.log(`SKIP ${book.id}: no page files`), null;

    let before = [];
    try { before = JSON.parse(fs.readFileSync(path.join(bookDir, 'chapters.json'), 'utf-8')); } catch {}
    const beforeSentences = before.reduce((n, ch) => n + (ch.sentenceCount || 0), 0);
    const beforeHidden = countHiddenTokens(path.join(bookDir, 'chapters'), before);

    console.log(`\n${book.id}`);
    console.log(`  ${pageFiles.length} pages, ${before.length} chapters, ${beforeSentences} sentences, ` +
        `${beforeHidden} hidden index tokens spoken`);

    // A dry run builds into a scratch directory that mirrors the book layout
    // (buildChapters reads pages/ and pdf2htmlex.css relative to outputDir).
    let outputDir = bookDir;
    let scratch = null;
    if (dryRun) {
        scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'chapters-dry-'));
        fs.symlinkSync(pagesDir, path.join(scratch, 'pages'));
        for (const f of ['pdf2htmlex.css']) {
            const src = path.join(bookDir, f);
            if (fs.existsSync(src)) fs.copyFileSync(src, path.join(scratch, f));
        }
        outputDir = scratch;
    }
    const chaptersDir = path.join(outputDir, 'chapters');
    fs.mkdirSync(chaptersDir, { recursive: true });
    const libraryBasePath = `/library/${encodeURIComponent(book.id)}`;

    const { chapters, totalWordCount, totalSentenceCount } =
        buildChapters({ outputDir, pagesDir, chaptersDir, pageFiles, libraryBasePath });
    const afterHidden = countHiddenTokens(chaptersDir, chapters);
    console.log(`  => ${chapters.length} chapters, ${totalSentenceCount} sentences, ` +
        `${afterHidden} hidden index tokens spoken`);

    if (dryRun) {
        fs.rmSync(scratch, { recursive: true, force: true });
        console.log('  dry run — nothing written');
        return null;
    }

    fs.writeFileSync(path.join(bookDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    const pageImagePages = Array.isArray(book.pageImagePages) ? book.pageImagePages : [];
    if (pageImagePages.length) {
        const marked = markPageImagePages(chaptersDir, chapters, pageImagePages);
        console.log(`  re-marked ${marked} page-image pages`);
    }
    // The figures Beside shows live in the chapter files too.
    try {
        const figures = JSON.parse(fs.readFileSync(path.join(bookDir, 'figures.json'), 'utf-8'));
        console.log(`  re-placed ${markFigures(bookDir, chapters, figures, libraryBasePath)} figures`);
    } catch { /* no figures extracted for this book */ }
    fs.copyFileSync(path.join(chaptersDir, chapters[0].file), path.join(bookDir, 'content.html'));
    return { totalSentences: totalSentenceCount, totalWords: totalWordCount };
}

function main() {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const all = args.includes('--all');
    const id = args.find(a => !a.startsWith('--'));
    if (!all && !id) {
        console.error('Usage: node scripts/rebuild-pdf-chapters.js <bookId | --all> [--dry-run]');
        process.exit(1);
    }

    const meta = JSON.parse(fs.readFileSync(META, 'utf-8'));
    const books = (meta.books || []).filter(b =>
        all ? String(b.converter).toLowerCase() === 'pdf2htmlex' : b.id === id);
    if (books.length === 0) {
        console.error(all ? 'No pdf2htmlex books in library/metadata.json' : `Book not in library/metadata.json: ${id}`);
        process.exit(1);
    }

    let touched = 0;
    for (const book of books) {
        const totals = rebuildOne(book, dryRun);
        if (!totals) continue;
        book.totalSentences = totals.totalSentences;
        book.totalWords = totals.totalWords;
        touched++;
    }
    if (touched && !dryRun) {
        fs.writeFileSync(META, JSON.stringify(meta, null, 2));
        console.log(`\nUpdated library/metadata.json for ${touched} book(s)`);
    }
}

main();
