/**
 * Learning-tools extraction: the AI path.
 *
 * The reader's Learn flyout has two engines. The NLP one runs entirely in the
 * browser over the chapter DOM (see public/js/reader-learn.js) — instant, free,
 * and it knows exactly which element every item came from, so every result can
 * jump back into the text. This module is the other path: it hands the same
 * chapter to Claude (through the ClaudeInBrowserSocket server, as summaries do)
 * to write the "what this code represents" lines the markup can't supply, and
 * to pull out definitions that are stated in prose rather than in a <dl>.
 *
 * The browser still finds the code blocks itself and sends them here numbered,
 * and the model answers by number. That way the AI descriptions attach to real
 * elements in the page instead of to text the model re-typed, and the jump
 * links keep working.
 *
 * Cache location and staleness rules follow summaries.js: `library/<bookId>/
 * learn.json`, beside the book, stamped with a hash of the source text.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'learn.json';

/** Chapter text sent to the model, in characters. */
const MAX_CHARS = 45_000;
/** How much of each code block the model sees. Enough to tell what it does. */
const MAX_SNIPPET_CHARS = 700;
/** Code-heavy chapters get shorter snippets so the prompt stays a sane size. */
const DENSE_BLOCKS = 40;
const DENSE_SNIPPET_CHARS = 350;
/**
 * Blocks per request. A Fluent Python chapter runs to ~90 listings, and a
 * whole-book extraction that quietly stopped describing at 40 would look like
 * the AI had simply missed them, so the cap sits above any real chapter.
 */
const MAX_BLOCKS = 120;

function file(bookDir) {
    return path.join(bookDir, FILE);
}

function readAll(bookDir) {
    try {
        const data = JSON.parse(fs.readFileSync(file(bookDir), 'utf-8'));
        return (data && typeof data.chapters === 'object' && data.chapters) || {};
    } catch {
        return {};   // absent or corrupt — treat as "nothing cached yet"
    }
}

function writeAll(bookDir, chapters) {
    const tmp = file(bookDir) + '.tmp';
    // Write-then-rename, so a crash mid-write can't leave a truncated cache
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, chapters }, null, 2), 'utf-8');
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

function hash(text) {
    return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** Cap a block list for the prompt, trimming each snippet. */
function prepareBlocks(blocks) {
    const list = (Array.isArray(blocks) ? blocks : []).slice(0, MAX_BLOCKS);
    const cap = list.length > DENSE_BLOCKS ? DENSE_SNIPPET_CHARS : MAX_SNIPPET_CHARS;
    return list.map((b, n) => ({
        i: Number.isInteger(b?.i) ? b.i : n,
        label: String(b?.label || '').slice(0, 120),
        snippet: String(b?.snippet || '').slice(0, cap),
    })).filter(b => b.snippet.trim());
}

function buildPrompt({ bookTitle, author, chapterTitle, index, text, truncated, blocks }) {
    const hasBlocks = blocks.length > 0;
    return [
        `You are building study aids for one section of a technical book. The reader wants two things: an index of the code samples saying what each one demonstrates, and the terms the section defines.`,
        ``,
        `Book: ${bookTitle || 'Untitled'}${author ? `\nAuthor: ${author}` : ''}`,
        `Section: ${chapterTitle || `Section ${Number(index) + 1}`}`,
        ``,
        `Reply with ONE JSON object and nothing else — no prose, no markdown, no code fence:`,
        `{"code":[{"i":<number>,"represents":"<one sentence>","concept":"<2-5 word topic>"}],`,
        ` "definitions":[{"term":"<the term>","definition":"<one or two sentences>"}]}`,
        ``,
        `Rules:`,
        hasBlocks
            ? `- "code": one entry per numbered block below, reusing its exact "i". "represents" says what the block demonstrates and why it is there ("Builds the same Coordinate class as a typing.NamedTuple, to contrast it with the plain class"), NOT what the syntax does line by line. "concept" is the idea it teaches, for grouping.`
            : `- "code": return an empty array — this section has no code blocks.`,
        `- "definitions": terms this section actually defines or introduces, in the order they appear. Use the book's own wording where it is already a definition. Skip terms merely mentioned in passing. 0-25 entries.`,
        `- Work ONLY from the text below. Never invent a term, a claim or a description. If a block's purpose is not stated or inferable, set "represents" to "".`,
        `- Plain text inside the JSON strings: no markdown, no newlines, no quotes around terms.`,
        truncated ? `- NOTE: the section text is truncated; describe only what you can see.` : ``,
        ``,
        hasBlocks ? `--- CODE BLOCKS ---` : ``,
        hasBlocks ? blocks.map(b => `[${b.i}] ${b.label ? b.label + '\n' : ''}${b.snippet}`).join('\n\n') : ``,
        hasBlocks ? `--- END CODE BLOCKS ---` : ``,
        ``,
        `--- SECTION TEXT ---`,
        text,
        `--- END SECTION TEXT ---`,
    ].filter(Boolean).join('\n');
}

/**
 * Pull the JSON object out of a model reply. Claude usually answers with bare
 * JSON as asked, but a stray fence or a "Here is the JSON:" line shouldn't cost
 * the user a whole regeneration.
 */
function parseReply(raw) {
    const text = String(raw || '').trim();
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fenced ? fenced[1] : text;
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start === -1 || end <= start) throw new Error('The model did not return JSON.');

    const parsed = JSON.parse(body.slice(start, end + 1));
    const code = Array.isArray(parsed.code) ? parsed.code : [];
    const definitions = Array.isArray(parsed.definitions) ? parsed.definitions : [];

    return {
        code: code
            .filter(c => Number.isInteger(c?.i))
            .map(c => ({
                i: c.i,
                represents: String(c.represents || '').trim().slice(0, 400),
                concept: String(c.concept || '').trim().slice(0, 60),
            })),
        definitions: definitions
            .filter(d => d && String(d.term || '').trim())
            .map(d => ({
                term: String(d.term).trim().slice(0, 80),
                definition: String(d.definition || '').trim().slice(0, 600),
            })),
    };
}

module.exports = {
    readAll, get, put, hash,
    prepareBlocks, buildPrompt, parseReply,
    MAX_CHARS, MAX_BLOCKS,
};
