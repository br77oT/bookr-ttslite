import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    entryHref,
    hrefMatchesChapter,
    hrefPageInChapter,
    tocHrefChapterIndex,
    type TocDepth,
    type TocEntry,
} from '../../hooks/useToc';
import { useToread } from '../../hooks/useToread';
import { store } from '../../lib/storage';
import type { Book, Chapter, ToreadItem } from '../../lib/types';

interface Props {
    open: boolean;
    onClose: () => void;
    bookId: string;
    book?: Book | null;
    chapters?: Chapter[];
    entries: TocEntry[];
    activeId: number | null;
    ancestors: number[];
    proxyId: number | null;
    isVisible: (e: TocEntry) => boolean;
    isCollapsed?: (e: TocEntry) => boolean;
    toggleCollapse?: (id: number, wholeBranch?: boolean) => void;
    durationFor: (e: TocEntry) => string | null;
    numberOf?: (e: TocEntry) => string;
    numbers?: boolean;
    toggleNumbers?: () => void;
    ghost?: boolean;
    toggleGhost?: () => void;
    /** Truncate long titles on one line instead of wrapping them. */
    nowrap?: boolean;
    toggleNowrap?: () => void;
    /** Bumps when the highlighted entry should be brought into view. */
    highlightScrollTick?: number;
    depth: TocDepth;
    setDepth: (d: TocDepth) => void;
    /** `play` is a Ctrl/⌘-click: start playback from the entry. */
    onSelect: (entry: TocEntry, opts: { play: boolean }) => void;
    /** Absolute link that opens the book on an entry (for "Copy link"). */
    linkFor?: (href: string) => string;
    onToast?: (message: string) => void;
    /** Chapters with an AI summary → `.has-summary` on their entries. */
    summarisedChapters?: number[];
    /** Chapters with at least one chapter report → `.has-report` on their entries. */
    reportedChapters?: number[];
    /** Override the shared to-read list → `.toread` stripes. */
    toreadItems?: ToreadItem[] | null;
}

interface MenuState {
    x: number;
    y: number;
    entry: TocEntry;
}

async function copyText(text: string): Promise<void> {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand('copy');
        } catch {
            /* nothing to be done */
        }
        ta.remove();
    }
}

export default function TocSidebar({
    open,
    onClose,
    bookId,
    book,
    chapters = [],
    entries,
    activeId,
    ancestors,
    proxyId,
    isVisible,
    isCollapsed,
    toggleCollapse,
    durationFor,
    numberOf,
    numbers = false,
    toggleNumbers,
    ghost = false,
    toggleGhost,
    nowrap = false,
    toggleNowrap,
    highlightScrollTick = 0,
    depth,
    setDepth,
    onSelect,
    linkFor,
    onToast,
    summarisedChapters,
    reportedChapters,
    toreadItems,
}: Props) {
    const listRef = useRef<HTMLElement>(null);
    const sidebarRef = useRef<HTMLElement>(null);
    const handleRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const [menu, setMenu] = useState<MenuState | null>(null);
    const [coverBroken, setCoverBroken] = useState(false);
    const toread = useToread();
    const toreadList = toreadItems !== undefined ? toreadItems : toread.items;

    // Restore the dragged width.
    useEffect(() => {
        const saved = parseInt(store.get('tocWidth') ?? '', 10);
        if (saved && sidebarRef.current) sidebarRef.current.style.setProperty('--toc-width', `${saved}px`);
    }, []);

    useEffect(() => setCoverBroken(false), [book?.coverUrl]);

    // Drag-to-resize. Pointer capture keeps the drag alive over the content.
    useEffect(() => {
        const handle = handleRef.current;
        const sidebar = sidebarRef.current;
        if (!handle || !sidebar) return;

        const onDown = (e: PointerEvent) => {
            e.preventDefault();
            handle.setPointerCapture(e.pointerId);
            handle.classList.add('dragging');
            sidebar.style.transition = 'none';

            const onMove = (ev: PointerEvent) => {
                const parentWidth = sidebar.parentElement?.clientWidth ?? window.innerWidth;
                const width = Math.round(
                    Math.min(Math.max(ev.clientX - sidebar.getBoundingClientRect().left, 160), parentWidth * 0.7),
                );
                sidebar.style.setProperty('--toc-width', `${width}px`);
            };
            const onUp = () => {
                handle.classList.remove('dragging');
                handle.removeEventListener('pointermove', onMove);
                handle.removeEventListener('pointerup', onUp);
                sidebar.style.transition = '';
                store.set('tocWidth', parseInt(sidebar.style.getPropertyValue('--toc-width'), 10) || sidebar.offsetWidth);
            };
            handle.addEventListener('pointermove', onMove);
            handle.addEventListener('pointerup', onUp);
        };
        const onDbl = () => {
            sidebar.style.removeProperty('--toc-width');
            store.remove('tocWidth');
        };
        handle.addEventListener('pointerdown', onDown);
        handle.addEventListener('dblclick', onDbl);
        return () => {
            handle.removeEventListener('pointerdown', onDown);
            handle.removeEventListener('dblclick', onDbl);
        };
    }, []);

    // Keep the highlighted entry in view inside the sidebar. 'nearest' would
    // leave it flush with the list edge where it's easy to miss (and a later
    // layout shift can push it just out of view entirely) — center it unless
    // it's already well inside.
    useEffect(() => {
        const list = listRef.current;
        if (!list || !open) return;
        const visibleId = proxyId ?? activeId;
        if (visibleId === null) return;
        const el = list.querySelector<HTMLElement>(`[data-toc-id="${visibleId}"]`);
        if (!el) return;
        const listRect = list.getBoundingClientRect();
        const btnRect = el.getBoundingClientRect();
        const margin = 40;
        if (btnRect.top < listRect.top + margin || btnRect.bottom > listRect.bottom - margin) {
            el.scrollIntoView({ block: 'center' });
        }
        // Scrolls on the tick, not on every highlight change: a twisty click
        // must leave the list where the reader is browsing.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [highlightScrollTick, open]);

    // A twisty pins the clicked entry where it sits on screen — no jump to
    // the entry for the reading position, which may be far away in the list.
    const pin = useRef<{ id: number; top: number } | null>(null);
    useLayoutEffect(() => {
        const p = pin.current;
        const list = listRef.current;
        if (!p || !list) return;
        pin.current = null;
        const el = list.querySelector<HTMLElement>(`[data-toc-id="${p.id}"]`);
        if (el) list.scrollTop += el.getBoundingClientRect().top - p.top;
    });

    const onTwisty = (e: React.MouseEvent, entry: TocEntry) => {
        // Don't let the click reach the entry itself and jump the reader.
        e.stopPropagation();
        e.preventDefault();
        if (!toggleCollapse) return;
        const btn = (e.currentTarget as HTMLElement).parentElement;
        if (btn) pin.current = { id: entry.id, top: btn.getBoundingClientRect().top };
        toggleCollapse(entry.id, e.altKey);
    };

    const syncToCurrent = () => {
        const list = listRef.current;
        // The active entry can be hidden by a collapsed branch, in which case
        // its nearest visible ancestor is carrying the highlight.
        const target = list?.querySelector('.toc-active-proxy') || list?.querySelector('.toc-item.active');
        target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };

    // --- marks: AI summaries and the to-read list ----------------------------
    // The entries that belong to a set of chapters: by chapterIndex when the
    // entry carries one, else by its href resolving into the chapter.
    const entriesForChapters = useCallback(
        (chapterIndexes: number[] | undefined) => {
            const out = new Set<number>();
            if (!chapterIndexes?.length) return out;
            for (const chapterIndex of chapterIndexes) {
                const chapter = chapters[chapterIndex];
                if (!chapter) continue;
                for (const e of entries) {
                    if (e.chapterIndex !== undefined) {
                        if (e.chapterIndex === chapterIndex) out.add(e.id);
                    } else if (hrefMatchesChapter(e.href, chapter) || hrefPageInChapter(e.href, chapter)) {
                        out.add(e.id);
                    }
                }
            }
            return out;
        },
        [chapters, entries],
    );
    const summarySet = useMemo(() => entriesForChapters(summarisedChapters), [entriesForChapters, summarisedChapters]);
    const reportSet = useMemo(() => entriesForChapters(reportedChapters), [entriesForChapters, reportedChapters]);

    const toreadHrefs = useMemo(() => {
        const out = new Set<string>();
        for (const i of toreadList || []) if (i.bookId === bookId) out.add(i.href);
        return out;
    }, [toreadList, bookId]);

    // --- right-click menu ----------------------------------------------------
    const hideMenu = useCallback(() => setMenu(null), []);

    const onContextMenu = (e: React.MouseEvent, entry: TocEntry) => {
        e.preventDefault();
        e.stopPropagation();
        setMenu({ x: e.clientX, y: e.clientY, entry });
    };

    // Keep the menu on screen once it has a size.
    useLayoutEffect(() => {
        const el = menuRef.current;
        if (!menu || !el) return;
        const r = el.getBoundingClientRect();
        el.style.left = `${Math.max(0, Math.min(menu.x, window.innerWidth - r.width - 8))}px`;
        el.style.top = `${Math.max(0, Math.min(menu.y, window.innerHeight - r.height - 8))}px`;
    }, [menu]);

    useEffect(() => {
        if (!menu) return;
        const onDown = (e: MouseEvent) => {
            if (!menuRef.current?.contains(e.target as Node)) hideMenu();
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') hideMenu();
        };
        const list = listRef.current;
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', hideMenu);
        list?.addEventListener('scroll', hideMenu, { passive: true });
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('resize', hideMenu);
            list?.removeEventListener('scroll', hideMenu);
        };
    }, [menu, hideMenu]);

    const menuAction = async (action: 'toread' | 'copy-link') => {
        const target = menu?.entry;
        hideMenu();
        if (!target) return;
        const href = entryHref(target);
        if (action === 'copy-link') {
            const link = linkFor ? linkFor(href) : location.href;
            await copyText(link);
            onToast?.('Chapter link copied');
            return;
        }
        try {
            const existing = toread.find(bookId, href);
            if (existing) {
                await toread.remove(existing);
                onToast?.(`“${existing.title}” removed from to-read chapters`);
            } else {
                const m = href.match(/^chapter:(\d+)$/);
                const chapterIndex = m ? parseInt(m[1], 10) : tocHrefChapterIndex(href, chapters);
                const { changed } = await toread.add({
                    bookId,
                    href,
                    title: target.title,
                    chapterIndex: chapterIndex >= 0 ? chapterIndex : null,
                });
                onToast?.(
                    changed
                        ? `“${target.title}” added to to-read chapters`
                        : `“${target.title}” is already on the to-read list`,
                );
            }
        } catch (err) {
            onToast?.('Could not update the to-read list: ' + (err as Error).message);
        }
    };

    const searchBookOnWeb = () => {
        const q = [book?.title, book?.author].filter(Boolean).join(' ');
        if (!q) return;
        window.open('https://duckduckgo.com/?q=' + encodeURIComponent(q), '_blank', 'noopener');
    };

    const icon = (d: string) => (
        <svg
            className="ico"
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: d }}
        />
    );

    const menuOnList = menu ? toreadHrefs.has(entryHref(menu.entry)) : false;

    return (
        <aside ref={sidebarRef} id="tocSidebar" className={`toc-sidebar${open ? '' : ' collapsed'}${nowrap ? ' toc-nowrap' : ''}`}>
            {/* Which book this is, above the Contents label. The CSS shows it
                only while the screen is cleared for playback, when the header
                that carries the title and cover is gone. */}
            <div className="toc-book" id="tocBook">
                <img
                    id="tocCover"
                    className={`toc-cover${book?.coverUrl && !coverBroken ? '' : ' hidden'}`}
                    src={book?.coverUrl || undefined}
                    alt=""
                    aria-hidden="true"
                    title={book?.title ? `${book.title} — look this book up on DuckDuckGo` : undefined}
                    onError={() => setCoverBroken(true)}
                    onClick={searchBookOnWeb}
                />
                <div className="toc-book-text">
                    <span className="toc-book-title" id="tocBookTitle" title={book?.title}>
                        {book?.title ?? ''}
                    </span>
                    <span className={`toc-book-author${book?.author ? '' : ' hidden'}`} id="tocBookAuthor">
                        {book?.author ?? ''}
                    </span>
                </div>
            </div>
            <div className="toc-header">
                <button type="button" className="toc-collapse-btn" title="Hide the table of contents" aria-label="Hide the table of contents" onClick={onClose}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="15 6 9 12 15 18" />
                    </svg>
                </button>
                <span className="toc-title" title="Table of Contents">
                    <span className="toc-title-long">Table of Contents</span>
                    <span className="toc-title-short" aria-hidden="true">
                        TOC
                    </span>
                </span>
                <span className="toc-depth-controls" title="Hide deeper TOC levels">
                    <button
                        id="tocSyncBtn"
                        className="toc-depth-btn toc-sync-btn"
                        title="Scroll TOC to the current position"
                        aria-label="Scroll to current position"
                        onClick={syncToCurrent}
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M12 21s-7-6.3-7-11a7 7 0 0 1 14 0c0 4.7-7 11-7 11z" />
                            <circle cx="12" cy="10" r="2.5" />
                        </svg>
                    </button>
                    <button id="tocDepth1" className={`toc-depth-btn${depth === '1' ? ' active' : ''}`} title="Top level only" onClick={() => setDepth('1')}>
                        1
                    </button>
                    <button id="tocDepth2" className={`toc-depth-btn${depth === '2' ? ' active' : ''}`} title="Two levels" onClick={() => setDepth('2')}>
                        2
                    </button>
                    <button id="tocDepthAll" className={`toc-depth-btn${depth === 'all' ? ' active' : ''}`} title="All levels" onClick={() => setDepth('all')}>
                        All
                    </button>
                    <button
                        id="tocNumbersBtn"
                        className={`toc-depth-btn toc-numbers-btn${numbers ? ' active' : ''}`}
                        title="Number the top-level entries 1, 2, 3 …"
                        aria-pressed={numbers ? 'true' : 'false'}
                        onClick={toggleNumbers}
                    >
                        #
                    </button>
                    <button
                        id="tocNowrapBtn"
                        className={`toc-depth-btn toc-nowrap-btn${nowrap ? ' active' : ''}`}
                        title={nowrap ? 'Long titles are cut short with … — click to wrap them' : 'Long titles wrap — click to cut them short with …'}
                        aria-label="Truncate long titles instead of wrapping"
                        aria-pressed={nowrap ? 'true' : 'false'}
                        onClick={toggleNowrap}
                    >
                        …
                    </button>
                </span>
                <button
                    id="tocGhostBtn"
                    className={`toc-close-btn toc-ghost-btn${ghost ? ' active' : ''}`}
                    title="See-through — let the page show through the table of contents"
                    aria-label="Toggle see-through table of contents"
                    aria-pressed={ghost ? 'true' : 'false'}
                    onClick={toggleGhost}
                >
                    {icon('<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>')}
                </button>
                <button id="tocCloseBtn" className="toc-close-btn" title="Close the table of contents" aria-label="Close table of contents" onClick={onClose}>
                    {icon('<path d="m6 6 12 12"/><path d="m18 6-12 12"/>')}
                </button>
            </div>

            <nav ref={listRef} id="tocList" className="toc-list">
                {entries.map((e) => {
                    const collapsed = e.hasChildren && !!isCollapsed?.(e);
                    const cls = [
                        'toc-item',
                        `level-${e.level}`,
                        e.hasChildren ? 'has-children' : '',
                        collapsed ? 'collapsed' : '',
                        isVisible(e) ? '' : 'toc-hidden',
                        activeId === e.id ? 'active' : '',
                        ancestors.includes(e.id) ? 'toc-ancestor' : '',
                        proxyId === e.id ? 'toc-active-proxy' : '',
                        summarySet.has(e.id) ? 'has-summary' : '',
                        reportSet.has(e.id) ? 'has-report' : '',
                        toreadHrefs.has(entryHref(e)) ? 'toread' : '',
                    ]
                        .filter(Boolean)
                        .join(' ');
                    const duration = durationFor(e);
                    const num = numberOf ? numberOf(e) : '';
                    return (
                        <button
                            key={e.id}
                            className={cls}
                            data-toc-id={e.id}
                            data-level={e.level}
                            data-parent-id={e.parentId ?? undefined}
                            data-href={e.chapterIndex === undefined ? e.href : undefined}
                            data-chapter-index={e.chapterIndex}
                            data-sentence-count={e.sentenceCount}
                            aria-expanded={e.hasChildren ? !collapsed : undefined}
                            title={nowrap ? `${e.title}\nCtrl+click to play from here` : 'Ctrl+click to play from here'}
                            onClick={(ev) => onSelect(e, { play: ev.ctrlKey || ev.metaKey })}
                            onContextMenu={(ev) => onContextMenu(ev, e)}
                        >
                            {e.hasChildren && (
                                <span
                                    className="toc-twisty"
                                    aria-hidden="true"
                                    title="Expand / collapse — Alt-click for the whole branch"
                                    onClick={(ev) => onTwisty(ev, e)}
                                />
                            )}
                            {num && <span className="toc-num">{num}</span>}
                            {e.title}
                            {duration && <span className="toc-duration">{duration}</span>}
                        </button>
                    );
                })}
            </nav>
            <p id="noToc" className={`toc-empty${entries.length === 0 ? '' : ' hidden'}`}>
                No table of contents available
            </p>
            <div ref={handleRef} id="tocResizeHandle" className="toc-resize-handle" title="Drag to resize, double-click to reset" />

            {menu &&
                createPortal(
                    <div
                        ref={menuRef}
                        id="tocContextMenu"
                        className="notes-context-menu toc-context-menu"
                        role="menu"
                        aria-label="Chapter"
                        style={{ left: menu.x, top: menu.y }}
                    >
                        <button className="context-menu-item" type="button" role="menuitem" onClick={() => void menuAction('toread')}>
                            {menuOnList ? 'Remove from to-read chapters' : 'Add to to-read chapters'}
                        </button>
                        <button className="context-menu-item" type="button" role="menuitem" onClick={() => void menuAction('copy-link')}>
                            Copy link to this chapter
                        </button>
                    </div>,
                    document.body,
                )}
        </aside>
    );
}
