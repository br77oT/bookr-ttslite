/**
 * Code-sentence detection — the port of reader.js `tagCodeSentences` and the
 * helpers around it (lines 9741–10115 of the original).
 *
 * Two passes:
 *  1. **Font.** PDF-derived books set code in a monospace face, so measure the
 *     sentence's own font. Weighted by text length per sentence (a merged
 *     "caption tail + listing head" sentence is code when most of it is), with
 *     three exclusions for monospace that is *not* a listing: an inline term in
 *     a line of prose (`isInlineCodeTerm`), a bullet of names
 *     (`isProseListItem`) and English set in the code face (`readsAsProse`).
 *  2. **Text.** Books with no monospace signal (PDF-converted EPUBs whose
 *     stylesheet never set font-family) are read instead: each visual line is
 *     scored for code shape (`codeLineScore`) and runs of three or more inside
 *     one block are code (`detectCodeRuns`). Dimming is decided per element,
 *     skipping per sentence (code when at least half its text is).
 *
 * The pure pieces (`codeLineScore`, `detectCodeRuns`, `readsAsProse`,
 * `guessLanguage`, `titleFor`) are DOM-free so the Code panel can score
 * chapters it has not rendered, and so they can be unit-tested.
 */

import type { Sentence } from './types';

export interface SentenceElement extends HTMLElement {
    _arrayIndex?: number;
    _sentenceData?: Sentence;
    /** Per-element verdict of the text pass, for styling the exact lines. */
    _isCodeEl?: boolean;
}

// ---------------------------------------------------------------------------
// Text fallback: scoring lines and finding runs
// ---------------------------------------------------------------------------

// The main guard against false positives is capitalisation: prose sentences
// open with a capital, code lines with a lowercase identifier, `#`, `@` or a
// bracket. Every keyword rule is case-sensitive for that reason — it is what
// keeps "Return the value to the caller" out.
export const CODE_PATTERNS: RegExp[] = [
    /^(from|import)\s+[\w.]+/, // python imports
    /^(async\s+)?(def|class)\s+\w+/, // definitions
    /^@\w[\w.]*\s*(\(|$)/, // decorator
    /^(const|let|var|function|export|public|private|static|void|struct|impl|fn)\b/,
    /^(if|elif|else|for|while|try|except|finally|with|switch|case|do)\b[^.!?]*:\s*$/,
    /^(return|yield|raise|assert|await|break|continue|pass|throw|delete)\b/,
    /^(>>>|\.\.\.|\$)\s/, // repl / shell prompt
    /^[\w.[\]'"]+\s*(=|\+=|-=|\|=)\s*[^=]/, // assignment
    /^\w[\w.]*\(.*\)\s*[;,]?$/, // bare call
    /^[)\]}]/, // closing a block
    /^[a-z_]\w*\s*:\s*[\w[]/, // annotated field / yaml key
    /[{;]\s*$/, // brace / semicolon line
];

/** 0 = certainly prose, 1 = certainly code. */
export function codeLineScore(text: string | null | undefined): number {
    const t = (text || '').trim();
    if (!t) return 0;
    // A comment line. `# 1.` on its own is weak (could be a list marker), but
    // it is common *inside* listings, so let the run absorb it.
    if (/^#\s*\w/.test(t)) return /^#\s*\d+[.)]?\s*$/.test(t) ? 0.5 : 0.8;
    if (/^\/\/|^\/\*|^\*\s/.test(t)) return 0.8;
    for (const re of CODE_PATTERNS) if (re.test(t)) return 1;
    // One name and a comma: an item of a bracketed list spread one per line
    // (`from x import (` / `ProjectCreate,` / `)`). Only a name shaped like
    // code — snake_case, dotted or CamelCase — so a one-word line of dialogue
    // ("Yes,") stays prose.
    if (/^[A-Za-z_][\w.]*,$/.test(t) && /_|\.|[a-z][A-Z]/.test(t)) return CODEY;
    // One entry of a JSON object or dict spread one per line: `"status": "ok",`.
    if (/^["'][^"'\n]+["']\s*:\s*\S/.test(t)) return 1;
    // Nothing structural matched: fall back to how symbol-dense it is. Prose
    // is mostly letters and spaces; code is full of ()[]{}=._:'".
    const symbols = (t.match(/[(){}[\]=_:;.'"<>|&/\\-]/g) || []).length;
    const density = symbols / t.length;
    const identifier = /\w+_\w+|\w+\.\w+\(|\w+\(\)/.test(t);
    if (density > 0.14 && identifier && !/^[A-Z]/.test(t)) return 0.7;
    return 0;
}

/** A one-line paragraph longer than this is prose, whatever its spans say. */
export const LINE_MAX = 120;

/**
 * A sentence element's code score, read from the whole line when that says
 * code more surely: the extractor splits `active = "active"` into two spans
 * (`active =` and `"active"`), neither of which looks like code on its own,
 * and four such halves in a row would break a listing in two. Only a short
 * paragraph counts as "the line" — a paragraph of prose is never one line.
 */
export function elementLineScore(el: Element): number {
    const own = codeLineScore(el.textContent);
    if (own >= 1) return own;
    const line = el.closest('p, div');
    if (!line || line.querySelector('p, div')) return own;
    const text = (line.textContent || '').trim();
    if (text === (el.textContent || '').trim() || text.length > LINE_MAX) return own;
    return Math.max(own, codeLineScore(text));
}

export interface ScoredLine {
    score: number;
    /** Structural container identity — runs never cross one. */
    block: unknown;
}

export const CODEY = 0.7; // a line that counts toward starting a run
export const MIN_RUN = 3; // consecutive lines needed to call it a listing
export const GAP = 2; // weak lines tolerated between strong ones
export const BLOCK_DENSITY = 0.35; // share of strong lines that makes a whole block code

/**
 * Given scored lines in document order, return the set of indices belonging
 * to a code run. Pure and DOM-free.
 */
export function detectCodeRuns(items: ScoredLine[]): Set<number> {
    const flagged = new Set<number>();
    const mark = (from: number, to: number) => {
        for (let k = from; k <= to; k++) flagged.add(k);
    };

    // Pass 1 — runs. A listing is not a solid wall of statements: the
    // extractor splits "# 1. Query transformation" into two sentences and
    // breaks long argument lists across lines, so allow a couple of weak lines
    // between strong ones before calling the run over.
    for (let i = 0; i < items.length; i++) {
        if (items[i].score < CODEY) continue;
        let end = i;
        let j = i + 1;
        let gap = 0;
        while (j < items.length && items[j].block === items[i].block) {
            if (items[j].score >= CODEY) {
                end = j;
                gap = 0;
                j++;
                continue;
            }
            if (++gap > GAP) break;
            j++;
        }
        if (end - i + 1 >= MIN_RUN) mark(i, end);
        i = end;
    }

    // Pass 2 — whole blocks. When a container is overwhelmingly code (a
    // listing in its own table cell), fill the span between its first and last
    // statement so interior comments and wrapped lines come along. The density
    // test keeps it from firing on a chapter-level container that merely
    // *contains* a listing among lots of prose.
    const blocks = new Map<unknown, { n: number; strong: number; first: number; last: number }>();
    items.forEach((l, idx) => {
        if (isLooseBlock(l.block)) return;
        const b = blocks.get(l.block) || { n: 0, strong: 0, first: -1, last: -1 };
        b.n++;
        if (l.score >= CODEY) {
            b.strong++;
            if (b.first < 0) b.first = idx;
            b.last = idx;
        }
        blocks.set(l.block, b);
    });
    blocks.forEach((b) => {
        if (b.strong >= MIN_RUN && b.strong / b.n >= BLOCK_DENSITY) mark(b.first, b.last);
    });

    return flagged;
}

/**
 * Nearest cell/block — runs must not span structural boundaries. Below those,
 * a sentence belongs to the container of the *line* it sits in: a book that
 * stores every line of a listing as its own <p> (a PDF-converted EPUB) would
 * otherwise put each line in a block of its own and never form a run.
 */
export const CODE_BLOCK_SEL = 'td, pre, blockquote, li, figure';
export function codeBlockKey(el: Element): Element | null {
    const structural = el.closest(CODE_BLOCK_SEL);
    if (structural) return structural;
    const line = el.closest('p, div');
    // A p/div with blocks of its own is a container, not a line.
    if (!line || line.querySelector('p, div')) return el.parentElement;
    return line.parentElement ?? line;
}

/**
 * A key that is just "the lines' common parent" rather than a cell or a
 * listing. Pass 2 of `detectCodeRuns` (fill a dense block end to end) is for
 * cells; on a whole chapter body it would paint the prose between two
 * listings as code.
 */
export function isLooseBlock(block: unknown): boolean {
    return typeof Element !== 'undefined' && block instanceof Element && !block.matches(CODE_BLOCK_SEL);
}

// ---------------------------------------------------------------------------
// Prose tells
// ---------------------------------------------------------------------------

/**
 * Function words. Prose is held together by "the", "of", "to", "about",
 * "would"; code is held together by punctuation. The list deliberately leaves
 * out every word that doubles as a keyword or a common method name (`in`,
 * `as`, `is`, `for`, `from`, `with`, `not`, `and`, `or`, `this`, `any`,
 * `some`), so a statement can never trip it.
 */
export const PROSE_WORDS = new Set([
    'the', 'of', 'to', 'that', 'an', 'we', 'you', 'your', 'our', 'they',
    'their', 'them', 'its', 'which', 'when', 'what', 'why', 'how', 'into',
    'than', 'then', 'about', 'such', 'these', 'those', 'there', 'here',
    'will', 'would', 'should', 'could', 'may', 'might', 'must', 'have',
    'has', 'had', 'been', 'being', 'was', 'were', 'does', 'did', 'also',
    'however', 'because', 'therefore', 'between', 'during', 'after',
    'before', 'through', 'over', 'under', 'again', 'very', 'just', 'more',
    'most', 'each', 'other', 'another', 'both', 'every', 'many', 'upon',
    'without', 'within', 'along', 'across', 'toward', 'towards', 'whether',
    'since', 'until', 'unless', 'though', 'although',
]);

/** English is English, whatever face it is set in. Comments are exempt. */
export function readsAsProse(text: string | null | undefined): boolean {
    const t = (text || '').trim();
    if (!t || /^(#|\/\/|\/\*|\*|--)/.test(t)) return false;
    const words = t.toLowerCase().match(/\b[a-z]{2,}\b/g) || [];
    let hits = 0;
    for (const w of words) if (PROSE_WORDS.has(w)) hits++;
    // Three function words is prose outright. Two will do it in a long line
    // of words, where a statement would have run out of them.
    return hits >= 3 || (hits >= 2 && words.length >= 8);
}

// ---------------------------------------------------------------------------
// Font pass (DOM)
// ---------------------------------------------------------------------------

const monoFontCache = new Map<string, boolean>();
let monoCanvas: HTMLCanvasElement | null = null;

/** Cached per font-family string (many sentences share one). */
export function isMonospaceElement(el: Element): boolean {
    const family = getComputedStyle(el).fontFamily;
    if (!family) return false;
    const cached = monoFontCache.get(family);
    if (cached !== undefined) return cached;
    monoCanvas = monoCanvas || document.createElement('canvas');
    const ctx = monoCanvas.getContext('2d');
    if (!ctx) return false;
    // In a monospace font every glyph is the same width, so a run of the
    // narrowest char measures the same as a run of the widest.
    ctx.font = `16px ${family}`;
    const narrow = ctx.measureText('iiiiiiiiii').width;
    const wide = ctx.measureText('MMMMMMMMMM').width;
    const mono = Math.abs(narrow - wide) < 1;
    monoFontCache.set(family, mono);
    return mono;
}

const blockMonoCache = new Map<Element, { mono: number; total: number }>();
const CODE_LINE_SEL = 'pre, p, li, dd, dt, td, th, blockquote, figcaption, div';
export const PROSE_CHARS = 24; // plain text beside the mono run that makes it prose
export const MONO_SHARE = 0.55; // …or simply not enough of the line being mono

/** How much of a block's text is set in a monospace face. Cached per block. */
function blockMonoText(block: Element): { mono: number; total: number } {
    let m = blockMonoCache.get(block);
    if (m) return m;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    m = { mono: 0, total: 0 };
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const len = (n.nodeValue || '').trim().length;
        if (!len) continue;
        m.total += len;
        if (n.parentElement && isMonospaceElement(n.parentElement)) m.mono += len;
    }
    blockMonoCache.set(block, m);
    return m;
}

/**
 * An inline `<code>` in a line of prose is a *term*, not a listing. Look one
 * level out, at the line the fragment sits in: a listing's line is monospace
 * throughout; a bullet or paragraph with a name in it is mostly body text.
 */
export function isInlineCodeTerm(el: Element): boolean {
    const block = el.closest(CODE_LINE_SEL);
    // A <pre> is a listing by construction; nothing to second-guess.
    if (!block || block.tagName === 'PRE') return false;
    const m = blockMonoText(block);
    if (!m.total) return false;
    return m.total - m.mono >= PROSE_CHARS || m.mono / m.total < MONO_SHARE;
}

/**
 * A bullet is a bullet. A list item has to earn the code verdict twice: all
 * of it in the code face, *and* text that reads as a statement rather than a
 * phrase. A <pre> inside a list item is a listing as usual.
 */
export function isProseListItem(el: Element): boolean {
    const li = el.closest('li');
    if (!li) return false;
    if (el.closest('pre')) return false;
    const m = blockMonoText(li);
    const allMono = m.total > 0 && m.total - m.mono <= 3;
    if (allMono && codeLineScore(li.textContent) >= 0.7) return false;
    return true;
}

// ---------------------------------------------------------------------------
// The tagging pass
// ---------------------------------------------------------------------------

export interface CodeTagResult {
    /** Sentences flagged as code (by font + by text). */
    count: number;
    byFont: number;
    byText: number;
}

/**
 * Marks sentences belonging to runs of code-shaped lines. Additive: it never
 * clears a verdict the font pass already made. Returns how many sentences it
 * newly flagged.
 */
export function tagCodeByText(elements: SentenceElement[]): number {
    // Scored per *element*, not per sentence: each element is one visual line
    // with clean text, whereas a sentence frequently glues the tail of a
    // paragraph onto the head of the listing that follows.
    const lines: { data: Sentence; el: SentenceElement; len: number; score: number; block: Element | null }[] = [];
    for (const el of elements) {
        el._isCodeEl = false; // re-tagging runs more than once
        const data = el._sentenceData;
        if (!data) continue;
        const text = (el.textContent || '').trim();
        if (!text) continue;
        // A prose bullet holding several inline names would otherwise read as
        // a run of three code lines inside one list item.
        if (isProseListItem(el)) continue;
        lines.push({ data, el, len: text.length, score: elementLineScore(el), block: codeBlockKey(el) });
    }

    const flagged = detectCodeRuns(lines);

    // The element verdict stands on its own for *styling*.
    flagged.forEach((idx) => {
        lines[idx].el._isCodeEl = true;
    });

    // Skipping is a coarser decision: skip when the majority of the sentence's
    // text is code. A merged "prose tail + start of listing" sentence still
    // gets read, which is the safer error.
    const agg = new Map<Sentence, { codeLen: number; totalLen: number }>();
    lines.forEach((l, idx) => {
        const a = agg.get(l.data) || { codeLen: 0, totalLen: 0 };
        a.totalLen += l.len;
        if (flagged.has(idx)) a.codeLen += l.len;
        agg.set(l.data, a);
    });

    let added = 0;
    agg.forEach((a, data) => {
        if (data.isCode) return; // font pass already said so
        if (a.totalLen > 0 && a.codeLen / a.totalLen >= 0.5) {
            data.isCode = true;
            added++;
        }
    });
    return added;
}

/**
 * One full tagging pass over a chapter's sentence elements: font test, text
 * fallback, then the `code-sentence` class per element. Sets `isCode` on the
 * shared sentence-data objects (which the player reads for skipping).
 *
 * Does not dispatch the `code-sentences-tagged` event — the caller does, once
 * any post-processing it owns is done.
 */
export function runCodeTagging(elements: SentenceElement[]): CodeTagResult {
    monoFontCache.clear();
    blockMonoCache.clear(); // measured per chapter, per font-ready pass

    const agg = new Map<Sentence, { monoLen: number; totalLen: number }>();
    for (const el of elements) {
        const data = el._sentenceData;
        if (!data) continue;
        const len = (el.textContent || '').trim().length;
        if (len === 0) continue;
        // Monospace, and not just a name set in code font inside a line of
        // prose or a bullet of them.
        const mono =
            isMonospaceElement(el) &&
            !isInlineCodeTerm(el) &&
            !isProseListItem(el) &&
            !(readsAsProse(el.textContent) && !el.closest('pre'));
        const a = agg.get(data) || { monoLen: 0, totalLen: 0 };
        a.totalLen += len;
        if (mono) a.monoLen += len;
        agg.set(data, a);
    }
    let count = 0;
    agg.forEach((a, data) => {
        data.isCode = a.totalLen > 0 && a.monoLen / a.totalLen >= 0.5;
        if (data.isCode) count++;
    });
    const byFont = count;
    const byText = tagCodeByText(elements);
    count += byText;

    // Apply the dim/skip class per element based on its sentence's verdict.
    // Where the text pass produced no element verdicts at all (font-detected
    // books), fall back to the sentence verdict.
    const hasElVerdict = new Set<Sentence>();
    for (const el of elements) if (el._isCodeEl && el._sentenceData) hasElVerdict.add(el._sentenceData);
    for (const el of elements) {
        const d = el._sentenceData;
        const verdict = d && hasElVerdict.has(d) ? !!el._isCodeEl : !!d?.isCode;
        // A fragment of a prose bullet never wears the code marking, even when
        // the sentence it belongs to runs on into a listing further down.
        el.classList.toggle('code-sentence', verdict && !isProseListItem(el));
    }
    return { count, byFont, byText };
}

export const CODE_TAGGED_EVENT = 'code-sentences-tagged';

/** Unique code / total sentence ids in the viewer — the debug readouts. */
export function countCodeSentences(root: ParentNode | null): { code: number; total: number } {
    if (!root) return { code: 0, total: 0 };
    const ids = (sel: string) =>
        new Set(Array.from(root.querySelectorAll<HTMLElement>(sel)).map((el) => el.dataset.sentence)).size;
    return { code: ids('.sentence.code-sentence'), total: ids('.sentence') };
}

// ---------------------------------------------------------------------------
// Snippets — grouping tagged lines back into listings (reader-code.js)
// ---------------------------------------------------------------------------

export interface CodeSnippet {
    lines: string[];
    sentenceIndex: number;
    chapterIndex?: number;
    lang: string;
    title: string;
}

/**
 * A leading comment is almost always the author's own caption for the listing,
 * which makes a far better label than the first line of code.
 */
export function titleFor(lines: string[]): string {
    const first = lines[0] || '';
    const m = first.match(/^(?:#|\/\/)\s*(.+)$/);
    if (m && m[1].length > 3) return m[1];
    const decl = lines.find((l) => /^(?:async\s+)?(?:def|class|function|const|let|var)\s+([\w.]+)/.test(l));
    if (decl) return decl.replace(/[:{(].*$/, '').trim();
    return first;
}

export function guessLanguage(lines: string[]): string {
    const t = lines.join('\n');
    if (/^\s*(from|import)\s+\w|def\s+\w+\(|self\.|@dataclass|print\(/m.test(t)) return 'Python';
    if (/\b(const|let|var|function|=>|require\(|console\.log)\b/.test(t)) return 'JavaScript';
    if (/^\s*(SELECT|INSERT|UPDATE|CREATE TABLE)\b/im.test(t)) return 'SQL';
    if (/^\s*\$\s|^\s*(pip|npm|docker|kubectl|curl|git)\s/m.test(t)) return 'Shell';
    if (/^\s*[\w-]+:\s*$/m.test(t) && !/[;{}]/.test(t)) return 'YAML';
    if (/^\s*[{[]/.test(t) && /"\w+"\s*:/.test(t)) return 'JSON';
    return 'Code';
}

/** Shape a snippet for display. Runs shorter than 2 lines are noise. */
export function describeSnippet(lines: string[], sentenceIndex: number, chapterIndex?: number): CodeSnippet | null {
    if (lines.length < 2) return null;
    return { lines, sentenceIndex, chapterIndex, lang: guessLanguage(lines), title: titleFor(lines) };
}

/**
 * Group contiguous flagged lines into snippets. `flagged(i)` says whether the
 * i-th item is code; a snippet ends where an unflagged line begins or the
 * containing block changes.
 */
export function groupSnippets(
    items: { text: string; block: unknown; sentenceIndex: number }[],
    flagged: (i: number) => boolean,
    chapterIndex?: number,
): CodeSnippet[] {
    const snippets: { block: unknown; lines: string[]; index: number }[] = [];
    let cur: (typeof snippets)[number] | null = null;
    items.forEach((x, i) => {
        if (!flagged(i)) {
            cur = null;
            return;
        }
        if (!x.text) return;
        if (!cur || cur.block !== x.block) {
            cur = { block: x.block, lines: [], index: x.sentenceIndex };
            snippets.push(cur);
        }
        cur.lines.push(x.text);
    });
    return snippets.map((s) => describeSnippet(s.lines, s.index, chapterIndex)).filter((s): s is CodeSnippet => !!s);
}

/** Snippets of the rendered chapter, read from the `.code-sentence` classes. */
export function snippetsFromDom(root: ParentNode | null, chapterIndex?: number): CodeSnippet[] {
    if (!root) return [];
    const els = Array.from(root.querySelectorAll<HTMLElement>('.sentence'));
    const items = els.map((el) => ({
        text: (el.textContent || '').trim(),
        block: codeBlockKey(el),
        sentenceIndex: parseInt(el.dataset.sentence ?? '', 10),
        isCode: el.classList.contains('code-sentence'),
    }));
    return groupSnippets(items, (i) => items[i].isCode, chapterIndex);
}

/** Snippets of a chapter that is not rendered, scored from its HTML text. */
export function snippetsFromHtml(html: string, chapterIndex: number): CodeSnippet[] {
    const doc = new DOMParser().parseFromString(`<div id="root">${html || ''}</div>`, 'text/html');
    const els = Array.from(doc.querySelectorAll<HTMLElement>('.sentence'));
    if (!els.length) return [];
    const items = els
        .map((el) => ({
            text: (el.textContent || '').trim(),
            block: codeBlockKey(el),
            score: elementLineScore(el),
            sentenceIndex: parseInt(el.dataset.sentence ?? '', 10),
        }))
        .filter((x) => x.text);
    const flagged = detectCodeRuns(items.map((x) => ({ score: x.score, block: x.block })));
    return groupSnippets(items, (i) => flagged.has(i), chapterIndex);
}
