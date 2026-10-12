/**
 * Slide-show mode, the pure parts: cutting a chapter into slides along its
 * TOC anchors, hiding the blocks outside the one on screen, the padded
 * counters and the dropdown labels. `useSlideshow` owns the state and the
 * timing; everything here is a function of its arguments (plus the DOM nodes
 * handed in) so it can be tested in jsdom without the reader.
 *
 * A slide is shown by hiding the blocks outside it, never by moving them.
 * Sentence elements carry the player's highlighting, the notes anchors and
 * the scroll-spy targets — detaching and reattaching them would invalidate
 * all of that. A class on the out-of-range blocks costs nothing and is
 * reversible.
 */

/** Images narrower than this are inline decorations, not illustrations. */
export const MIN_FIGURE_WIDTH = 80;

export const HIDDEN_CLASS = 'slide-hidden';
export const MEDIA_SOURCE_CLASS = 'slide-media-source';
export const UNREVEALED_CLASS = 'slide-unrevealed';

/** A TOC entry resolved to the element it starts at. */
export interface SlideTarget<K> {
    el: Element;
    title: string;
    /** The entry itself — outlives a chapter reload, unlike `el`. */
    key: K;
}

export interface Slide<K> {
    /** null only for the "whole chapter" fallback when there are no targets. */
    el: Element | null;
    title: string;
    key: K | null;
}

/**
 * A TOC entry's words as the dropdown shows them: "6. Title" reads better as
 * "6   Title" — the dot after a section number is noise, and a gap separates
 * it from the name better than punctuation does. Interior dots ("6.1") are
 * part of the number, so only a trailing one comes off, and requiring a space
 * after it keeps a title that is itself a number ("1984") from losing its
 * own. Non-breaking spaces because an <option> collapses ordinary runs.
 */
export function tocLabel(number: string | null | undefined, title: string | null | undefined): string {
    const text =
        [number, title]
            .map((s) => (s ?? '').trim())
            .filter(Boolean)
            .join(' ') || 'Section';
    return text.replace(/^(\d+(?:\.\d+)*)\.?\s+/, '$1   ');
}

/**
 * The slides are the chapter's TOC entries, full stop: one slide per target,
 * in document order. Two entries can legitimately resolve to the same element
 * (a missing anchor falls back to the chapter top) — one slide each way. TOC
 * order should already be document order, but a book can list a section out
 * of sequence and that would invert a slide's range, so they are sorted.
 */
export function computeSlides<K>(targets: readonly SlideTarget<K>[]): Slide<K>[] {
    const slides: Slide<K>[] = [];
    for (const t of targets) {
        if (!t?.el || !t.el.isConnected) continue;
        if (slides.some((s) => s.el === t.el)) continue;
        slides.push({ el: t.el, title: t.title, key: t.key });
    }
    slides.sort((a, b) => (a.el!.compareDocumentPosition(b.el!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    if (!slides.length) slides.push({ el: null, title: 'This section', key: null });
    return slides;
}

/**
 * The span a slide covers: from its own anchor up to the next one. Slide 1
 * starts at the very top, so a chapter heading or epigraph sitting above the
 * first anchor belongs with the section it opens.
 */
export function rangeFor<K>(slides: readonly Slide<K>[], index: number): { start: Element | null; end: Element | null } {
    return {
        start: index === 0 ? null : slides[index]?.el ?? null,
        end: slides[index + 1]?.el ?? null,
    };
}

export type Relation = 'inside' | 'outside' | 'partial';

/**
 * Where an element sits relative to the range [start, end).
 *
 * 'partial' means the element straddles a boundary — it has to stay visible
 * and be recursed into, or hiding it would take half the current section
 * with it. Both bounds are consulted before calling anything 'inside': book
 * sections nest, so the element that *is* the start anchor can still be the
 * element holding the end anchor.
 */
export function relation(el: Element, start: Element | null, end: Element | null): Relation {
    let straddles = false;

    if (start && el !== start) {
        const p = el.compareDocumentPosition(start);
        if (p & Node.DOCUMENT_POSITION_CONTAINED_BY) straddles = true;
        else if (p & Node.DOCUMENT_POSITION_FOLLOWING) return 'outside';
    }

    if (end) {
        if (el === end) return 'outside';
        const p = el.compareDocumentPosition(end);
        if (p & Node.DOCUMENT_POSITION_CONTAINED_BY) straddles = true;
        else if (p & Node.DOCUMENT_POSITION_PRECEDING) return 'outside';
    }

    return straddles ? 'partial' : 'inside';
}

/** Hide everything outside [start, end), descending only where it must. */
export function hideOutside(node: Element, start: Element | null, end: Element | null): void {
    for (const child of Array.from(node.children)) {
        const rel = relation(child, start, end);
        if (rel === 'outside') child.classList.add(HIDDEN_CLASS);
        else if (rel === 'partial') hideOutside(child, start, end);
    }
}

/** Apply a slide: show everything, then hide what lies outside its range. */
export function applySlide<K>(viewer: Element, slides: readonly Slide<K>[], index: number): void {
    showEverything(viewer);
    const { start, end } = rangeFor(slides, index);
    if (start || end) hideOutside(viewer, start, end);
}

/** The slide whose span holds this element: the last anchor at or before it. */
export function slideFor<K>(slides: readonly Slide<K>[], el: Element): number {
    let found = 0;
    for (let i = 1; i < slides.length; i++) {
        const anchor = slides[i].el;
        if (!anchor) continue;
        if (anchor === el) {
            found = i;
            continue;
        }
        const p = anchor.compareDocumentPosition(el);
        if (p & Node.DOCUMENT_POSITION_FOLLOWING) found = i;
        else break;
    }
    return found;
}

/** Undo every mark slide mode leaves on the chapter's DOM. */
export function showEverything(viewer: Element): void {
    for (const cls of [HIDDEN_CLASS, MEDIA_SOURCE_CLASS, UNREVEALED_CLASS]) {
        viewer.querySelectorAll('.' + cls).forEach((el) => el.classList.remove(cls));
    }
}

/** The sentence elements the current slicing left visible, in reading order. */
export function visibleSentences(viewer: Element): HTMLElement[] {
    return Array.from(viewer.querySelectorAll<HTMLElement>('[data-sentence]')).filter((el) => !el.closest('.' + HIDDEN_CLASS));
}

export interface SlideFigure {
    key: string;
    src: string;
    srcset: string | null;
    alt: string;
    caption: string | null;
}

/**
 * This slide's illustrations, for the right-hand pane. Whatever the current
 * range left visible and is wide enough to be a figure; the originals are
 * marked `slide-media-source` (hidden in the flow) rather than moved. An
 * image that has not laid out yet (no rect, no natural width) is taken to be
 * a figure rather than dropped.
 */
export function collectMedia(viewer: Element): SlideFigure[] {
    const figures = Array.from(viewer.querySelectorAll('img'))
        .filter((img) => !img.closest('.' + HIDDEN_CLASS))
        .filter((img) => {
            const width = img.getBoundingClientRect().width || img.naturalWidth || 0;
            return !width || width >= MIN_FIGURE_WIDTH;
        });
    return figures.map((img, i) => {
        const figure = img.closest('figure');
        const caption = figure?.querySelector('figcaption')?.textContent?.trim() || null;
        (figure || img).classList.add(MEDIA_SOURCE_CLASS);
        const src = img.getAttribute('src') ?? '';
        return { key: `${i}:${src}`, src, srcset: img.getAttribute('srcset'), alt: img.getAttribute('alt') ?? '', caption };
    });
}

/**
 * A count padded to the width of its total, the leading zeros faint — the
 * same trick the transport bar's readouts use. "007/312" holds its column as
 * you move through the book instead of the number growing a digit at a time.
 */
export function padCount(n: number, total: number): { zeros: string; digits: string } {
    const digits = String(n);
    const width = Math.max(0, String(total).length - digits.length);
    return { zeros: '0'.repeat(width), digits };
}

/** The hint beside the Continue button. */
export function continueHint(building: boolean, left: number, holding: boolean, nextTitle: string | null | undefined): string {
    if (building) return `${left} sentence${left === 1 ? '' : 's'} to come`;
    if (holding) return 'Reading is paused here';
    return nextTitle ? `Next: ${nextTitle}` : 'End of chapter';
}

/**
 * How far through *this section* the reading has got, counted in sentences —
 * `readAt` is the index of the last sentence read (-1 before any).
 */
export function sectionProgress(total: number, readAt: number): { pct: number; title: string } {
    const done = total ? Math.min(total, readAt + 1) : 0;
    const pct = total ? Math.round((done / total) * 100) : 0;
    return {
        pct,
        title: total ? `${done} of ${total} sentences in this section` : 'This section has no sentences of its own',
    };
}
