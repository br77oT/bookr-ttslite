// Page furniture detection for pdf2htmlEX output.
//
// PDF pages carry text that should never be read aloud: running heads,
// page-number lines, and per-buyer watermarks ("Licensed to ..."), which are
// often *hidden* — positioned off the page box (negative bottom) or cropped
// by overflow, so they're invisible on screen but still land in the text
// layer that sentence extraction reads.
//
// A line is furniture when BOTH hold:
//   1. It sits in the page's edge zone — bottom < 12% or > 88% of the page
//      height (running heads/footers), or off the page entirely (watermarks).
//   2. The same normalized text recurs at the same y-position class on at
//      least MIN_PAGES distinct pages. Digits are normalized away so a
//      running head that embeds a page number still matches across pages.
// Edge-zone lines that are ONLY digits (bare page numbers) are furniture
// without the repetition test — the number itself changes every page.

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

const MIN_PAGES = 3;          // minimum distinct pages for the repetition test
const MIN_ALPHA = 6;          // ignore tiny fragments when counting repetition
const EDGE_LOW = 0.12;        // bottom fraction of page height = footer zone
const EDGE_HIGH = 0.88;       // top fraction = header zone

// Position sweep: a y-position whose edge-zone lines are confirmed furniture
// (repeated / TOC title / page number) on this many pages and at this ratio is
// a dedicated running-head slot — remaining one-off lines there (e.g. a header
// for a one-page subsection missing from the TOC) are furniture too.
const POS_MIN_PAGES = 20;
const POS_MIN_RATIO = 0.9;

function normalizeText(text) {
    return text
        .replace(/\d+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
        // Drop leading section numbering/punctuation ("1.2<tab>Title" -> "title")
        .replace(/^[^a-z]+/, '');
}

// Text drawn smaller than this many px is invisible on screen: PDFs made
// from EPUBs carry their index anchors ("idx_baad5ac6") as near-zero-size,
// transparent glyph runs, and pdf2htmlEX keeps them as real text.
const MIN_VISIBLE_PX = 1;

// Parse the px rules out of pdf2htmlex.css: y-class -> bottom, h-class ->
// height, fs-class -> font-size, fc-class -> is the colour transparent.
function parseCssMaps(cssText) {
    const yBottom = new Map();
    const hHeight = new Map();
    const fsSize = new Map();
    const fcTransparent = new Set();
    for (const m of cssText.matchAll(/\.(y[0-9a-f]+)\{bottom:(-?[\d.]+)px;?\}/g)) {
        yBottom.set(m[1], parseFloat(m[2]));
    }
    for (const m of cssText.matchAll(/\.(h[0-9a-f]+)\{height:([\d.]+)px;?\}/g)) {
        hHeight.set(m[1], parseFloat(m[2]));
    }
    for (const m of cssText.matchAll(/\.(fs[0-9a-f]+)\{font-size:([\d.]+)px;?\}/g)) {
        fsSize.set(m[1], parseFloat(m[2]));
    }
    for (const m of cssText.matchAll(/\.(fc[0-9a-f]+)\{color:transparent;?\}/g)) {
        fcTransparent.add(m[1]);
    }
    return { yBottom, hHeight, fsSize, fcTransparent };
}

function classToken(cls, prefix) {
    const re = new RegExp(`\\b${prefix}[0-9a-f]+\\b`);
    return ((cls || '').match(re) || [])[0] || '';
}

// A page fragment's height class comes from its root .pf div (class="pf w2 h5")
function pageHeightOf($, maps) {
    const cls = $('.pf').first().attr('class') || '';
    return maps.hHeight.get(classToken(cls, 'h')) || 0;
}

function inEdgeZone(bottom, pageHeight) {
    if (!pageHeight) return false;
    return bottom < pageHeight * EDGE_LOW || bottom > pageHeight * EDGE_HIGH;
}

// Share of the book's text (by character count, sampled over ~40 pages)
// drawn in a transparent fill colour.
function transparentShare(pagesDir, pageFiles, maps) {
    if (!maps.fcTransparent.size || !pageFiles.length) return 0;
    let hidden = 0;
    let total = 0;
    const stride = Math.max(1, Math.floor(pageFiles.length / 40));
    for (let i = 0; i < pageFiles.length; i += stride) {
        const $ = cheerio.load(fs.readFileSync(path.join(pagesDir, pageFiles[i]), 'utf-8'));
        const visit = (el, hiddenColor) => {
            const fc = classToken($(el).attr('class') || '', 'fc');
            if (fc) hiddenColor = maps.fcTransparent.has(fc);
            for (const child of el.children || []) {
                if (child.type === 'text') {
                    const n = child.data.trim().length;
                    total += n;
                    if (hiddenColor) hidden += n;
                } else if (child.type === 'tag') {
                    visit(child, hiddenColor);
                }
            }
        };
        $('div.t').each((_, el) => visit(el, false));
    }
    return total ? hidden / total : 0;
}

/**
 * Scan all pages of a converted book and build the set of furniture keys
 * (normalizedText + '@@' + yClass) that recur across pages in the edge zone.
 * @param {string} outputDir - book directory containing pages/ and pdf2htmlex.css
 * @param {{useToc?: boolean}} [opts] - useToc:false ignores toc.json, so a
 *   real section heading that starts a page is not mistaken for a running head
 * @returns {{ furniture: Set<string>, maps: {yBottom: Map, hHeight: Map} }}
 */
function buildFurnitureIndex(outputDir, { useToc = true } = {}) {
    const pagesDir = path.join(outputDir, 'pages');
    const cssPath = path.join(outputDir, 'pdf2htmlex.css');
    const empty = {
        furniture: new Set(),
        tocTitles: new Set(),
        maps: { yBottom: new Map(), hHeight: new Map(), fsSize: new Map(), fcTransparent: new Set() }
    };
    if (!fs.existsSync(pagesDir) || !fs.existsSync(cssPath)) return empty;

    // Running heads are chapter/section titles. Sections spanning only a
    // page or two repeat too rarely for the repetition test, so any
    // edge-zone line matching a TOC title is furniture outright.
    const tocTitles = new Set();
    const tocPath = path.join(outputDir, 'toc.json');
    if (useToc && fs.existsSync(tocPath)) {
        try {
            for (const entry of JSON.parse(fs.readFileSync(tocPath, 'utf-8'))) {
                const norm = normalizeText(entry.title || '');
                if (norm.replace(/[^a-z]/g, '').length >= MIN_ALPHA) tocTitles.add(norm);
            }
        } catch {}
    }

    const maps = parseCssMaps(fs.readFileSync(cssPath, 'utf-8'));
    const pageFiles = fs.readdirSync(pagesDir).filter(f => /^page-\d+\.html$/.test(f));

    // A scanned PDF with an OCR layer draws every word transparent over the
    // page image: there the transparent text IS the book, and treating it as
    // hidden emptied a 568-page book to 0 sentences. Transparent runs count as
    // hidden only while they are the exception.
    const share = transparentShare(pagesDir, pageFiles, maps);
    if (share > 0.5) {
        console.log(`${Math.round(share * 100)}% of the text is transparent (OCR layer over page images) — keeping it`);
        maps.fcTransparent = new Set();
    }
    const counts = new Map();
    const occurrences = []; // every edge-zone line, for the position sweep

    for (const file of pageFiles) {
        const $ = cheerio.load(fs.readFileSync(path.join(pagesDir, file), 'utf-8'));
        const pageHeight = pageHeightOf($, maps);
        const seen = new Set();
        $('div.t').each((i, el) => {
            const cls = $(el).attr('class') || '';
            const yClass = classToken(cls, 'y');
            const bottom = maps.yBottom.get(yClass);
            if (bottom === undefined || !inEdgeZone(bottom, pageHeight)) return;
            const text = $(el).text().trim();
            const norm = normalizeText(text);
            occurrences.push({ yClass, norm, isNum: /^\d{1,4}$/.test(text) });
            if (!norm || norm.replace(/[^a-z]/g, '').length < MIN_ALPHA) return;
            const key = norm + '@@' + yClass;
            if (!seen.has(key)) {
                seen.add(key);
                counts.set(key, (counts.get(key) || 0) + 1);
            }
        });
    }

    const furniture = new Set();
    for (const [key, count] of counts) {
        if (count >= MIN_PAGES) furniture.add(key);
    }

    // Position sweep: find y-positions whose lines are almost always
    // confirmed furniture, then treat the position itself as furniture.
    const posTotal = new Map();
    const posConfirmed = new Map();
    for (const occ of occurrences) {
        posTotal.set(occ.yClass, (posTotal.get(occ.yClass) || 0) + 1);
        const confirmed = occ.isNum ||
            tocTitles.has(occ.norm) ||
            furniture.has(occ.norm + '@@' + occ.yClass);
        if (confirmed) posConfirmed.set(occ.yClass, (posConfirmed.get(occ.yClass) || 0) + 1);
    }
    const furniturePositions = new Set();
    for (const [yClass, total] of posTotal) {
        const confirmed = posConfirmed.get(yClass) || 0;
        if (total >= POS_MIN_PAGES && confirmed / total >= POS_MIN_RATIO) {
            furniturePositions.add(yClass);
        }
    }

    return { furniture, tocTitles, furniturePositions, maps };
}

/**
 * Remove furniture text divs from a single page's HTML fragment.
 * @param {string} pageHtml - the page-N.html content
 * @param {{furniture: Set, maps: Object}} index - from buildFurnitureIndex()
 * @returns {string} page HTML with furniture divs removed
 */
/**
 * Delete text that cannot be seen: glyph runs whose effective font-size is
 * below MIN_VISIBLE_PX or whose fill colour is transparent. Only the text
 * nodes go — pdf2htmlEX nests a visible-size span back inside the hidden one
 * for the words that follow, so removing whole elements would take real
 * prose with them. The classes are inherited: a span without an fs/fc class
 * of its own keeps its parent's.
 */
function stripHiddenText($, maps) {
    const fsSize = (maps && maps.fsSize) || new Map();
    const fcTransparent = (maps && maps.fcTransparent) || new Set();
    if (fsSize.size === 0 && fcTransparent.size === 0) return 0;
    let removed = 0;
    const visit = (el, hiddenSize, hiddenColor) => {
        const cls = $(el).attr('class') || '';
        const fs = classToken(cls, 'fs');
        const fc = classToken(cls, 'fc');
        if (fs && fsSize.has(fs)) hiddenSize = fsSize.get(fs) < MIN_VISIBLE_PX;
        if (fc) hiddenColor = fcTransparent.has(fc);
        for (const child of [...(el.children || [])]) {
            if (child.type === 'text') {
                if ((hiddenSize || hiddenColor) && child.data.trim()) {
                    $(child).remove();
                    removed++;
                }
            } else if (child.type === 'tag') {
                visit(child, hiddenSize, hiddenColor);
            }
        }
    };
    $('div.t').each((i, el) => visit(el, false, false));
    return removed;
}

function stripFurniture(pageHtml, index) {
    if (!index || index.furniture.size === 0) {
        // Still strip bare page-number lines even if no repeated furniture found
        if (!index) return pageHtml;
    }
    const $ = cheerio.load(pageHtml, { decodeEntities: false });
    stripHiddenText($, index.maps);
    const pageHeight = pageHeightOf($, index.maps);
    $('div.t').each((i, el) => {
        const $el = $(el);
        const cls = $el.attr('class') || '';
        const yClass = classToken(cls, 'y');
        const bottom = index.maps.yBottom.get(yClass);
        if (bottom === undefined || !inEdgeZone(bottom, pageHeight)) return;
        const text = $el.text().trim();
        // Bare page number in the edge zone
        if (/^\d{1,4}$/.test(text)) {
            $el.remove();
            return;
        }
        const norm = normalizeText(text);
        const key = norm + '@@' + yClass;
        if (index.furniture.has(key) ||
            (index.tocTitles && index.tocTitles.has(norm)) ||
            (index.furniturePositions && index.furniturePositions.has(yClass))) {
            $el.remove();
        }
    });
    return $('body').length ? $('body').html() : $.html();
}

module.exports = { buildFurnitureIndex, stripFurniture, stripHiddenText, parseCssMaps, normalizeText };
