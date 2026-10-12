/**
 * Format the code listings a book never formatted (port of reader-codeformat.js).
 *
 * A PDF-converted EPUB stores every line of a listing as its own <p> in the
 * body font, with the indentation held only in a stylesheet class the reader
 * strips. The code detector (lib/codeDetect.ts) already knows which lines those
 * are; this turns its verdict into a listing: the run is lifted into one
 * <pre class="code-auto">, set in the monospace face, closed up, and indented.
 *
 * Indentation is guessed, in three descending degrees of trust:
 *   1. leading whitespace the extractor kept
 *   2. the line's own left offset (text-indent / margin / padding); the
 *      smallest offset in the run is one level
 *   3. the shape of the code itself (`:` / `{` open a block; `else`/`except`/
 *      `}` close one), reconciled against the source's own class names
 *      (shallowest guess per class wins) and clamped (nothing more than one
 *      level past its predecessor).
 *
 * The sentence elements are *moved*, never replaced, so highlighting, notes and
 * the play position still point at live nodes — and reverting is genuinely the
 * original markup. This has to stay imperative on the injected DOM: React does
 * not own the chapter's children (see CONTEXT.md).
 */

export const MIN_LINES = 3;
export const INDENT = '    ';
export const MAX_DEPTH = 8;
const CLOSED_PARENTS = new Set(['UL', 'OL', 'DL', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'SELECT']);

export interface LineEntry {
    text: string;
    /** Computed left offset in px, if the conversion kept one. */
    offset: number;
    /** The element's class attribute — lines sharing one were at one indent. */
    cls: string;
}

// ---------------------------------------------------------------------------
// Pure indentation inference
// ---------------------------------------------------------------------------

/**
 * Indent by reading the code: a line that opens a block indents what comes
 * after it, a line that closes one sits back out with its opener.
 */
export function structuralDepths(texts: string[]): number[] {
    const depths: number[] = [];
    let depth = 0;
    for (const raw of texts) {
        const t = raw.trim();
        let here = depth;
        if (/^(\}|\)|\]|end\b|<\/)/.test(t) || /^(else|elif|except|finally|catch|case|default)\b/.test(t)) {
            here = Math.max(0, depth - 1);
        }
        depths.push(here);
        depth = /[:{]\s*$/.test(t) ? here + 1 : here;
    }
    return depths;
}

/**
 * Nothing may be deeper than one level past its predecessor, and only if that
 * predecessor opened a block. Coming back out is always allowed.
 */
export function clampDepths(texts: string[], depths: number[]): number[] {
    const out: number[] = [];
    let prevDepth = 0;
    let prevOpens = false;
    depths.forEach((d, i) => {
        const ceiling = i === 0 ? 0 : prevDepth + (prevOpens ? 1 : 0);
        const here = Math.max(0, Math.min(d, ceiling));
        out.push(here);
        prevDepth = here;
        prevOpens = /[:{]\s*$/.test(texts[i].trim());
    });
    return out;
}

/** Close up levels nothing sits at: 0, 2, 4 becomes 0, 1, 2. */
export function compactDepths(depths: number[]): number[] {
    const levels = [...new Set(depths)].sort((a, b) => a - b);
    const rank = new Map(levels.map((d, i) => [d, i]));
    return depths.map((d) => rank.get(d) ?? 0);
}

/**
 * Lines the book gave the same class were at the same indent. Let each class
 * vote, and take its *shallowest* guess — the structural pass can only ever
 * indent too far.
 */
export function reconcileDepths(entries: { cls: string }[], depths: number[]): number[] {
    const groups = new Map<string, number[]>();
    entries.forEach((e, i) => {
        if (!e.cls) return;
        if (!groups.has(e.cls)) groups.set(e.cls, []);
        groups.get(e.cls)!.push(i);
    });
    const out = depths.slice();
    for (const idxs of groups.values()) {
        if (idxs.length < 2) continue;
        const shallowest = Math.min(...idxs.map((i) => depths[i]));
        idxs.forEach((i) => {
            out[i] = shallowest;
        });
    }
    return out;
}

/** Guess, then argue the guess into shape — reconcile and clamp until stable. */
export function settleDepths(entries: { text: string; cls: string }[]): number[] {
    const texts = entries.map((e) => e.text);
    let depths = structuralDepths(texts);
    for (let round = 0; round < 4; round++) {
        const next = reconcileDepths(entries, clampDepths(texts, depths));
        if (next.every((d, i) => d === depths[i])) return next;
        depths = next;
    }
    return depths;
}

/** Depth per line, by the most trustworthy source available. */
export function inferDepths(entries: LineEntry[]): number[] {
    // (1) The book kept the whitespace: nothing to guess.
    const leading = entries.map((e) => {
        const m = e.text.match(/^[ \t]+/);
        return m ? m[0].replace(/\t/g, INDENT).length : 0;
    });
    if (leading.some((n) => n > 0)) {
        const unit = Math.min(...leading.filter((n) => n > 0));
        return leading.map((n) => Math.round(n / unit));
    }

    // (2) The conversion kept the left offsets: one level is the smallest.
    const offsets = entries.map((e) => e.offset);
    const steps = offsets.filter((v) => v > 1);
    if (steps.length) {
        const unit = Math.min(...steps);
        if (unit >= 8) return offsets.map((v) => Math.max(0, Math.round(v / unit)));
    }

    // (3) Nothing left but the code itself.
    return compactDepths(settleDepths(entries));
}

// ---------------------------------------------------------------------------
// Imperative DOM: building and reverting blocks
// ---------------------------------------------------------------------------

interface Block {
    pre: HTMLPreElement;
    run: HTMLElement[];
    key: string;
}

const SVG_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const ICON_SPARKLE = `<svg ${SVG_ATTRS} width="12" height="12"><path d="m5 3 1.2 2.8L9 7 6.2 8.2 5 11 3.8 8.2 1 7l2.8-1.2z"/><path d="m14 6 1.6 3.6L19 11l-3.4 1.4L14 16l-1.6-3.6L9 11l3.4-1.4z"/><path d="m18 16 .9 2.1L21 19l-2.1.9L18 22l-.9-2.1L15 19l2.1-.9z"/></svg>`;
const ICON_UNDO = `<svg ${SVG_ATTRS} width="14" height="14"><path d="M4 6h16"/><path d="M4 11h16"/><path d="M4 16h10"/></svg>`;
const ICON_REDO = `<svg ${SVG_ATTRS} width="14" height="14"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`;

/** How far the book pushed this line in, in px, if it said at all. */
function leftOffset(el: Element): number {
    const cs = getComputedStyle(el);
    const n = (v: string) => {
        const f = parseFloat(v);
        return Number.isFinite(f) ? f : 0;
    };
    return n(cs.textIndent) + n(cs.marginLeft) + n(cs.paddingLeft);
}

/**
 * Syntax colouring wraps text nodes in .tok-* spans. Reverting has to take
 * those off too, or "as the book had it" would still be painted like code.
 */
function untokenize(el: Element) {
    el.querySelectorAll('.tok-com, .tok-str, .tok-kw, .tok-num, .tok-fn, .tok-dec').forEach((span) =>
        span.replaceWith(document.createTextNode(span.textContent ?? '')),
    );
    el.normalize();
}

function keyFor(run: HTMLElement[]): string {
    const first = run[0].querySelector<HTMLElement>('.sentence');
    return `${first?.dataset.sentence ?? 'x'}:${run.length}`;
}

/**
 * Consecutive lines of code, grouped into listings. A "line" is a p/div
 * holding code-tagged sentences and nothing else.
 */
export function findRuns(root: HTMLElement): HTMLElement[][] {
    const lines = new Set<HTMLElement>();
    root.querySelectorAll<HTMLElement>('.sentence.code-sentence').forEach((s) => {
        // Paragraphs and divs only: a list item is part of a list.
        const el = s.closest<HTMLElement>('p, div');
        if (!el || el === root) return;
        if (el.closest('pre')) return; // already a listing
        if (CLOSED_PARENTS.has(el.parentElement?.tagName ?? '')) return;
        const sentences = el.querySelectorAll('.sentence');
        if (!sentences.length) return;
        for (const one of sentences) if (!one.classList.contains('code-sentence')) return;
        lines.add(el);
    });

    const runs: HTMLElement[][] = [];
    let current: HTMLElement[] | null = null;
    const ordered = Array.from(root.querySelectorAll<HTMLElement>('p, div')).filter((el) => lines.has(el));
    for (const el of ordered) {
        if (current && current[current.length - 1].nextElementSibling === el) {
            current.push(el);
            continue;
        }
        if (current && current.length >= MIN_LINES) runs.push(current);
        current = [el];
    }
    if (current && current.length >= MIN_LINES) runs.push(current);
    return runs;
}

export class CodeFormatter {
    private blocks: Block[] = [];
    /** Blocks the reader asked to see as the book had them, kept for the session. */
    readonly reverted = new Set<string>();

    constructor(
        private root: HTMLElement,
        private onFormatted: () => void = () => {},
    ) {}

    apply(enabled: boolean) {
        this.revertAll();
        if (!enabled) return;
        // Fixed-layout pages place every line absolutely; moving one into a
        // <pre> would take the page apart.
        if (this.root.classList.contains('page-image')) return;
        for (const run of findRuns(this.root)) {
            const key = keyFor(run);
            if (this.reverted.has(key)) this.addRestoreButton(run, key, enabled);
            else this.format(run, key, enabled);
        }
        this.onFormatted();
    }

    revertAll() {
        this.blocks.slice().forEach((b) => this.unformat(b));
        this.blocks = [];
        this.root.querySelectorAll('.code-auto-restore').forEach((el) => el.remove());
    }

    /** A chapter is about to be replaced: forget its blocks. */
    reset() {
        this.blocks = [];
    }

    private format(run: HTMLElement[], key: string, enabled: boolean) {
        // Measured before anything moves: inside the <pre> the line inherits
        // the block's styles, not the book's.
        const entries: LineEntry[] = run.map((el) => ({
            text: (el.textContent || '').replace(/\s+$/, ''),
            offset: leftOffset(el),
            cls: el.className || '',
        }));
        const depths = inferDepths(entries);

        const pre = document.createElement('pre');
        pre.className = 'code-auto';
        pre.dataset.codeAuto = key;
        run[0].parentNode?.insertBefore(pre, run[0]);

        run.forEach((el, i) => {
            el.classList.add('code-auto-line');
            const depth = Math.min(depths[i], MAX_DEPTH);
            if (depth > 0) {
                // A real run of spaces, in its own element outside any
                // sentence, so copying works and the spoken text is untouched.
                const pad = document.createElement('span');
                pad.className = 'code-auto-indent';
                pad.textContent = INDENT.repeat(depth);
                el.insertBefore(pad, el.firstChild);
            }
            pre.appendChild(el);
        });

        const tools = document.createElement('div');
        tools.className = 'code-auto-tools';
        tools.appendChild(CodeFormatter.badge());
        tools.appendChild(
            this.button('undo', 'Show this listing as the book had it', () => {
                this.reverted.add(key);
                this.apply(enabled);
            }),
        );
        pre.appendChild(tools);
        this.blocks.push({ pre, run, key });
    }

    /** Put a block back exactly as it was found. */
    private unformat(block: Block) {
        const { pre, run } = block;
        const parent = pre.parentNode;
        if (!parent) return;
        for (const el of run) {
            el.classList.remove('code-auto-line');
            el.querySelectorAll(':scope > .code-auto-indent').forEach((p) => p.remove());
            untokenize(el);
            parent.insertBefore(el, pre);
        }
        pre.remove();
        this.blocks = this.blocks.filter((b) => b !== block);
    }

    private addRestoreButton(run: HTMLElement[], key: string, enabled: boolean) {
        const btn = this.button('redo', 'Format this listing as code', () => {
            this.reverted.delete(key);
            this.apply(enabled);
        });
        btn.classList.add('code-auto-restore');
        run[0].parentNode?.insertBefore(btn, run[0]);
    }

    /**
     * The "this is our doing" mark. Its word is drawn from CSS rather than put
     * in the DOM, so it can never be copied out with the code.
     */
    private static badge(): HTMLElement {
        const el = document.createElement('span');
        el.className = 'code-auto-badge';
        el.title =
            'The reader set this out as code. The book shipped it as plain paragraphs, so the indentation here is worked out, not quoted — use the button beside this to see it as the book had it.';
        el.setAttribute('aria-label', 'Automatically formatted as code');
        el.innerHTML = ICON_SPARKLE;
        return el;
    }

    private button(kind: 'undo' | 'redo', label: string, onClick: () => void): HTMLButtonElement {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `code-auto-btn code-auto-${kind}`;
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.innerHTML = kind === 'undo' ? ICON_UNDO : ICON_REDO;
        btn.onclick = (e) => {
            e.stopPropagation();
            onClick();
        };
        return btn;
    }
}
