/**
 * Chapter-content DOM work.
 *
 * Converted chapters arrive as raw HTML carrying the `.sentence[data-sentence]`
 * contract that both TTS and highlighting depend on. React renders that HTML
 * once (dangerouslySetInnerHTML) and everything below then works on the live
 * nodes imperatively, exactly as the vanilla reader did — re-rendering these
 * decorations through React would mean re-parsing the whole chapter on every
 * toggle, and would fight the highlight class the player writes 20× a minute.
 *
 * Every decoration is non-destructive: matched runs are wrapped in spans, so
 * `textContent` (and therefore the spoken text) never changes.
 */

import { addCopyButtons } from './codeCopy';
import { CODE_TAGGED_EVENT, runCodeTagging, type SentenceElement } from './codeDetect';
import { lib } from './config';

// ---------------------------------------------------------------------------
// Content preparation
// ---------------------------------------------------------------------------

/**
 * Fix image paths in chapter content:
 *  - xlink:href -> src (SVG/XHTML syntax)
 *  - ../Images/x  -> /library/<book>/OEBPS/Images/x  (EPUB chapters live in OEBPS/Text/)
 *  - bare Images/x, OEBPS/x -> the same absolute form
 */
export function fixImagePaths(content: string, bookId: string): string {
    if (!content) return content;
    const base = `${lib('/library')}/${encodeURIComponent(bookId)}`;
    let fixed = content;

    fixed = fixed.replace(/xlink:href=/gi, 'src=');
    fixed = fixed.replace(
        /(src|href)=["']\.\.\/([^"']+)["']/gi,
        (_m, attr: string, rel: string) => `${attr}="${base}/OEBPS/${rel}"`,
    );
    fixed = fixed.replace(
        /(src|href)=["']((?:Images|images|Fonts|Styles)\/[^"']+)["']/gi,
        (_m, attr: string, rel: string) => `${attr}="${base}/OEBPS/${rel}"`,
    );
    fixed = fixed.replace(
        /(src|href)=["'](OEBPS\/[^"']+)["']/gi,
        (_m, attr: string, rel: string) => `${attr}="${base}/${rel}"`,
    );
    return fixed;
}

/**
 * Chapter files carry their own <style> block from the conversion template.
 * Injected via innerHTML those rules apply to the whole page and override the
 * app stylesheet — strip them; styles.css owns presentation. The debug panel's
 * "Keep book's embedded styles" checkbox disables this.
 */
export function stripEmbeddedStyles(html: string, keep: boolean): string {
    return keep ? html : html.replace(/<style[\s\S]*?<\/style>/gi, '');
}

/**
 * Books imported before the epub converter fix have runaway
 * `<a data-type="indexterm">` anchors that swallowed whole paragraphs (which
 * then render link-blue). Unwrap them in place: keep the content, drop the anchor.
 */
export function unwrapIndexTerms(root: HTMLElement) {
    root.querySelectorAll('a[data-type="indexterm"]').forEach((a) => {
        a.replaceWith(...Array.from(a.childNodes));
    });
}

// ---------------------------------------------------------------------------
// Generic text-node wrapping
// ---------------------------------------------------------------------------

/** Wrappable text nodes under root, skipping already-wrapped ones. */
function collectTextNodes(root: HTMLElement, skipSelector: string): Text[] {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => {
            if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
            const p = (n as Text).parentElement;
            if (!p || p.closest(`script, style, ${skipSelector}`)) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
        },
    });
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    return nodes;
}

/** Wrap every regex match inside a text node in a span.className. */
function wrapMatches(textNode: Text, regex: RegExp, className: string) {
    const text = textNode.nodeValue ?? '';
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    let last = 0;
    let frag: DocumentFragment | null = null;
    while ((m = regex.exec(text)) !== null) {
        frag = frag || document.createDocumentFragment();
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const span = document.createElement('span');
        span.className = className;
        span.textContent = m[0];
        frag.appendChild(span);
        last = m.index + m[0].length;
        if (m[0].length === 0) regex.lastIndex++; // safety against empty matches
    }
    if (frag) {
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        textNode.parentNode?.replaceChild(frag, textNode);
    }
}

function wrapRanges(textNode: Text, ranges: [number, number][], className: string) {
    if (ranges.length === 0) return;
    const text = textNode.nodeValue ?? '';
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const [start, end] of ranges) {
        if (start > last) frag.appendChild(document.createTextNode(text.slice(last, start)));
        const span = document.createElement('span');
        span.className = className;
        span.textContent = text.slice(start, end);
        frag.appendChild(span);
        last = end;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    textNode.parentNode?.replaceChild(frag, textNode);
}

// ---------------------------------------------------------------------------
// Underline decorations (quoted dialogue / proper nouns)
// ---------------------------------------------------------------------------

/**
 * Quoted runs in a text node. Curly-quote state carries across nodes, so a
 * quotation split over several sentence spans underlines fully — including
 * middle spans with no quote character at all. Straight quotes are too
 * ambiguous to carry over, so they only pair within a single node.
 */
export function quoteScan(text: string, startInQuote: boolean) {
    const OPEN = '“«';
    const CLOSE = '”»';
    const ranges: [number, number][] = [];
    let inQuote = startInQuote;
    let qStart = 0;
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        if (inQuote) {
            if (CLOSE.includes(ch)) {
                ranges.push([qStart, i + 1]);
                inQuote = false;
            }
            i++;
        } else if (OPEN.includes(ch)) {
            inQuote = true;
            qStart = i;
            i++;
        } else if (ch === '"') {
            const end = text.indexOf('"', i + 1);
            if (end === -1) i++;
            else {
                ranges.push([i, end + 1]);
                i = end + 1;
            }
        } else {
            i++;
        }
    }
    if (inQuote) ranges.push([qStart, text.length]);
    return { ranges, inQuote };
}

export function wrapQuoteRuns(root: HTMLElement) {
    // pre excluded: quotes inside code are string syntax, not dialogue
    const nodes = collectTextNodes(root, '.quote-ul, pre');
    let inQuote = false;
    let block: Element | null = null;
    for (const n of nodes) {
        // An open quote never survives a block boundary — a paragraph that
        // continues a quotation re-opens it with its own “ (and a stray
        // unclosed “ shouldn't underline the rest of the chapter).
        const b =
            n.parentElement?.closest('p, li, blockquote, td, h1, h2, h3, h4, h5, h6, div') || (root as Element);
        if (b !== block) {
            block = b;
            inQuote = false;
        }
        const scan = quoteScan(n.nodeValue ?? '', inQuote);
        inQuote = scan.inQuote;
        wrapRanges(n, scan.ranges, 'quote-ul');
    }
}

/** Underline the book's extracted proper nouns. Returns false if none loaded yet. */
export function wrapNounRuns(root: HTMLElement, nounNames: string[]): boolean {
    if (!nounNames.length) return false;
    // Longest names first so the alternation prefers full matches; cap the list
    // to keep the regex fast on noun-heavy books.
    const names = [...new Set(nounNames.slice(0, 500).filter((n) => n && n.length >= 3))].sort(
        (a, b) => b.length - a.length,
    );
    if (!names.length) return false;

    const escaped = names.map(reEscape);
    const nounRe = new RegExp(`\\b(?:${escaped.join('|')})\\b`, 'g');
    collectTextNodes(root, '.noun-ul, pre').forEach((n) => wrapMatches(n, nounRe, 'noun-ul'));
    return true;
}

/**
 * Colour the book's key terms (the capitalized-terms scan, lib/terms.ts). Same
 * non-destructive wrapping as nouns, class .term-hl, shown only while
 * body.highlight-terms is set. Returns false when there are no terms yet —
 * the scan may simply not have run.
 */
export function wrapTermRuns(root: HTMLElement, terms: string[]): boolean {
    if (!terms.length) return false;
    const termRe = new RegExp(`\\b(?:${terms.map(reEscape).join('|')})\\b`, 'g');
    collectTextNodes(root, '.term-hl, pre').forEach((n) => wrapMatches(n, termRe, 'term-hl'));
    return true;
}

// ---------------------------------------------------------------------------
// Part-of-speech decorations (verbs, proper nouns)
// ---------------------------------------------------------------------------

// Capitalised words that open sentences or name calendar items — filtered out
// of the capitalisation heuristic.
const NOUN_STOPWORDS = new Set(
    (
        'The A An And But Or Nor For Yet So As At By In On To Of Up If It He She They ' +
        'We You I His Her Its Our Their My Your This That These Those There Here Then Thus Hence When Where While ' +
        'What Who Whom Whose Why How Which Because Since Although Though However Meanwhile Perhaps Maybe Yes No Not ' +
        'Now Later Soon Once Also Still Just Only Even Well Oh Ah Monday Tuesday Wednesday Thursday Friday Saturday ' +
        'Sunday January February March April May June July August September October November December'
    ).split(' '),
);

/** Prepositions/particles compromise occasionally mis-tags as verbs. */
const VERB_STOPWORDS = new Set(['through', 'as', 'than', 'then', 'about', 'to']);

export const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const trimToWord = (p: string) => p.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '').trim();

// compromise is only pulled in when a POS decoration is actually switched on —
// it is a large parser and most sessions never touch it.
type Nlp = (text: string) => { match: (m: string) => { out: (fmt: 'array') => string[] } };
let nlp: Nlp | null = null;
let nlpLoading: Promise<void> | null = null;

export function ensureNlp(): Promise<void> {
    if (nlp) return Promise.resolve();
    if (!nlpLoading) {
        nlpLoading = import('compromise')
            .then((m) => {
                nlp = (m.default ?? m) as unknown as Nlp;
            })
            .catch((err) => {
                console.warn('compromise (POS tagger) unavailable:', err);
            });
    }
    return nlpLoading;
}

export function nlpReady() {
    return nlp !== null;
}

/** The loaded tagger, or null until ensureNlp() has resolved. */
export function getNlp(): Nlp | null {
    return nlp;
}

/**
 * Proper-noun phrases in one sentence — ordered, de-duped, longer phrases
 * winning over the shorter names they contain.
 */
export function detectProperNouns(text: string): string[] {
    if (!text) return [];
    const raw: string[] = [];

    // 1) compromise's proper-noun tagger (groups multi-word names). Split on
    //    commas — it sometimes runs two names together across one.
    if (nlp) {
        try {
            nlp(text)
                .match('#ProperNoun+')
                .out('array')
                .forEach((ph) =>
                    ph.split(',').forEach((part) => {
                        const n = trimToWord(part);
                        if (n) raw.push(n);
                    }),
                );
        } catch {
            /* tagger hiccup on odd input */
        }
    }

    // 2) capitalisation heuristic: runs of Capitalised words, dropping a
    //    sentence-initial stopword ("When Alice…" -> "Alice").
    const firstStart = text.match(/[A-Za-z]/)?.index ?? 0;
    const re = /[A-Z][A-Za-z'’.\-]*(?:\s+[A-Z][A-Za-z'’.\-]*)*/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        let phrase = m[0];
        if (m.index === firstStart) {
            const words = phrase.split(/\s+/);
            if (NOUN_STOPWORDS.has(words[0].replace(/[^A-Za-z]/g, ''))) {
                words.shift();
                phrase = words.join(' ');
            }
        }
        phrase = trimToWord(phrase);
        if (phrase) raw.push(phrase);
    }

    // De-dupe (case-insensitive), drop lone stopwords
    const seen = new Set<string>();
    const uniq: string[] = [];
    for (const p of raw) {
        const key = p.toLowerCase();
        if (p.length < 2 || seen.has(key)) continue;
        if (p.split(/\s+/).length === 1 && NOUN_STOPWORDS.has(p)) continue;
        seen.add(key);
        uniq.push(p);
    }

    // Drop any phrase wholly contained (as words) in a longer one, then
    // restore reading order.
    uniq.sort((a, b) => b.length - a.length);
    const kept: string[] = [];
    for (const p of uniq) {
        const lp = p.toLowerCase();
        const inLonger = kept.some((q) => {
            const lq = q.toLowerCase();
            return lq !== lp && new RegExp(`\\b${reEscape(lp)}\\b`).test(lq);
        });
        if (!inLonger) kept.push(p);
    }
    const lower = text.toLowerCase();
    kept.sort((a, b) => lower.indexOf(a.toLowerCase()) - lower.indexOf(b.toLowerCase()));
    return kept;
}

function properNounTokens(text: string): Set<string> {
    const set = new Set<string>();
    detectProperNouns(text).forEach((p) =>
        p.split(/\s+/).forEach((w) => {
            const c = w.replace(/[^A-Za-z'’-]/g, '');
            if (c.length >= 2 && !NOUN_STOPWORDS.has(c)) set.add(c);
        }),
    );
    return set;
}

/**
 * Verb tokens in one sentence. Capitalised tokens away from the sentence start
 * are dropped — they're almost always mis-tagged proper nouns.
 */
function verbTokens(text: string): Set<string> {
    const set = new Set<string>();
    if (!nlp || !text) return set;
    const firstStart = text.match(/[A-Za-z]/)?.index ?? 0;
    const firstWord = text.slice(firstStart).split(/\s+/)[0]?.replace(/[^A-Za-z'’-]/g, '');
    try {
        nlp(text)
            .match('#Verb')
            .out('array')
            .forEach((v) =>
                v.split(/\s+/).forEach((w) => {
                    const c = w.replace(/[^A-Za-z'’-]/g, '');
                    if (c.length < 2) return;
                    if (/^[A-Z]/.test(c) && c !== firstWord) return;
                    if (VERB_STOPWORDS.has(c.toLowerCase())) return;
                    set.add(c);
                }),
            );
    } catch {
        /* tagger hiccup */
    }
    return set;
}

function wrapTokensInElement(el: HTMLElement, tokens: Set<string>, className: string) {
    if (!tokens.size) return;
    const escaped = [...tokens].sort((a, b) => b.length - a.length).map(reEscape);
    const re = new RegExp(`\\b(?:${escaped.join('|')})\\b`, 'g');
    collectTextNodes(el, `.${className}, pre`).forEach((n) => wrapMatches(n, re, className));
}

/**
 * Process every sentence element for a POS decoration, chunked across frames so
 * a long chapter doesn't freeze the page. The returned function cancels the run
 * (used when the mode is toggled off before the pass finishes).
 */
export function applyPosDecoration(elements: HTMLElement[], kind: 'verb' | 'noun'): () => void {
    if (!nlp) return () => {};
    const className = kind === 'verb' ? 'verb-hl' : 'noun-dbl';
    const tokensFor = kind === 'verb' ? verbTokens : properNounTokens;
    const els = elements.slice();
    let cancelled = false;
    let i = 0;
    const step = () => {
        if (cancelled) return;
        const end = Math.min(i + 40, els.length);
        for (; i < end; i++) {
            const el = els[i];
            if (!el || el.querySelector(`.${className}`)) continue;
            const text = el.textContent ?? '';
            if (text.length >= 2) wrapTokensInElement(el, tokensFor(text), className);
        }
        if (i < els.length) requestAnimationFrame(step);
    };
    step();
    return () => {
        cancelled = true;
    };
}

// ---------------------------------------------------------------------------
// Code syntax highlighting (Python / JavaScript)
// ---------------------------------------------------------------------------

// O'Reilly-style EPUBs ship pre-tokenized code (Pygments classes) the
// stylesheet colors directly. Plain <pre> blocks get tokenized here.

const PY_KEYWORDS = new Set(
    (
        'False None True and as assert async await break class continue def del elif ' +
        'else except finally for from global if import in is lambda nonlocal not or pass raise ' +
        'return try while with yield match case self cls'
    ).split(' '),
);
const JS_KEYWORDS = new Set(
    (
        'abstract arguments async await break case catch class const continue debugger ' +
        'default delete do else enum export extends false finally for from function get if implements import in ' +
        'instanceof interface let new null of private protected public readonly return set static super switch ' +
        'this throw true try type typeof undefined var void while with yield'
    ).split(' '),
);

const PY_TOKEN_RE =
    /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|[rbfu]{0,2}"(?:[^"\\\n]|\\.)*"|[rbfu]{0,2}'(?:[^'\\\n]|\\.)*')|(@[\w.]+)|(\b\d[\d_]*(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)/g;
const JS_TOKEN_RE =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|()(\b\d[\d_]*(?:\.\d+)?\b)|(\b[A-Za-z_$][\w$]*\b)/g;

export function detectCodeLanguage(text: string): 'python' | 'javascript' | null {
    let py = 0;
    let js = 0;
    if (/^\s*((async )?def |class \w+(\(|:)|from [\w.]+ import|import [\w.]+$|elif |print\(|@[\w.]+$)/m.test(text)) py += 3;
    if (/\bself\b|^\s*#/m.test(text)) py += 2;
    if (/=>|;\s*$|\b(const|let|var)\s|\bfunction\b/m.test(text)) js += 2;
    if (/\/\/|\bconsole\.log\b/.test(text)) js += 2;
    if (py === 0 && js === 0) {
        // Plain JSON: the JavaScript tokenizer colours its strings and numbers.
        return /^\s*"[^"\n]+"\s*:/m.test(text) ? 'javascript' : null;
    }
    return py >= js ? 'python' : 'javascript';
}

/**
 * A listing's text with one line per line. A block the reader built from
 * paragraphs (pre.code-auto) has no newlines in its textContent — the lines
 * are elements — so the language detector would see one endless line.
 */
export function codeTextOf(pre: HTMLElement): string {
    const lines = pre.querySelectorAll('.code-auto-line');
    return lines.length ? Array.from(lines, (l) => l.textContent ?? '').join('\n') : (pre.textContent ?? '');
}

function tokenizeCodeNode(textNode: Text, lang: 'python' | 'javascript') {
    const regex = lang === 'python' ? PY_TOKEN_RE : JS_TOKEN_RE;
    const keywords = lang === 'python' ? PY_KEYWORDS : JS_KEYWORDS;
    const text = textNode.nodeValue ?? '';
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    let last = 0;
    let frag: DocumentFragment | null = null;
    const push = (str: string, cls: string | null) => {
        frag = frag || document.createDocumentFragment();
        if (!cls) {
            frag.appendChild(document.createTextNode(str));
            return;
        }
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = str;
        frag.appendChild(span);
    };
    while ((m = regex.exec(text)) !== null) {
        let cls: string | null = null;
        if (m[1]) cls = 'tok-com';
        else if (m[2]) cls = 'tok-str';
        else if (m[3]) cls = 'tok-dec';
        else if (m[4]) cls = 'tok-num';
        else if (m[5]) {
            if (keywords.has(m[5])) cls = 'tok-kw';
            else if (text[regex.lastIndex] === '(') cls = 'tok-fn';
        }
        if (!cls) continue;
        if (m.index > last) push(text.slice(last, m.index), null);
        push(m[0], cls);
        last = m.index + m[0].length;
    }
    if (frag) {
        if (last < text.length) push(text.slice(last), null);
        textNode.parentNode?.replaceChild(frag, textNode);
    }
}

/**
 * A span a publisher's own tokenizer left behind: Pygments short classes
 * (O'Reilly) or highlight.js tokens (Packt). These are the classes the
 * stylesheet's palette colours. A Packt book also wraps every *line* in a
 * bare <code class="hljs-code"> (or hljs-con for a console transcript) with
 * no tokens inside — that is a container, not highlighting, and such a
 * listing still needs tokenizing here.
 */
const PUBLISHER_TOKEN_SELECTOR = [
    'k', 'kn', 'kd', 'kc', 'kt', 'kr', 'ow',
    's', 's1', 's2', 'sd', 'sb', 'sa', 'si', 'se', 'sx',
    'c', 'c1', 'cm', 'cp', 'ch', 'cs',
    'm', 'mi', 'mf', 'mh', 'mo', 'mb',
    'nf', 'fm', 'nd', 'nc', 'nb',
]
    .map((c) => `span.${c}`)
    .concat('span[class^="hljs-"]', 'span[class*=" hljs-"]')
    .join(', ');

export const publisherTokenized = (pre: HTMLElement) => !!pre.querySelector(PUBLISHER_TOKEN_SELECTOR);

export function applyCodeHighlighting(root: HTMLElement) {
    addCopyButtons(root);
    root.querySelectorAll<HTMLElement>('pre').forEach((pre) => {
        if (pre.dataset.hl) return;
        pre.dataset.hl = '1';
        if (publisherTokenized(pre)) return;

        const declared = (pre.dataset.codeLanguage || '').toLowerCase();
        const lang = ['python', 'py'].includes(declared)
            ? 'python'
            : ['javascript', 'js', 'typescript', 'ts', 'json'].includes(declared)
              ? 'javascript'
              : detectCodeLanguage(codeTextOf(pre));
        if (!lang) return;

        // The caption ("File: …") and the tool buttons are not code.
        collectTextNodes(pre, '.tok-com, .tok-str, .tok-kw, .tok-num, .tok-fn, .tok-dec, .code-auto-caption, .code-auto-tools, .code-copy-btn').forEach((n) =>
            tokenizeCodeNode(n, lang),
        );
    });
}

// ---------------------------------------------------------------------------
// Citation / attribution highlighting
// ---------------------------------------------------------------------------

// The same things "Skip attributions" removes from TTS, detected directly in
// the rendered text so it works on any book regardless of preprocessing.
const ATTRIBUTION_PATTERNS = [
    /\([A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:,\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+)?\)/g,
    /\(\s*(?:see\s+also|see|cf\.?|compare|but\s+see)\s+[A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:,\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+)?\)/gi,
    /\([A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:;\s*[A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?)+\)/g,
    /\(\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+\s*\)/gi,
    /\(\s*ibid\.?(?:,\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+)?\s*\)/gi,
    /\(\s*op\.?\s*cit\.?\s*\)/gi,
];

function findAttributionRanges(text: string): [number, number][] {
    const ranges: [number, number][] = [];
    for (const p of ATTRIBUTION_PATTERNS) {
        p.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = p.exec(text)) !== null) {
            if (m[0].length === 0) {
                p.lastIndex++;
                continue;
            }
            ranges.push([m.index, m.index + m[0].length]);
        }
    }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const r of ranges) {
        const last = merged[merged.length - 1];
        if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
        else merged.push([...r] as [number, number]);
    }
    return merged;
}

interface AttributableElement extends HTMLElement {
    _origHtml?: string;
}

/** Apply or remove citation highlighting across a chapter's sentence elements. */
export function applyAttributionHighlight(elements: HTMLElement[], on: boolean): number {
    let count = 0;
    for (const raw of elements) {
        const el = raw as AttributableElement;
        if (on) {
            if (el._origHtml === undefined) el._origHtml = el.innerHTML;
            const text = el.textContent ?? '';
            const ranges = findAttributionRanges(text);
            if (!ranges.length) continue;
            let out = '';
            let last = 0;
            for (const [s, e] of ranges) {
                out += escapeHtml(text.slice(last, s));
                out += `<mark class="attribution-hl">${escapeHtml(text.slice(s, e))}</mark>`;
                last = e;
            }
            out += escapeHtml(text.slice(last));
            el.innerHTML = out;
            count++;
        } else if (el._origHtml !== undefined) {
            el.innerHTML = el._origHtml;
            el._origHtml = undefined;
        }
    }
    return count;
}

// ---------------------------------------------------------------------------
// Code-sentence detection (the logic lives in lib/codeDetect.ts)
// ---------------------------------------------------------------------------

export type { SentenceElement } from './codeDetect';

/**
 * Flag sentences rendered as code, setting `isCode` on the shared sentence-data
 * objects (which the player reads) and a `code-sentence` class for styling.
 * Font test first, then the text fallback for books with no monospace signal.
 *
 * Dispatches `code-sentences-tagged` on the document afterwards — the code
 * formatter, the Code panel and the Beside column all re-index off it.
 */
export function tagCodeSentences(elements: SentenceElement[]): number {
    const result = runCodeTagging(elements);
    console.log('Code sentences detected:', result.count, `(${result.byFont} by font, ${result.byText} by text)`);
    document.dispatchEvent(new CustomEvent(CODE_TAGGED_EVENT, { detail: result }));
    return result.count;
}

/**
 * Rotating colour class per sentence, keyed on the sentence index so
 * consecutive sentences differ — an over-merged "giant" sentence (all one
 * data-sentence id) then shows as a single unbroken colour. 'snc' not 'sc':
 * pdf2htmlEX emits .sc0/.sc1 stroke-colour classes, which would paint a
 * visible outline over page-image text.
 */
export function applySentenceColorClasses(root: HTMLElement) {
    root.querySelectorAll<HTMLElement>('.sentence').forEach((el) => {
        const n = parseInt(el.dataset.sentence ?? '', 10);
        el.classList.remove('snc0', 'snc1', 'snc2', 'snc3');
        if (Number.isFinite(n)) el.classList.add('snc' + (n % 4));
    });
}

// ---------------------------------------------------------------------------

export function escapeHtml(str: string): string {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
}

/** Deterministic speaker colour, shared by in-text badges and the quotes panel. */
export function speakerColor(name: string): string {
    if (name === 'Narrator') return '#64748b';
    if (name === 'Unknown') return '#dc2626';
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
    return `hsl(${h}, 55%, 38%)`;
}
