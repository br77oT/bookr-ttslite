/**
 * Bookmark gutter — bookmarks drawn in the margin instead of in the text
 * (port of reader-bookmark-gutter.js).
 *
 * The default way a bookmark shows is a small flat flag at the start of the
 * sentence. This is the alternative: the text is left clean and each bookmark
 * becomes a flag in the gutter beside the reading pane, with a leader line
 * pointing at the sentence it marks — the way a proof-reader's mark sits in
 * the margin and points into the copy.
 *
 * It stores nothing of its own. A gutter marker *is* a bookmark: same record,
 * same sidebar, same Ctrl+click to add and remove. This only decides where
 * each one is drawn, and whether the in-text bar is drawn at all
 * (`body.bookmarks-in-margin` hides it, see styles.css).
 *
 * Positioning follows useMargin: the overlay shares its viewport band with the
 * scrolling text, so a marker's y is simply its sentence's first-line y, both
 * read off getBoundingClientRect in the same frame. Markers whose sentence is
 * off screen — scrolled away, behind the sticky slide bar, or hidden by
 * slide-show mode — are not drawn.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReaderController } from './useReader';
import type { NotesController } from './useNotes';
import type { SentenceElement } from '../lib/decorations';
import type { Bookmark } from '../lib/types';
import { store } from '../lib/storage';
import { firstLine, settingOn } from './useMargin';

export const BOOKMARK_GUTTER_KEY = 'bookmark-gutter';

/** Where the flag sits, from the reading pane's left edge. */
const FLAG_X = 8;
/** Flag box size in px (the CSS agrees). */
const FLAG = 16;
/** Gap kept between the arrow head and the first letter of the sentence. */
const ARROW_GAP = 4;

interface Deps {
    notes: NotesController;
    getChapterIndex: () => number;
    /** A click on a flag: a note about the sentence. */
    onAnnotate: (sentenceEl: SentenceElement, e: MouseEvent) => void;
    toast: (message: string) => void;
    onChange: () => void;
}

interface Layers {
    contentArea: HTMLElement;
    contentViewer: HTMLElement;
    layer: HTMLElement;
}

interface Marker {
    el: HTMLButtonElement;
    anchor: SentenceElement;
    line: HTMLElement;
}

export class BookmarkGutterController {
    enabled = store.get(BOOKMARK_GUTTER_KEY) === '1';
    private markers: Marker[] = [];
    private ticking = false;
    private ro: ResizeObserver | null = null;
    private disposers: (() => void)[] = [];

    constructor(
        private readonly deps: () => Deps,
        private readonly L: Layers,
    ) {}

    init() {
        const onScroll = () => {
            if (this.ticking) return;
            this.ticking = true;
            requestAnimationFrame(() => {
                this.ticking = false;
                this.layout();
            });
        };
        const { contentArea, contentViewer } = this.L;
        contentArea.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll);
        this.disposers.push(() => contentArea.removeEventListener('scroll', onScroll));
        this.disposers.push(() => window.removeEventListener('resize', onScroll));
        // The text reflows for reasons the scroll listener never hears about:
        // font size, a panel taking width, images arriving.
        if (typeof ResizeObserver !== 'undefined') {
            this.ro = new ResizeObserver(onScroll);
            this.ro.observe(contentViewer);
            this.ro.observe(contentArea);
        }
        this.applyMode();
    }

    destroy() {
        this.ro?.disconnect();
        this.ro = null;
        for (const off of this.disposers) off();
        this.disposers = [];
        this.clearAnchorMarks();
        this.markers = [];
        this.L.layer.replaceChildren();
        document.body.classList.remove('bookmarks-in-margin');
    }

    setEnabled(on: boolean) {
        on = !!on;
        if (on === this.enabled) return;
        this.enabled = on;
        store.set(BOOKMARK_GUTTER_KEY, on ? '1' : '0');
        this.applyMode();
        this.refresh();
        this.deps().onChange();
    }

    private applyMode() {
        document.body.classList.toggle('bookmarks-in-margin', this.enabled);
        this.L.layer.classList.toggle('hidden', !this.enabled);
    }

    // ----------------------------------------------------------- the markers

    /**
     * Rebuild the flags from the current chapter's bookmarks. Called on a
     * chapter load and whenever the bookmark collection changes — including
     * from the sidebar or another device's sync — the gutter is a view, so it
     * redraws rather than tracking edits.
     */
    refresh() {
        this.clearAnchorMarks();
        this.markers = [];
        this.L.layer.replaceChildren();
        if (!this.enabled) return;

        const { notes, getChapterIndex } = this.deps();
        const bookmarks = notes
            .getBookmarksForChapter(getChapterIndex())
            .slice()
            .sort((a, b) => (a.sentenceIndex || 0) - (b.sentenceIndex || 0));

        for (const bm of bookmarks) {
            const anchor = this.anchorFor(bm.sentenceIndex);
            // Nothing on this page to point at (re-imported book renumbered, or
            // a stale record): the sidebar still lists it, the gutter can't.
            if (!anchor) continue;
            const el = this.buildMarker(bm, anchor);
            this.L.layer.appendChild(el);
            this.markers.push({ el, anchor, line: el.firstElementChild as HTMLElement });
        }
        this.layout();
    }

    /** The first element carrying a sentence index — PDF imports repeat them. */
    private anchorFor(sentenceIndex: number): SentenceElement | null {
        if (!Number.isInteger(sentenceIndex)) return null;
        return this.L.contentViewer.querySelector<SentenceElement>(`[data-sentence="${CSS.escape(String(sentenceIndex))}"]`);
    }

    private buildMarker(bm: Bookmark, anchor: SentenceElement): HTMLButtonElement {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'bm-marker';
        const quote = (bm.text || '').trim();
        el.title = (quote ? `“${quote}”\n` : '') + 'Click: write a note about this sentence · Ctrl+click: remove the bookmark';
        el.setAttribute('aria-label', 'Bookmark' + (quote ? `: ${quote}` : ''));

        const line = document.createElement('span');
        line.className = 'bm-marker-line';
        const flag = document.createElement('span');
        flag.className = 'bm-marker-flag';
        el.append(line, flag);

        // Hovering the flag lights the line it points at — the leader line
        // says which one, but the sentence may be several lines long.
        el.addEventListener('mouseenter', () => anchor.classList.add('margin-anchor'));
        el.addEventListener('mouseleave', () => anchor.classList.remove('margin-anchor'));
        el.addEventListener('focus', () => anchor.classList.add('margin-anchor'));
        el.addEventListener('blur', () => anchor.classList.remove('margin-anchor'));

        el.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const { notes, toast, onAnnotate } = this.deps();
            if (e.ctrlKey || e.metaKey) {
                // Same gesture as removing it in the text
                notes.removeBookmark(bm.id);
                toast('Bookmark removed');
                return;
            }
            // Same as clicking the in-text bar: a note about this sentence
            onAnnotate(anchor, e);
        });

        return el;
    }

    // ------------------------------------------------------------- placement

    /**
     * Put every flag level with the first line of its sentence and stretch its
     * leader line to that line's left edge. One read pass then one write pass,
     * so a page of bookmarks costs a single layout however many there are.
     */
    layout() {
        if (!this.enabled || !this.markers.length) return;
        const layer = this.L.layer.getBoundingClientRect();
        const area = this.L.contentArea.getBoundingClientRect();
        // The band of the pane where text is actually visible: the sticky
        // bands at the top and foot cover the text, so a marker level with a
        // covered line would float over the bar instead.
        let top = area.top;
        let bottom = area.bottom;
        const slideBar = document.getElementById('slideBar');
        if (slideBar && !slideBar.classList.contains('hidden')) {
            const r = slideBar.getBoundingClientRect();
            if (r.height) top = Math.max(top, r.bottom);
        }
        const foot = document.getElementById('readerFoot');
        if (foot) {
            const r = foot.getBoundingClientRect();
            if (r.height) bottom = Math.min(bottom, r.top);
        }

        const flagX = area.left - layer.left + FLAG_X;

        const placed: { m: Marker; hide: boolean; x?: number; y?: number; len?: number }[] = [];
        for (const m of this.markers) {
            const r = firstLine(m.anchor, 'left');
            // display:none (a section slide-show is hiding) has no box to point at
            if (!r) {
                placed.push({ m, hide: true });
                continue;
            }
            const cy = r.top + r.height / 2;
            if (cy < top || cy > bottom) {
                placed.push({ m, hide: true });
                continue;
            }
            // Line runs from the flag's right edge to just short of the text
            // column's edge on the sentence's first line. The column edge, not
            // the sentence's own first letter: a sentence that starts mid-line
            // would otherwise have the leader drawn straight through the end of
            // the sentence before it. On a pane too narrow for a gutter the
            // flag tucks in against the text instead, with no line.
            const endX = Math.min(r.left, this.blockLeft(m.anchor, r.left));
            let x = flagX;
            let len = endX - ARROW_GAP - (layer.left + flagX + FLAG);
            if (len < 6) {
                x = endX - layer.left - FLAG - 2;
                len = 0;
            }
            placed.push({ m, hide: false, x, y: cy - layer.top - FLAG / 2, len });
        }

        for (const p of placed) {
            p.m.el.classList.toggle('adrift', p.hide);
            if (p.hide) continue;
            p.m.el.style.transform = `translate(${Math.round(p.x!)}px, ${Math.round(p.y!)}px)`;
            p.m.line.style.width = `${Math.max(0, Math.round(p.len!))}px`;
            p.m.line.classList.toggle('hidden', p.len! <= 0);
        }
    }

    /**
     * The left edge of the text column the sentence sits in: the content box
     * of its nearest block ancestor. Falls back to the given x when there is
     * no such ancestor inside the viewer.
     */
    private blockLeft(el: Element, fallback: number): number {
        let node = el.parentElement;
        while (node && node !== this.L.contentViewer) {
            const cs = getComputedStyle(node);
            if (!cs.display.startsWith('inline') && cs.display !== 'contents') {
                const r = node.getBoundingClientRect();
                return r.left + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0);
            }
            node = node.parentElement;
        }
        return fallback;
    }

    private clearAnchorMarks() {
        this.L.contentViewer.querySelectorAll('.margin-anchor').forEach((el) => el.classList.remove('margin-anchor'));
    }
}

interface Args {
    reader: ReaderController;
    notes: NotesController;
    /** A plain click on a flag: write a note about the sentence (margin composer if on, else the note modal). */
    onAnnotate: (sentenceEl: SentenceElement, e: MouseEvent) => void;
    showToast: (message: string) => void;
}

export function useBookmarkGutter({ reader, notes, onAnnotate, showToast }: Args) {
    const layerRef = useRef<HTMLDivElement>(null);
    const ctl = useRef<BookmarkGutterController | null>(null);
    const [enabled, setEnabledState] = useState(() => store.get(BOOKMARK_GUTTER_KEY) === '1');

    const depsRef = useRef<Deps>(null as unknown as Deps);
    depsRef.current = {
        notes,
        getChapterIndex: () => reader.currentChapterIndex,
        onAnnotate,
        toast: showToast,
        onChange: () => setEnabledState(!!ctl.current?.enabled),
    };

    useEffect(() => {
        const layer = layerRef.current;
        const contentArea = reader.contentAreaRef.current;
        const contentViewer = reader.contentViewerRef.current;
        if (!layer || !contentArea || !contentViewer) return;
        const c = new BookmarkGutterController(() => depsRef.current, { contentArea, contentViewer, layer });
        ctl.current = c;
        c.init();
        setEnabledState(c.enabled);
        return () => {
            c.destroy();
            if (ctl.current === c) ctl.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // The margin flags are the same bookmarks in the other mode: redraw with
    // the in-text indicators, on a chapter load and on any bookmark change.
    useEffect(() => {
        if (reader.loadingChapter) return;
        ctl.current?.refresh();
    }, [notes.bookmarks, reader.currentChapterIndex, reader.loadingChapter]);

    useEffect(() => {
        const onSetting = (e: Event) => {
            const { key, value } = (e as CustomEvent<{ key: string; value: unknown }>).detail ?? {};
            if (key === BOOKMARK_GUTTER_KEY) ctl.current?.setEnabled(settingOn(value));
        };
        document.addEventListener('bkr:setting', onSetting);
        return () => document.removeEventListener('bkr:setting', onSetting);
    }, []);

    const setEnabled = useCallback((on: boolean) => ctl.current?.setEnabled(on), []);
    const refresh = useCallback(() => ctl.current?.refresh(), []);

    return useMemo(() => ({ enabled, setEnabled, refresh, layerRef }), [enabled, setEnabled, refresh]);
}

export type BookmarkGutterHandle = ReturnType<typeof useBookmarkGutter>;
