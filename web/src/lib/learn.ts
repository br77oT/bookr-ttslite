/**
 * Learn — the NLP extraction, placement and highlighting behind the Learn
 * flyout (pure port of the static half of reader-learn.js).
 *
 *   extractCode / detectCode     code samples from a chapter root
 *   extractDefinitions           terms the text defines (<dl>, then cue phrases)
 *   locate / chapterStart        page and percent for an item
 *   highlightTokens              a small tokenizer for 10 languages
 *   buildIndexPage               the standalone, printable page
 *
 * Everything here works on any Document — the live chapter or one parsed from
 * a fetched chapter — so a book-wide sweep scores every section identically.
 */

import { codeBlockKey, detectCodeRuns, elementLineScore } from './codeDetect';
import { getNlp } from './decorations';
import type { Book, Chapter } from './types';

export type LearnView = 'code' | 'definitions';
export type LearnScope = 'chapter' | 'book';
export type LearnEngine = 'nlp' | 'llm';

export interface CodeItem {
    kind: 'code';
    chapter: number;
    ordinal: number;
    /** 'markup' (a <pre>/<code>) or 'detected' (tagged sentences, no block to jump to). */
    found: 'markup' | 'detected';
    sentence: number | null;
    page: number | null;
    label: string;
    lang: string;
    file: string;
    heading: string;
    what: string;
    whatSource: 'caption' | 'text' | 'heading' | 'ai' | '';
    concept?: string;
    code: string;
    lines: number;
    anchor: string | null;
    /** The element in the live chapter, when it came from there. */
    el: Element | null;
}

export interface DefinitionItem {
    kind: 'def';
    chapter: number;
    term: string;
    definition: string;
    source: 'list' | 'pattern' | 'ai';
    confidence: number;
    anchor: string | null;
}

export type LearnItem = CodeItem | DefinitionItem;

export interface LearnItems {
    code: CodeItem[];
    definitions: DefinitionItem[];
}

export const emptyItems = (): LearnItems => ({ code: [], definitions: [] });

// ---------------------------------------------------------------------------
// Code samples
// ---------------------------------------------------------------------------

export function extract(root: ParentNode, chapterIndex: number): LearnItems {
    return { code: extractCode(root, chapterIndex), definitions: extractDefinitions(root, chapterIndex) };
}

const isLive = (el: Node) => typeof document !== 'undefined' && el.ownerDocument === document;

/**
 * Publishers mark samples up as <pre> (EPUB); failing that, standalone
 * multi-line <code>. With no code markup at all (a PDF import) fall back to
 * the reader's own line detector.
 */
export function extractCode(root: ParentNode, chapterIndex: number): CodeItem[] {
    let blocks: Element[] = [...root.querySelectorAll('pre')];
    if (!blocks.length) {
        blocks = [...root.querySelectorAll('code')].filter(
            (c) => !c.closest('pre') && ((c.textContent || '').includes('\n') || (c.textContent || '').length > 80),
        );
    }
    if (!blocks.length) return detectCode(root, chapterIndex);

    const out: CodeItem[] = [];
    blocks.forEach((el, ordinal) => {
        const code = (el.textContent || '').replace(/\s+$/, '');
        if (code.trim().length < 8) return;

        const caption = findCaption(el);
        const heading = findHeading(el);
        const tail = caption ? caption.replace(/^(?:example|listing|figure|code|snippet)\s*[\d.\-–:]*\s*/i, '').trim() : '';
        // O'Reilly-style captions are often just the source file the sample
        // lives in. Worth showing, but not what the sample *represents*.
        const isFilename = !!tail && !/\s/.test(tail) && /[/\\]|\.\w{1,5}$/.test(tail);
        const captionTail = isFilename ? '' : tail;

        const intro = findIntro(el);
        const what = captionTail || intro || heading || '';
        const whatSource: CodeItem['whatSource'] = captionTail ? 'caption' : intro ? 'text' : heading ? 'heading' : '';

        out.push({
            kind: 'code',
            chapter: chapterIndex,
            ordinal,
            found: 'markup',
            sentence: sentenceIndexOf(el),
            page: pageOf(el),
            label: codeLabel(caption, ordinal),
            lang: detectLanguage(code),
            file: isFilename ? tail : '',
            heading,
            what,
            whatSource,
            code,
            lines: code.split('\n').length,
            anchor: code.split('\n').find((l) => l.trim().length > 6)?.trim().slice(0, 60) || null,
            el: isLive(el) ? el : null,
        });
    });
    return out;
}

/**
 * Code samples in books that carry no code markup. On the live chapter the
 * reader has already tagged each line `.code-sentence` (which includes the
 * font test), so trust that; a fetched chapter is scored from its text.
 */
export function detectCode(root: ParentNode, chapterIndex: number): CodeItem[] {
    const sentences = [...root.querySelectorAll<HTMLElement>('.sentence')];
    if (!sentences.length) return [];
    const items = sentences
        .map((el) => ({ el, text: (el.textContent || '').trim(), block: codeBlockKey(el) }))
        .filter((x) => x.text);
    if (!items.length) return [];

    const live = isLive(items[0].el);
    let flagged: Set<number>;
    if (live) {
        flagged = new Set();
        items.forEach((x, i) => {
            if (x.el.classList.contains('code-sentence')) flagged.add(i);
        });
    } else {
        flagged = detectCodeRuns(items.map((x) => ({ score: elementLineScore(x.el), block: x.block })));
    }

    const runs: { block: Element | null; el: HTMLElement; lines: string[] }[] = [];
    let cur: (typeof runs)[number] | null = null;
    items.forEach((x, i) => {
        if (!flagged.has(i)) {
            cur = null;
            return;
        }
        if (!cur || cur.block !== x.block) {
            cur = { block: x.block, el: x.el, lines: [] };
            runs.push(cur);
        }
        cur.lines.push(x.text);
    });

    return runs
        .filter((r) => r.lines.length >= 2)
        .map((r, ordinal) => {
            const code = r.lines.join('\n');
            const heading = findHeading(r.el);
            const intro = findIntro(r.block || r.el);
            return {
                kind: 'code' as const,
                chapter: chapterIndex,
                ordinal,
                found: 'detected' as const,
                sentence: sentenceIndexOf(r.el),
                page: pageOf(r.el),
                label: `Sample ${ordinal + 1}`,
                lang: detectLanguage(code),
                file: '',
                heading,
                what: intro || heading || '',
                whatSource: (intro ? 'text' : heading ? 'heading' : '') as CodeItem['whatSource'],
                code,
                lines: r.lines.length,
                anchor: r.lines.find((l) => l.trim().length > 6)?.trim().slice(0, 60) || null,
                el: live ? r.el : null,
            };
        });
}

// ---------------------------------------------------------------------------
// Where a sample sits
// ---------------------------------------------------------------------------

/**
 * The book-wide sentence number nearest a block. A <pre> often carries none
 * of its own, in which case the last sentence before it is the right answer.
 */
export function sentenceIndexOf(el: Element | null): number | null {
    if (!el) return null;
    const read = (node: Element | null | undefined) => {
        const n = node ? parseInt((node as HTMLElement).dataset?.sentence ?? '', 10) : NaN;
        return Number.isFinite(n) ? n : null;
    };
    const own = el.matches('[data-sentence]') ? el : el.querySelector('[data-sentence]');
    if (own) return read(own);
    const up = el.closest('[data-sentence]');
    if (up) return read(up);

    let node: Element | null = el;
    for (let hops = 0; hops < 8 && node; hops++) {
        let prev = node.previousElementSibling;
        while (prev) {
            const inner = prev.matches('[data-sentence]') ? prev : [...prev.querySelectorAll('[data-sentence]')].pop();
            if (inner) return read(inner);
            prev = prev.previousElementSibling;
        }
        node = node.parentElement;
    }
    return null;
}

/** The printed page, for fixed-layout PDF imports that carry one. */
export function pageOf(el: Element | null): number | null {
    const pc = el?.closest('.page-container[data-page]');
    const n = pc ? parseInt(pc.getAttribute('data-page') ?? '', 10) : NaN;
    return Number.isFinite(n) ? n : null;
}

export interface Located {
    page: number | null;
    pages: number | null;
    percent: number | null;
    estimated: boolean;
}

/**
 * Book-wide sentence number the section starts at. EPUB chapter metadata
 * carries it; PDF imports don't, so it is summed from the section lengths.
 */
export function chapterStart(chapters: Chapter[], index: number): number | null {
    const ch = chapters[index];
    if (ch && Number.isFinite(ch.startSentence)) return ch.startSentence as number;
    let n = 0;
    for (let i = 0; i < chapters.length; i++) {
        if (i === index) return n;
        n += chapters[i].sentenceCount || 0;
    }
    return null;
}

/**
 * Page and percentage for an item. PDF imports have real page numbers;
 * everything else uses the same 400-words-a-page estimate the transport bar
 * uses, so the two readouts agree.
 */
export function locate(
    item: { chapter: number; sentence: number | null; page: number | null },
    book: Pick<Book, 'totalSentences' | 'totalWords'> | null,
    chapters: Chapter[],
): Located {
    const total = book?.totalSentences || 0;
    const start = chapterStart(chapters, item.chapter);

    let sentence = Number.isFinite(item.sentence) ? (item.sentence as number) : null;
    // EPUB imports number sentences across the whole book; PDF imports restart
    // at 0 in every section. A number below the section's own start is the
    // second kind and needs the offset added.
    if (sentence != null && start != null && sentence < start) sentence += start;
    if (sentence == null) sentence = start;

    const percent = sentence != null && total ? Math.min(100, Math.round((sentence / total) * 100)) : null;

    let page = Number.isFinite(item.page) ? (item.page as number) : null;
    let pages: number | null = null;
    if (total && book?.totalWords) {
        pages = Math.max(1, Math.ceil(book.totalWords / 400));
        if (page == null && sentence != null) {
            page = Math.min(pages, Math.floor((sentence * (book.totalWords / total)) / 400) + 1);
        }
    }
    return { page, pages, percent, estimated: !Number.isFinite(item.page) };
}

/** "p.165 · 22%" or ''. */
export function whereText(at: Located): string {
    const parts: string[] = [];
    if (at.page != null) parts.push(`p.${at.page}`);
    if (at.percent != null) parts.push(`${at.percent}%`);
    return parts.join(' · ');
}

export function codeLabel(caption: string, ordinal: number): string {
    const numbered = caption && caption.match(/^((?:example|listing|figure|code|snippet)\s*[\d]+[\d.\-–]*)/i);
    return numbered ? numbered[1].trim() : `Sample ${ordinal + 1}`;
}

/** A caption/title element immediately before the block (or its wrapper). */
export function findCaption(el: Element): string {
    const candidates: Element[] = [];
    for (const node of [el, el.parentElement]) {
        if (!node) continue;
        const prev = node.previousElementSibling;
        if (prev) candidates.push(prev);
        const cap = node.parentElement?.querySelector(':scope > figcaption, :scope > .title, :scope > caption');
        if (cap) candidates.push(cap);
    }
    for (const c of candidates) {
        const isCaptionTag = /^(H4|H5|H6|FIGCAPTION|CAPTION)$/.test(c.tagName) || /\b(title|caption|label)\b/i.test(c.className || '');
        if (!isCaptionTag) continue;
        const text = (c.textContent || '').trim().replace(/\s+/g, ' ');
        if (text && text.length < 160) return text;
    }
    return '';
}

/** The paragraph that introduces the block — usually "Example 5-1 shows…". */
export function findIntro(el: Element): string {
    let node: Element | null = el;
    for (let hops = 0; hops < 6 && node; hops++) {
        let prev = node.previousElementSibling;
        while (prev) {
            if (prev.tagName === 'P') {
                const text = (prev.textContent || '').trim().replace(/\s+/g, ' ');
                if (text.length >= 40) return text.slice(0, 280);
            }
            prev = prev.previousElementSibling;
        }
        node = node.parentElement;
    }
    return '';
}

/** Nearest heading above the element, for section context. */
export function findHeading(el: Element): string {
    let node: Element | null = el;
    while (node) {
        let prev = node.previousElementSibling;
        while (prev) {
            if (/^H[1-6]$/.test(prev.tagName)) return (prev.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120);
            prev = prev.previousElementSibling;
        }
        node = node.parentElement;
    }
    return '';
}

const b = (v: boolean) => (v ? 1 : 0);

export function detectLanguage(text: string): string {
    const score: Record<string, number> = {
        python:
            b(/^\s*(?:def |class \w+[(:]|from \w+ import|import \w+$|elif |print\()/m.test(text)) * 3 +
            b(/\bself\b|^\s*>>> /m.test(text)) * 2,
        javascript: b(/=>|\b(?:const|let|var)\s+\w+\s*=|\bfunction\b|console\.log/.test(text)) * 3 + b(/;\s*$/m.test(text)) * 1,
        typescript: b(/:\s*(?:string|number|boolean|void|any)\b|\binterface\s+\w+\s*{|\btype\s+\w+\s*=/.test(text)) * 4,
        bash: b(/^\s*(?:\$ |#!\/bin\/|sudo |apt |npm |pip |git |curl |cd |ls |mkdir )/m.test(text)) * 3,
        sql: b(/\bSELECT\b[\s\S]*\bFROM\b|\bINSERT INTO\b|\bCREATE TABLE\b/i.test(text)) * 4,
        json: /^\s*[{[][\s\S]*["}\]]\s*$/.test(text) && /"[\w-]+"\s*:/.test(text) ? 4 : 0,
        yaml: /^\s*[\w-]+:\s*(?:$|[^/])/m.test(text) && !/[{};]/.test(text) ? 2 : 0,
        html: b(/<\/?(?:div|span|html|body|p|a|script)\b/i.test(text)) * 3,
        java: b(/\b(?:public|private)\s+(?:static\s+)?(?:class|void|int|String)\b/.test(text)) * 4,
        go: b(/\bfunc\s+\w*\s*\(|\bpackage\s+main\b/.test(text)) * 4,
        rust: b(/\bfn\s+\w+\s*\(|\blet\s+mut\b|::<|\bimpl\b/.test(text)) * 4,
    };
    const best = Object.entries(score).sort((a, c) => c[1] - a[1])[0];
    return best && best[1] >= 2 ? best[0] : '';
}

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

/** Cue phrases that mark a sentence as defining something; group 1 is the term. */
export const DEF_CUES: { re: RegExp; confidence: number }[] = [
    // The article prefix has to be followed by a space, or "The" would eat its
    // way into "These" and leave "se" as the term.
    { re: /^(?:(?:An?|The)\s+)?([\w][\w'’ .+#/\\-]{1,48}?)\s+is\s+(?:defined as|known as|called|the term for)\b/i, confidence: 0.95 },
    { re: /^(?:(?:An?|The)\s+)?([\w][\w'’ .+#/\\-]{1,48}?)\s+(?:refers? to|means|denotes|describes|stands for|consists of)\b/i, confidence: 0.85 },
    { re: /\b(?:known as|called|termed|referred to as)\s+(?:(?:an?|the)\s+)?([A-Za-z][\w'’ .+#/\\-]{1,40}?)\s*[,.]/i, confidence: 0.7 },
    { re: /^(?:(?:An?|The)\s+)?([\w][\w'’ .+#/\\-]{1,48}?)\s+(?:is|are)\s+(?:an?|the|any|simply|just|essentially)\s+\S/i, confidence: 0.6 },
];

/** Words that can open a sentence but never open the *term* it defines. */
export const DEF_STOPWORDS = new Set([
    'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'there',
    'here', 'he', 'she', 'we', 'you', 'i', 'one', 'ones', 'some', 'each', 'every', 'such',
    'another', 'other', 'others', 'what', 'which', 'who', 'whose', 'all', 'both', 'most',
    'many', 'much', 'few', 'several', 'any', 'no', 'none', 'my', 'our', 'your', 'their',
    'his', 'her', 'everything', 'anything', 'nothing', 'something', 'first', 'second',
    'third', 'next', 'last', 'following', 'result', 'point', 'idea', 'reason', 'goal',
    'problem', 'answer', 'example', 'note', 'figure', 'table', 'chapter', 'section',
    'part', 'line', 'code', 'output', 'above', 'below', 'now', 'then', 'so', 'thus',
    'however', 'therefore', 'also', 'again', 'still', 'just', 'only', 'even',
    'if', 'when', 'while', 'because', 'although', 'though', 'since', 'unless',
    'whether', 'where', 'after', 'before', 'until', 'as',
]);

export function extractDefinitions(root: ParentNode, chapterIndex: number): DefinitionItem[] {
    const out: DefinitionItem[] = [];

    // 1. Definition lists — the author already did the work.
    root.querySelectorAll('dl').forEach((dl) => {
        let term: string | null = null;
        for (const child of dl.children) {
            if (child.tagName === 'DT') {
                term = (child.textContent || '').trim().replace(/\s+/g, ' ');
            } else if (child.tagName === 'DD' && term) {
                const def = (child.textContent || '').trim().replace(/\s+/g, ' ');
                if (term.length <= 90 && def.length >= 10) {
                    out.push({ kind: 'def', chapter: chapterIndex, term, definition: def.slice(0, 600), source: 'list', confidence: 1, anchor: term });
                }
                term = null;
            }
        }
    });

    // 2. Definitional sentences in the prose.
    for (const block of proseBlocks(root)) {
        if (block.text.length < 40 || block.text.length > 1200) continue;
        for (const sentence of splitSentences(block.text)) {
            if (sentence.length < 40) continue;
            const hit = matchDefinition(sentence, block.emphasised);
            if (!hit) continue;
            out.push({
                kind: 'def',
                chapter: chapterIndex,
                term: hit.term,
                definition: sentence.slice(0, 600),
                source: 'pattern',
                confidence: hit.confidence,
                anchor: sentence.slice(0, 60),
            });
            break; // one definition per paragraph keeps the list readable
        }
    }

    return dedupeDefinitions({ code: [], definitions: out }).definitions;
}

/**
 * The units of prose for the pattern pass. Paragraph markup where the format
 * has it; PDF imports (absolutely-positioned line divs) are regrouped from the
 * reader's own sentence spans by sentence index.
 */
export function proseBlocks(root: ParentNode): { text: string; emphasised: string[] }[] {
    const clean = (s: string | null | undefined) => (s || '').trim().replace(/\s+/g, ' ');
    const paragraphs = [...root.querySelectorAll('p, li')].filter((p) => !p.closest('pre'));

    if (paragraphs.length >= 3) {
        return paragraphs.map((el) => ({
            text: clean(el.textContent),
            emphasised: [...el.querySelectorAll('em, i, b, strong, dfn, code')]
                .map((e) => clean(e.textContent))
                .filter((t) => t.length >= 2 && t.length <= 48 && t.split(/\s+/).length <= 5),
        }));
    }

    const groups = new Map<string, string[]>();
    for (const span of root.querySelectorAll<HTMLElement>('[data-sentence]')) {
        const page = span.closest('[data-page]')?.id || '';
        const key = `${page}:${span.dataset.sentence}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(span.textContent || '');
    }
    if (!groups.size) return paragraphs.map((el) => ({ text: clean(el.textContent), emphasised: [] }));
    return [...groups.values()].map((parts) => ({ text: clean(parts.join(' ')), emphasised: [] }));
}

export function splitSentences(text: string): string[] {
    return text
        .split(/(?<=[.!?])\s+(?=[A-Z"'“(])/)
        .map((s) => s.trim())
        .filter(Boolean);
}

/**
 * Does this sentence define something, and if so what? The captured term has
 * to look like a term: emphasised in the source, Title Case, or (with the
 * tagger loaded) actually containing a noun.
 */
export function matchDefinition(sentence: string, emphasised: string[] = []): { term: string; confidence: number } | null {
    for (const cue of DEF_CUES) {
        const m = sentence.match(cue.re);
        if (!m) continue;

        let term = (m[1] || '').trim().replace(/^(?:an?|the)\s+/i, '').replace(/[,;:.]+$/, '');
        if (!term || term.length < 2) continue;
        if (/^\d+$/.test(term)) continue;

        const words = term.split(/\s+/);
        if (DEF_STOPWORDS.has(words[0].toLowerCase().replace(/\W/g, ''))) continue;

        let confidence = cue.confidence;
        const emph = emphasised.find((e) => term.toLowerCase().includes(e.toLowerCase()) || e.toLowerCase().includes(term.toLowerCase()));
        if (emph) {
            term = emph;
            confidence = Math.min(1, confidence + 0.2);
        } else if (words.length > 4) {
            continue; // a sentence subject, not a term
        } else if (/^[A-Z][\w.]*(?:\s+[A-Z][\w.]*)*$/.test(term) || /[._]|\(\)/.test(term)) {
            confidence += 0.05; // a name, or an identifier
        } else if (!hasNoun(term)) {
            continue; // "is a good idea to" and friends
        }
        if (term.split(/\s+/).length > 5) continue;
        if (confidence < 0.6) continue;
        return { term, confidence: Math.min(1, confidence) };
    }
    return null;
}

/** compromise's POS tagger, when it is loaded. Absent, assume a noun. */
export function hasNoun(term: string): boolean {
    const nlp = getNlp();
    if (!nlp) return true;
    try {
        return nlp(term).match('#Noun').out('array').length > 0;
    } catch {
        return true;
    }
}

export function dedupeDefinitions(items: LearnItems): LearnItems {
    const best = new Map<string, DefinitionItem>();
    for (const d of items.definitions) {
        const key = d.term.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (!key) continue;
        const existing = best.get(key);
        if (!existing || d.confidence > existing.confidence) best.set(key, d);
    }
    return { code: items.code, definitions: [...best.values()] };
}

/** First element under root whose text contains `needle`. */
export function findTextIn(root: Node, needle: string | null | undefined): HTMLElement | null {
    if (!needle) return null;
    const target = needle.toLowerCase();
    const doc = root.ownerDocument || document;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
        if ((node.nodeValue || '').toLowerCase().includes(target)) return node.parentElement;
    }
    return null;
}

// ---------------------------------------------------------------------------
// Kinds (the type filter)
// ---------------------------------------------------------------------------

/**
 * The "type" of a code sample: its language, plus the two shapes that cut
 * across languages — a transcript of an interactive session and a shell line.
 */
export function kindsOf(item: CodeItem): string[] {
    const kinds: string[] = [];
    if (item.lang) kinds.push(`lang:${item.lang}`);
    if (/^\s*(?:>>>|\.\.\.|In \[\d+\]:)/m.test(item.code)) kinds.push('shape:repl');
    if (/^\s*(?:\$|#|>)\s*\w|^\s*(?:npm|pip|git|docker|kubectl|curl|sudo|apt)\s/m.test(item.code)) kinds.push('shape:shell');
    return kinds;
}

export function kindLabel(key: string): string {
    if (key === 'shape:repl') return 'Interactive session';
    if (key === 'shape:shell') return 'Shell commands';
    return key.slice(5);
}

/** Kind keys with counts, most common first. */
export function kindCounts(items: CodeItem[]): { key: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const item of items) for (const k of kindsOf(item)) counts.set(k, (counts.get(k) || 0) + 1);
    return [...counts.entries()].sort((a, c) => c[1] - a[1]).map(([key, count]) => ({ key, count }));
}

export function filterItems<T extends LearnItem>(list: T[], opts: { kind?: string; text?: string; sortByChapter?: boolean }): T[] {
    let out = list;
    if (opts.kind) out = out.filter((i) => i.kind === 'code' && kindsOf(i).includes(opts.kind!));
    if (opts.sortByChapter) out = [...out].sort((a, c) => a.chapter - c.chapter);
    const q = (opts.text || '').trim().toLowerCase();
    if (!q) return out;
    return out.filter((i) => {
        const hay =
            i.kind === 'code' ? `${i.label} ${i.what} ${i.code} ${i.heading}` : `${i.term} ${i.definition}`;
        return hay.toLowerCase().includes(q);
    });
}

// ---------------------------------------------------------------------------
// Syntax highlighter
// ---------------------------------------------------------------------------

export const PREVIEW_LINES = 4;

const PY_WORDS =
    'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield None True False self';
const JS_WORDS =
    'async await break case catch class const continue default delete do else export extends finally for from function if implements import in instanceof interface let new of return static super switch this throw try type typeof var void while yield null true false undefined';
const SH_WORDS = 'if then else fi for while do done case esac function export source echo cd sudo apt npm pip git curl docker kubectl';
const SQL_WORDS =
    'SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE ALTER DROP JOIN LEFT RIGHT INNER OUTER ON GROUP BY ORDER HAVING LIMIT OFFSET AS AND OR NOT NULL DISTINCT UNION WITH INDEX PRIMARY KEY FOREIGN REFERENCES';
const C_COMMENT = '//[^\\n]*|/\\*[\\s\\S]*?\\*/';

export const LANG_RULES: Record<string, { comment: string; words: string; fold?: boolean }> = {
    python: { comment: '#[^\\n]*', words: PY_WORDS },
    javascript: { comment: C_COMMENT, words: JS_WORDS },
    typescript: { comment: C_COMMENT, words: JS_WORDS },
    java: { comment: C_COMMENT, words: JS_WORDS + ' public private protected static final int String boolean new extends implements package' },
    go: { comment: C_COMMENT, words: 'package import func var const type struct interface map chan go defer if else for range return nil true false error string int' },
    rust: { comment: C_COMMENT, words: 'fn let mut const struct enum impl trait use pub mod match if else for while loop return self Some None Ok Err true false' },
    bash: { comment: '#[^\\n]*', words: SH_WORDS },
    sql: { comment: '--[^\\n]*|/\\*[\\s\\S]*?\\*/', words: SQL_WORDS, fold: true },
    yaml: { comment: '#[^\\n]*', words: 'true false null yes no' },
    json: { comment: '', words: 'true false null' },
};

export type TokenClass = 'tok-prompt' | 'tok-com' | 'tok-str' | 'tok-num' | 'tok-kw' | 'tok-fn' | '';
export interface Token {
    cls: TokenClass;
    text: string;
}

/**
 * Colour a code sample: a small tokeniser rather than a library. Returns
 * tokens (never HTML), so book text can never inject markup.
 */
export function highlightTokens(text: string, lang: string): Token[] {
    const rules = LANG_RULES[lang] || {
        comment: '#[^\\n]*|//[^\\n]*',
        words: `${PY_WORDS} ${JS_WORDS}`,
    };
    const keywords = new Set(rules.words.split(' ').filter(Boolean));

    const STRING = "'''[\\s\\S]*?'''|\"\"\"[\\s\\S]*?\"\"\"" + "|'(?:\\\\.|[^'\\\\\\n])*'|\"(?:\\\\.|[^\"\\\\\\n])*\"|`(?:\\\\.|[^`\\\\])*`";
    const re = new RegExp(
        '(^[ \\t]*(?:>>>|\\.\\.\\.|\\$)(?=\\s|$))' + // 1 REPL / shell prompt
            // `(?!)` keeps the group in place for a language with no comment
            // syntax; an empty group would match the empty string forever.
            `|(${rules.comment || '(?!)'})` + // 2 comment
            `|(${STRING})` + // 3 string
            '|(\\b\\d[\\w.]*)' + // 4 number
            '|([A-Za-z_$][\\w$]*)', // 5 word
        'gm',
    );

    const out: Token[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) {
            re.lastIndex++;
            continue;
        }
        if (m.index > last) out.push({ cls: '', text: text.slice(last, m.index) });
        last = re.lastIndex;
        let cls: TokenClass = '';
        if (m[1]) cls = 'tok-prompt';
        else if (m[2]) cls = 'tok-com';
        else if (m[3]) cls = 'tok-str';
        else if (m[4]) cls = 'tok-num';
        else if (m[5]) {
            if (keywords.has(rules.fold ? m[5].toUpperCase() : m[5])) cls = 'tok-kw';
            else if (text[re.lastIndex] === '(') cls = 'tok-fn';
        }
        out.push({ cls, text: m[0] });
    }
    if (last < text.length) out.push({ cls: '', text: text.slice(last) });
    return out;
}

// ---------------------------------------------------------------------------
// The standalone page
// ---------------------------------------------------------------------------

const esc = (s: unknown) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A self-contained, printable HTML page holding the current list. */
export function buildIndexPage(opts: {
    bookTitle: string;
    view: LearnView;
    items: LearnItem[];
    chapterTitle: (index: number) => string;
    whereLabel: (item: CodeItem) => string;
    scanLabel: string;
    engine: LearnEngine;
}): string {
    const heading = opts.view === 'code' ? 'Code samples' : 'Definitions';
    const sections: { title: string; items: LearnItem[] }[] = [];
    let lastChapter: number | null = null;
    for (const item of opts.items) {
        if (item.chapter !== lastChapter) {
            lastChapter = item.chapter;
            sections.push({ title: opts.chapterTitle(item.chapter), items: [] });
        }
        sections[sections.length - 1].items.push(item);
    }

    const body = sections
        .map(
            (sec) => `
    <section>
      <h2>${esc(sec.title)}</h2>
      ${sec.items
          .map((item) =>
              item.kind === 'code'
                  ? `
      <article>
        <p class="meta"><b>${esc(item.label)}</b>${item.lang ? ` · ${esc(item.lang)}` : ''}${item.file ? ` · ${esc(item.file)}` : ''} · ${item.lines} line${item.lines === 1 ? '' : 's'}${opts.whereLabel(item)}${item.concept ? ` · ${esc(item.concept)}` : ''}</p>
        ${item.what ? `<p class="what${item.whatSource === 'ai' ? ' ai' : ''}">${esc(item.what)}</p>` : ''}
        <pre>${esc(item.code)}</pre>
      </article>`
                  : `
      <article>
        <p class="term">${esc(item.term)}</p>
        <p class="what">${esc(item.definition)}</p>
      </article>`,
          )
          .join('')}
    </section>`,
        )
        .join('');

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.bookTitle)} — ${heading}</title>
<style>
  :root { color-scheme: light dark; --bg:#fff; --tx:#16181c; --dim:#5c6470; --line:#d8dce2; --slab:#f5f6f8; --ai:#0b6a52; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#14171b; --tx:#c9d0d9; --dim:#8b95a1; --line:#2c3138; --slab:#1b1f25; --ai:#5fd1ad; }
  }
  body { margin:0; padding:2rem 1.5rem 4rem; background:var(--bg); color:var(--tx);
         font:15px/1.55 -apple-system, "Segoe UI", Roboto, sans-serif; }
  .wrap { max-width: 62rem; margin: 0 auto; }
  h1 { font-size:1.5rem; margin:0 0 .25rem; }
  .sub { color:var(--dim); margin:0 0 2rem; font-size:.85rem; }
  h2 { font-size:1rem; margin:2.2rem 0 .8rem; padding-bottom:.3rem; border-bottom:1px solid var(--line); }
  article { margin:0 0 1.4rem; }
  .meta, .term { margin:0 0 .25rem; font-size:.78rem; color:var(--dim); }
  .term { font-size:1rem; font-weight:600; color:var(--tx); }
  .what { margin:0 0 .5rem; }
  .what.ai { color:var(--ai); }
  pre { margin:0; padding:.7rem .9rem; background:var(--slab); border:1px solid var(--line);
        border-radius:6px; overflow-x:auto; font-size:.82rem; line-height:1.45;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  @media print { body { padding:0; } pre { white-space:pre-wrap; } }
</style></head>
<body><div class="wrap">
  <h1>${esc(opts.bookTitle)} — ${heading}</h1>
  <p class="sub">${opts.items.length} item${opts.items.length === 1 ? '' : 's'} · ${esc(opts.scanLabel || 'this section')} · ${opts.engine === 'llm' ? 'described by Claude' : 'NLP pass'}</p>
  ${body}
</div></body></html>`;
}

// ---------------------------------------------------------------------------
// AI pass helpers
// ---------------------------------------------------------------------------

export interface LearnAiCode {
    i: number;
    represents?: string;
    concept?: string;
}
export interface LearnAiResult {
    code?: LearnAiCode[];
    definitions?: { term: string; definition: string }[];
}
export interface LearnAiResponse {
    result?: LearnAiResult;
    cached?: boolean;
}

/** The blocks sent up, numbered by position so answers attach to elements. */
export function blocksFor(codeItems: CodeItem[]) {
    return codeItems.map((item, i) => ({ i, label: item.label, snippet: item.code.slice(0, 700) }));
}

/** Attach the AI's descriptions to the items they were about, by number. */
export function applyAiCode(codeItems: CodeItem[], result: LearnAiResult | undefined): number {
    let described = 0;
    for (const c of result?.code || []) {
        const item = codeItems[c.i];
        if (!item || !c.represents) continue;
        item.what = c.represents;
        item.whatSource = 'ai';
        item.concept = c.concept || '';
        described++;
    }
    return described;
}

/** The server's own code when it sent one; the message sniff is the fallback. */
export function socketDown(err: unknown): boolean {
    const e = err as { code?: string; message?: string } | null;
    if (e?.code) return e.code === 'socket-down';
    return /socket|ECONNREFUSED|not running/i.test(e?.message || '');
}
