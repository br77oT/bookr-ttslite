// Re-render pdf2htmlEX page backgrounds from the source PDF — but only the
// pages that actually need it.
//
// pdf2htmlEX splits each page into an HTML text layer plus a background raster
// (bgXX.png) that holds the page's non-text graphics. Its bundled renderer
// (a 2021 build) blanks out certain embedded images — JPEG2000 and JBIG2
// screenshots, diagrams — leaving empty boxes where figures should be.
// poppler's pdftoppm renders those same pages correctly.
//
// Re-rendering costs the page its text: a pdftoppm render bakes the type into
// the raster, so the reader has to hide the (crisp, vector) HTML text to stop
// it ghosting, and the page is then only as sharp as the raster's DPI. Doing
// that to a whole book to fix a handful of figures is why PDF imports read
// blurry when zoomed. So: find the pages whose background lost a figure, and
// re-render only those — at a high DPI, since there are few of them. Every
// other page keeps pdf2htmlEX's own background and its vector text.
//
// A re-rendered page is marked `page-image` on its .page-container; see the
// `.page-container.page-image` rules in public/css/styles.css.

const fs = require('fs');
const path = require('path');
const { execSync, execFileSync } = require('child_process');

// The re-rendered pages carry the page's text as pixels, so they have to hold
// up under "Fit width" on a HiDPI screen — 144 DPI (pdf2htmlEX's own default)
// upscales ~1.6× there and reads soft. Only a minority of pages get this.
const BG_DPI = 300;

// An embedded image has to cover this much of the page before a blank
// background counts as evidence that pdf2htmlEX dropped it. Below it the
// figure is a logo or a rule, and a rasterised page costs more than it fixes.
const MIN_IMAGE_AREA = 0.02;

// pdf2htmlEX drew *something* if its background's ink covers at least this
// fraction of the area the embedded images should occupy. Well under 1 because
// a correctly drawn figure is usually mostly light (screenshots, charts).
const INK_SHORTFALL = 0.35;

// Anything darker than this (0 = black, 1 = white) counts as ink.
const INK_THRESHOLD = '92%';

// pdf2htmlEX's own background is kept here before a page is re-rendered over
// it, so a page can be put back to vector text without re-running pdf2htmlEX.
const ORIG_SUBDIR = '.orig';

function origPath(pagesDir, bgName) {
    return path.join(pagesDir, ORIG_SUBDIR, bgName);
}

// Keep pdf2htmlEX's version of a background the first time it is overwritten.
// Later re-renders must not clobber the stash — the point of the stash is that
// it holds the *pdf2htmlEX* render, not the previous pdftoppm one.
function stashOriginal(pagesDir, bgName) {
    const dest = origPath(pagesDir, bgName);
    if (fs.existsSync(dest)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try { fs.copyFileSync(path.join(pagesDir, bgName), dest); } catch { /* nothing to stash */ }
}

// Map each page-N.html to the background file it references. pdf2htmlEX names
// the backgrounds arbitrarily (bg1, bg1a, bgab …); the only reliable page→file
// mapping is the <img class="bi" src="…"> inside the page's own HTML.
function buildPageToBgMap(pagesDir) {
    const map = new Map(); // pageNum -> bg filename
    for (const file of fs.readdirSync(pagesDir)) {
        const m = file.match(/^page-(\d+)\.html$/);
        if (!m) continue;
        const html = fs.readFileSync(path.join(pagesDir, file), 'utf-8');
        // The full-page background carries class "bi"; grab its src (relative
        // in the raw page files, absolute once chapters are built — handle both).
        const bg = html.match(/class="bi[^"]*"[^>]*src="([^"]+)"/i)
                || html.match(/src="([^"]+)"[^>]*class="bi[^"]*"/i);
        if (bg) map.set(parseInt(m[1], 10), path.basename(bg[1]));
    }
    return map;
}

// Page box in points, from pdfinfo. Pages of differing sizes report the first
// page's box, which is close enough for an area ratio.
function pageAreaPt(pdfPath) {
    try {
        const out = execFileSync('pdfinfo', [pdfPath], { encoding: 'utf-8', timeout: 30000 });
        const m = out.match(/Page size:\s+([\d.]+) x ([\d.]+) pts/);
        if (m) return parseFloat(m[1]) * parseFloat(m[2]);
    } catch { /* fall through */ }
    return 612 * 792;   // US Letter
}

// How much of each page is covered by embedded raster images, as a fraction of
// the page box. pdfimages -list reports each image's pixel size and the ppi it
// is drawn at, which together give its size on the page.
function embeddedImageAreaByPage(pdfPath) {
    const byPage = new Map();
    let out;
    try {
        out = execFileSync('pdfimages', ['-list', pdfPath],
            { encoding: 'utf-8', timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
    } catch {
        return byPage;      // no pdfimages → no candidates → nothing rasterised
    }
    const pageArea = pageAreaPt(pdfPath);
    for (const line of out.split('\n')) {
        const c = line.trim().split(/\s+/);
        // page num type width height color comp bpc enc interp object ID x-ppi y-ppi …
        const page = parseInt(c[0], 10);
        const w = parseFloat(c[3]), h = parseFloat(c[4]);
        const xppi = parseFloat(c[12]), yppi = parseFloat(c[13]);
        if (!page || !(w > 0) || !(h > 0) || !(xppi > 0) || !(yppi > 0)) continue;
        const areaPt = (w / xppi * 72) * (h / yppi * 72);
        byPage.set(page, (byPage.get(page) || 0) + areaPt / pageArea);
    }
    return byPage;
}

// Fraction of a background image's pixels that carry ink. Alpha is flattened
// onto white first — pdf2htmlEX backgrounds are often transparent where the
// page is blank, and a transparent pixel is not ink.
function inkFraction(imagePath) {
    try {
        const out = execFileSync('convert', [
            imagePath, '-background', 'white', '-alpha', 'remove', '-alpha', 'off',
            '-colorspace', 'Gray', '-threshold', INK_THRESHOLD,
            '-format', '%[fx:1-mean]', 'info:'
        ], { encoding: 'utf-8', timeout: 60000 });
        const v = parseFloat(out.trim());
        return Number.isFinite(v) ? v : null;
    } catch {
        return null;        // no ImageMagick → treat as "can't tell"
    }
}

// Pages whose pdf2htmlEX background is missing a figure it should have.
// Returns page numbers, ascending. An empty result means the book renders
// correctly as vector text and nothing needs rasterising.
function findBlankedFigurePages(pdfPath, pagesDir, pageToBg) {
    const areas = embeddedImageAreaByPage(pdfPath);
    const blanked = [];
    for (const [page, area] of areas) {
        if (area < MIN_IMAGE_AREA) continue;
        const bgName = pageToBg.get(page);
        if (!bgName) continue;
        const bgPath = path.join(pagesDir, bgName);
        if (!fs.existsSync(bgPath)) continue;
        const ink = inkFraction(bgPath);
        if (ink === null) continue;         // can't measure — leave the page alone
        if (ink < area * INK_SHORTFALL) blanked.push(page);
    }
    return blanked.sort((a, b) => a - b);
}

// Collapse a sorted page list into contiguous [first, last] runs, so a book
// with figures on pages 40-43 costs one pdftoppm call instead of four.
function toRuns(pages) {
    const runs = [];
    for (const p of pages) {
        const last = runs[runs.length - 1];
        if (last && p === last[1] + 1) last[1] = p;
        else runs.push([p, p]);
    }
    return runs;
}

// Re-render `pages` (page numbers) of `pdfPath` and overwrite the matching
// bgXX.png in `pagesDir`. Returns the page numbers actually replaced.
// Throws only if pdftoppm is missing; a per-page miss is logged and skipped
// (the original background is left in place).
function rasterizePages(pdfPath, pagesDir, pages, pageToBg) {
    if (!pages.length) return [];
    const tmpDir = fs.mkdtempSync(path.join(pagesDir, '.raster-'));
    try {
        // -cropbox matches the box pdf2htmlEX used (these PDFs have a MediaBox
        // wider than the CropBox, so omitting this shifts/rescales every page).
        for (const [first, last] of toRuns(pages)) {
            execSync(
                `pdftoppm -png -cropbox -r ${BG_DPI} -f ${first} -l ${last} ` +
                `"${pdfPath}" "${path.join(tmpDir, 'pg')}"`,
                { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }
            );
        }

        // pdftoppm zero-pads the page number to the page count's width; parse it
        // back out rather than assuming a fixed width.
        const rendered = new Map();
        for (const f of fs.readdirSync(tmpDir)) {
            const m = f.match(/-(\d+)\.png$/);
            if (m) rendered.set(parseInt(m[1], 10), path.join(tmpDir, f));
        }
        if (rendered.size === 0) throw new Error('pdftoppm produced no page images');

        const replaced = [];
        for (const page of pages) {
            const src = rendered.get(page);
            const bgName = pageToBg.get(page);
            if (!src || !bgName) {
                console.log(`rasterize-bg: no render for page ${page}, keeping original`);
                continue;
            }
            stashOriginal(pagesDir, bgName);
            fs.copyFileSync(src, path.join(pagesDir, bgName));
            replaced.push(page);
        }
        return replaced;
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

// Find the pages pdf2htmlEX rendered wrong and re-render just those.
// Returns { pages, total } — the page numbers now carrying a baked-in raster,
// and the book's page count.
function rasterizeBlankedFigures(pdfPath, pagesDir) {
    const pageToBg = buildPageToBgMap(pagesDir);
    if (pageToBg.size === 0) return { pages: [], total: 0 };
    const candidates = findBlankedFigurePages(pdfPath, pagesDir, pageToBg);
    const pages = rasterizePages(pdfPath, pagesDir, candidates, pageToBg);
    return { pages, total: pageToBg.size };
}

// Tag each re-rendered page's .page-container with `page-image`, so the reader
// hides that page's HTML text (the raster now carries it) while leaving every
// other page's vector text visible. Chapters are already written at this point,
// so the marker goes into the chapter files rather than the page sources.
function markPageImagePages(chaptersDir, chapters, pages) {
    const wanted = new Set(pages);
    let marked = 0;
    for (const ch of chapters) {
        const inChapter = pages.filter(p => p >= ch.startPage && p <= ch.endPage);
        if (inChapter.length === 0) continue;
        const file = path.join(chaptersDir, ch.file);
        let html;
        try { html = fs.readFileSync(file, 'utf-8'); } catch { continue; }
        html = html.replace(
            /<div class="page-container"([^>]*?\bdata-page="(\d+)")/g,
            (m, rest, num) => (wanted.has(parseInt(num, 10))
                ? `<div class="page-container page-image"${rest}`
                : m));
        fs.writeFileSync(file, html);
        marked += inChapter.length;
    }
    return marked;
}

// Re-render every page, whatever its state — the old whole-book behaviour,
// kept for the rebuild script's --all escape hatch.
function rasterizeAllPages(pdfPath, pagesDir) {
    const pageToBg = buildPageToBgMap(pagesDir);
    if (pageToBg.size === 0) return { pages: [], total: 0 };
    const all = [...pageToBg.keys()].sort((a, b) => a - b);
    return { pages: rasterizePages(pdfPath, pagesDir, all, pageToBg), total: pageToBg.size };
}


// ---- Per-page inspection and manual override -------------------------------
// The detection below is a heuristic: it can leave a page vector when a figure
// really was dropped, or rasterise a page whose figure is simply pale. The
// /pdf-pages screen shows the evidence per page and calls these to change one
// page's mind.

// Is this page currently showing a baked-in raster? The chapter HTML is the
// authority — that is what the reader reads.
function readPageModes(chaptersDir, chapters) {
    const modes = new Map();   // page -> 'raster' | 'vector'
    for (const ch of chapters) {
        let html;
        try { html = fs.readFileSync(path.join(chaptersDir, ch.file), 'utf-8'); } catch { continue; }
        const re = /<div class="page-container([^"]*)"[^>]*?\bdata-page="(\d+)"/g;
        let m;
        while ((m = re.exec(html)) !== null) {
            modes.set(parseInt(m[2], 10), /\bpage-image\b/.test(m[1]) ? 'raster' : 'vector');
        }
    }
    return modes;
}

// Everything the inspection screen needs about one book, per page: what the
// detector measured, what was decided, and whether pdf2htmlEX's own background
// is still on hand to go back to.
function pageReport(pdfPath, pagesDir, chaptersDir, chapters) {
    const pageToBg = buildPageToBgMap(pagesDir);
    const areas = embeddedImageAreaByPage(pdfPath);
    const modes = readPageModes(chaptersDir, chapters);
    const pages = [...pageToBg.keys()].sort((a, b) => a - b);
    return pages.map(page => {
        const bg = pageToBg.get(page);
        const mode = modes.get(page) || 'vector';
        const imageArea = areas.get(page) || 0;
        const hasOriginal = fs.existsSync(origPath(pagesDir, bg));
        // Measure the pdf2htmlEX background, which is the stash once the page
        // has been rasterised over. Only pages with a figure worth arguing
        // about are measured — one ImageMagick call per page would otherwise
        // make this report take minutes on a long book.
        const measured = hasOriginal ? origPath(pagesDir, bg) : path.join(pagesDir, bg);
        const ink = imageArea < MIN_IMAGE_AREA ? null
            : mode === 'raster' && !hasOriginal ? null
            : inkFraction(measured);
        return {
            page,
            bg,
            mode,
            imageArea,
            ink,
            threshold: imageArea * INK_SHORTFALL,
            // Why the detector decided what it decided, in the page's own terms.
            verdict: imageArea < MIN_IMAGE_AREA ? 'no-figure'
                : ink === null ? 'unmeasured'
                : ink < imageArea * INK_SHORTFALL ? 'figure-dropped' : 'figure-drawn',
            hasOriginal,
            canRestore: hasOriginal
        };
    });
}

// Force one page to a raster: render it at BG_DPI over its background (keeping
// pdf2htmlEX's first) and mark the page in the chapter HTML.
function setPageRaster(pdfPath, pagesDir, chaptersDir, chapters, page) {
    const pageToBg = buildPageToBgMap(pagesDir);
    if (!pageToBg.has(page)) throw new Error(`Page ${page} is not part of this book`);
    const done = rasterizePages(pdfPath, pagesDir, [page], pageToBg);
    if (done.length === 0) throw new Error(`Could not render page ${page}`);
    markPageImagePages(chaptersDir, chapters, [page]);
    return 'raster';
}

// Put one page back to vector text: restore pdf2htmlEX's own background from
// the stash and drop the page's marker. Without a stash the original render is
// gone and only a re-import can bring it back, so say so rather than guessing.
function setPageVector(pagesDir, chaptersDir, chapters, page) {
    const pageToBg = buildPageToBgMap(pagesDir);
    const bg = pageToBg.get(page);
    if (!bg) throw new Error(`Page ${page} is not part of this book`);
    const stash = origPath(pagesDir, bg);
    if (!fs.existsSync(stash)) {
        throw new Error(`No pdf2htmlEX background kept for page ${page} — ` +
            'rebuild this book\'s backgrounds first');
    }
    fs.copyFileSync(stash, path.join(pagesDir, bg));
    unmarkPageImagePages(chaptersDir, chapters, [page]);
    return 'vector';
}

// Drop the `page-image` marker from the given pages — the inverse of
// markPageImagePages.
function unmarkPageImagePages(chaptersDir, chapters, pages) {
    const wanted = new Set(pages);
    let unmarked = 0;
    for (const ch of chapters) {
        if (!pages.some(p => p >= ch.startPage && p <= ch.endPage)) continue;
        const file = path.join(chaptersDir, ch.file);
        let html;
        try { html = fs.readFileSync(file, 'utf-8'); } catch { continue; }
        html = html.replace(
            /<div class="page-container page-image"([^>]*?\bdata-page="(\d+)")/g,
            (m, rest, num) => (wanted.has(parseInt(num, 10))
                ? `<div class="page-container"${rest}`
                : m));
        fs.writeFileSync(file, html);
        unmarked += 1;
    }
    return unmarked;
}

module.exports = {
    rasterizeBlankedFigures,
    pageReport,
    readPageModes,
    setPageRaster,
    setPageVector,
    unmarkPageImagePages,
    origPath,
    rasterizePages,
    markPageImagePages,
    rasterizeAllPages,
    findBlankedFigurePages,
    buildPageToBgMap,
    BG_DPI
};
