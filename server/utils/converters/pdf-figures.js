// Cut the figures out of a PDF so the reader's "Beside" column can show them.
//
// pdf2htmlEX never keeps a figure as an image of its own: everything that is
// not text is flattened into one background raster per page (bgXX.png), so a
// chapter's only <img> elements are whole pages. To give Beside something to
// pick up, this finds each figure's box on the page and renders just that box
// from the source PDF:
//
//   1. Ghostscript renders every page at a low DPI with text filtered out
//      (-dFILTERTEXT), leaving only images and vector drawing. Ink there that
//      clumps into a box big enough to be a figure is a figure — a raster
//      screenshot or a vector diagram alike, which pdfimages alone would miss.
//      Rules, table shading and full-bleed page art are filtered out.
//   2. poppler's pdftocairo renders each box at a readable DPI *with* its text,
//      so a diagram's labels come along.
//   3. The chapter HTML gets a <figure class="pdf-figure"> per figure, placed
//      in reading order (before the first text line below the figure's top)
//      and laid exactly over the figure on the page, invisible. Beside clones
//      its <img>; "go to it" scrolls to the real figure.
//
// The list lives in figures.json and the crops in figures/, both in the book
// directory. Every step is idempotent: re-running replaces the old figures.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

// Detection resolution. Low on purpose: a figure is a big thing, and the whole
// book has to be scanned.
const DETECT_DPI = 50;
// The crop's resolution — readable in a column a few hundred pixels wide and
// when opened larger.
const CROP_DPI = 150;
// Grey level (0-255) below which a detection pixel counts as ink.
const INK = 235;
// Ink closer than this many detection pixels (≈ 0.12in) belongs to one figure:
// the boxes and arrows of a diagram, the parts of a chart.
const JOIN_PX = 6;
// A figure is at least this fraction of the page's width and height.
const MIN_W = 0.12;
const MIN_H = 0.06;
// …and has at least this fraction of its box inked: an empty frame is not one.
const MIN_FILL = 0.01;
// …and inside its outer edge too, which an outlined sidebar is not.
const MIN_INNER_FILL = 0.005;
// Rows whose ink is one flat tone across the box: rules, shading bands, the
// header bar of a table. A box made almost only of those is not a figure.
const FLAT_SPREAD = 30;
const MAX_FLAT_ROWS = 0.9;
// Padding around a crop, as a fraction of the page width.
const PAD = 0.008;

// ------------------------------------------------------------- detection

function readPgm(file) {
    const buf = fs.readFileSync(file);
    // P5 <w> <h> <max> <bytes>, with "# …" comment lines (gs writes one).
    let pos = 0;
    const fields = [];
    while (fields.length < 4) {
        while (/\s/.test(String.fromCharCode(buf[pos]))) pos++;
        if (buf[pos] === 0x23) {
            while (buf[pos] !== 0x0a) pos++;
            continue;
        }
        let start = pos;
        while (!/\s/.test(String.fromCharCode(buf[pos]))) pos++;
        fields.push(buf.toString('latin1', start, pos));
    }
    pos++; // the single whitespace byte after maxval
    if (fields[0] !== 'P5') throw new Error(`not a PGM: ${file}`);
    const w = parseInt(fields[1], 10), h = parseInt(fields[2], 10);
    return { w, h, px: buf.subarray(pos, pos + w * h) };
}

// Boxes of the figures on one page, as fractions of the page: {x, y, w, h}.
function findBoxes({ w, h, px }) {
    const ink = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) ink[i] = px[i] < INK ? 1 : 0;

    // Grow the ink by JOIN_PX (any ink within the window) via a summed-area
    // table, so the pieces of one figure touch.
    const sat = new Int32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
        let row = 0;
        for (let x = 0; x < w; x++) {
            row += ink[y * w + x];
            sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + row;
        }
    }
    const sum = (x0, y0, x1, y1) => sat[y1 * (w + 1) + x1] - sat[y0 * (w + 1) + x1]
        - sat[y1 * (w + 1) + x0] + sat[y0 * (w + 1) + x0];
    const grown = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        const y0 = Math.max(0, y - JOIN_PX), y1 = Math.min(h, y + JOIN_PX + 1);
        for (let x = 0; x < w; x++) {
            const x0 = Math.max(0, x - JOIN_PX), x1 = Math.min(w, x + JOIN_PX + 1);
            grown[y * w + x] = sum(x0, y0, x1, y1) > 0 ? 1 : 0;
        }
    }

    // Connected regions of the grown mask; each one's box is the box of the
    // real ink inside it (the growth undone).
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const boxes = [];
    for (let start = 0; start < w * h; start++) {
        if (!grown[start] || seen[start]) continue;
        let top = 0;
        stack[top++] = start;
        seen[start] = 1;
        let minX = w, minY = h, maxX = -1, maxY = -1, inked = 0;
        while (top) {
            const i = stack[--top];
            const x = i % w, y = (i - x) / w;
            if (ink[i]) {
                inked++;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
            if (x > 0 && grown[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
            if (x < w - 1 && grown[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
            if (y > 0 && grown[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[top++] = i - w; }
            if (y < h - 1 && grown[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[top++] = i + w; }
        }
        if (maxX < 0) continue;
        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        if (bw < MIN_W * w || bh < MIN_H * h) continue;
        if (inked < MIN_FILL * bw * bh) continue;
        // A frame with nothing inside once the text is gone is a sidebar box.
        const inset = 4;
        if (bw > 2 * inset && bh > 2 * inset) {
            const inner = sum(minX + inset, minY + inset, maxX + 1 - inset, maxY + 1 - inset);
            if (inner < MIN_INNER_FILL * (bw - 2 * inset) * (bh - 2 * inset)) continue;
        }
        // Full-bleed art (a cover, a coloured part-opener, a scanned page)
        // runs off three or more edges; a figure sits inside the margins.
        const edges = (minX <= 1) + (minY <= 1) + (maxX >= w - 2) + (maxY >= h - 2);
        if (edges >= 3) continue;
        let flat = 0;
        for (let y = minY; y <= maxY; y++) {
            let lo = 255, hi = 0;
            for (let x = minX; x <= maxX; x++) {
                const v = px[y * w + x];
                if (v < lo) lo = v;
                if (v > hi) hi = v;
            }
            if (hi - lo <= FLAT_SPREAD) flat++;
        }
        if (flat >= MAX_FLAT_ROWS * bh) continue;
        boxes.push({ x: minX / w, y: minY / h, w: bw / w, h: bh / h });
    }
    return boxes.sort((a, b) => a.y - b.y || a.x - b.x);
}

// Every figure in the PDF: [{page, x, y, w, h}] with the box as fractions of
// the page, in page then reading order.
function detectFigures(pdfPath) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-figures-'));
    try {
        execFileSync('gs', [
            '-q', '-dNOPAUSE', '-dBATCH', '-dSAFER', '-dUseCropBox', '-dFILTERTEXT',
            '-sDEVICE=pgmraw', `-r${DETECT_DPI}`,
            '-o', path.join(tmp, 'p-%05d.pgm'), pdfPath,
        ], { timeout: 600000, stdio: ['ignore', 'ignore', 'pipe'] });
        const figures = [];
        for (const f of fs.readdirSync(tmp).sort()) {
            const m = f.match(/^p-(\d+)\.pgm$/);
            if (!m) continue;
            const page = parseInt(m[1], 10);
            for (const box of findBoxes(readPgm(path.join(tmp, f)))) figures.push({ page, ...box });
        }
        return figures;
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

// ------------------------------------------------------------- crops

function pageSizePt(pdfPath, page) {
    const out = execFileSync('pdfinfo', ['-f', String(page), '-l', String(page), '-box', pdfPath],
        { encoding: 'utf-8', timeout: 30000 });
    const m = out.match(/Page\s+\d+\s+size:\s+([\d.]+) x ([\d.]+) pts/) || out.match(/Page size:\s+([\d.]+) x ([\d.]+) pts/);
    return m ? { w: parseFloat(m[1]), h: parseFloat(m[2]) } : { w: 612, h: 792 };
}

// Render each figure's box (padded) to figures/p<page>-<n>.png and record the
// padded box and file name on the figure.
function renderFigures(pdfPath, figuresDir, figures) {
    fs.rmSync(figuresDir, { recursive: true, force: true });
    fs.mkdirSync(figuresDir, { recursive: true });
    const sizes = new Map();
    const perPage = new Map();
    const out = [];
    for (const fig of figures) {
        if (!sizes.has(fig.page)) sizes.set(fig.page, pageSizePt(pdfPath, fig.page));
        const size = sizes.get(fig.page);
        const padX = PAD, padY = PAD * size.w / size.h;
        const x = Math.max(0, fig.x - padX), y = Math.max(0, fig.y - padY);
        const w = Math.min(1 - x, fig.w + 2 * padX), h = Math.min(1 - y, fig.h + 2 * padY);
        const n = (perPage.get(fig.page) || 0) + 1;
        perPage.set(fig.page, n);
        const name = `p${fig.page}-${n}`;
        const scale = CROP_DPI / 72;
        try {
            execFileSync('pdftocairo', [
                '-png', '-singlefile', '-r', String(CROP_DPI),
                '-f', String(fig.page), '-l', String(fig.page),
                '-x', String(Math.round(x * size.w * scale)), '-y', String(Math.round(y * size.h * scale)),
                '-W', String(Math.round(w * size.w * scale)), '-H', String(Math.round(h * size.h * scale)),
                pdfPath, path.join(figuresDir, name),
            ], { timeout: 60000, stdio: ['ignore', 'ignore', 'pipe'] });
        } catch (e) {
            console.log(`  figure ${name}: render failed (${e.message.split('\n')[0]})`);
            continue;
        }
        out.push({ page: fig.page, x, y, w, h, file: `${name}.png` });
    }
    return out;
}

// ------------------------------------------------------------- chapters

// pdf2htmlEX's screen layout: `.y2b3{bottom:325.98px;}` and
// `.h0{height:661.5px;}` — a text line's baseline and a page's height. The
// print block repeats them in pt, which the patterns skip.
function readLayout(cssPath) {
    let css = '';
    try { css = fs.readFileSync(cssPath, 'utf-8'); } catch { /* no layout */ }
    const bottom = new Map(), height = new Map();
    for (const m of css.matchAll(/\.(y[0-9a-f]+)\{bottom:(-?[\d.]+)px;\}/g)) {
        if (!bottom.has(m[1])) bottom.set(m[1], parseFloat(m[2]));
    }
    for (const m of css.matchAll(/\.(h[0-9a-f]+)\{height:([\d.]+)px;\}/g)) {
        if (!height.has(m[1])) height.set(m[1], parseFloat(m[2]));
    }
    return { bottom, height };
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripTags = (s) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const CAPTION = /^\s*(Figure|Fig\.|Exhibit|Diagram|Chart|Plate)\s*[\dIVXLC]/i;

// Patch one page's HTML: drop any figures from an earlier run, then insert one
// <figure class="pdf-figure"> per figure before the first text line whose
// baseline is below the figure's top.
function placeOnPage(pageHtml, figs, layout, figuresUrl) {
    pageHtml = pageHtml.replace(/<figure class="pdf-figure"[\s\S]*?<\/figure>/g, '');
    if (!figs.length) return pageHtml;
    const pf = pageHtml.match(/<div[^>]*class="pf\b[^"]*\b(h[0-9a-f]+)\b/);
    const pageH = pf && layout.height.get(pf[1]);

    // Text lines in DOM (reading) order with their distance from the top and
    // their line-height class (a caption's differs from the body's).
    const lines = [];
    const lineRe = /<div class="t ([^"]*)">/g;
    let m;
    while ((m = lineRe.exec(pageHtml))) {
        const y = m[1].match(/\b(y[0-9a-f]+)\b/);
        const hc = m[1].match(/\b(h[0-9a-f]+)\b/);
        const b = y && layout.bottom.get(y[1]);
        const next = pageHtml.indexOf('<div class="t ', m.index + 1);
        const text = stripTags(pageHtml.slice(m.index, next < 0 ? undefined : next)).replace(/\s+/g, ' ').trim();
        lines.push({ at: m.index, top: pageH && b != null ? (pageH - b) / pageH : null, h: hc && hc[1], text });
    }
    const captionFor = (fig) => {
        // The nearest caption line below the figure, else the nearest above.
        let best = -1, bestD = Infinity;
        lines.forEach((l, i) => {
            if (l.top == null || !CAPTION.test(l.text)) return;
            const below = l.top - (fig.y + fig.h);
            const d = below >= -0.02 ? below : 0.5 + (fig.y - l.top);
            if (d < bestD && d < 0.7) { best = i; bestD = d; }
        });
        if (best < 0) return '';
        // …and the lines it wraps onto: same line height, right below. (Not
        // the sentences: the splitter cuts after "Figure 1-6." and can run a
        // caption into the paragraph after it.)
        const parts = [lines[best].text];
        for (let i = best + 1; i < lines.length; i++) {
            const l = lines[i], prev = lines[i - 1];
            if (l.h !== lines[best].h || l.top == null || prev.top == null) break;
            if (l.top <= prev.top || l.top - prev.top > 0.04) break;
            parts.push(l.text);
        }
        // Private-use code points are the PDF's own ligature glyphs (an
        // embedded font's "Th"); in the caption's font they draw as boxes.
        return parts.join(' ').replace(/[\ue000-\uf8ff]/g, '').replace(/(\w)[\u2010-]\s+(\w)/g, '$1$2');
    };

    const inserts = [];
    for (const fig of figs) {
        const before = lines.find((l) => l.top != null && l.top > fig.y + 0.005);
        // No line below it: the end of the page's content box.
        let at = before ? before.at : pageHtml.lastIndexOf('<div class="pi"');
        if (at < 0) at = pageHtml.length;
        const cap = captionFor(fig);
        const pct = (v) => `${(v * 100).toFixed(3)}%`;
        inserts.push({
            at,
            html: `<figure class="pdf-figure" style="position:absolute;left:${pct(fig.x)};top:${pct(fig.y)};`
                + `width:${pct(fig.w)};height:${pct(fig.h)};margin:0;opacity:0;pointer-events:none">`
                + `<img src="${figuresUrl}/${fig.file}" alt="${escapeHtml(cap)}" style="width:100%;height:100%">`
                + (cap ? `<figcaption hidden>${escapeHtml(cap)}</figcaption>` : '')
                + '</figure>',
        });
    }
    // Insert back to front so earlier offsets stay valid; figures sharing an
    // insertion point keep their order.
    inserts.sort((a, b) => b.at - a.at);
    const order = new Map();
    for (const ins of inserts) {
        const prev = order.get(ins.at) || '';
        order.set(ins.at, ins.html + prev);
    }
    for (const at of [...order.keys()].sort((a, b) => b - a)) {
        pageHtml = pageHtml.slice(0, at) + order.get(at) + pageHtml.slice(at);
    }
    return pageHtml;
}

// Write the figures into every chapter file. Returns how many were placed.
function markFigures(bookDir, chapters, figures, libraryBasePath) {
    const layout = readLayout(path.join(bookDir, 'pdf2htmlex.css'));
    const byPage = new Map();
    for (const f of figures) {
        if (!byPage.has(f.page)) byPage.set(f.page, []);
        byPage.get(f.page).push(f);
    }
    const figuresUrl = `${libraryBasePath}/figures`;
    let placed = 0;
    for (const ch of chapters) {
        const file = path.join(bookDir, 'chapters', ch.file);
        let html;
        try { html = fs.readFileSync(file, 'utf-8'); } catch { continue; }
        // Split on the page containers the chapter builder writes.
        const parts = html.split(/(?=<div class="page-container[^"]*" id="page-\d+" data-page="\d+">)/);
        const out = parts.map((part) => {
            const m = part.match(/^<div class="page-container[^"]*" id="page-\d+" data-page="(\d+)">/);
            if (!m) return part;
            const figs = byPage.get(parseInt(m[1], 10)) || [];
            placed += figs.length;
            return placeOnPage(part, figs, layout, figuresUrl);
        }).join('');
        if (out !== html) fs.writeFileSync(file, out);
    }
    return placed;
}

// The whole step for one book: detect, crop, write figures.json, patch the
// chapters (and content.html, the copy of the first chapter).
function extractPdfFigures(pdfPath, bookDir, chapters, libraryBasePath) {
    const found = detectFigures(pdfPath);
    const figures = renderFigures(pdfPath, path.join(bookDir, 'figures'), found);
    fs.writeFileSync(path.join(bookDir, 'figures.json'), JSON.stringify(figures, null, 2));
    const placed = markFigures(bookDir, chapters, figures, libraryBasePath);
    if (chapters.length) {
        fs.copyFileSync(path.join(bookDir, 'chapters', chapters[0].file), path.join(bookDir, 'content.html'));
    }
    return { found: figures.length, placed };
}

module.exports = { detectFigures, findBoxes, renderFigures, markFigures, extractPdfFigures };
