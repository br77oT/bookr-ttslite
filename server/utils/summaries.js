/**
 * AI chapter/section summaries: the on-disk cache, the chapter-text extractor
 * and the prompt.
 *
 * Cache location: `library/<bookId>/summaries.json`, i.e. beside the book's own
 * chapters rather than in per-user data. A summary describes the *book*, not
 * the reader, so every account that can open the book gets the cached copy and
 * nobody pays to regenerate it. It also travels with the book directory on
 * export/backup, and is discarded with it on delete.
 *
 * Each entry records a hash of the source text it was made from, so a re-import
 * or a reprocessed chapter marks the summary stale instead of silently
 * describing text that is no longer there.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cheerio = require('cheerio');

/** Chapter text sent to the model, in characters. */
const MAX_CHARS = 60_000;

const FILE = 'summaries.json';

function file(bookDir) {
    return path.join(bookDir, FILE);
}

/** All summaries for a book, keyed by chapter index (as a string). */
function readAll(bookDir) {
    try {
        const raw = fs.readFileSync(file(bookDir), 'utf-8');
        const data = JSON.parse(raw);
        return (data && typeof data.summaries === 'object' && data.summaries) || {};
    } catch {
        return {};   // absent or corrupt — treat as "nothing cached yet"
    }
}

function writeAll(bookDir, summaries) {
    const tmp = file(bookDir) + '.tmp';
    const payload = JSON.stringify({ version: 1, summaries }, null, 2);
    // Write-then-rename: a crash mid-write can't leave a truncated cache that
    // would then read as "no summaries" and silently invite regeneration.
    fs.writeFileSync(tmp, payload, 'utf-8');
    fs.renameSync(tmp, file(bookDir));
}

function get(bookDir, index) {
    return readAll(bookDir)[String(index)] || null;
}

function put(bookDir, index, entry) {
    const all = readAll(bookDir);
    all[String(index)] = entry;
    writeAll(bookDir, all);
    return entry;
}

function remove(bookDir, index) {
    const all = readAll(bookDir);
    const existed = Object.prototype.hasOwnProperty.call(all, String(index));
    delete all[String(index)];
    writeAll(bookDir, all);
    return existed;
}

/** Short, stable fingerprint of the text a summary was generated from. */
function hashText(text) {
    return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * Plain text of one chapter, for the prompt.
 *
 * Reads the same `chapters/chapter_N.html` the reader renders. Scripts, styles
 * and the reader's own page-number markers are dropped; block elements become
 * line breaks so paragraphs and headings survive as structure the model can use.
 * Returns `{ text, truncated, chars }`, or null when the chapter has no file.
 */
function chapterText(bookDir, index) {
    const p = path.join(bookDir, 'chapters', `chapter_${index}.html`);
    if (!fs.existsSync(p)) return null;

    const $ = cheerio.load(fs.readFileSync(p, 'utf-8'));
    $('script, style, .page-marker').remove();
    // Keep paragraph boundaries: cheerio's .text() would run every block
    // together into one wall of words.
    $('p, div, br, h1, h2, h3, h4, h5, h6, li, tr').append('\n');

    const raw = $.root().text()
        .replace(/[ \t ]+/g, ' ')
        .replace(/ *\n[ \n]*/g, '\n')
        .trim();

    const truncated = raw.length > MAX_CHARS;
    return {
        text: truncated ? raw.slice(0, MAX_CHARS) : raw,
        truncated,
        chars: raw.length,
    };
}

/**
 * The summarisation prompt.
 *
 * Constraints worth keeping: the model must work only from the supplied text
 * (it has no other access to the book, and a plausible invention is worse than
 * a thin summary), and the output has to be plain markdown because the reader
 * renders it with a deliberately tiny, escape-first renderer — no HTML, no
 * tables, no code fences.
 */
function buildPrompt({ bookTitle, author, chapterTitle, index, text, truncated, style }) {
    const brief = style === 'brief';
    return [
        `You are summarising one section of a book for a reader who wants to recall or preview it.`,
        ``,
        `Book: ${bookTitle || 'Untitled'}${author ? `\nAuthor: ${author}` : ''}`,
        `Section: ${chapterTitle || `Section ${Number(index) + 1}`}`,
        ``,
        `Write:`,
        brief
            ? `- ONE paragraph of 2-4 sentences capturing what this section covers. ` +
              `No headings, no bullets, no title — just the paragraph.`
            : `- **Summary** — one paragraph (3-6 sentences) on what this section covers.\n` +
              `- **Key points** — 3-6 bullets of the specific claims, events or ideas.\n` +
              `- **Terms** — any technical terms or named entities introduced here, each with a short gloss. Omit this heading entirely if there are none.`,
        ``,
        `Rules:`,
        `- Use ONLY the section text below. If something is unclear, say so rather than inferring it.`,
        `- Never invent facts, names, numbers or citations.`,
        `- Plain markdown only: ## headings, **bold**, and - bullets. No tables, no code fences, no HTML.`,
        `- No preamble, no sign-off, no "here is the summary". Start with the content itself.`,
        truncated
            ? `- NOTE: the section was too long to send in full; you are seeing the beginning of it. Summarise what is here and end with a line saying the section continues beyond this excerpt.`
            : ``,
        ``,
        `--- SECTION TEXT ---`,
        text,
        `--- END SECTION TEXT ---`,
    ].filter(Boolean).join('\n');
}

module.exports = {
    readAll, get, put, remove, writeAll,
    chapterText, buildPrompt, hashText,
    MAX_CHARS,
};
