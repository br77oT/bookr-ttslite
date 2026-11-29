/**
 * usePdfView — fixed-layout PDF view modes and content zoom.
 *
 * pdf2htmlEX imports arrive as a run of pages (.page-container > .pf), each a
 * fixed-size sheet. The switches, remembered per browser:
 *   fit     — scale the page (or spread) to the pane's width and keep it there
 *             as the pane resizes; zooming by hand switches it off
 *   fitH    — scale so a whole page is on screen at once (exclusive with fit)
 *   twoUp   — lay pages out as side-by-side spreads; on reflowed text, run
 *             it in two columns (see layoutTwoCol)
 *   paged   — one page (or spread) at a time, turned rather than scrolled; the
 *             last page runs on into the next section like the end of a
 *             scrolled section does
 *   hideBg  — drop the page background so text painted into it reads as text
 *   vcenter — centre a short page vertically in the pane
 * Reflowed books have nothing to fit, pair or turn, so apart from two
 * columns everything here is inert until a loaded section actually has pages
 * (`fixed`).
 *
 * Content zoom lives here too, because fit-to-width *is* a zoom: a "precise"
 * factor allowed below the manual floor and never saved, since a fitted zoom
 * belongs to this pane, not to the next book opened.
 *
 * Everything is imperative DOM on the content viewer (classes, `style.zoom`,
 * `.pdf-shown` on pages), following the reader's rule that chapter content is
 * never re-rendered through React. The React state mirrored out of here is
 * only what the controls need to draw themselves.
 */

import { useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { SentenceElement } from '../lib/decorations';
import { store } from '../lib/storage';
import type { TTSPlayer } from '../lib/ttsPlayer';
import type { Chapter } from '../lib/types';

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;
export const ZOOM_STEP = 0.1;
/** The precise (fit) path may go this far below the manual floor. */
const PRECISE_FLOOR = 0.2;
/** Scroll-edge tolerance: absorbs fractional rounding at browser/OS zoom levels. */
const EDGE_TOLERANCE = 8;
/** Ctrl+PgDn/PgUp keep this much overlap between one screen and the next. */
const SCREEN_OVERLAP = 60;
/** Below this pane width two columns of reflowed text would be too narrow to read; it stays one. */
export const TWO_COL_MIN_WIDTH = 720;

/** Ctrl+click on the sentence buttons: at most this many sentences in a pageless book. */
export const CTRL_JUMP_MAX = 20;

export interface PdfViewState {
    fit: boolean;
    fitH: boolean;
    twoUp: boolean;
    paged: boolean;
    hideBg: boolean;
    vcenter: boolean;
}
export type PdfViewKey = keyof PdfViewState;

const KEYS: Record<PdfViewKey, string> = {
    fit: 'readerPdfFitWidth',
    fitH: 'readerPdfFitHeight',
    twoUp: 'readerPdfTwoUp',
    paged: 'readerPdfPaged',
    hideBg: 'readerPdfHideBg',
    vcenter: 'readerPdfVCenter',
};

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

/**
 * Clamp a zoom factor. Manual zoom snaps to a tenth and floors at ZOOM_MIN;
 * the precise path keeps the exact factor and may go lower, for a wide page in
 * a narrow pane.
 */
export function clampZoom(wanted: number, precise = false): number {
    const floor = precise ? PRECISE_FLOOR : ZOOM_MIN;
    const z = precise ? wanted : Math.round(wanted * 10) / 10;
    return Math.min(ZOOM_MAX, Math.max(floor, z));
}

/** Where a scroll pane stands relative to its edges, with the rounding tolerance. */
export function contentEdgesOf(scrollTop: number, scrollHeight: number, clientHeight: number) {
    const gap = scrollHeight - clientHeight - scrollTop;
    return { atBottom: gap <= EDGE_TOLERANCE, atTop: scrollTop <= EDGE_TOLERANCE };
}

/** Spreads start on even slots, so a page index maps to its spread's first. */
export function alignCursor(index: number, perView: number): number {
    return perView === 2 ? index - (index % 2) : index;
}

/** Keep the cursor inside the page list and on a spread boundary. */
export function clampCursor(cursor: number, pageCount: number, perView: number): number {
    if (pageCount <= 0) return 0;
    return alignCursor(Math.max(0, Math.min(cursor, pageCount - 1)), perView);
}

/**
 * Whether a page's own edge is in view: its bottom for dir > 0, its top for
 * dir < 0. Keyboard paging turns on this rather than the scroll edges — on a
 * section's last page the section-end card sits below the page and would
 * otherwise demand an extra scroll past it before PgDn could turn.
 */
export function pageEdgeVisible(dir: number, page: { top: number; bottom: number }, area: { top: number; bottom: number }): boolean {
    return dir > 0 ? page.bottom <= area.bottom + EDGE_TOLERANCE : page.top >= area.top - EDGE_TOLERANCE;
}

/** One screen of Ctrl+PgDn/PgUp travel. */
export function screenStep(clientHeight: number): number {
    return Math.max(1, clientHeight - SCREEN_OVERLAP);
}

/** Where Ctrl+PgDn/PgUp lands: one screen along, clamped to the scroll range. */
export function screenScrollTarget(scrollTop: number, scrollHeight: number, clientHeight: number, dir: number): number {
    const max = Math.max(0, scrollHeight - clientHeight);
    return Math.min(max, Math.max(0, scrollTop + dir * screenStep(clientHeight)));
}

/** The zoom that makes `natural` px fill `avail` px, or null when either is unusable. */
export function fitZoomFor(natural: number, avail: number): number | null {
    if (!natural || !avail || avail < 0) return null;
    return avail / natural;
}

export interface PageProbe {
    /** The page's data-page label. */
    page: string;
    /** false when the one-page view has it hidden (no offsetParent). */
    visible: boolean;
    /** The page's top in viewport coordinates. */
    top: number;
}

/**
 * Index of the page a reader would say they are on: the last visible page
 * whose top has passed `midY`, or the first page when none has.
 */
export function pageIndexAtMid(pages: { visible: boolean; top: number }[], midY: number): number {
    let at = 0;
    pages.forEach((p, i) => {
        if (p.visible && p.top <= midY) at = i;
    });
    return at;
}

/**
 * The floating "p. X / Y" badge's text. In a side-by-side layout pages pair in
 * DOM order (0-1, 2-3, …), so the spread's mate is named too: "p. 4–5 / 120".
 */
export function pageBadgeLabel(pages: PageProbe[], midY: number, totalPages: number, twoUp: boolean): string | null {
    if (!totalPages || !pages.length) return null;
    const at = pageIndexAtMid(pages, midY);
    let label = pages[at].page;
    if (twoUp) {
        const mate = pages[at % 2 === 0 ? at + 1 : at - 1];
        if (mate && mate.visible) {
            const a = Number(mate.page);
            const b = Number(label);
            label = `${Math.min(a, b)}–${Math.max(a, b)}`;
        }
    }
    return `p. ${label} / ${totalPages}`;
}

/** The modifier a sentence-button click carried, or null for a plain one. */
export function clickJumpKind(e: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean } | null | undefined): 'section' | 'bounded' | null {
    if (!e || !(e.ctrlKey || e.metaKey)) return null;
    return e.altKey ? 'section' : 'bounded';
}

/**
 * First sentence element at or after `target` in document order — the target
 * itself, a sentence it contains, a sentence containing it, or the next one
 * along. null when nothing follows it.
 */
export function firstSentenceFrom<T extends Element>(target: Element | null, sentences: T[]): T | null {
    if (!target) return sentences[0] ?? null;
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    return (
        sentences.find((el) => el === target || el.contains(target) || (target.compareDocumentPosition(el) & FOLLOWING) !== 0) ??
        null
    );
}

// ---------------------------------------------------------------------------
// The view-mode hook
// ---------------------------------------------------------------------------

function readStoredState(): PdfViewState {
    // A key that was never written means "not chosen yet", which is not the
    // same as off: a page sheet is a fixed 396x612pt, so with no fit at all a
    // PDF opens at well under half the pane's width and the reader's saved
    // zoom (meant for reflowed text) is applied to it. Fit width is therefore
    // the default until the switch is used, after which the stored choice —
    // including an explicit off — wins.
    const stored = (key: PdfViewKey, dflt: boolean) => {
        const v = store.get(KEYS[key]);
        return v === null ? dflt : v === 'true';
    };
    const st: PdfViewState = {
        fit: stored('fit', true),
        fitH: stored('fitH', false),
        twoUp: stored('twoUp', false),
        paged: stored('paged', false),
        hideBg: stored('hideBg', false),
        vcenter: stored('vcenter', false),
    };
    // The two fits are exclusive; a stale pair in storage resolves to width.
    if (st.fit && st.fitH) st.fitH = false;
    return st;
}

export interface PdfViewDeps {
    contentViewerRef: RefObject<HTMLDivElement | null>;
    contentAreaRef: RefObject<HTMLElement | null>;
    chaptersRef: RefObject<Chapter[]>;
    chapterIndexRef: RefObject<number>;
    /** Load the neighbouring section (paged mode runs on past the last page). */
    autoJumpToChapter: (index: number, toBottom: boolean) => void;
    /** Refresh the floating page badge after a turn, fit or zoom. */
    updatePageFloat: () => void;
}

export interface PdfPageNav {
    prevDisabled: boolean;
    nextDisabled: boolean;
}

export function usePdfView(deps: PdfViewDeps) {
    const depsRef = useRef(deps);
    depsRef.current = deps;

    const [state, setStateObj] = useState<PdfViewState>(readStoredState);
    const stateRef = useRef(state);
    const [fixed, setFixedState] = useState(false);
    const fixedRef = useRef(false);
    const cursorRef = useRef(0); // paged mode: index of the first page showing
    const [nav, setNav] = useState<PdfPageNav>({ prevDisabled: true, nextDisabled: true });
    const [zoom, setZoomState] = useState(() => store.getNum('readerContentZoom', 1));
    const zoomRef = useRef(zoom);
    const lastFit = useRef({ w: 0, h: 0 }); // pane size the current fit was computed for

    // The imperative API is built once: every function reads the live DOM and
    // the current state through refs, so nothing here goes stale.
    const api = useMemo(() => {
        const viewer = () => depsRef.current.contentViewerRef.current;
        const area = () => depsRef.current.contentAreaRef.current;
        const pages = (): HTMLElement[] => {
            const v = viewer();
            return v ? Array.from(v.querySelectorAll<HTMLElement>(':scope > .page-container')) : [];
        };
        const perView = () => (stateRef.current.twoUp ? 2 : 1);
        const isPaged = () => fixedRef.current && stateRef.current.paged;
        const bumpBadge = () => requestAnimationFrame(() => depsRef.current.updatePageFloat());

        // The page whose top has passed the middle of the pane — the one a
        // reader would say they are on. Same rule as the floating page badge.
        function pageInView(): number {
            const a = area();
            if (!a) return 0;
            const midY = a.getBoundingClientRect().top + a.clientHeight / 2;
            return pageIndexAtMid(
                pages().map((pc) => ({ visible: !!pc.offsetParent, top: pc.getBoundingClientRect().top })),
                midY,
            );
        }

        function reflectControls() {
            const paged = isPaged();
            const n = pages().length;
            const per = perView();
            const d = depsRef.current;
            const ci = d.chapterIndexRef.current ?? 0;
            const count = d.chaptersRef.current?.length ?? 0;
            const next: PdfPageNav = {
                prevDisabled: !paged || (cursorRef.current <= 0 && ci <= 0),
                nextDisabled: !paged || (cursorRef.current + per >= n && ci >= count - 1),
            };
            setNav((prev) => (prev.prevDisabled === next.prevDisabled && prev.nextDisabled === next.nextDisabled ? prev : next));
        }

        function applyClasses() {
            const v = viewer();
            const a = area();
            const st = stateRef.current;
            const f = fixedRef.current;
            v?.classList.toggle('pdf-two-up', f && st.twoUp);
            v?.classList.toggle('pdf-paged', isPaged());
            v?.classList.toggle('pdf-hide-bg', f && st.hideBg);
            a?.classList.toggle('pdf-fit', f && (st.fit || st.fitH));
            a?.classList.toggle('pdf-vcenter', f && st.vcenter);
            layoutTwoCol();
        }

        // Two columns on reflowed text: CSS multicol with column-height and
        // column-wrap (styles.css .two-col), so each row of two columns is one
        // screen of the pane tall and the rows stack downwards — the pane still
        // scrolls vertically, which is what auto-scroll, the margin column and
        // the bookmark gutter all assume. The row height is the pane's visible
        // height (less the sticky foot bar) in the viewer's own unzoomed px.
        // Flipping the layout moves every line, so the first line in view is
        // brought back to the top afterwards.
        function layoutTwoCol() {
            const v = viewer();
            const a = area();
            if (!v || !a) return;
            const on = !fixedRef.current && stateRef.current.twoUp && a.clientWidth >= TWO_COL_MIN_WIDTH;
            if (on) {
                const cs = getComputedStyle(v);
                const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
                const foot = document.getElementById('readerFoot');
                const visible = a.clientHeight - (foot ? foot.offsetHeight : 0);
                const h = Math.max(160, Math.floor(visible / (zoomRef.current || 1) - pad));
                v.style.setProperty('--two-col-h', `${h}px`);
            }
            if (v.classList.contains('two-col') === on) return;
            const anchor = a.scrollTop > 0 ? firstInView(v, a) : null;
            v.classList.toggle('two-col', on);
            if (!on) v.style.removeProperty('--two-col-h');
            anchor?.scrollIntoView({ block: 'start' });
            v.dispatchEvent(new CustomEvent('reader:pageturn', { bubbles: true }));
        }

        // The first sentence (or block) whose top is in view.
        function firstInView(v: HTMLElement, a: HTMLElement): Element | null {
            const top = a.getBoundingClientRect().top;
            for (const el of v.querySelectorAll('.sentence, p, li, h1, h2, h3, h4')) {
                const r = el.getBoundingClientRect();
                if (r.height && r.top >= top) return el;
            }
            return null;
        }

        // Paged mode: lay out only the page(s) at the cursor.
        function showCursor() {
            const v = viewer();
            if (!v) return;
            const list = pages();
            if (!isPaged() || !list.length) {
                list.forEach((p) => p.classList.remove('pdf-shown'));
                v.classList.remove('pdf-at-end');
                return;
            }
            const per = perView();
            cursorRef.current = clampCursor(cursorRef.current, list.length, per);
            const c = cursorRef.current;
            list.forEach((p, i) => p.classList.toggle('pdf-shown', i >= c && i < c + per));
            v.classList.toggle('pdf-at-end', c + per >= list.length);
            // A page turn is a class swap, not a scroll: the pane's scrollTop
            // is usually already 0 and the next page is the same height, so
            // nothing that follows the text by scroll or resize hears it. The
            // margin column (and anything else placed level with a sentence)
            // listens for this instead.
            v.dispatchEvent(new CustomEvent('reader:pageturn', { bubbles: true }));
        }

        function applyZoom(wanted: number, precise = false) {
            const next = clampZoom(wanted, precise);
            zoomRef.current = next;
            setZoomState(next);
            const v = viewer();
            if (v) v.style.zoom = String(next);
            if (!precise) store.set('readerContentZoom', next);
            layoutTwoCol();
            depsRef.current.updatePageFloat();
        }

        // Scale to the pane, measured at zoom 1 (the page's own size is fixed
        // by pdf2htmlEX's stylesheet). "Fit width": one page (or a spread plus
        // its gutter) plus the viewer's padding becomes exactly the pane's
        // width. "Fit height": the page (with its marker line) becomes exactly
        // the pane's visible height — the part not covered by the sticky foot
        // bar — so a whole page is on screen at once.
        // Measuring at zoom 1 shrinks the content for a moment, which clamps
        // the pane's scroll offset; put the reader back where they were (or
        // at the foot, if that is where they were) at the new zoom.
        function fit() {
            const a = area();
            const st = stateRef.current;
            if (!a || !fixedRef.current || (!st.fit && !st.fitH)) return;
            const top = a.scrollTop;
            const atFoot = top > 0 && contentEdgesOf(top, a.scrollHeight, a.clientHeight).atBottom;
            const before = zoomRef.current;
            measureFit();
            a.scrollTop = atFoot ? a.scrollHeight : top * (zoomRef.current / before);
        }

        function measureFit() {
            const v = viewer();
            const a = area();
            const st = stateRef.current;
            if (!v || !a) return;
            v.style.zoom = '1';
            const pf = Array.from(v.querySelectorAll<HTMLElement>(':scope > .page-container .pf')).find(
                (el) => el.getBoundingClientRect().width > 0,
            );
            const cs = getComputedStyle(v);
            let natural: number;
            let avail: number;
            if (st.fitH) {
                const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
                const pc = pf?.closest<HTMLElement>('.page-container') ?? null;
                natural = pc ? pc.getBoundingClientRect().height + pad : 0;
                const foot = document.getElementById('readerFoot');
                avail = a.clientHeight - (foot ? foot.offsetHeight : 0);
                lastFit.current.h = a.clientHeight;
            } else {
                const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
                const gap = st.twoUp ? parseFloat(cs.columnGap) || 0 : 0;
                natural = pf ? pf.getBoundingClientRect().width * perView() + gap + pad : 0;
                avail = a.clientWidth;
                lastFit.current.w = avail;
            }
            const z = fitZoomFor(natural, avail);
            if (z === null) {
                v.style.zoom = String(zoomRef.current);
                return;
            }
            applyZoom(z, true);
        }

        // pdf2htmlEX cannot embed Type 3 fonts: it paints their glyphs into the
        // page background and hides that text (.ffN{visibility:hidden}), so the
        // lines can be neither selected nor highlighted. Tag those elements —
        // styles.css shows them with a transparent fill over the background, or
        // as plain text once "No background" is on. The rules only exist once
        // the section's pdf2htmlex.css has loaded, hence the call from refresh.
        function tagBgGlyphs() {
            const v = viewer();
            if (!v) return;
            const hidden: string[] = [];
            for (const link of v.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
                let rules: CSSRuleList | undefined;
                try {
                    rules = link.sheet?.cssRules;
                } catch {
                    continue;
                }
                for (const rule of Array.from(rules ?? [])) {
                    const sr = rule as CSSStyleRule;
                    if (/^\.ff[0-9a-f]+$/.test(sr.selectorText ?? '') && sr.style?.visibility === 'hidden') {
                        hidden.push(sr.selectorText);
                    }
                }
            }
            if (!hidden.length) return;
            v.querySelectorAll(`.pf :is(${hidden.join(',')})`).forEach((el) => el.classList.add('bg-glyphs'));
        }

        function refresh() {
            if (fixedRef.current) tagBgGlyphs();
            applyClasses();
            showCursor();
            fit();
            reflectControls();
            bumpBadge();
        }

        function setState(key: PdfViewKey, on: boolean) {
            on = !!on;
            if (stateRef.current[key] === on) {
                reflectControls();
                return;
            }
            // Entering paged mode: stay on the page that was in view.
            // Leaving it: bring that page back into view among the others.
            if (key === 'paged' && on) cursorRef.current = pageInView();
            const leaving = key === 'paged' && !on && isPaged() ? cursorRef.current : -1;
            stateRef.current = { ...stateRef.current, [key]: on };
            setStateObj(stateRef.current);
            store.set(KEYS[key], String(on));
            refresh();
            // A scroll offset carried over from the long section would land
            // partway down the lone page.
            const a = area();
            if (key === 'paged' && on && a) a.scrollTop = 0;
            if (leaving >= 0) {
                requestAnimationFrame(() => pages()[leaving]?.scrollIntoView({ block: 'start' }));
            }
        }

        // Called once a section has rendered. Detects page books, lands on the
        // first page — or the last, when arriving from the section after it.
        function onSectionLoaded(toEnd = false) {
            const v = viewer();
            const a = area();
            if (!v) return;
            const f = !!v.querySelector(':scope > .page-container .pf');
            fixedRef.current = f;
            setFixedState(f);
            if (!f) {
                v.classList.remove('pdf-two-up', 'pdf-paged', 'pdf-at-end', 'pdf-hide-bg');
                a?.classList.remove('pdf-fit', 'pdf-vcenter');
                // A precise fit from a page book is never saved; reflowed text
                // goes back to the zoom the reader chose.
                const saved = store.getNum('readerContentZoom', 1);
                if (Math.abs(saved - zoomRef.current) > 1e-6) applyZoom(saved);
                layoutTwoCol();
                reflectControls();
                return;
            }
            cursorRef.current = toEnd ? alignCursor(Math.max(0, pages().length - 1), perView()) : 0;
            refresh();
            // Each section's HTML drags its own <link> stylesheet along
            // (pdf2htmlex.css), and even a cached one applies asynchronously
            // after the innerHTML swap. A fit measured before it lands sees
            // unstyled pages — roughly the raw text flow, about twice a page
            // tall — and scales the view tiny. link.sheet stays null until the
            // stylesheet is actually in effect, so refit when it arrives.
            for (const link of v.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
                if (link.sheet) continue;
                const refit = () => refresh();
                link.addEventListener('load', refit, { once: true });
                link.addEventListener('error', refit, { once: true });
            }
        }

        function contentEdges() {
            const a = area();
            if (!a) return { atBottom: false, atTop: false };
            return contentEdgesOf(a.scrollTop, a.scrollHeight, a.clientHeight);
        }

        function pageEdgeInView(dir: number): boolean {
            if (!isPaged()) return false;
            const v = viewer();
            const a = area();
            const shown = v?.querySelector(':scope > .page-container.pdf-shown');
            if (!shown || !a) return false;
            return pageEdgeVisible(dir, shown.getBoundingClientRect(), a.getBoundingClientRect());
        }

        // Paged mode: make sure the page holding `el` is the one showing.
        // Returns true when it had to turn to it.
        function reveal(el: Element | null | undefined): boolean {
            if (!isPaged() || !el || !el.closest) return false;
            const v = viewer();
            const pc = el.closest('.page-container');
            if (!pc || !v || pc.parentElement !== v) return false;
            if (pc.classList.contains('pdf-shown')) return false;
            const idx = pages().indexOf(pc as HTMLElement);
            if (idx < 0) return false;
            cursorRef.current = alignCursor(idx, perView());
            showCursor();
            reflectControls();
            bumpBadge();
            return true;
        }

        // Turn the page. Past the last page the next section loads (and past
        // the first, the previous one, landing on its last page). Returns true
        // when there was somewhere to go. `toBottom` lands at the foot of the
        // page turned back to — for PgUp at the head of a page, so reading
        // backwards stays continuous.
        function step(dir: number, toBottom = false): boolean {
            if (!isPaged()) return false;
            const d = depsRef.current;
            const n = pages().length;
            const per = perView();
            const ci = d.chapterIndexRef.current ?? 0;
            const count = d.chaptersRef.current?.length ?? 0;
            if (dir > 0) {
                if (cursorRef.current + per < n) cursorRef.current += per;
                else if (ci < count - 1) {
                    d.autoJumpToChapter(ci + 1, false);
                    return true;
                } else return false;
            } else {
                if (cursorRef.current > 0) cursorRef.current -= per;
                else if (ci > 0) {
                    d.autoJumpToChapter(ci - 1, true);
                    return true;
                } else return false;
            }
            showCursor();
            const a = area();
            if (a) a.scrollTop = toBottom ? a.scrollHeight : 0;
            reflectControls();
            bumpBadge();
            return true;
        }

        /**
         * Turn to the neighbouring page and hand it back, whichever view mode
         * is on — step() only works in Single page, and Alt+PgDn/PgUp has to
         * page a fit-width book too. Returns the .page-container landed on, or
         * null at the ends of the section and on a book with no pages.
         */
        function gotoPage(dir: number): HTMLElement | null {
            const list = pages();
            if (!list.length) return null;
            const from = isPaged() ? cursorRef.current : pageInView();
            const to = from + dir * (isPaged() ? perView() : 1);
            if (to < 0 || to >= list.length) return null;
            const a = area();
            if (isPaged()) {
                cursorRef.current = to;
                showCursor();
                if (a) a.scrollTop = 0;
                reflectControls();
            } else if (a) {
                // Instant, like the Ctrl+PgDn paging: an animation between
                // pages is what makes paging feel slow.
                const areaRect = a.getBoundingClientRect();
                a.scrollTop += list[to].getBoundingClientRect().top - areaRect.top;
            }
            bumpBadge();
            return list[to];
        }

        // Header fit toggles on a page book: flip `kind` ('fit' or 'fitH'),
        // ending the other fit when switching on. Returns false on reflowed
        // text, where the caller falls through to the one-shot fit.
        function toggleFit(kind: 'fit' | 'fitH'): boolean {
            if (!fixedRef.current) return false;
            const other = kind === 'fit' ? 'fitH' : 'fit';
            const on = !stateRef.current[kind];
            if (on && stateRef.current[other]) setState(other, false);
            setState(kind, on);
            return true;
        }

        // The Display-row checkboxes: the two fits are exclusive.
        function setFit(on: boolean) {
            if (on && stateRef.current.fitH) setState('fitH', false);
            setState('fit', on);
        }
        function setFitHeight(on: boolean) {
            if (on && stateRef.current.fit) setState('fit', false);
            setState('fitH', on);
        }

        // Zooming by hand is a choice of size, so it ends fit-to-width.
        function manualZoom() {
            if (stateRef.current.fit) setState('fit', false);
            if (stateRef.current.fitH) setState('fitH', false);
        }
        function setZoom(z: number) {
            manualZoom();
            applyZoom(z);
        }
        // One-shot Fit: scale so the content's natural width fills the viewer.
        function zoomToFit() {
            const v = viewer();
            if (!v) return;
            v.style.zoom = '1';
            const natural = v.scrollWidth || v.clientWidth;
            applyZoom(natural ? v.clientWidth / natural : 1);
        }
        // The header Fit: a sticky Fit width toggle on a page book, the same
        // one-shot fit on reflowed text.
        function headerFit() {
            if (!toggleFit('fit')) zoomToFit();
        }

        function refitIfResized() {
            const a = area();
            if (!a) return;
            if (!fixedRef.current) {
                layoutTwoCol();
                return;
            }
            const st = stateRef.current;
            if (st.fit && Math.abs(a.clientWidth - lastFit.current.w) > 1) fit();
            else if (st.fitH && Math.abs(a.clientHeight - lastFit.current.h) > 1) fit();
        }

        return {
            onSectionLoaded,
            reveal,
            step,
            gotoPage,
            isPaged,
            pageEdgeInView,
            contentEdges,
            toggleFit,
            setState,
            setFit,
            setFitHeight,
            manualZoom,
            setZoom,
            zoomToFit,
            headerFit,
            refitIfResized,
            applyZoom,
        };
    }, []);

    // The viewer's zoom is owned here, not by a React style prop, so a precise
    // fit and a manual zoom go through the one path.
    useEffect(() => {
        const v = deps.contentViewerRef.current;
        if (v) v.style.zoom = String(zoom);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [zoom]);

    // Keep the fit as the pane changes width (sidebars, window, phone
    // rotation). The size check stops the refit that follows our own zoom
    // from looping.
    useEffect(() => {
        const a = deps.contentAreaRef.current;
        if (!a || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => api.refitIfResized());
        ro.observe(a);
        return () => ro.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [api]);

    return {
        ...api,
        /** The switches, for the controls to draw themselves. */
        state,
        /** The loaded section is fixed-layout pages. */
        fixed,
        /** One page at a time is in effect (fixed && paged). */
        paged: fixed && state.paged,
        /** Prev/next page button state in paged mode. */
        nav,
        zoom,
    };
}

export type PdfViewController = ReturnType<typeof usePdfView>;

// ---------------------------------------------------------------------------
// Page-wise jumps that also move the play position
// ---------------------------------------------------------------------------

export interface PageNavDeps {
    pdfView: Pick<PdfViewController, 'gotoPage'>;
    playerRef: RefObject<TTSPlayer | null>;
    sentenceElementsRef: RefObject<SentenceElement[]>;
    contentViewerRef: RefObject<HTMLDivElement | null>;
    chaptersRef: RefObject<Chapter[]>;
    chapterIndexRef: RefObject<number>;
    autoAdvancePending: MutableRefObject<boolean>;
    resolvePlayerIndex: (el: SentenceElement | null) => number;
    movePlayPositionTo: (el: SentenceElement | null, opts?: { play?: boolean }) => boolean;
    loadChapter: (index: number, initial?: number | null, toBottom?: boolean) => Promise<void>;
    jumpSentences: (delta: number) => void;
    savePosition: (chapterIndex: number, sentenceIndex: number) => void;
    recordJump: () => void;
}

/**
 * The page keys and the modified sentence buttons: Alt+PgDn/PgUp
 * (`pageJumpAndPlay`), Ctrl+click (`boundedJump`), Ctrl+Alt+click
 * (`sectionJump`) and "say that again" (`replaySentences`).
 */
export function usePageNav(deps: PageNavDeps) {
    const depsRef = useRef(deps);
    depsRef.current = deps;

    return useMemo(() => {
        /** Start playback from the first playable sentence at/after `target`. */
        function playFromElement(target: Element | null, { play = true } = {}): boolean {
            const d = depsRef.current;
            const sentences = d.sentenceElementsRef.current ?? [];
            let el = firstSentenceFrom(target, sentences);
            // Skip anything the player list doesn't carry (headings, code, …)
            while (el && d.resolvePlayerIndex(el) < 0) {
                const i = sentences.indexOf(el);
                el = i >= 0 ? (sentences[i + 1] ?? null) : null;
            }
            if (!el) return false;
            return d.movePlayPositionTo(el, { play });
        }

        /**
         * Alt+PgDn / Alt+PgUp: turn to the neighbouring page and start reading
         * it from the top. At the section's first or last page it carries on
         * into the neighbouring section and reads from that section's edge
         * page, so holding the key walks the whole book. On a book without
         * pages it steps a section instead. `play: false` only moves the play
         * position.
         */
        function pageJumpAndPlay(dir: number, { play = true } = {}): boolean {
            const d = depsRef.current;
            const landed = d.pdfView.gotoPage(dir);
            if (landed) return playFromElement(landed, { play });

            const count = d.chaptersRef.current?.length ?? 0;
            const next = (d.chapterIndexRef.current ?? 0) + dir;
            if (!count || next < 0 || next >= count) return false;
            if (d.autoAdvancePending.current) return false;
            d.autoAdvancePending.current = true;
            void d
                .loadChapter(next, null, dir < 0)
                .then(() => {
                    // The section lands ~100ms in; the player list has to
                    // exist before a page can be read from.
                    setTimeout(() => {
                        const list = depsRef.current.contentViewerRef.current?.querySelectorAll(':scope > .page-container');
                        const target = list && list.length ? (dir > 0 ? list[0] : list[list.length - 1]) : null;
                        playFromElement(target, { play });
                    }, 200);
                })
                .finally(() => {
                    setTimeout(() => {
                        depsRef.current.autoAdvancePending.current = false;
                    }, 400);
                });
            return true;
        }

        /**
         * Ctrl+click: a bounded jump that stays inside this section — a page
         * in a book that has pages, otherwise at most CTRL_JUMP_MAX sentences.
         * Keeps whatever play state was on.
         */
        function boundedJump(dir: number) {
            const d = depsRef.current;
            const landed = d.pdfView.gotoPage(dir);
            if (landed) {
                playFromElement(landed, { play: !!d.playerRef.current?.isPlaying });
                return;
            }
            d.jumpSentences(dir * CTRL_JUMP_MAX);
        }

        /** Ctrl+Alt+click: the neighbouring section, read on if it was reading. */
        function sectionJump(dir: number) {
            const d = depsRef.current;
            const count = d.chaptersRef.current?.length ?? 0;
            const next = (d.chapterIndexRef.current ?? 0) + dir;
            if (!count || next < 0 || next >= count) return;
            const wasPlaying = !!d.playerRef.current?.isPlaying;
            d.recordJump();
            void d.loadChapter(next, dir > 0 ? 0 : null).then(() => {
                // The section lands ~100ms in, so the player has no list to
                // read from before that.
                if (wasPlaying) setTimeout(() => void depsRef.current.playerRef.current?.play(), 250);
            });
        }

        /**
         * "Say that again": step the play position back n sentences and read
         * on from there. goTo restarts the voice by itself when it was already
         * reading, so play() is only for the paused case — calling it either
         * way would start a second clip over the first.
         */
        function replaySentences(n: number) {
            const d = depsRef.current;
            const player = d.playerRef.current;
            if (!player || !player.getTotalCount()) return;
            const wasPlaying = player.isPlaying;
            const to = Math.max(0, player.getCurrentIndex() - n);
            player.goTo(to);
            d.savePosition(d.chapterIndexRef.current ?? 0, to);
            if (!wasPlaying) void player.play();
        }

        return { playFromElement, pageJumpAndPlay, boundedJump, sectionJump, replaySentences };
    }, []);
}
