// Re-running sentence processing over an already-imported book, in place.
//
// Why this exists: `pre` was added to the sentence processor's text containers
// long after the first books were imported (see sentenceProcessor.js), so a
// book stored before that has code listings with no sentence wrappers inside
// them. The player only ever sees `[data-sentence]` elements, so those lines
// are silently unreadable — no TTS, and nothing for "Skip code" to skip.
//
// The stored chapters/chapter_N.html already contain <span class="sentence">
// wrappers; stripping those recovers the raw converter HTML, which is fed back
// through the (now fixed) processor.
//
// Shared by scripts/reprocess-book-sentences.js and the /fix page's endpoints.

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');
const sentenceProcessor = require('./post-processing/sentenceProcessor');

/** Recover the pre-sentence-processing HTML by unwrapping every sentence span. */
function stripSentenceSpans(html) {
    const $ = cheerio.load(html, { decodeEntities: false });
    $('span.sentence').each((i, el) => {
        const $el = $(el);
        $el.replaceWith($el.contents());
    });
    // Mirror the epub.js converter fix: unwrap EPUB index-entry anchors
    // (self-closing in the source XHTML) that swallowed following content
    // when parsed as HTML and made whole paragraphs render as links.
    $('a[data-type="indexterm"]').each((i, el) => {
        const $el = $(el);
        $el.replaceWith($el.contents());
    });
    return $.html();
}

const readChapters = (bookDir) =>
    JSON.parse(fs.readFileSync(path.join(bookDir, 'chapters.json'), 'utf-8'));

/**
 * Does this book have code listings the player cannot see?
 *
 * A <pre> that holds text but carries no data-sentence is a listing that was
 * stored before the fix. Cheap enough to run over the whole library: it is a
 * regex over each chapter's HTML, no parsing.
 *
 * Books converted by pdf2htmlEX have no <pre> at all — their code is found in
 * the browser by the font detector — so they are never "affected" here.
 */
function inspectBook(bookDir) {
    const out = { preBlocks: 0, preUnwrapped: 0, chapters: [] };
    let chapters;
    try { chapters = readChapters(bookDir); } catch { return { ...out, error: 'No chapters.json' }; }
    for (const ch of chapters) {
        if (!ch.file) continue;
        const file = path.join(bookDir, 'chapters', ch.file);
        let html;
        try { html = fs.readFileSync(file, 'utf-8'); } catch { continue; }
        const blocks = html.match(/<pre[\s>][\s\S]*?<\/pre>/gi) || [];
        if (!blocks.length) continue;
        const unwrapped = blocks.filter(b =>
            !b.includes('data-sentence') && b.replace(/<[^>]*>/g, '').trim().length > 0);
        out.preBlocks += blocks.length;
        out.preUnwrapped += unwrapped.length;
        if (unwrapped.length) out.chapters.push({ index: ch.index, title: ch.title || '', unwrapped: unwrapped.length });
    }
    out.affected = out.preUnwrapped > 0;
    return out;
}

/**
 * Re-run the processor over a book's chapters.
 *
 * Sentence numbering runs globally across chapters (matching the EPUB import),
 * so `startSentence` is rewritten in step. With `only`, that chapter keeps its
 * existing start and later chapters' starts go stale if its count changes —
 * prefer full runs.
 *
 * `write: false` is a dry run: it reports the counts and changes nothing.
 */
function reprocessBook(bookDir, { write = false, only = null, onChapter = null } = {}) {
    const chaptersDir = path.join(bookDir, 'chapters');
    const chaptersJsonPath = path.join(bookDir, 'chapters.json');
    const chapters = readChapters(bookDir);

    const result = { chapters: [], changed: 0, before: 0, after: 0, wrote: !!write };
    let globalIndex = 0;

    for (const ch of chapters) {
        if (only !== null && ch.index !== only) continue;
        if (!ch.file) continue;

        const filePath = path.join(chaptersDir, ch.file);
        if (!fs.existsSync(filePath)) {
            result.chapters.push({ index: ch.index, title: ch.title || '', missing: true });
            globalIndex += ch.sentenceCount || 0;
            continue;
        }

        const rawHtml = stripSentenceSpans(fs.readFileSync(filePath, 'utf-8'));
        const startIdx = only !== null ? (ch.startSentence || 0) : globalIndex;
        const processed = sentenceProcessor.processChapter(rawHtml, ch.index, startIdx);

        const before = ch.sentenceCount || 0;
        const after = processed.sentences.length;
        result.before += before;
        result.after += after;
        if (after !== before) result.changed++;
        const row = { index: ch.index, title: ch.title || '', before, after };
        result.chapters.push(row);
        if (onChapter) onChapter(row);

        if (write) {
            fs.writeFileSync(filePath, processed.html);
            const sentencesFile = ch.sentencesFile || `sentences_${ch.index}.json`;
            fs.writeFileSync(path.join(chaptersDir, sentencesFile),
                JSON.stringify(processed.sentences, null, 2));
            ch.sentenceCount = after;
            ch.startSentence = startIdx;
        }
        globalIndex = startIdx + after;
    }

    if (write && only === null) {
        fs.writeFileSync(chaptersJsonPath, JSON.stringify(chapters, null, 2));
        result.totalSentences = result.after;
    }
    return result;
}

/**
 * Keep the library index's totalSentences in sync (the book progress bar).
 * The index lives next to the book folders: library/metadata.json.
 */
function updateTotalSentences(bookDir, total) {
    const metadataPath = path.join(path.dirname(path.resolve(bookDir)), 'metadata.json');
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf-8'));
    const bookId = path.basename(path.resolve(bookDir));
    const book = (metadata.books || []).find(b => b.id === bookId);
    if (!book) return false;
    book.totalSentences = total;
    fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2));
    return true;
}

// ---- Carrying notes across a renumbering --------------------------------
// Reprocessing renumbers every sentence, and notes, bookmarks, Things to
// Remember and the saved reading position are all keyed by sentence number.
// The text is the stable thing: the old (say, merged) sentence begins with
// the new sentence it was split from, so a note follows its words by
// matching the old sentence's text against the new sentences of the chapter.

/** Every chapter's sentence list, keyed by chapter index. */
function readSentenceFiles(bookDir) {
    const out = {};
    let chapters;
    try { chapters = readChapters(bookDir); } catch { return out; }
    for (const ch of chapters) {
        const file = path.join(bookDir, 'chapters', ch.sentencesFile || `sentences_${ch.index}.json`);
        try { out[ch.index] = JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { /* no file */ }
    }
    return out;
}

const normText = (t) => String(t || '').replace(/\s+/g, ' ').trim();

/**
 * A function (chapterIndex, oldSentenceIndex) => { index, pos } | null,
 * where `index` is the new data-sentence value and `pos` its place in the
 * chapter (what the player and the URL hash count in). `fallbackText` stands
 * in for the old sentence when it is unknown (a note carries its own quote).
 */
function buildRemapper(oldByChapter, newByChapter) {
    const oldIndex = {};
    for (const [ch, list] of Object.entries(oldByChapter)) {
        oldIndex[ch] = new Map(list.map(s => [s.index, normText(s.text)]));
    }
    return function remap(chapterIndex, oldSentenceIndex, fallbackText = '') {
        const news = newByChapter[chapterIndex];
        if (!news) return null;
        const oldText = oldIndex[chapterIndex]?.get(oldSentenceIndex) || normText(fallbackText);
        if (!oldText) return null;
        let best = null;
        news.forEach((s, pos) => {
            const t = normText(s.text);
            if (!t) return;
            if (oldText.startsWith(t) || t.startsWith(oldText)) {
                const score = Math.min(t.length, oldText.length);
                if (!best || score > best.score) best = { index: s.index, pos, score };
            }
        });
        return best ? { index: best.index, pos: best.pos } : null;
    };
}

/**
 * Point a user's bookmarks/notes/remember record for one book at the new
 * sentence numbers, in place. Returns how many entries were and were not
 * matched; an unmatched entry keeps its old number.
 */
function remapRecord(rec, remap, { isCurrent = () => false } = {}) {
    const out = { matched: 0, unmatched: 0, kept: 0 };
    for (const kind of ['bookmarks', 'notes', 'remember']) {
        for (const e of rec?.[kind] || []) {
            if (!Number.isInteger(e.sentenceIndex)) continue;
            // An entry written since the renumbering (a note made in a tab
            // that already had the new chapters) is right as it is.
            if (isCurrent(e)) { out.kept++; continue; }
            const r = remap(e.chapterIndex, e.sentenceIndex, e.text);
            if (!r) { out.unmatched++; continue; }
            e.sentenceIndex = r.index;
            if (Number.isInteger(e.sentenceEndIndex)) {
                const end = remap(e.chapterIndex, e.sentenceEndIndex);
                e.sentenceEndIndex = end ? end.index : r.index;
            }
            out.matched++;
        }
    }
    return out;
}

/**
 * The saved reading position counts sentences by place in the chapter, not
 * by data-sentence value. Returns the new place, or null when it can't tell.
 */
function remapPosition(pos, oldByChapter, remap) {
    if (!pos || !Number.isInteger(pos.chapterIndex)) return null;
    const old = oldByChapter[pos.chapterIndex]?.[pos.sentenceIndex || 0];
    if (!old) return null;
    const r = remap(pos.chapterIndex, old.index);
    return r ? r.pos : null;
}

module.exports = { inspectBook, reprocessBook, updateTotalSentences, stripSentenceSpans,
                   readSentenceFiles, buildRemapper, remapRecord, remapPosition };
