// Find EPUB books whose stored chapters lost images or text in conversion.
//
// The sentence processor's unmixListingContainers used to drop whole runs of
// a section's content whenever that section held a code listing: a figure, a
// list, the paragraph after the listing — gone from the stored chapter, while
// the extracted source beside it still has them (AI Engineering lost 26 of its
// 162 images and ~680 sentences). Fixed in sentenceProcessor.js; books
// imported before the fix only recover by being converted again
// (scripts/reimport-book.js).
//
// Each chapter is compared with the spine file it came from:
//
//   images — figure-sized <img> / SVG <image> elements in the source vs the
//            stored chapter (see isDecoration).
//   words  — the source's body text vs the stored chapter's. O'Reilly index
//            anchors are dropped from both sides, as the converter does.
//
// A chapter is flagged when it is missing an image, or more than WORD_SLACK of
// its words (and at least MIN_WORDS). Small word gaps are normal: the
// converter collapses some whitespace and decorations.
//
// Usage:
//   node scripts/scan-lost-blocks.js <bookDir>        one book, per chapter
//   node scripts/scan-lost-blocks.js --all            the whole library
//   node scripts/scan-lost-blocks.js --all --brief    one line per book
//   …  [--json]                                        machine-readable
//
// Every flagged chapter is also run through the current converter (nothing is
// written), so the report splits what a re-import would recover from what the
// converter still loses today.

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

const sentenceProcessor = require('../utils/post-processing/sentenceProcessor');

const LIBRARY = path.join(__dirname, '..', 'library');
const SOURCE_ROOTS = ['EPUB', 'OEBPS', 'OPS', 'content', 'text'];
const WORD_SLACK = 0.02;
const MIN_WORDS = 15;

const readJSON = (f) => JSON.parse(fs.readFileSync(f, 'utf-8'));

function* walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* walk(full);
        else yield full;
    }
}

/** Every source HTML file, keyed by its path relative to each root's tree. */
function sourceFiles(bookDir) {
    const files = [];
    for (const root of SOURCE_ROOTS.map(d => path.join(bookDir, d)).filter(d => fs.existsSync(d))) {
        for (const f of walk(root)) if (/\.x?html?$/i.test(f)) files.push(f);
    }
    return files;
}

/** The source file a chapter came from: its spine href, matched from the end. */
function findSource(files, href) {
    if (!href) return null;
    const want = decodeURIComponent(href.split('#')[0]).replace(/\\/g, '/');
    return files.find(f => f.replace(/\\/g, '/').endsWith('/' + want)) || null;
}

function countWords(text) {
    return (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
}

// Bullet icons and other inline ornaments (Effective Python puts a 12px square
// before every list item) are lost to ordinary sentence splitting, which
// rebuilds a paragraph from its text. Harmless, and not what this scan is
// for: only figure-sized images count.
const DECORATION_PX = 64;
function isDecoration($img) {
    if ($img.attr('role') === 'presentation') return true;
    const w = parseInt($img.attr('width'), 10), h = parseInt($img.attr('height'), 10);
    return (w > 0 && w < DECORATION_PX) || (h > 0 && h < DECORATION_PX);
}

function measure(html, xml) {
    const $ = cheerio.load(html, { xmlMode: xml, decodeEntities: true });
    $('a[data-type="indexterm"]').remove();
    $('script, style, head').remove();
    // Blocks are separate on the page; their text must not run together when
    // counted ("…Backpropagation</dt><dd>An…" is two words, not one).
    $('p, div, li, dt, dd, td, th, h1, h2, h3, h4, h5, h6, caption, figcaption, blockquote, pre, br').after(' ');
    const body = $('body').length ? $('body') : $.root();
    return {
        images: body.find('img, image').filter((i, el) => !isDecoration($(el))).length,
        words: countWords(body.text()),
    };
}

// The chapter step of utils/converters/epub.js, without writing anything:
// what a re-import would store for this source file today.
const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img',
    'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
function convertNow(xhtml) {
    const $ = cheerio.load(xhtml, { xmlMode: true });
    $('a[data-type="indexterm"]').each((_, el) => { $(el).replaceWith($(el).contents()); });
    const body = ($('body').html() || $.html()).replace(/<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)\s*\/>/g,
        (m, tag, attrs) => VOID_ELEMENTS.has(tag.toLowerCase()) ? m : `<${tag}${attrs}></${tag}>`);
    return sentenceProcessor.processChapter(`<!DOCTYPE html><html><head></head><body>\n${body}\n</body></html>`, 0, 0).html;
}

function scanBook(bookDir) {
    const out = { dir: bookDir, name: path.basename(bookDir), chapters: [], lostImages: 0, lostWords: 0,
        sourceImages: 0, sourceWords: 0, recoverImages: 0, recoverWords: 0 };
    let chapters;
    try { chapters = readJSON(path.join(bookDir, 'chapters.json')); }
    catch { return { ...out, error: 'no chapters.json' }; }
    const files = sourceFiles(bookDir);
    if (!files.length) return { ...out, skipped: 'no extracted source (not an EPUB)' };

    let matched = 0;
    for (const ch of chapters) {
        if (!ch.file) continue;
        const src = findSource(files, ch.href);
        if (!src) continue;
        let stored;
        try { stored = fs.readFileSync(path.join(bookDir, 'chapters', ch.file), 'utf-8'); } catch { continue; }
        matched++;
        const xhtml = fs.readFileSync(src, 'utf-8');
        const a = measure(xhtml, true);
        const b = measure(stored, false);
        out.sourceImages += a.images;
        out.sourceWords += a.words;
        const lostImages = Math.max(0, a.images - b.images);
        const lostWords = Math.max(0, a.words - b.words);
        const wordsFlag = lostWords >= MIN_WORDS && lostWords > a.words * WORD_SLACK;
        if (lostImages || wordsFlag) {
            // What converting again would bring back: some losses (inline
            // formula images inside a paragraph) the current converter still makes.
            let now;
            try { now = measure(convertNow(xhtml), false); } catch { now = b; }
            const recoverImages = Math.max(0, Math.min(a.images, now.images) - b.images);
            const recoverWords = wordsFlag ? Math.max(0, Math.min(a.words, now.words) - b.words) : 0;
            out.lostImages += lostImages;
            out.lostWords += wordsFlag ? lostWords : 0;
            out.recoverImages += recoverImages;
            out.recoverWords += recoverWords;
            out.chapters.push({ index: ch.index, title: ch.title || '', href: ch.href,
                images: [a.images, b.images, now.images], words: [a.words, b.words, now.words] });
        }
    }
    if (!matched) return { ...out, skipped: 'no chapter matched a source file' };
    return out;
}

function report(r, { brief }) {
    console.log(`\n${r.name}`);
    if (r.error || r.skipped) { console.log(`  ${r.error || r.skipped}`); return; }
    console.log(`  lost: ${r.lostImages} of ${r.sourceImages} images, ~${r.lostWords} of ${r.sourceWords} words`
        + ` in ${r.chapters.length} chapter${r.chapters.length === 1 ? '' : 's'}`);
    if (r.chapters.length) console.log(`  a re-import recovers: ${r.recoverImages} images, ~${r.recoverWords} words`);
    if (brief) return;
    for (const c of r.chapters) {
        const pct = c.words[0] ? Math.round((1 - c.words[1] / c.words[0]) * 100) : 0;
        console.log(`  ch ${String(c.index).padStart(3)}  images ${c.images[1]}/${c.images[0]} (now ${c.images[2]})`
            + `  words ${c.words[1]}/${c.words[0]} (-${pct}%, now ${c.words[2]})  ${c.title}`);
    }
}

function main() {
    const args = process.argv.slice(2);
    const flag = (n) => args.includes(n);
    let dirs;
    if (flag('--all')) {
        dirs = fs.readdirSync(LIBRARY, { withFileTypes: true })
            .filter(e => e.isDirectory())
            .map(e => path.join(LIBRARY, e.name));
    } else {
        const target = args.find(a => !a.startsWith('--'));
        if (!target) {
            console.error('Usage: node scripts/scan-lost-blocks.js <bookDir> | --all [--brief] [--json]');
            process.exit(1);
        }
        dirs = [path.resolve(target)];
    }

    const results = dirs.map(scanBook);
    if (flag('--json')) { console.log(JSON.stringify(results, null, 2)); return; }

    const hit = results.filter(r => r.error || r.lostImages || r.lostWords);
    if (dirs.length === 1) { report(results[0], { brief: flag('--brief') }); return; }
    for (const r of hit) report(r, { brief: flag('--brief') });
    const epubs = results.filter(r => !r.skipped && !r.error).length;
    console.log(`\n${hit.length} of ${epubs} EPUB books lost something (${results.length - epubs} without a source skipped).`);
    const score = (r) => r.recoverImages * 200 + r.recoverWords;
    const fixable = hit.filter(r => !r.error && score(r) > 0).sort((a, b) => score(b) - score(a));
    if (fixable.length) {
        console.log('\nA re-import recovers content (node scripts/reimport-book.js library/<dir> --write):');
        for (const r of fixable) console.log(`  +${String(r.recoverImages).padStart(4)} img  +${String(r.recoverWords).padStart(6)} words  ${r.name}`);
    }
    const stuck = hit.filter(r => !r.error && (r.lostImages > r.recoverImages || r.lostWords > r.recoverWords * 2));
    if (stuck.length) {
        console.log('\nStill lost with the current converter (re-importing will not help):');
        for (const r of stuck) console.log(`  ${String(r.lostImages - r.recoverImages).padStart(5)} img  ${String(Math.max(0, r.lostWords - r.recoverWords)).padStart(6)} words  ${r.name}`);
    }
}

if (require.main === module) main();

module.exports = { scanBook, measure, convertNow, sourceFiles, findSource };
