#!/usr/bin/env node
// Re-do the page backgrounds of an already-imported pdf2htmlEX book, per page.
//
// Older imports rasterised *every* page: each page's background was replaced by
// a full pdftoppm render of the page, which bakes the text into the raster, so
// the reader hid the HTML text layer for the whole book (pageImageMode). The
// pages then only look as sharp as that raster and go soft when zoomed.
//
// This script undoes that. It re-runs pdf2htmlEX to regenerate the original
// backgrounds (text-free, figures possibly blank), works out which pages really
// did lose a figure, re-renders only those at high DPI, and marks just those
// pages `page-image` in the chapter HTML. Every other page goes back to crisp
// vector text.
//
//   node scripts/rebuild-pdf-backgrounds.js <bookId | --all> [--dry-run]
//
// --all processes every pdf2htmlex book that still has its source PDF on disk.
// --dry-run reports what each book would change without writing anything.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const {
    buildPageToBgMap, findBlankedFigurePages, rasterizePages, markPageImagePages, BG_DPI
} = require('../utils/converters/rasterize-bg');
const { findPdf2htmlEX } = require('../utils/converters/pdf2htmlex');

const LIBRARY = path.join(__dirname, '..', 'library');
const META = path.join(LIBRARY, 'metadata.json');

function findSourcePdf(bookDir) {
    const pdfs = fs.readdirSync(bookDir).filter(f => f.toLowerCase().endsWith('.pdf'));
    return pdfs.length ? path.join(bookDir, pdfs[0]) : null;
}

// Re-run pdf2htmlEX into a scratch dir purely to get its own page backgrounds
// back, then copy them over the book's (which a previous run overwrote with
// full-page pdftoppm renders). Pages are matched by page number, not by file
// name, so a differently-named background still lands in the right place.
async function restoreOriginalBackgrounds(bin, pdf, pagesDir) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bgrestore-'));
    try {
        await execFileAsync(bin, [
            '--split-pages', '1', '--dest-dir', tmp,
            '--embed-css', '1', '--embed-font', '1', '--embed-image', '0',
            '--page-filename', 'page-%d.html', pdf
        ], { timeout: 900000, maxBuffer: 32 * 1024 * 1024 }).catch(() => {
            // pdf2htmlEX writes progress to stderr and can exit non-zero while
            // still having produced everything; judge it by its output instead.
        });
        const fresh = buildPageToBgMap(tmp);
        const target = buildPageToBgMap(pagesDir);
        let copied = 0;
        for (const [page, srcName] of fresh) {
            const dstName = target.get(page);
            const src = path.join(tmp, srcName);
            if (!dstName || !fs.existsSync(src)) continue;
            fs.copyFileSync(src, path.join(pagesDir, dstName));
            copied++;
        }
        return copied;
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

async function rebuildOne(book, bin, dryRun) {
    const bookDir = path.join(LIBRARY, book.id);
    const pagesDir = path.join(bookDir, 'pages');
    if (!fs.existsSync(pagesDir)) return console.log(`SKIP ${book.id}: no pages/ dir`), null;
    const pdf = findSourcePdf(bookDir);
    if (!pdf) return console.log(`SKIP ${book.id}: no source PDF in book dir`), null;

    let chapters;
    try {
        chapters = JSON.parse(fs.readFileSync(path.join(bookDir, 'chapters.json'), 'utf-8'));
    } catch {
        return console.log(`SKIP ${book.id}: unreadable chapters.json`), null;
    }

    console.log(`\n${book.id}`);
    if (dryRun) {
        // Nothing is written, so the backgrounds on disk are whatever the last
        // run left — restore into a scratch copy is the only honest dry run,
        // and that is most of the work. Report the plan instead.
        console.log(`  would re-run pdf2htmlEX, re-detect blanked figures, ` +
            `re-render those at ${BG_DPI} DPI (currently pageImageMode=${!!book.pageImageMode})`);
        return null;
    }

    process.stdout.write('  restoring pdf2htmlEX backgrounds … ');
    const restored = await restoreOriginalBackgrounds(bin, pdf, pagesDir);
    console.log(`${restored} pages`);
    if (restored === 0) {
        console.log('  nothing restored — leaving this book alone');
        return null;
    }

    const pageToBg = buildPageToBgMap(pagesDir);
    const blanked = findBlankedFigurePages(pdf, pagesDir, pageToBg);
    console.log(`  ${blanked.length} of ${pageToBg.size} pages lost a figure` +
        (blanked.length ? `: ${blanked.slice(0, 20).join(', ')}${blanked.length > 20 ? ' …' : ''}` : ''));

    const pages = rasterizePages(pdf, pagesDir, blanked, pageToBg);
    if (pages.length) {
        markPageImagePages(path.join(bookDir, 'chapters'), chapters, pages);
        if (chapters.length) {
            fs.copyFileSync(
                path.join(bookDir, 'chapters', chapters[0].file),
                path.join(bookDir, 'content.html')
            );
        }
    }
    console.log(`  re-rendered ${pages.length} pages at ${BG_DPI} DPI`);
    return { pages, total: pageToBg.size };
}

async function main() {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const arg = args.find(a => !a.startsWith('--'));
    if (!arg) {
        console.error('Usage: node scripts/rebuild-pdf-backgrounds.js <bookId | --all> [--dry-run]');
        process.exit(1);
    }
    const bin = await findPdf2htmlEX();
    if (!bin) {
        console.error('pdf2htmlEX is not installed — run ./install-pdf2htmlex.sh');
        process.exit(1);
    }
    const meta = JSON.parse(fs.readFileSync(META, 'utf-8'));
    const targets = arg === '--all'
        ? meta.books.filter(b => (b.converter || '').toLowerCase() === 'pdf2htmlex')
        : meta.books.filter(b => b.id === arg);

    if (targets.length === 0) {
        console.error(`No matching book(s) for "${arg}"`);
        process.exit(1);
    }

    let changed = false;
    for (const book of targets) {
        const res = await rebuildOne(book, bin, dryRun);
        if (!res) continue;
        book.pageImagePages = res.pages;
        book.pageImageMode = res.total > 0 && res.pages.length === res.total;
        book.fixedLayout = true;
        changed = true;
    }
    if (changed) {
        fs.writeFileSync(META, JSON.stringify(meta, null, 2));
        console.log('\nUpdated library/metadata.json.');
    } else {
        console.log('\nNo records changed.');
    }
}

main().catch(e => { console.error(e); process.exit(1); });
