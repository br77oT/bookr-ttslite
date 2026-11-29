/**
 * Chapter reports: many small summaries anchored to the text they describe.
 *
 * summaries.js writes *one* paragraph about a whole section. This is the other
 * shape of the same idea — the chapter cut into units, each unit given a title
 * and a sentence or three, and every result carrying the `data-sentence` range
 * it came from so the reader can draw it in the margin beside its own
 * paragraphs and jump back into the book from it.
 *
 * Three kinds, all sharing one pipeline:
 *   sections    — cut at headings (or at page boundaries in a PDF import)
 *   paragraphs  — cut every N paragraphs, N = 3 by default
 *   outline     — one hierarchical outline of the chapter, each entry anchored
 *
 * The anchoring is the point, and it is why the model never invents an anchor:
 * this module cuts the chapter into numbered units from the DOM (which already
 * carries `data-sentence` on every sentence), sends the model those numbers,
 * and requires it to answer by number. Same contract learn.js uses for code
 * blocks. A unit number that comes back unrecognised is dropped rather than
 * guessed at.
 *
 * Cache location and staleness rules follow summaries.js: `library/<bookId>/
 * reports.json`, beside the book, each report stamped with a hash of the text
 * it was made from.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cheerio = require('cheerio');

const FILE = 'reports.json';

const KINDS = ['sections', 'paragraphs', 'outline'];

/** Paragraphs per unit for the `paragraphs` report, when the caller says nothing. */
const DEFAULT_GROUP_SIZE = 3;

/**
 * A PDF import has no <p> at all — pdf2htmlEX emits absolutely positioned line
 * boxes — so "every 3 paragraphs" has to become "every N sentences". Four
 * sentences is about a paragraph in the books in this library.
 */
const SENTENCES_PER_PARAGRAPH = 4;

/** Text of one unit sent to the model, in characters. */
const MAX_UNIT_CHARS = 4_000;
/** Units per Claude job, and the character budget for one job's passages. */
const MAX_UNITS_PER_BATCH = 12;
const MAX_BATCH_CHARS = 24_000;
/** Whole-chapter text for the outline pass. */
const MAX_OUTLINE_CHARS = 45_000;
/** A unit shorter than this is furniture (a stray heading, a page number). */
const MIN_UNIT_CHARS = 120;

// ---------------------------------------------------------------- the cache

function file(bookDir) {
    return path.join(bookDir, FILE);
}

/** Every report for a book: `{ "<chapterIndex>": { "<kind>": report } }`. */
function readAll(bookDir) {
    try {
        const data = JSON.parse(fs.readFileSync(file(bookDir), 'utf-8'));
        return (data && typeof data.reports === 'object' && data.reports) || {};
    } catch {
        return {};   // absent or corrupt — treat as "nothing cached yet"
    }
}

function writeAll(bookDir, reports) {
    const tmp = file(bookDir) + '.tmp';
    // Write-then-rename: a crash mid-write can't leave a truncated cache that
    // would then read as "no reports" and silently invite regeneration.
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, reports }, null, 2), 'utf-8');
    fs.renameSync(tmp, file(bookDir));
}

function get(bookDir, index, kind) {
    return (readAll(bookDir)[String(index)] || {})[kind] || null;
}

function put(bookDir, index, kind, report) {
    const all = readAll(bookDir);
    const chapter = all[String(index)] || (all[String(index)] = {});
    chapter[kind] = report;
    writeAll(bookDir, all);
    return report;
}

function remove(bookDir, index, kind) {
    const all = readAll(bookDir);
    const chapter = all[String(index)];
    if (!chapter) return false;
    const existed = Object.prototype.hasOwnProperty.call(chapter, kind);
    delete chapter[kind];
    if (!Object.keys(chapter).length) delete all[String(index)];
    writeAll(bookDir, all);
    return existed;
}

/** Short, stable fingerprint of the text a report was generated from. */
function hashText(text) {
    return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

// ----------------------------------------------------------- cutting it up

function loadChapter(bookDir, index) {
    const p = path.join(bookDir, 'chapters', `chapter_${index}.html`);
    if (!fs.existsSync(p)) return null;
    const $ = cheerio.load(fs.readFileSync(p, 'utf-8'));
    $('script, style, .page-marker').remove();
    return $;
}

/**
 * Every tag in the chapter in document order.
 *
 * Written out rather than leaning on a union selector because the order of the
 * headings relative to the sentences between them is the whole basis of the
 * section cut — it must be document order, not whatever the selector engine
 * chooses to return.
 */
function walkTags($, node, visit) {
    for (const child of $(node).contents().toArray()) {
        if (child.type !== 'tag') continue;
        visit(child);
        walkTags($, child, visit);
    }
}

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * The chapter as an ordered list of sentences: `{ index, text }`.
 *
 * pdf2htmlEX breaks one sentence across several line boxes that all carry the
 * same `data-sentence`, so consecutive repeats are stitched back together —
 * otherwise a PDF chapter looks like thousands of three-word sentences and
 * every unit boundary lands in the middle of a line.
 */
function sentenceStream($, events) {
    const out = [];
    for (const ev of events) {
        if (ev.type !== 'sentence') continue;
        const last = out[out.length - 1];
        if (last && last.index === ev.index) {
            last.text = norm(`${last.text} ${ev.text}`);
            continue;
        }
        out.push({ index: ev.index, text: ev.text, para: ev.para, section: ev.section });
    }
    return out;
}

/**
 * One pass over the chapter producing the events the three cuts all need:
 * headings (section boundaries), page containers (the PDF fallback for the
 * same), and sentences tagged with the <p> they live in.
 */
function chapterEvents($) {
    const events = [];
    let headings = 0;
    let pages = 0;

    walkTags($, 'body', (node) => {
        const tag = String(node.tagName || '').toLowerCase();
        const cls = String(node.attribs?.class || '');

        if (/^h[1-6]$/.test(tag)) {
            events.push({ type: 'heading', level: Number(tag[1]), el: node, text: norm($(node).text()) });
            headings++;
            return;
        }
        if (/\bpage-container\b/.test(cls)) {
            events.push({ type: 'page', el: node, page: node.attribs?.['data-page'] || null });
            pages++;
            return;
        }
        const raw = node.attribs?.['data-sentence'];
        if (raw != null) {
            const index = parseInt(raw, 10);
            if (!Number.isInteger(index)) return;
            const p = $(node).closest('p');
            events.push({
                type: 'sentence',
                index,
                text: norm($(node).text()),
                para: p.length ? p[0] : null,
            });
        }
    });

    return { events, headings, pages };
}

/** Trim a unit's text to what the model needs to summarise it. */
function unitText(sentences) {
    const full = sentences.map(s => s.text).filter(Boolean).join(' ');
    return full.length > MAX_UNIT_CHARS ? full.slice(0, MAX_UNIT_CHARS) + '…' : full;
}

/**
 * @param {boolean} named  Is the label a real name (a heading, a page) rather
 *   than a positional one this module made up ("Paragraphs 4–6")? Only named
 *   labels are shown to the model: a made-up one next to the passage number is
 *   a second number for it to cite, and it will sometimes cite that instead.
 */
function makeUnit(n, label, sentences, named = false) {
    return {
        n,
        label,
        named,
        startSentence: sentences[0].index,
        endSentence: sentences[sentences.length - 1].index,
        sentenceCount: sentences.length,
        text: unitText(sentences),
    };
}

/** Drop units too short to be worth a summary, and renumber what survives. */
function compact(units) {
    return units
        .filter(u => u.text.length >= MIN_UNIT_CHARS)
        .map((u, i) => ({ ...u, n: i + 1 }));
}

function sectionCut($, events) {
    const out = [];
    let current = null;
    const flush = () => { if (current?.sentences.length) out.push(current); current = null; };

    for (const ev of events) {
        if (ev.type === 'heading') {
            flush();
            current = { label: ev.text || 'Untitled', level: ev.level, sentences: [] };
        } else if (ev.type === 'sentence') {
            if (!current) current = { label: 'Opening', level: 1, sentences: [] };
            const last = current.sentences[current.sentences.length - 1];
            if (last && last.index === ev.index) { last.text = norm(`${last.text} ${ev.text}`); continue; }
            current.sentences.push({ index: ev.index, text: ev.text });
        }
    }
    flush();

    return out.map((s, i) => ({ ...makeUnit(i + 1, s.label, s.sentences, true), level: s.level }));
}

function pageCut($, events) {
    const out = [];
    let current = null;
    const flush = () => { if (current?.sentences.length) out.push(current); current = null; };

    for (const ev of events) {
        if (ev.type === 'page') {
            flush();
            current = { label: ev.page ? `Page ${ev.page}` : 'Page', sentences: [] };
        } else if (ev.type === 'sentence') {
            if (!current) current = { label: 'Opening', sentences: [] };
            const last = current.sentences[current.sentences.length - 1];
            if (last && last.index === ev.index) { last.text = norm(`${last.text} ${ev.text}`); continue; }
            current.sentences.push({ index: ev.index, text: ev.text });
        }
    }
    flush();

    return out.map((s, i) => makeUnit(i + 1, s.label, s.sentences, true));
}

/** Consecutive sentences sharing a <p> ancestor, as a list of paragraphs. */
function paragraphsOf(stream) {
    const paras = [];
    let current = null;
    for (const s of stream) {
        if (!current || current.key !== s.para || s.para === null) {
            current = { key: s.para, sentences: [] };
            paras.push(current);
        }
        current.sentences.push(s);
    }
    return paras;
}

function paragraphCut(stream, groupSize) {
    const withPara = stream.filter(s => s.para).length;
    // Under half the sentences sitting in a <p> means the chapter has no
    // paragraph markup worth the name — a PDF import. Cut by sentence run
    // instead and say so, rather than emitting one unit per line box.
    if (!stream.length) return { mode: 'empty', units: [] };

    if (withPara / stream.length < 0.5) {
        const per = Math.max(2, groupSize * SENTENCES_PER_PARAGRAPH);
        const units = [];
        for (let i = 0; i < stream.length; i += per) {
            const chunk = stream.slice(i, i + per);
            units.push(makeUnit(units.length + 1, `Sentences ${chunk[0].index}–${chunk[chunk.length - 1].index}`, chunk));
        }
        return { mode: 'sentences', units, per };
    }

    const paras = paragraphsOf(stream);
    const units = [];
    for (let i = 0; i < paras.length; i += groupSize) {
        const group = paras.slice(i, i + groupSize);
        const sentences = group.flatMap(p => p.sentences);
        if (!sentences.length) continue;
        const first = i + 1;
        const last = Math.min(i + groupSize, paras.length);
        const label = first === last ? `Paragraph ${first}` : `Paragraphs ${first}–${last}`;
        units.push(makeUnit(units.length + 1, label, sentences));
    }
    return { mode: 'paragraphs', units };
}

/**
 * Cut one chapter into the numbered units a report is built from.
 *
 * @returns {{mode: string, units: Array, chars: number, note: string|null}|null}
 *   null when the chapter file is missing.
 */
function chapterUnits(bookDir, index, kind, options = {}) {
    const $ = loadChapter(bookDir, index);
    if (!$) return null;

    const groupSize = Math.max(1, Math.min(10, Number(options.groupSize) || DEFAULT_GROUP_SIZE));
    const { events, headings } = chapterEvents($);
    const stream = sentenceStream($, events);

    let mode;
    let units;
    let note = null;

    if (kind === 'sections') {
        units = compact(sectionCut($, events));
        mode = 'headings';
        if (units.length < 2) {
            // Either a chapter with no internal headings (common in fiction and
            // in EPUBs that only mark the chapter title) or a PDF import with
            // none at all. Pages are the only real boundary left in a PDF; in
            // an EPUB, fall back to paragraph groups so the button still does
            // something useful instead of returning the chapter as one lump.
            const byPage = compact(pageCut($, events));
            if (byPage.length >= 2) {
                units = byPage;
                mode = 'pages';
                note = 'This chapter has no headings, so it was cut at page boundaries.';
            } else {
                const cut = paragraphCut(stream, 6);
                if (cut.units.length >= 2) {
                    units = compact(cut.units);
                    mode = `fallback-${cut.mode}`;
                    note = 'This chapter has no headings, so it was cut into equal parts.';
                }
            }
        }
    } else if (kind === 'paragraphs') {
        const cut = paragraphCut(stream, groupSize);
        units = compact(cut.units);
        mode = cut.mode;
        if (cut.mode === 'sentences') {
            note = `This book has no paragraph markup (a PDF import), so it was cut every ${cut.per} sentences.`;
        }
    } else if (kind === 'outline') {
        // The outline reads the whole chapter and answers with points that cite
        // a paragraph number, so its units are the anchors, not the questions.
        const cut = paragraphCut(stream, 1);
        units = compact(cut.units);
        mode = cut.mode;
    } else {
        return null;
    }

    const chars = units.reduce((n, u) => n + u.text.length, 0);
    return { mode, units, chars, note, groupSize, sentences: stream.length };
}

// -------------------------------------------------------------- the prompts

/**
 * Split units into Claude jobs. The socket server runs one job at a time, so
 * batches are about keeping any single prompt answerable, not about
 * parallelism: a model asked for forty summaries in one go starts shortening
 * the later ones.
 */
function batchUnits(units, maxUnits = MAX_UNITS_PER_BATCH, maxChars = MAX_BATCH_CHARS) {
    const batches = [];
    let current = [];
    let chars = 0;
    for (const u of units) {
        if (current.length && (current.length >= maxUnits || chars + u.text.length > maxChars)) {
            batches.push(current);
            current = [];
            chars = 0;
        }
        current.push(u);
        chars += u.text.length;
    }
    if (current.length) batches.push(current);
    return batches;
}

const KIND_NOUN = {
    sections: 'section',
    paragraphs: 'passage',
    outline: 'passage',
};

function passageBlock(units, kind) {
    const noun = (KIND_NOUN[kind] || 'passage').toUpperCase();
    return units.map(u =>
        `--- ${noun} ${u.n}${u.named && u.label ? ` (${u.label})` : ''} ---\n${u.text}`
    ).join('\n\n');
}

/**
 * Prompt for one batch of section/paragraph units.
 *
 * JSON rather than prose because every answer has to attach to a unit number —
 * a model writing free text drifts into "the next part discusses…" and the
 * anchor is lost. Nothing but the array is asked for, and the parser is
 * forgiving about fences anyway.
 */
function buildBatchPrompt({ bookTitle, author, chapterTitle, kind, units, batchNumber, batchCount }) {
    const noun = KIND_NOUN[kind] || 'passage';
    return [
        `You are indexing one chapter of a book so a reader can skim it, or find their way back to a part they half-remember.`,
        ``,
        `Book: ${bookTitle || 'Untitled'}${author ? `\nAuthor: ${author}` : ''}`,
        `Chapter: ${chapterTitle || `Chapter ${(Number(batchNumber) || 1)}`}`,
        batchCount > 1 ? `This is part ${batchNumber} of ${batchCount} of the chapter.` : ``,
        ``,
        `Below are ${units.length} numbered ${noun}s, in reading order. For EACH one, write:`,
        `- "title": a label of at most 6 words for what it covers. Not a sentence, no full stop.`,
        `- "summary": 1 to 3 sentences (at most 45 words) saying what it actually says — the claim, the step, the event — not that it "discusses" something.`,
        ``,
        `Rules:`,
        `- Use ONLY the text of that ${noun}. Never invent facts, names, numbers or citations.`,
        `- Cover every ${noun} given, in order, using the same numbers.`,
        `- If a ${noun} is only a code listing, a table or boilerplate, say so in one short sentence.`,
        `- Plain text in every field: no markdown, no quotation marks around the title, no line breaks.`,
        ``,
        `Answer with a JSON array and NOTHING else — no preamble, no code fence, no closing remark:`,
        `[{"unit": 1, "title": "...", "summary": "..."}]`,
        ``,
        passageBlock(units, kind),
    ].filter(Boolean).join('\n');
}

/**
 * Prompt for the whole-chapter outline. Anchors work the same way: the model
 * cites the paragraph number a point starts at, and the server turns that into
 * a sentence index.
 */
function buildOutlinePrompt({ bookTitle, author, chapterTitle, units, truncated }) {
    const shown = [];
    let chars = 0;
    for (const u of units) {
        if (chars + u.text.length > MAX_OUTLINE_CHARS) break;
        shown.push(u);
        chars += u.text.length;
    }
    const cut = truncated || shown.length < units.length;

    return [
        `You are writing the outline of one chapter of a book — the contents page it never had.`,
        ``,
        `Book: ${bookTitle || 'Untitled'}${author ? `\nAuthor: ${author}` : ''}`,
        `Chapter: ${chapterTitle || 'Untitled chapter'}`,
        ``,
        `The chapter is below as numbered paragraphs, in reading order. Produce a hierarchical outline of between 6 and 25 entries. For each entry give:`,
        `- "level": 1 for a main part of the chapter, 2 for a point inside it, 3 for a detail. Start at 1.`,
        `- "title": at most 10 words, saying what that part covers. Not a sentence.`,
        `- "summary": one sentence (at most 30 words) on what it says. May be empty for a level-1 heading that only groups the entries under it.`,
        `- "unit": the number written after the word PASSAGE at the start of the paragraph where that part BEGINS. Only numbers that appear below are valid.`,
        ``,
        `Rules:`,
        `- Entries must be in reading order, and "unit" must never go backwards.`,
        `- Use ONLY the text below. Never invent facts, names or numbers.`,
        `- Plain text in every field: no markdown, no numbering of your own, no line breaks.`,
        cut ? `- NOTE: the chapter was too long to send in full; you are seeing the start of it. Outline what is here.` : ``,
        ``,
        `Answer with a JSON array and NOTHING else — no preamble, no code fence, no closing remark:`,
        `[{"level": 1, "title": "...", "summary": "...", "unit": 1}]`,
        ``,
        passageBlock(shown, 'outline'),
    ].filter(Boolean).join('\n');
}

// -------------------------------------------------------- reading it back

/**
 * Pull a JSON array out of a model reply.
 *
 * Tolerant on purpose: a fenced block, a sentence of preamble and a trailing
 * comma are all things a model does occasionally, and none of them are a
 * reason to throw away a minute of work.
 */
function parseJsonArray(raw) {
    let s = String(raw || '').trim();
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) s = fence[1].trim();

    const a = s.indexOf('[');
    const b = s.lastIndexOf(']');
    if (a === -1 || b <= a) return null;
    const body = s.slice(a, b + 1);

    try { return JSON.parse(body); } catch { /* try once more, below */ }
    try { return JSON.parse(body.replace(/,\s*([\]}])/g, '$1')); } catch { return null; }
}

const clean = (v, max) => {
    const t = norm(v).replace(/^["'“”]+|["'“”]+$/g, '');
    return t.length > max ? t.slice(0, max).trim() + '…' : t;
};

/**
 * Turn a batch reply into report items, anchored to real sentences.
 *
 * Anything citing a unit that was not in the batch is dropped: it is either a
 * hallucinated number or an answer to a different batch, and in both cases
 * there is no honest place to draw it.
 */
function itemsFromBatch(raw, units) {
    const parsed = parseJsonArray(raw);
    if (!Array.isArray(parsed)) return [];

    const byNumber = new Map(units.map(u => [u.n, u]));
    const seen = new Set();
    const items = [];

    for (const row of parsed) {
        if (!row || typeof row !== 'object') continue;
        const n = parseInt(row.unit ?? row.n ?? row.passage ?? row.section, 10);
        const unit = byNumber.get(n);
        if (!unit || seen.has(n)) continue;
        const summary = clean(row.summary ?? row.text ?? '', 400);
        if (!summary) continue;
        seen.add(n);
        items.push({
            n,
            title: clean(row.title ?? '', 80) || unit.label,
            summary,
            label: unit.label,
            startSentence: unit.startSentence,
            endSentence: unit.endSentence,
        });
    }

    items.sort((a, b) => a.n - b.n);
    return items;
}

/** Same, for the outline pass — entries carry a level and may repeat a unit. */
function itemsFromOutline(raw, units) {
    const parsed = parseJsonArray(raw);
    if (!Array.isArray(parsed)) return [];

    const byNumber = new Map(units.map(u => [u.n, u]));
    const items = [];

    for (const row of parsed) {
        if (!row || typeof row !== 'object') continue;
        const title = clean(row.title ?? '', 90);
        if (!title) continue;
        const n = parseInt(row.unit ?? row.n ?? row.paragraph, 10);
        const unit = byNumber.get(n) || null;
        items.push({
            n: Number.isInteger(n) ? n : null,
            level: Math.max(1, Math.min(3, parseInt(row.level, 10) || 1)),
            title,
            summary: clean(row.summary ?? '', 300),
            label: unit?.label || null,
            startSentence: unit ? unit.startSentence : null,
            endSentence: unit ? unit.endSentence : null,
        });
    }
    return items;
}

module.exports = {
    KINDS,
    DEFAULT_GROUP_SIZE,
    readAll, get, put, remove, writeAll,
    hashText,
    chapterUnits,
    batchUnits,
    buildBatchPrompt, buildOutlinePrompt,
    itemsFromBatch, itemsFromOutline,
    parseJsonArray,
    MAX_UNITS_PER_BATCH,
};
