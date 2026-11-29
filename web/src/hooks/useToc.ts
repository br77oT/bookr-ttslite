/**
 * Table of contents: flattening, the collapse tree, depth presets, numbering,
 * active-entry tracking, the scroll spy, and (in `useTocNavigation`) the
 * click → chapter → anchor jump with navigation tickets.
 *
 * The TOC renders flat — `level-N` classes do the indenting, and a book's
 * nesting may arrive as nested `children` or as a flat list of levelled
 * entries. Either way the rendered order is document order, so each entry's
 * parent is the nearest earlier entry at a shallower level. Recording that link
 * is what lets the highlight walk back up to the chapter a sub-section is in,
 * and collapsing an entry means hiding the run of deeper entries that follows
 * it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { currentNav, navIsCurrent, scrollAnchorIntoView, takeNav } from '../lib/nav';
import { store } from '../lib/storage';
import { formatTimer } from '../lib/time';
import type { SentenceElement } from '../lib/decorations';
import type { Chapter, TocItem } from '../lib/types';

export interface TocEntry {
    id: number;
    title: string;
    href: string;
    level: number;
    parentId: number | null;
    /** Set for the chapters-as-TOC fallback, whose entries carry no href. */
    chapterIndex?: number;
    sentenceCount?: number;
    hasChildren: boolean;
    /** 1-based place among the top-level entries (the # numbering). */
    topOrdinal?: number;
    /** The book's own number for a top-level entry ("5 Communicating…"). */
    ownNumber?: string;
}

/** 'custom' once individual branches have been opened or closed by hand. */
export type TocDepth = '1' | '2' | 'all' | 'custom';

export function hrefMatchesChapter(btnHref: string, chapter: Chapter): boolean {
    if (!btnHref || !chapter.href) return false;
    const btnHrefFile = btnHref.split('#')[0];
    return (
        chapter.href === btnHref ||
        chapter.href === btnHrefFile ||
        btnHrefFile.endsWith('/' + chapter.href) ||
        chapter.href.endsWith('/' + btnHrefFile)
    );
}

/** PDF TOCs point at pages, not files — match by the chapter's page range. */
export function hrefPageInChapter(btnHref: string, chapter: Chapter): boolean {
    if (!btnHref.includes('#') || !chapter.startPage || !chapter.endPage) return false;
    const pageMatch = btnHref.split('#')[1].match(/^page-(\d+)$/);
    if (!pageMatch) return false;
    const pageNum = parseInt(pageMatch[1]);
    return pageNum >= chapter.startPage && pageNum <= chapter.endPage;
}

/**
 * The chapter a TOC href lands in: `chapter:N` for the chapters-as-TOC
 * fallback, by file for EPUBs, by the #page-N anchor for PDFs; -1 when
 * nothing matches. Shared by the TOC click, the `?toc=` landing and the
 * chapter links (to-read list, "copy link").
 */
export function tocHrefChapterIndex(href: string | null | undefined, chapters: Chapter[]): number {
    if (!href) return -1;
    const m = href.match(/^chapter:(\d+)$/);
    if (m) {
        const n = parseInt(m[1], 10);
        return n < chapters.length ? n : -1;
    }
    const hrefFile = href.split('#')[0];
    const anchor = href.includes('#') ? href.split('#')[1] : null;

    if (hrefFile) {
        const i = chapters.findIndex(
            (ch) =>
                ch.href &&
                (ch.href === href ||
                    ch.href === hrefFile ||
                    ch.href.endsWith('/' + hrefFile) ||
                    hrefFile.endsWith('/' + ch.href)),
        );
        if (i !== -1) return i;
    }
    if (anchor) {
        const pageMatch = anchor.match(/^page-(\d+)$/);
        if (pageMatch) {
            const pageNum = parseInt(pageMatch[1]);
            return chapters.findIndex(
                (ch) => ch.startPage && ch.endPage && pageNum >= ch.startPage && pageNum <= ch.endPage,
            );
        }
    }
    return -1;
}

/**
 * An entry's identity for links and the to-read list: its href from the
 * book's outline, or `chapter:<n>` for the chapters-as-TOC fallback.
 */
export function entryHref(e: Pick<TocEntry, 'href' | 'chapterIndex'>): string {
    return e.chapterIndex !== undefined ? `chapter:${e.chapterIndex}` : e.href;
}

/** Whether a book's TOC (or chapter list) has an entry with this href. */
export function tocHasHref(toc: TocItem[], chapters: Chapter[], href: string): boolean {
    return buildEntries(toc, chapters).some((e) => entryHref(e) === href);
}

/**
 * Absolute link that opens a book on one TOC entry. Built on the page's own
 * origin so it works on the LAN, a tunnel or a deployed host alike; other
 * query (?pr=1, ?collection=) is dropped. ?toc= is the entry's href, which
 * the reader resolves against the live TOC on load, with ?ch= as the fallback
 * when the entry is gone (a reprocess changed the hrefs).
 */
export function tocLink(
    origin: string,
    bookId: string,
    href: string,
    chapters: Chapter[],
    { bookRef = bookId, chapterIndex }: { bookRef?: string; chapterIndex?: number | null } = {},
): string {
    const url = new URL('/reader', origin);
    url.searchParams.set('id', bookRef);
    const m = (href || '').match(/^chapter:(\d+)$/);
    if (!m && href) url.searchParams.set('toc', href);
    let idx = Number.isInteger(chapterIndex) ? (chapterIndex as number) : -1;
    if (idx < 0 && bookRef === bookId) idx = m ? parseInt(m[1], 10) : tocHrefChapterIndex(href, chapters);
    if (idx >= 0) url.searchParams.set('ch', String(idx));
    return url.href;
}

/**
 * The number shown before a top-level entry: with the # toggle on, its place
 * in the list — 1, 2, 3, no dot — which stands in for the book's own so the
 * two never sit side by side; otherwise the book's own, if it has one.
 */
export function numberFor(e: Pick<TocEntry, 'level' | 'topOrdinal' | 'ownNumber'>, numbersOn: boolean): string {
    if (e.level) return '';
    if (numbersOn) return e.topOrdinal ? String(e.topOrdinal) : '';
    return e.ownNumber ?? '';
}

function flattenToc(toc: TocItem[], chapters: Chapter[]): TocEntry[] {
    const out: TocEntry[] = [];
    let nextId = 0;
    let topOrdinal = 0;
    const walk = (item: TocItem) => {
        const level = item.level || 0;
        const own = (item as TocItem & { number?: string | number }).number;
        const entry: TocEntry = {
            id: nextId++,
            title: item.title,
            href: item.href || '',
            level,
            parentId: null,
            hasChildren: false,
        };
        if (!level) {
            entry.topOrdinal = ++topOrdinal;
            if (own !== undefined && own !== null && own !== '') entry.ownNumber = String(own);
            // First-level entries show their chapter's estimated duration.
            const chapter = chapters.find(
                (ch) => hrefMatchesChapter(entry.href, ch) || hrefPageInChapter(entry.href, ch),
            );
            if (chapter?.sentenceCount) entry.sentenceCount = chapter.sentenceCount;
        }
        out.push(entry);
        item.children?.forEach(walk);
    };
    toc.forEach(walk);
    linkParents(out);
    return out;
}

/**
 * Nearest earlier entry at a shallower level is the parent — levels can skip
 * a step. Having a child is what earns an entry its expand/collapse control.
 */
export function linkParents(entries: TocEntry[]): void {
    const stack: (TocEntry | undefined)[] = [];
    for (const e of entries) {
        stack.length = e.level;
        e.parentId = null;
        for (let i = e.level - 1; i >= 0; i--) {
            if (stack[i]) {
                e.parentId = stack[i]!.id;
                stack[i]!.hasChildren = true;
                break;
            }
        }
        stack[e.level] = e;
    }
}

function chaptersAsToc(chapters: Chapter[]): TocEntry[] {
    return chapters.map((chapter, idx) => ({
        id: idx,
        title: chapter.title || `Chapter ${idx + 1}`,
        href: '',
        level: 0,
        parentId: null,
        chapterIndex: idx,
        sentenceCount: chapter.sentenceCount,
        hasChildren: false,
    }));
}

export function buildEntries(toc: TocItem[], chapters: Chapter[]): TocEntry[] {
    if (toc.length > 0) return flattenToc(toc, chapters);
    if (chapters.length > 1) return chaptersAsToc(chapters);
    return [];
}

// --- collapse tree (pure) ----------------------------------------------------

/**
 * An entry is hidden when any ancestor is collapsed. In document order that
 * needs a single pass: once a collapsed entry is seen, everything deeper than
 * it is hidden until an entry at its own level (or shallower) appears.
 */
export function computeHidden(entries: TocEntry[], collapsed: ReadonlySet<number>): Set<number> {
    const hidden = new Set<number>();
    let hideBelow = Infinity;
    for (const e of entries) {
        if (e.level > hideBelow) {
            hidden.add(e.id);
            continue;
        }
        hideBelow = collapsed.has(e.id) ? e.level : Infinity;
    }
    return hidden;
}

/**
 * Everything deeper that follows this entry, up to the next entry at its own
 * level or shallower — i.e. its whole branch.
 */
export function tocBranch(entries: TocEntry[], id: number): TocEntry[] {
    const at = entries.findIndex((e) => e.id === id);
    if (at === -1) return [];
    const level = entries[at].level;
    const out: TocEntry[] = [];
    for (let i = at + 1; i < entries.length; i++) {
        if (entries[i].level <= level) break;
        out.push(entries[i]);
    }
    return out;
}

/**
 * Toggle one entry (or, with `wholeBranch`, it and every parent beneath it)
 * between open and closed. Only entries with children take part.
 */
export function toggleCollapsed(
    entries: TocEntry[],
    collapsed: ReadonlySet<number>,
    id: number,
    wholeBranch = false,
): Set<number> {
    const entry = entries.find((e) => e.id === id);
    if (!entry) return new Set(collapsed);
    const collapse = !collapsed.has(id);
    const next = new Set(collapsed);
    for (const node of [entry, ...(wholeBranch ? tocBranch(entries, id) : [])]) {
        if (!node.hasChildren) continue;
        if (collapse) next.add(node.id);
        else next.delete(node.id);
    }
    return next;
}

/**
 * Depth N keeps entries shallower than N-1 expanded and collapses the rest,
 * so only the first N levels stay on screen.
 */
export function collapsedForDepth(entries: TocEntry[], depth: TocDepth): Set<number> {
    const out = new Set<number>();
    if (depth === 'all' || depth === 'custom') return out;
    const maxLevel = parseInt(depth, 10);
    for (const e of entries) if (e.hasChildren && e.level >= maxLevel - 1) out.add(e.id);
    return out;
}

/** Duration badge text: 5 s per sentence at 1x, in timer format ("15", "1:16"). */
export function tocDuration(sentenceCount: number | undefined, speed: number): string | null {
    if (!sentenceCount) return null;
    return formatTimer(Math.round((sentenceCount * 5) / (speed || 1)));
}

export interface TocSpyTarget {
    entry: TocEntry;
    el: Element;
}

// --- the hook ---------------------------------------------------------------

export function useToc(
    toc: TocItem[],
    chapters: Chapter[],
    currentChapterIndex: number,
    contentViewerRef: React.RefObject<HTMLElement | null>,
    contentAreaRef: React.RefObject<HTMLElement | null>,
    chapterReadyKey: unknown,
    effectiveSpeed: number,
    bookId = '',
) {
    const entries = useMemo(() => buildEntries(toc, chapters), [toc, chapters]);

    const [depth, setDepthState] = useState<TocDepth>(() => (store.get('tocDepth') as TocDepth) || 'all');
    const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
    const [numbers, setNumbers] = useState(() => store.get('tocNumbers') === '1');
    const [ghost, setGhost] = useState(() => store.get('toc-translucent') === '1');
    // Long titles truncated with an ellipsis instead of wrapping (remembered per browser).
    const [nowrap, setNowrap] = useState(() => store.get('tocNowrap') === '1');
    const [activeId, setActiveIdState] = useState<number | null>(null);
    // Bumped whenever the sidebar should bring the highlight into view: an
    // active-entry change, or a depth preset reflowing the list. A single
    // twisty does not bump it — the reader is browsing some other part of the
    // list and it must not leave them.
    const [highlightScrollTick, setHighlightScrollTick] = useState(0);
    const spyTargets = useRef<TocSpyTarget[]>([]);
    // Set by slide-show mode: the slide already says which section you are
    // in, and the spy would fight it — the sections it measures are
    // display:none, so their rects are all zeros and every one of them reads
    // as "scrolled past".
    const spyPausedRef = useRef(false);
    const activeIdRef = useRef<number | null>(null);

    const setActiveId = useCallback((id: number | null) => {
        if (activeIdRef.current === id) return;
        activeIdRef.current = id;
        setActiveIdState(id);
        setHighlightScrollTick((t) => t + 1);
    }, []);

    const collapseKey = `tocCollapsed-${bookId}`;
    const saveCollapse = useCallback((set: Set<number>) => store.setJSON(collapseKey, [...set]), [collapseKey]);

    const setDepthPreset = useCallback((d: TocDepth) => {
        setDepthState(d);
        store.set('tocDepth', d);
    }, []);

    /** A preset: clears the hand-made tree and collapses to N levels. */
    const setDepth = useCallback(
        (d: TocDepth) => {
            setDepthPreset(d);
            if (d === 'custom') return;
            const next = collapsedForDepth(entries, d);
            setCollapsed(next);
            saveCollapse(next);
            setHighlightScrollTick((t) => t + 1);
        },
        [entries, saveCollapse, setDepthPreset],
    );

    /** One twisty; Alt-click (`wholeBranch`) closes the subtree too. */
    const collapsedRef = useRef(collapsed);
    collapsedRef.current = collapsed;
    const toggleCollapse = useCallback(
        (id: number, wholeBranch = false) => {
            const next = toggleCollapsed(entries, collapsedRef.current, id, wholeBranch);
            collapsedRef.current = next;
            setCollapsed(next);
            saveCollapse(next);
            setDepthPreset('custom');
        },
        [entries, saveCollapse, setDepthPreset],
    );

    // Restore the tree the way this book was last left; fall back to the
    // depth preset when the book has nothing saved.
    useEffect(() => {
        if (!entries.length) return;
        const preset = (store.get('tocDepth') as TocDepth) || 'all';
        if (preset === 'custom') {
            const saved = store.getJSON<unknown>(collapseKey, null);
            if (Array.isArray(saved)) {
                setDepthState('custom');
                setCollapsed(new Set(saved.map((v) => Number(v)).filter((n) => Number.isFinite(n))));
                setHighlightScrollTick((t) => t + 1);
                return;
            }
        }
        setDepth(preset === 'custom' ? 'all' : preset);
        // Only when the TOC itself (or the book) changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entries, collapseKey]);

    const toggleNumbers = useCallback(() => {
        setNumbers((v) => {
            store.set('tocNumbers', v ? '0' : '1');
            return !v;
        });
    }, []);

    const toggleNowrap = useCallback(() => {
        setNowrap((v) => {
            store.set('tocNowrap', v ? '0' : '1');
            return !v;
        });
    }, []);

    // See-through TOC (remembered per browser): a body class the CSS keys on.
    useEffect(() => {
        document.body.classList.toggle('toc-translucent', ghost);
        return () => document.body.classList.remove('toc-translucent');
    }, [ghost]);
    const toggleGhost = useCallback(() => {
        setGhost((v) => {
            store.set('toc-translucent', v ? '0' : '1');
            return !v;
        });
    }, []);

    /** Entries belonging to the chapter now open, in TOC order. */
    const chapterEntries = useMemo(() => {
        const chapter = chapters[currentChapterIndex];
        if (!chapter) return [];
        return entries.filter((e) =>
            e.chapterIndex !== undefined
                ? e.chapterIndex === currentChapterIndex
                : hrefMatchesChapter(e.href, chapter) || hrefPageInChapter(e.href, chapter),
        );
    }, [entries, chapters, currentChapterIndex]);

    // Resolve each of the chapter's entries to its element in the content.
    useEffect(() => {
        const viewer = contentViewerRef.current;
        if (!viewer) return;
        spyTargets.current = [];
        for (const e of chapterEntries) {
            const anchor = e.href.includes('#') ? e.href.split('#')[1] : null;
            let el: Element | null = null;
            if (anchor) {
                const pageMatch = anchor.match(/^page-(\d+)$/);
                el = pageMatch
                    ? viewer.querySelector(`#page-${pageMatch[1]}, .page-container[data-page="${pageMatch[1]}"]`)
                    : viewer.querySelector(`#${CSS.escape(anchor)}, [name="${CSS.escape(anchor)}"]`);
            } else {
                el = viewer.firstElementChild; // whole-file entry → chapter top
            }
            if (el) spyTargets.current.push({ entry: e, el });
        }
        setActiveId(chapterEntries[0]?.id ?? null);
    }, [chapterEntries, contentViewerRef, chapterReadyKey, setActiveId]);

    /** Refine the highlight to the section actually in view. */
    const updateSpy = useCallback(() => {
        if (spyPausedRef.current) return;
        const area = contentAreaRef.current;
        if (!area) return;
        // Ignore targets detached by a chapter swap that's still loading.
        const targets = spyTargets.current.filter((t) => t.el.isConnected);
        if (targets.length < 2) return; // single entry — nothing to refine

        // A section is "current" once its start crosses the upper third of the
        // viewport; the current one is the last such section in TOC order.
        const areaTop = area.getBoundingClientRect().top;
        const activationLine = area.clientHeight * 0.33;
        let currentTarget = targets[0];
        for (const t of targets) {
            if (t.el.getBoundingClientRect().top - areaTop <= activationLine) currentTarget = t;
        }
        // Pinned to the bottom → the last section is the one being read.
        if (area.scrollTop + area.clientHeight >= area.scrollHeight - 2) {
            currentTarget = targets[targets.length - 1];
        }
        setActiveId(currentTarget.entry.id);
    }, [contentAreaRef, setActiveId]);

    // Ancestors of the active entry, outermost first.
    const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
    const ancestors = useMemo(() => {
        const chain: number[] = [];
        let node = activeId === null ? undefined : byId.get(activeId);
        const seen = new Set<number>();
        while (node?.parentId != null) {
            const parent = byId.get(node.parentId);
            if (!parent || seen.has(parent.id)) break;
            seen.add(parent.id);
            chain.unshift(parent.id);
            node = parent;
        }
        return chain;
    }, [activeId, byId]);

    const hidden = useMemo(() => computeHidden(entries, collapsed), [entries, collapsed]);
    const isVisible = useCallback((e: TocEntry) => !hidden.has(e.id), [hidden]);
    const isCollapsed = useCallback((e: TocEntry) => collapsed.has(e.id), [collapsed]);
    /** The entries on screen, in order — slides are cut along these. */
    const visibleEntries = useMemo(() => entries.filter((e) => !hidden.has(e.id)), [entries, hidden]);

    /**
     * When a collapsed branch hides the active entry, the nearest visible
     * ancestor stands in for it, so reading always shows where you are.
     */
    const proxyId = useMemo(() => {
        if (activeId === null) return null;
        const active = byId.get(activeId);
        if (!active || isVisible(active)) return null;
        for (let i = ancestors.length - 1; i >= 0; i--) {
            const a = byId.get(ancestors[i]);
            if (a && isVisible(a)) return a.id;
        }
        return null;
    }, [activeId, ancestors, byId, isVisible]);

    /** Duration badge text for an entry, at the current effective speed. */
    const durationFor = useCallback((e: TocEntry) => tocDuration(e.sentenceCount, effectiveSpeed), [effectiveSpeed]);

    /** The number shown before a top-level entry, '' for none. */
    const numberOf = useCallback((e: TocEntry) => numberFor(e, numbers), [numbers]);

    /** Which chapter a TOC entry belongs to, and its in-page anchor. */
    const resolveEntry = useCallback(
        (entry: TocEntry): { chapterIndex: number; anchor: string | null } => {
            if (entry.chapterIndex !== undefined) return { chapterIndex: entry.chapterIndex, anchor: null };
            const href = entry.href;
            if (!href) return { chapterIndex: 0, anchor: null };
            const anchor = href.includes('#') ? href.split('#')[1] : null;
            const idx = tocHrefChapterIndex(href, chapters);
            return { chapterIndex: idx === -1 ? 0 : idx, anchor };
        },
        [chapters],
    );

    /** The entry whose identity (`entryHref`) is this href, if any. */
    const entryForHref = useCallback(
        (href: string | null | undefined) => (href == null ? null : entries.find((e) => entryHref(e) === href) || null),
        [entries],
    );

    return {
        entries,
        visibleEntries,
        depth,
        setDepth,
        collapsed,
        isCollapsed,
        toggleCollapse,
        numbers,
        toggleNumbers,
        numberOf,
        ghost,
        toggleGhost,
        nowrap,
        toggleNowrap,
        activeId,
        setActiveId,
        highlightScrollTick,
        ancestors,
        proxyId,
        isVisible,
        durationFor,
        resolveEntry,
        entryForHref,
        entryHref,
        spyTargets,
        spyPausedRef,
        updateSpy,
    };
}

export type TocController = ReturnType<typeof useToc>;

// --- navigation --------------------------------------------------------------

/** The slice of the reader controller a TOC jump needs. */
export interface TocNavReader {
    chapters: Chapter[];
    currentChapterIndex: number;
    loadingChapter: boolean;
    contentViewerRef: React.RefObject<HTMLElement | null>;
    contentAreaRef: React.RefObject<HTMLElement | null>;
    sentenceElementsRef: React.RefObject<SentenceElement[]>;
    loadChapter: (index: number, initial?: number | null, toBottom?: boolean) => Promise<void>;
    recordJump: () => void;
    resolvePlayerIndex: (el: SentenceElement | null) => number;
    movePlayPositionTo: (el: SentenceElement | null, opts?: { play?: boolean }) => boolean;
    /** Slide-show mode: bring the slide holding an element on screen (useReader). */
    revealElementRef?: React.RefObject<(el: Element) => void>;
}

interface PendingLanding {
    ticket: number;
    chapterIndex: number;
    anchor: string | null;
    play: boolean;
}

/**
 * Clicking an entry: load its chapter (unless already showing), put its
 * anchor at the top of the pane, optionally start playing from it. Also the
 * `?toc=<href>` landing, which takes the same path once the TOC is up.
 */
export function useTocNavigation(toc: TocController, reader: TocNavReader, bookId: string) {
    const readerRef = useRef(reader);
    readerRef.current = reader;
    const pending = useRef<PendingLanding | null>(null);

    /**
     * First sentence element at or after `target` in document order — the
     * target itself, a sentence it contains, a sentence containing it, or the
     * next one along. null when nothing follows it.
     */
    const firstSentenceFrom = useCallback((target: Element | null): SentenceElement | null => {
        const els = readerRef.current.sentenceElementsRef.current ?? [];
        if (!target) return els[0] || null;
        const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
        return (
            els.find((el) => el === target || el.contains(target) || target.compareDocumentPosition(el) & FOLLOWING) ||
            null
        );
    }, []);

    /**
     * Start playback from the first playable sentence at/after `target` (or
     * from the top of the section when target is null). `play: false` only
     * moves the play position.
     */
    const playFromElement = useCallback(
        (target: Element | null, { play = true }: { play?: boolean } = {}): boolean => {
            const r = readerRef.current;
            const els = r.sentenceElementsRef.current ?? [];
            let el = firstSentenceFrom(target);
            // Skip anything the player list doesn't carry (headings, code, …)
            while (el && r.resolvePlayerIndex(el) < 0) {
                const i = els.indexOf(el);
                el = i >= 0 ? els[i + 1] : null;
            }
            if (!el) return false;
            return r.movePlayPositionTo(el, { play });
        },
        [firstSentenceFrom],
    );

    /** The anchor part of a landing, once its section is on screen. */
    const land = useCallback(
        (p: PendingLanding) => {
            const r = readerRef.current;
            if (!navIsCurrent(p.ticket)) return;
            if (!p.anchor) {
                if (p.play) playFromElement(null);
                return;
            }
            const viewer = r.contentViewerRef.current;
            const target = viewer?.querySelector(`#${CSS.escape(p.anchor)}, [name="${CSS.escape(p.anchor)}"]`) ?? null;
            // In slide mode the anchor may be on a slide that isn't showing —
            // switch to it before trying to scroll to it.
            if (target) r.revealElementRef?.current?.(target);
            if (p.play) playFromElement(target);
            if (!target || !viewer) return;
            // Only scroll to an anchor with meaningful content or not at the
            // very end — empty divs that are just section markers at the end
            // would land on blank space, so stay at the top.
            const hasContent = (target.textContent ?? '').trim().length > 0;
            const isNearEnd = (target as HTMLElement).offsetTop > viewer.scrollHeight * 0.9;
            if (hasContent || !isNearEnd) scrollAnchorIntoView(target, r.contentAreaRef.current, p.ticket);
        },
        [playFromElement],
    );

    /**
     * Go to an entry the way a click on it would. `play` (Ctrl/⌘-click)
     * starts playback from the entry instead of just scrolling to it.
     */
    const go = useCallback(
        (entry: TocEntry, { play = false }: { play?: boolean } = {}) => {
            const r = readerRef.current;
            // Remember where we were so an accidental TOC click can be undone.
            r.recordJump();
            const ticket = takeNav();
            // Immediate feedback; loadChapter/scroll spy keep it in sync.
            toc.setActiveId(entry.id);

            const { chapterIndex, anchor } = toc.resolveEntry(entry);
            // Already showing this section? Then do not load it again. A reload
            // rebuilds every page, which puts the cursor back on the section's
            // first page and hands the anchor a DOM that is still being
            // replaced — so a second click on an entry, or a click on a
            // neighbouring one, landed somewhere else entirely.
            const sameSection =
                chapterIndex === r.currentChapterIndex &&
                !r.loadingChapter &&
                !!r.contentViewerRef.current?.querySelector('[data-sentence], .page-container');
            const p: PendingLanding = { ticket, chapterIndex, anchor, play };
            if (sameSection) {
                // Nothing to wait for; the next tick lets the highlight paint.
                setTimeout(() => land(p), 0);
                return;
            }
            // Landed by the effect below once the section is on screen — after
            // the chapter's own landing scroll, which the anchor then overrides.
            pending.current = p;
            void r.loadChapter(chapterIndex).catch(() => {
                if (pending.current === p) pending.current = null;
            });
        },
        [toc, land],
    );

    // A freshly loaded section: its own landing (scroll to top / saved spot)
    // fires ~100 ms after it is ready; the anchor goes in just after it.
    useEffect(() => {
        const p = pending.current;
        if (!p || reader.loadingChapter || reader.currentChapterIndex !== p.chapterIndex) return;
        pending.current = null;
        if (!navIsCurrent(p.ticket)) return;
        const timer = setTimeout(() => land(p), 120);
        return () => clearTimeout(timer);
    }, [reader.loadingChapter, reader.currentChapterIndex, land]);

    /** Go to an entry by its href (`chapter:N` or a TOC href). */
    const goHref = useCallback(
        (href: string, opts?: { play?: boolean }) => {
            const entry = toc.entryForHref(href);
            if (entry) {
                go(entry, opts);
                return true;
            }
            const idx = tocHrefChapterIndex(href, readerRef.current.chapters);
            if (idx < 0) return false;
            readerRef.current.recordJump();
            takeNav();
            void readerRef.current.loadChapter(idx);
            return true;
        },
        [toc, go],
    );

    /** Absolute link that opens this book on an entry. */
    const linkFor = useCallback(
        (href: string) => tocLink(location.origin, bookId, href, readerRef.current.chapters),
        [bookId],
    );

    // `?toc=<href>` landing: a chapter link (from "Copy link to this chapter"
    // or the to-read list) lands on that entry — anchor and all — ahead of
    // any saved position. useReader opens the entry's chapter; this puts the
    // anchor at the top once the TOC and the chapter are both up.
    const landedToc = useRef(false);
    const navAtMount = useRef(currentNav());
    useEffect(() => {
        landedToc.current = false;
        navAtMount.current = currentNav();
    }, [bookId]);
    useEffect(() => {
        if (landedToc.current || !toc.entries.length || reader.loadingChapter) return;
        const href = new URLSearchParams(location.search).get('toc');
        if (href === null) {
            landedToc.current = true;
            return;
        }
        const entry = toc.entryForHref(href);
        if (!entry) {
            landedToc.current = true;
            return;
        }
        // Only once the chapter useReader chose for the link is on screen;
        // a jump since then (currentNav moved on) owns the view instead.
        const { chapterIndex } = toc.resolveEntry(entry);
        if (reader.currentChapterIndex !== chapterIndex) return;
        landedToc.current = true;
        if (currentNav() !== navAtMount.current) return;
        go(entry);
    }, [toc, reader.loadingChapter, reader.currentChapterIndex, go]);

    return { go, goHref, playFromElement, linkFor };
}
