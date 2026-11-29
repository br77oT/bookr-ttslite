/**
 * Where a book's parts actually are: the contents page, the start of each
 * chapter, and the first page of real content.
 *
 * A converter only ever produces a TOC — a list of titles with an anchor —
 * and for a text-scraped PDF TOC that anchor is the *printed* page number
 * ("Chapter 3 .... 41"), which is not the page the PDF viewer calls 41. This
 * module resolves both numberings against the book's own text and records the
 * answer in structure.json beside chapters.json:
 *
 *   unit           'page' for PDFs (physical page numbers, 1-based) or
 *                  'section' for EPUB/MOBI, where a spine item is the only
 *                  addressable unit and `at` is a chapter index.
 *   tocAt          the unit(s) the table of contents itself occupies.
 *   contentStart   the first unit of real content — front matter (cover,
 *                  copyright, dedication, contents, preface…) is behind it —
 *                  with contentStartSource naming the signal that found it.
 *   chapters       [{ title, at, printedPage?, level, source }] — one per TOC
 *                  entry, `at` resolved to the same unit as everything else,
 *                  `source` saying how confident that is ("…+verified" means
 *                  the heading was found on the page it claims).
 *   pageOffset     physical - printed, for page books whose folios were
 *                  readable. Null when no consistent offset was found.
 *   readerPages    present only when the conversion produced a different
 *                  number of pages than the source PDF has, in which case
 *                  these page numbers run past what the reader can address.
 *
 * Nothing here is allowed to fail an import: every entry point returns null
 * on trouble rather than throwing, and the caller writes the file only when
 * something was found.
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const cheerio = require('cheerio');

const execFileAsync = promisify(execFile);

// Titles that are front matter wherever they appear. "Introduction" is
// deliberately absent — in most non-fiction the introduction *is* where the
// book starts, and treating it as front matter skips a real chapter.
const FRONT_MATTER = new RegExp('^(' + [
    'cover', 'half[- ]?title', 'title[- ]?page', 'frontispiece', 'copyright',
    'imprint', 'colophon', 'dedication', 'epigraph', 'table of contents',
    'contents', 'brief contents', 'list of (figures|tables|illustrations|abbreviations)',
    'foreword', 'preface', 'acknowledge?ments?', 'about the (author|editor|reviewers?|cover)',
    'praise for', 'also by', 'other books by', 'advance praise',
    'how to use this book', 'who (this|the) book is for', 'conventions used',
    'errata', 'disclaimer', 'note to the reader', 'translator.s note'
].join('|') + ')\\b', 'i');

// Titles that always sit *after* the body — used only to stop the chapter
// scan from calling an appendix the start of the book.
const BACK_MATTER = /^(appendix|afterword|epilogue|glossary|bibliograph|references|notes|index|about the author)\b/i;

// Some PDFs carry an "outline" that is really the scan's file list —
// "00042___9f3c…pdf" per page. Those are not chapters and must not be
// mistaken for the start of the book.
function isJunkTitle(title) {
    const t = String(title || '').trim();
    if (!t) return true;
    return /\.(pdf|html?|xhtml|jpe?g|png|tiff?)$/i.test(t) ||
        /^[0-9a-f]{12,}$/i.test(t) ||
        /^\d+_{2,}/.test(t);
}

function isFrontMatterTitle(title) {
    return !!title && FRONT_MATTER.test(title.trim());
}

// ---------------------------------------------------------------- text utils

// Comparable form of a heading: no chapter numbering, no punctuation, no
// case, single spaces. "3. The Long Way Round…" and "THE LONG WAY ROUND"
// have to match, because one came from the TOC and the other off the page.
function normalizeTitle(s) {
    return String(s || '')
        .replace(/^\s*(chapter|chap\.?|part|section|lesson|appendix)\s+([0-9]+|[ivxlcdm]+)\b[\s.:—–-]*/i, '')
        .replace(/^\s*[0-9]+[\s.:)—–-]+/, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .toLowerCase();
}

function words(s) {
    return normalizeTitle(s).split(' ').filter(Boolean);
}

function countWords(text) {
    return String(text || '').split(/\s+/).filter(Boolean).length;
}

function romanToArabic(roman) {
    const values = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
    const str = String(roman).toLowerCase();
    let total = 0;
    for (let i = 0; i < str.length; i++) {
        const cur = values[str[i]];
        if (!cur) return null;
        const next = values[str[i + 1]];
        total += next && cur < next ? -cur : cur;
    }
    return total > 0 ? total : null;
}

function nonEmptyLines(text) {
    return String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
}

// ------------------------------------------------------------------ PDF side

// One pdftotext run for the whole book: ~1.5s for 1000 pages, against one
// exec per page which would be minutes. Pages come back separated by \f.
async function pdfPageTexts(pdfPath) {
    const { stdout } = await execFileAsync('pdftotext', ['-layout', pdfPath, '-'], {
        // A normal book is a second or two. The cap is for the occasional PDF
        // whose text layer makes poppler crawl — better to import that book
        // without a structure than to hold the queue for minutes.
        timeout: 180 * 1000,
        maxBuffer: 256 * 1024 * 1024
    });
    const pages = stdout.split('\f');
    // pdftotext ends the last page with a form feed, leaving an empty tail.
    if (pages.length && !pages[pages.length - 1].trim()) pages.pop();
    return pages;
}

// The page number *printed on* a page, if one can be read off it. Folios live
// in the first or last couple of lines and are usually alone on the line,
// sometimes beside a running head ("42   Gabriel's Rebellion").
function folioOf(pageText) {
    const lines = nonEmptyLines(pageText);
    if (!lines.length) return null;
    const candidates = [...lines.slice(-3).reverse(), ...lines.slice(0, 2)];

    for (const line of candidates) {
        const bare = line.replace(/^[[(|]\s*|\s*[\])|]$/g, '').trim();
        if (/^\d{1,4}$/.test(bare)) return { arabic: parseInt(bare, 10) };
        if (/^[ivxlcdm]{1,7}$/i.test(bare)) {
            const n = romanToArabic(bare);
            if (n) return { roman: n };
        }
        // A running head/foot carries the folio at one end. Only short lines
        // qualify — a number at the end of a sentence is not a page number.
        if (line.length <= 70) {
            const edge = line.match(/^(\d{1,4})\s+\D/) || line.match(/\D\s+(\d{1,4})$/);
            if (edge) return { arabic: parseInt(edge[1], 10) };
        }
    }
    return null;
}

// physical - printed, agreed on by the most pages. Books number the body from
// 1 after n pages of front matter, so this offset is constant across the body
// and is what turns a scraped TOC's printed numbers into real pages.
function commonPageOffset(folios) {
    const tally = new Map();
    folios.forEach((f, i) => {
        if (!f || !f.arabic) return;
        const offset = (i + 1) - f.arabic;
        if (offset < 0 || offset > 200) return;   // a folio bigger than its page is misread
        tally.set(offset, (tally.get(offset) || 0) + 1);
    });
    if (!tally.size) return { offset: null, support: 0 };
    const [offset, support] = [...tally].sort((a, b) => b[1] - a[1])[0];
    // One or two pages agreeing is noise — a real folio run covers the body.
    return support >= 5 ? { offset, support } : { offset: null, support };
}

// Does this page read like a table of contents? Either it says so, or it is
// mostly "title ....... 42" lines, which nothing else in a book looks like.
function tocScore(pageText) {
    const lines = nonEmptyLines(pageText);
    if (!lines.length) return { heading: false, leaders: 0 };
    const heading = lines.slice(0, 6).some(l => /^(table of\s+)?contents$/i.test(l));
    // -layout pads a contents line out to the page width, so the entry's own
    // length is measured with the padding collapsed; the run of spaces before
    // the number is what marks it as a column rather than a sentence.
    const leaders = lines.filter(l =>
        /\.{2,}\s*[\divxlcdm]+\s*$/i.test(l) ||                                  // dot leaders
        (l.replace(/\s+/g, ' ').length <= 100 && /\s{2,}\d{1,4}$/.test(l))       // column of page numbers
    ).length;
    return { heading, leaders };
}

// A contents page that runs over: no heading, and — in the many books whose
// TOC carries no page numbers at all — no leader lines either. What it always
// is, is a column of short headings rather than prose.
function looksLikeTocContinuation(pageText) {
    const lines = nonEmptyLines(pageText);
    if (lines.length < 8) return false;
    const total = countWords(pageText);
    if (total > 200) return false;                        // that is prose, not a list
    const short = lines.filter(l => l.length <= 70 && !/[.!?]$/.test(l)).length;
    return short >= lines.length * 0.8 && total / lines.length < 10;
}

function findTocPages(pageTexts) {
    // A contents page is front matter; looking past the first eighth of the
    // book (capped) only finds chapter-opening summary lists.
    const limit = Math.min(pageTexts.length, Math.max(25, Math.round(pageTexts.length * 0.12)));
    let start = -1;
    for (let i = 0; i < limit; i++) {
        const { heading, leaders } = tocScore(pageTexts[i]);
        if (heading || leaders >= 5) { start = i; break; }
    }
    if (start < 0) return [];

    const pages = [start + 1];
    for (let i = start + 1; i < Math.min(pageTexts.length, limit + 20); i++) {
        if (tocScore(pageTexts[i]).leaders >= 3 || looksLikeTocContinuation(pageTexts[i])) pages.push(i + 1);
        else break;
    }
    return pages;
}

// Is `title` the heading this page opens with? Chapter openers put the title
// in the first handful of lines, so only those are searched — otherwise a
// cross-reference in the middle of a page would match.
function pageOpensWith(pageText, title) {
    const key = words(title);
    if (key.length === 0) return false;
    const head = normalizeTitle(nonEmptyLines(pageText).slice(0, 12).join(' '));
    if (!head) return false;
    // Short titles ("Notes", "Index") must match whole; longer ones are
    // matched on their first few words, since a scraped TOC often truncates
    // or re-wraps the tail.
    const probe = key.slice(0, Math.min(key.length, 6)).join(' ');
    return probe.length >= 4 && head.includes(probe);
}

// Resolve every TOC entry to a physical page. Each entry offers up to two
// readings of its anchor — the number as-is (an outline destination is
// already physical) and the number shifted by the folio offset (a scraped
// TOC's printed number) — and the book's own text decides which is right.
function locateChapters(toc, pageTexts, offset) {
    const total = pageTexts.length;
    const entries = (toc || [])
        .filter(e => e && (e.level == null || e.level === 0 || e.level === 1))
        .filter(e => !isJunkTitle(e.title))
        .map(e => {
            const m = /#page-(\d+)/.exec(e.href || '');
            return { title: (e.title || '').trim(), anchor: m ? parseInt(m[1], 10) : null, level: e.level || 0 };
        })
        .filter(e => e.title && e.anchor);

    const inRange = p => p >= 1 && p <= total;
    const verify = (title, page) => inRange(page) && pageOpensWith(pageTexts[page - 1], title);
    // Only meaningful once the printed/physical offset is known, and only for
    // the body: front matter is numbered in roman, so a page ahead of printed
    // page 1 has no arabic printed number to report.
    const printed = (at) => (offset != null && at - offset >= 1 ? at - offset : null);

    // Which reading does the book agree with? Count the entries each one
    // lands correctly, and let the majority settle it for the entries whose
    // heading could not be found at all (scanned pages, decorative titles).
    let asIs = 0, shifted = 0;
    for (const e of entries) {
        if (verify(e.title, e.anchor)) asIs++;
        if (offset != null && offset !== 0 && verify(e.title, e.anchor + offset)) shifted++;
    }
    const preferShift = offset != null && offset !== 0 && shifted > asIs;

    return entries.map(e => {
        const readings = preferShift
            ? [{ at: e.anchor + offset, source: 'printed+offset' }, { at: e.anchor, source: 'anchor' }]
            : [{ at: e.anchor, source: 'anchor' },
               ...(offset != null && offset !== 0 ? [{ at: e.anchor + offset, source: 'printed+offset' }] : [])];

        for (const r of readings) {
            if (verify(e.title, r.at)) {
                return { title: e.title, at: r.at, printedPage: printed(r.at), level: e.level, source: `${r.source}+verified` };
            }
        }
        // A chapter opener is sometimes a page late (a part-title or blank
        // verso sits on the anchor), so look just past each reading.
        for (const r of readings) {
            for (const d of [1, 2, -1]) {
                if (verify(e.title, r.at + d)) {
                    return { title: e.title, at: r.at + d, printedPage: printed(r.at + d), level: e.level, source: `${r.source}+nearby` };
                }
            }
        }
        const at = Math.min(Math.max(readings[0].at, 1), total);
        return { title: e.title, at, printedPage: printed(at), level: e.level, source: readings[0].source };
    });
}

// The first page of the book proper. Four independent signals, strongest
// first: the folio restarting at arabic 1, the page the folio offset says
// printed page 1 must be on, the first non-front-matter chapter heading, and
// — for a book with neither readable folios nor a usable TOC — the first
// substantial page after the contents. The first two are capped by the
// earliest chapter heading actually seen on its own page: the body cannot
// start after that, whatever a stray numeral says.
function findPdfContentStart({ pageTexts, folios, tocPages, chapters, offset, offsetSupport }) {
    const afterToc = tocPages.length ? tocPages[tocPages.length - 1] : 0;

    // Only top-level entries: a subsection of the preface ("Prerequisites")
    // is not where the book starts. A TOC with no levels at all falls back
    // to the whole list.
    const topLevel = chapters.filter(c => c.level === 0);
    const candidates = (topLevel.length ? topLevel : chapters)
        .filter(c => c.at > afterToc && !isFrontMatterTitle(c.title) && !BACK_MATTER.test(c.title));

    // The body cannot begin after a chapter heading that was found on the
    // page it claims: a heading read off the page outranks anything read off
    // a folio. This caps the two folio signals below, which is what stops a
    // stray "1" at the end of a line deep in chapter 2 from being taken for
    // the start of the book.
    const seen = candidates.find(c => /verified|nearby/.test(c.source || ''));
    const cap = seen ? seen.at : Infinity;

    // Front matter is a small fraction of a book; a folio reading "1" deep
    // into the text is a misread line, not the start of the body. And a real
    // folio run continues — the next page shows 2, the one after 3 — so at
    // least one of the two has to confirm it, and neither may contradict it.
    const frontMatterLimit = Math.min(folios.length, Math.max(40, Math.round(folios.length * 0.2)));
    const agrees = (i, n) => folios[i] && folios[i].arabic === n;
    const contradicts = (i, n) => folios[i] && folios[i].arabic != null && folios[i].arabic !== n;
    for (let i = afterToc; i < Math.min(frontMatterLimit, cap); i++) {
        if (!folios[i] || folios[i].arabic !== 1) continue;
        if (contradicts(i + 1, 2) || contradicts(i + 2, 3)) continue;
        if (agrees(i + 1, 2) || agrees(i + 2, 3)) return { at: i + 1, source: 'folio-1' };
    }

    // The offset says where printed page 1 lands even when that page's own
    // folio could not be read (a chapter opener often omits it).
    if (offset != null && offsetSupport >= 5) {
        const printedOne = 1 + offset;
        if (printedOne > afterToc && printedOne <= Math.min(frontMatterLimit, cap)) {
            return { at: printedOne, source: 'printed-1' };
        }
    }

    const numbered = candidates.find(c => /^(chapter|part)\s|^[0-9]+[.:)\s]|^[ivxlcdm]+[.:)]\s/i.test(c.title.trim()));
    const firstChapter = numbered || candidates[0];
    if (firstChapter) return { at: firstChapter.at, source: 'first-chapter' };

    for (let i = afterToc; i < pageTexts.length; i++) {
        if (countWords(pageTexts[i]) >= 180) return { at: i + 1, source: 'first-full-page' };
    }
    return { at: afterToc + 1 || 1, source: 'after-contents' };
}

async function analysePdf({ pdfPath, toc }) {
    const pageTexts = await pdfPageTexts(pdfPath);
    if (!pageTexts.length) return null;

    const folios = pageTexts.map(folioOf);
    const { offset, support } = commonPageOffset(folios);
    const tocPages = findTocPages(pageTexts);
    const chapters = locateChapters(toc, pageTexts, offset);
    const contentStart = findPdfContentStart({
        pageTexts, folios, tocPages, chapters, offset, offsetSupport: support
    });

    return {
        unit: 'page',
        total: pageTexts.length,
        tocAt: tocPages,
        contentStart: contentStart.at,
        contentStartSource: contentStart.source,
        pageOffset: offset,
        pageOffsetSupport: support,
        chapters
    };
}

// ----------------------------------------------------------------- EPUB side

// The OPF is the book's own manifest. Its <guide> (EPUB 2) names the contents
// page and the start of the text outright, which beats any heuristic.
function readOpfGuide(bookPath) {
    const opf = findFile(bookPath, f => f.endsWith('.opf'));
    if (!opf) return null;
    try {
        const $ = cheerio.load(fs.readFileSync(opf, 'utf-8'), { xmlMode: true });
        const refs = {};
        $('guide reference').each((_, el) => {
            const type = ($(el).attr('type') || '').toLowerCase();
            const href = $(el).attr('href');
            if (type && href && !refs[type]) refs[type] = href.split('#')[0];
        });
        // The manifest names the EPUB 3 nav document outright; hunting for a
        // file called nav.xhtml misses the many books that call it toc.xhtml.
        const navHref = $('manifest item[properties~="nav"]').attr('href');
        const dir = path.dirname(opf);
        return { dir, refs, navPath: navHref ? path.join(dir, decodeURIComponent(navHref)) : null };
    } catch {
        return null;
    }
}

// EPUB 3 says the same thing in the nav document's landmarks list.
function readLandmarks(bookPath, guide) {
    const nav = (guide && guide.navPath && fs.existsSync(guide.navPath))
        ? guide.navPath
        : findFile(bookPath, f => /^(nav|toc)\.x?html?$/i.test(f));
    if (!nav) return null;
    try {
        const $ = cheerio.load(fs.readFileSync(nav, 'utf-8'), { xmlMode: true });
        const refs = {};
        $('nav[epub\\:type="landmarks"] a, nav[*|type="landmarks"] a').each((_, el) => {
            const type = ($(el).attr('epub:type') || '').toLowerCase();
            const href = $(el).attr('href');
            if (type && href && !refs[type]) refs[type] = href.split('#')[0];
        });
        return { dir: path.dirname(nav), refs };
    } catch {
        return null;
    }
}

function findFile(dir, match, depth = 4) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const e of entries) {
        if (e.isFile() && match(e.name)) return path.join(dir, e.name);
    }
    if (depth <= 0) return null;
    for (const e of entries) {
        if (e.isDirectory() && e.name !== 'chapters' && e.name !== 'pages') {
            const found = findFile(path.join(dir, e.name), match, depth - 1);
            if (found) return found;
        }
    }
    return null;
}

// A spine href from the OPF/nav, back to the chapter index the converter gave
// it. Hrefs are relative to whichever file mentioned them, so compare on the
// basename — spine hrefs are unique by filename in practice.
function chapterIndexForHref(chapters, href) {
    if (!href) return null;
    const want = path.basename(decodeURIComponent(href)).toLowerCase();
    const hit = chapters.find(c => c.href &&
        path.basename(decodeURIComponent(c.href)).toLowerCase() === want);
    return hit ? hit.index : null;
}

// Last resort for the contents section: the spine item that is mostly links
// to other spine items.
function looksLikeNavSection(bookPath, chapter) {
    try {
        const file = path.join(bookPath, 'chapters', chapter.file);
        const html = fs.readFileSync(file, 'utf-8');
        const links = (html.match(/<a\s[^>]*href=/gi) || []).length;
        return links >= 5 && links * 40 >= (chapter.wordCount || 0);
    } catch {
        return false;
    }
}

function analyseEpub({ bookPath, chapters, toc }) {
    if (!chapters || !chapters.length) return null;

    const guide = readOpfGuide(bookPath);
    const landmarks = readLandmarks(bookPath, guide);
    const resolve = (src, type) => src && src.refs[type]
        ? chapterIndexForHref(chapters, src.refs[type]) : null;
    const wordsIn = sectionWordCounter(bookPath);

    // --- the contents section
    let tocAt = [];
    const declaredToc = resolve(landmarks, 'toc') ?? resolve(guide, 'toc');
    if (declaredToc != null) tocAt = [declaredToc];
    else {
        const byTitle = chapters.filter(c => /^(table of\s+)?contents$/i.test((c.title || '').trim()));
        if (byTitle.length) tocAt = byTitle.map(c => c.index);
        else {
            const navish = chapters.slice(0, Math.min(chapters.length, 8))
                .find(c => looksLikeNavSection(bookPath, c));
            if (navish) tocAt = [navish.index];
        }
    }

    // Calibre-made EPUBs park the contents at the *end* of the spine. That is
    // a real answer for "where is the TOC", but it says nothing about where
    // the front matter stops, so only a contents in the first half is a floor
    // for the body search.
    const frontToc = tocAt.filter(i => i < chapters.length / 2);
    const afterToc = frontToc.length ? Math.max(...frontToc) : -1;

    const median = medianWords(chapters, wordsIn);
    const floor = Math.max(150, Math.round(median * 0.3));
    // A section the publisher itself points at can still be the title page —
    // "text" in the OPF guide means "start of the linear reading order", not
    // "start of the book". Accept it only if it reads like a real section.
    const plausible = (i) => i != null && i >= 0 && i < chapters.length &&
        !isFrontMatterTitle(chapters[i].title) && wordsIn(chapters[i]) >= Math.min(floor, 300);

    // --- where the body starts
    let contentStart = null, contentStartSource = null;
    const declaredBody = resolve(landmarks, 'bodymatter');
    const declaredText = resolve(guide, 'text');
    if (plausible(declaredBody)) { contentStart = declaredBody; contentStartSource = 'landmarks'; }
    else if (plausible(declaredText)) { contentStart = declaredText; contentStartSource = 'opf-guide'; }

    if (contentStart == null) {
        // Front matter is short and named for what it is. The first section
        // past the contents that is neither wins; the word floor keeps a
        // decorative part-title page from claiming the spot.
        const hit = chapters.find(c => c.index > afterToc &&
            !isFrontMatterTitle(c.title) && !BACK_MATTER.test(c.title || '') &&
            wordsIn(c) >= floor);
        if (hit) { contentStart = hit.index; contentStartSource = 'first-substantial-section'; }
    }
    if (contentStart == null) {
        contentStart = Math.min(chapters.length - 1, afterToc + 1);
        contentStartSource = 'after-contents';
    }

    // --- each chapter's section
    const fromToc = (toc || [])
        .filter(e => e && e.title && (e.level == null || e.level === 0))
        .map(e => {
            const at = chapterIndexForHref(chapters, (e.href || '').split('#')[0]);
            return at == null ? null : { title: e.title.trim(), at, level: e.level || 0, source: 'toc-href' };
        })
        .filter(Boolean);

    const chapterList = fromToc.length ? fromToc : chapters
        .filter(c => c.index >= contentStart)
        .map(c => ({ title: c.title, at: c.index, level: 0, source: 'spine' }));

    return {
        unit: 'section',
        total: chapters.length,
        tocAt,
        contentStart,
        contentStartSource,
        pageOffset: null,
        chapters: chapterList
    };
}

function medianWords(chapters, wordsIn) {
    const counts = chapters.map(wordsIn).filter(n => n > 0).sort((a, b) => a - b);
    return counts.length ? counts[Math.floor(counts.length / 2)] : 0;
}

// chapters.json has carried wordCount only since a later import; books from
// before that have none, and without a length there is no way to tell a
// dedication from a chapter. Count from the chapter file in that case, once
// per section.
function sectionWordCounter(bookPath) {
    const cache = new Map();
    return (chapter) => {
        if (!chapter) return 0;
        if (chapter.wordCount != null) return chapter.wordCount;
        if (cache.has(chapter.index)) return cache.get(chapter.index);
        let n = 0;
        try {
            const html = fs.readFileSync(path.join(bookPath, 'chapters', chapter.file), 'utf-8');
            n = countWords(html.replace(/<[^>]*>/g, ' '));
        } catch { /* a missing chapter file counts as empty */ }
        cache.set(chapter.index, n);
        return n;
    };
}

// -------------------------------------------------------------------- public

/**
 * Work out a book's structure from what the converter just produced.
 *
 * @param {object} o
 * @param {string} o.bookPath   the book's directory in the library
 * @param {string} o.sourcePath the imported file (PDF/EPUB/MOBI) inside it
 * @param {string} o.ext        lowercased extension of the original upload
 * @param {object} o.result     the converter's result bag (toc, chapters, …)
 * @returns {Promise<object|null>} structure, or null when the format has no
 *          addressable structure or detection found nothing worth recording.
 */
async function detect({ bookPath, sourcePath, ext, result }) {
    const toc = result && result.toc;
    const chapters = result && result.chapters;

    if (ext === '.pdf') {
        if (!sourcePath || !fs.existsSync(sourcePath)) return null;
        const structure = await analysePdf({ pdfPath: sourcePath, toc });
        // Page numbers here are the source PDF's. A conversion that produced
        // fewer pages than the PDF has (a truncated or partial pdf2htmlEX run)
        // cannot be addressed by them past its own end, so say so rather than
        // leaving a consumer to assume the two agree.
        const converted = result && result.pageCount;
        if (structure && converted > 0 && converted !== structure.total) {
            structure.readerPages = converted;
        }
        return structure;
    }
    if (ext === '.epub' || ext === '.mobi' || ext === '.azw3') {
        // MOBI/AZW3 are converted to an EPUB that is unpacked into bookPath,
        // so both formats are read the same way from here.
        return analyseEpub({ bookPath, chapters, toc });
    }
    return null;
}

/** detect(), write structure.json, never throw. Returns the structure or null. */
async function detectAndSave(opts) {
    try {
        const structure = await detect(opts);
        if (!structure) return null;
        structure.detectedAt = new Date().toISOString();
        fs.writeFileSync(
            path.join(opts.bookPath, 'structure.json'),
            JSON.stringify(structure, null, 2)
        );
        return structure;
    } catch (err) {
        console.log('Structure detection failed (non-fatal):', err.message);
        return null;
    }
}

/** The few fields worth carrying in the library record. */
function summarize(structure) {
    if (!structure) return null;
    return {
        unit: structure.unit,
        tocAt: structure.tocAt,
        contentStart: structure.contentStart,
        contentStartSource: structure.contentStartSource,
        pageOffset: structure.pageOffset,
        chapterCount: structure.chapters ? structure.chapters.length : 0
    };
}

module.exports = {
    detect, detectAndSave, summarize,
    // exported for tests / backfill
    analysePdf, analyseEpub, findTocPages, folioOf, commonPageOffset,
    isFrontMatterTitle, isJunkTitle, normalizeTitle
};
