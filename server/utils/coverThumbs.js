/**
 * Pre-resampled cover sizes beside each library cover.jpg:
 *   cover-120.jpg  — list rows (the browse page / Files flyout draws 30x42)
 *   cover-360.jpg  — grid tiles, shelf fronts, collection rows (1x screens)
 *   cover-720.jpg  — the same tiles on 2x screens / wide grids, the preview card
 *
 * The browser scaling a 1500px cover down to a 200px tile leaves moiré and
 * ringing, and scaling a 360px thumb *up* to a 250px tile on a 2x display is
 * soft and blocky — the "crunchy" look. A Lanczos resample at import time at
 * the sizes the UI actually draws, picked with srcset, avoids both.
 *
 * Never upscales: a cover narrower than the target is copied at its own size
 * (ImageMagick's `>` flag), so the srcset entry still exists and the browser
 * never falls through to the full-size original.
 *
 * Idempotent — a thumb newer than its cover is left alone.
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const SIZES = [120, 360, 720];

// Any other width is made on request (server.js serves cover-<w>.jpg beside a
// library cover and ?w=<w> on a scanned browse cover). The browse page asks
// for the width a tile really renders at, times devicePixelRatio, so the
// browser draws the thumb ~1:1 instead of squeezing a 360px one into a 150px
// tile. Widths are rounded up to a 30px step so the variant count stays small.
const STEP = 30;
const MAX_WIDTH = 720;

function canonicalWidth(w) {
    const n = parseInt(w, 10);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.min(MAX_WIDTH, Math.max(STEP, Math.ceil(n / STEP) * STEP));
}

function thumbPath(bookDir, size) {
    return path.join(bookDir, `cover-${size}.jpg`);
}

function upToDate(src, out) {
    try {
        return fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs;
    } catch {
        return false;
    }
}

function resize(src, out, size) {
    return new Promise((resolve, reject) => {
        execFile('convert', [
            src, '-strip', '-filter', 'Lanczos', '-resize', `${size}x>`, '-quality', '88', out
        ], { timeout: 60000 }, (err) => err ? reject(err) : resolve());
    });
}

// On-demand variants: at most a few ImageMagick processes at once (a search
// result page can ask for 40 tiles in one go), one job per output path so
// two requests racing for the same file share one resample, and a temp name
// + rename so a half-written file is never served. Returns the variant path,
// or the source when the resample fails (no ImageMagick) so covers never
// disappear.
const MAX_PARALLEL = 4;
let running = 0;
const waiting = [];
const inflight = new Map();

function limited(fn) {
    return new Promise((resolve, reject) => {
        const run = () => {
            running++;
            fn().then(resolve, reject).finally(() => {
                running--;
                const next = waiting.shift();
                if (next) next();
            });
        };
        if (running < MAX_PARALLEL) run(); else waiting.push(run);
    });
}

function ensureVariant(src, out, size) {
    if (fs.existsSync(out)) return Promise.resolve(out);
    if (inflight.has(out)) return inflight.get(out);
    const tmp = `${out}.${process.pid}.${Date.now()}.tmp`;
    const job = limited(() => resize(src, tmp, size))
        .then(() => { fs.renameSync(tmp, out); return out; })
        .catch(() => { try { fs.unlinkSync(tmp); } catch {} return src; })
        .finally(() => inflight.delete(out));
    inflight.set(out, job);
    return job;
}

/**
 * Generate any missing/stale thumbs for one book directory.
 * @returns {Promise<{made:number, skipped:number, failed:number}>}
 */
async function ensureCoverThumbs(bookDir) {
    const src = path.join(bookDir, 'cover.jpg');
    const stats = { made: 0, skipped: 0, failed: 0 };
    if (!fs.existsSync(src)) return stats;
    for (const size of SIZES) {
        const out = thumbPath(bookDir, size);
        if (upToDate(src, out)) { stats.skipped++; continue; }
        try {
            await resize(src, out, size);
            stats.made++;
        } catch (err) {
            stats.failed++;
            console.warn(`cover thumb failed (${size}px) for ${path.basename(bookDir)}: ${err.message}`);
        }
    }
    return stats;
}

/**
 * Walk the whole library, one book at a time so a first run over a big shelf
 * never competes with page loads. Safe to call at every startup.
 */
async function sweepLibrary(libraryPath) {
    const totals = { made: 0, skipped: 0, failed: 0 };
    let dirs = [];
    try {
        dirs = fs.readdirSync(libraryPath, { withFileTypes: true }).filter(d => d.isDirectory());
    } catch {
        return totals;
    }
    for (const d of dirs) {
        const s = await ensureCoverThumbs(path.join(libraryPath, d.name));
        totals.made += s.made; totals.skipped += s.skipped; totals.failed += s.failed;
    }
    if (totals.made || totals.failed) {
        console.log(`Cover thumbs: ${totals.made} generated, ${totals.skipped} up to date, ${totals.failed} failed`);
    }
    return totals;
}

module.exports = { SIZES, STEP, MAX_WIDTH, canonicalWidth, ensureVariant, ensureCoverThumbs, sweepLibrary, thumbPath, resize };
