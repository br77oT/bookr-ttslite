#!/usr/bin/env node
// Fetch a cover image for every book in the Dropbox book folders into
// cache/dropbox-covers/, mirroring the Dropbox path (lowercased, since
// Dropbox paths are case-insensitive and casing varies between entries).
//
//   node scripts/fetch-dropbox-covers.js [folders...] [--limit N] [--dry-run]
//
// Default folders: /Books /Books2 /Books3 /BookUploads
//
// Three sources, cheapest first:
//   1. A sibling cover.jpg already on Dropbox (Calibre libraries: Books2/3)
//      -> downloaded as-is; the book file itself is never downloaded.
//   2. epub/mobi/azw3 with no sibling cover -> download book, ebook-meta --get-cover.
//   3. pdf -> download book, pdftoppm first page.
// Idempotent: a book whose destination cover already exists is skipped, so
// re-running only fetches what's missing. Failures go to failures.log in the
// output dir, one path per line.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const dbx = require('../utils/dropbox');

const OUT_DIR = path.join(__dirname, '..', 'cache', 'dropbox-covers');
const FAIL_LOG = path.join(OUT_DIR, 'failures.log');
const BOOK_EXT = /\.(epub|pdf|mobi|azw3)$/i;
const CONCURRENCY = 2;

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const limitIx = args.indexOf('--limit');
const limit = limitIx >= 0 ? parseInt(args[limitIx + 1], 10) : Infinity;
const folders = args.filter((a, i) => !a.startsWith('--') && i !== limitIx + 1);
if (folders.length === 0) folders.push('/Books', '/Books2', '/Books3', '/BookUploads');

function destFor(pathLower) {
    return path.join(OUT_DIR, pathLower.replace(/^\//, ''));
}

function haveCover(dest) {
    try { return fs.statSync(dest).size > 0; } catch { return false; }
}

async function downloadWithRetry(dbxPath, destPath, tries = 4) {
    for (let i = 1; ; i++) {
        try { return await dbx.download(dbxPath, destPath); }
        catch (err) {
            if (i >= tries) throw err;
            // too_many_requests / transient network: back off and retry
            await new Promise(r => setTimeout(r, 2000 * i * i));
        }
    }
}

function extractCover(bookFile, dest) {
    const ext = path.extname(bookFile).toLowerCase();
    if (ext === '.pdf') {
        const prefix = bookFile + '-pg';
        execFileSync('pdftoppm', ['-jpeg', '-f', '1', '-l', '1', '-scale-to', '1024', bookFile, prefix],
            { stdio: 'pipe' });
        const page = [prefix + '-1.jpg', prefix + '-01.jpg', prefix + '-001.jpg'].find(fs.existsSync);
        if (!page) throw new Error('pdftoppm produced no page image');
        fs.copyFileSync(page, dest);   // rename would be EXDEV across tmpfs -> Dropbox
        fs.unlinkSync(page);
    } else {
        execFileSync('ebook-meta', [bookFile, '--get-cover', dest], { stdio: 'pipe' });
        if (!haveCover(dest)) throw new Error('no embedded cover');
    }
}

async function runPool(jobs, worker) {
    let next = 0, done = 0, ok = 0, failed = 0;
    async function lane() {
        while (next < jobs.length) {
            const job = jobs[next++];
            try { await worker(job); ok++; }
            catch (err) {
                failed++;
                fs.appendFileSync(FAIL_LOG, `${job.pathDisplay}\t${err.message}\n`);
            }
            if (++done % 50 === 0) console.log(`  ${done}/${jobs.length} (${failed} failed)`);
        }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, lane));
    return { ok, failed };
}

(async () => {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbx-covers-'));

    const coverJobs = [];    // existing cover.jpg files to download as-is
    const extractJobs = [];  // book files to download + extract
    let alreadyHave = 0;

    for (const folder of folders) {
        console.log(`Listing ${folder}...`);
        let entries;
        try { entries = await dbx.listFolderRecursive(folder); }
        catch (err) { console.error(`  ERROR listing ${folder}: ${err.message}`); continue; }

        const files = new Map(); // path_lower -> entry, dedupes case-variant listings
        for (const e of entries) if (e['.tag'] === 'file') files.set(e.path_lower, e);

        const dirsWithCover = new Set();
        for (const pl of files.keys())
            if (path.basename(pl) === 'cover.jpg') dirsWithCover.add(path.dirname(pl));

        for (const [pl, e] of files) {
            const isCover = path.basename(pl) === 'cover.jpg';
            const isBook = BOOK_EXT.test(pl);
            if (!isCover && !isBook) continue;
            if (isBook && dirsWithCover.has(path.dirname(pl))) continue; // sibling cover wins
            const dest = isCover ? destFor(pl) : destFor(pl) + '.jpg';
            if (haveCover(dest)) { alreadyHave++; continue; }
            (isCover ? coverJobs : extractJobs).push({ pathLower: pl, pathDisplay: e.path_display, dest });
        }
    }

    coverJobs.splice(limit);
    extractJobs.splice(Math.max(0, limit - coverJobs.length));
    console.log(`\n${coverJobs.length} covers to download, ${extractJobs.length} books to download+extract, ${alreadyHave} already done\n`);
    if (dryRun) return;

    console.log('Downloading existing covers...');
    const a = await runPool(coverJobs, async (job) => {
        fs.mkdirSync(path.dirname(job.dest), { recursive: true });
        await downloadWithRetry(job.pathLower, job.dest);
    });

    console.log('Downloading books and extracting covers...');
    const b = await runPool(extractJobs, async (job) => {
        const tmpBook = path.join(tmpDir, Math.random().toString(36).slice(2) + path.extname(job.pathLower));
        try {
            await downloadWithRetry(job.pathLower, tmpBook);
            fs.mkdirSync(path.dirname(job.dest), { recursive: true });
            extractCover(tmpBook, job.dest);
        } finally {
            try { fs.unlinkSync(tmpBook); } catch {}
        }
    });

    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log(`\nDone. covers: ${a.ok} ok / ${a.failed} failed; extracted: ${b.ok} ok / ${b.failed} failed`);
    console.log(`Output: ${OUT_DIR}`);
    if (a.failed + b.failed) console.log(`Failures listed in ${FAIL_LOG}`);
})().catch(err => { console.error(err); process.exit(1); });
