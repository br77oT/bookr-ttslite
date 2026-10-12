import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useCollectionChoice } from '../../../hooks/useCollectionChoice';
import { API } from '../../../lib/api';
import { booksPinned, booksRecent, collectionBookHref, collectionBooks, rankThisWeek, thisWeekMeta, visibleCollections, weekSince } from '../../../lib/flyoutLists';
import { BooksGlass, usePref } from '../../../lib/prefs';
import { store } from '../../../lib/storage';
import type { ActivityBook, BookSummary } from '../../../lib/types';
import BookTile, { FlyoutAllLink } from './BookTile';
import { syncFrameGlass } from './BrowseFlyout';
import { CollectionRow } from './CollectionsFlyout';
import PrefButton, { GLASS_TITLE } from './PrefButton';

export const BOOKS_DOCK_KEY = 'books-flyout-dock';
export const BOOKS_COLS_KEY = 'books-flyout-cols';
export const BOOKS_SCROLL_KEY = 'books-flyout-scroll';
export const BOOKS_KEEP_OPEN_KEY = 'books-flyout-keep-open';
/** sessionStorage: the next reader page opens the flyout again (keep open). */
export const BOOKS_REOPEN_KEY = 'books-flyout-reopen';

type ColName = 'recent' | 'top' | 'pinned' | 'collections';

/** Whether a book pick should bring the flyout back with the next book (default on). */
export const booksKeepOpen = () => store.get(BOOKS_KEEP_OPEN_KEY) !== '0';

const FOLD_ICON = (
    <svg className="ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m15 6-6 6 6 6" />
    </svg>
);

/**
 * One tile column. Scroll memory: the column comes back where it was left —
 * after closing and reopening the flyout, and after a book pick reloads the
 * page. A list only reports its position once filled: the "Loading…"
 * placeholder scrolls it to 0, which is not where the reader left it.
 */
function BooksColumn({
    id,
    name,
    open,
    filled,
    children,
}: {
    id: string;
    name: ColName;
    open: boolean;
    /** The tiles are in; restore the remembered position. */
    filled: boolean;
    children: React.ReactNode;
}) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const list = ref.current;
        if (!list || !filled) return;
        list.scrollTop = store.getJSON<Partial<Record<ColName, number>>>(BOOKS_SCROLL_KEY, {})[name] || 0;
        list.dataset.filled = '1';
        return () => {
            list.dataset.filled = '';
        };
    }, [filled, name, open]);
    return (
        <div
            id={id}
            className="library-flyout-list books-col-list"
            ref={ref}
            onScroll={(e) => {
                const list = e.currentTarget;
                // Closed, the flyout's lists lose their height limit and snap to 0
                if (list.dataset.filled !== '1' || !list.clientHeight || !open) return;
                const state = store.getJSON<Partial<Record<ColName, number>>>(BOOKS_SCROLL_KEY, {});
                state[name] = list.scrollTop;
                store.setJSON(BOOKS_SCROLL_KEY, state);
            }}
        >
            {children}
        </div>
    );
}

interface TopRow {
    book: BookSummary;
    meta: string;
}

/**
 * Columns off the rail, so switching books stops being a trip to /browse and
 * back: the Files page (framed, ?narrow=1), the most recently opened books,
 * the books opened or listened to most in the last seven days, the pinned
 * books, and your collections. Columns fold to a strip; which are folded is
 * remembered. Docked (the default) the reader narrows beside it; floating it
 * hangs over the page. Always mounted so the framed Files column keeps its
 * folder across closings.
 */
export default function BooksFlyout({
    open,
    style,
    books,
    refreshBooks,
    currentBookId,
    onClose,
}: {
    open: boolean;
    /** The floating form's anchor (useFlyoutAnchor); ignored while docked. */
    style: React.CSSProperties;
    books: BookSummary[] | null;
    /** A fresh library each open: lastOpened moves every time a book is read. */
    refreshBooks: () => Promise<unknown>;
    currentBookId: string;
    onClose: () => void;
}) {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const [src, setSrc] = useState<string | null>(null);
    const [docked, setDocked] = useState(() => store.get(BOOKS_DOCK_KEY) !== '0');
    const [keepOpen, setKeepOpen] = useState(booksKeepOpen);
    const [folded, setFolded] = useState<Partial<Record<ColName, boolean>>>(() => store.getJSON(BOOKS_COLS_KEY, {}));
    const [reloading, setReloading] = useState(false);
    const [top, setTop] = useState<ActivityBook[] | null | 'failed'>(null);
    const [filled, setFilled] = useState(false);
    const glass = usePref(BooksGlass);
    const { collectionId, collections, loadFailed, chosen, select, reload: reloadCollections } = useCollectionChoice();
    const openRef = useRef(open);
    openRef.current = open;

    // Dock (default) or float. Docked, the flyout is a grid column of
    // .reader-layout and the page narrows beside it — see body.books-docked
    // in styles.css; floating, the anchor style lays it over the page.
    useEffect(() => {
        document.body.classList.toggle('books-docked', open && docked);
        return () => document.body.classList.remove('books-docked');
    }, [open, docked]);

    // Each opening: load the frame once, refresh every column.
    useEffect(() => {
        if (!open) return;
        if (!src) setSrc('/browse?embed=1&narrow=1');
        // The framed Files column lost its scroll position while closed
        frameRef.current?.contentWindow?.postMessage({ type: 'browse-shown' }, location.origin);
        let alive = true;
        setFilled(false);
        setTop(null);
        void reloadCollections();
        void refreshBooks().finally(() => {
            if (alive) setFilled(true);
        });
        // The last seven days (opens in UTC ISO, listening by local hour).
        const { since, sinceHour } = weekSince();
        API.getTopActivity(since, sinceHour)
            .then((r) => {
                if (alive) setTop(r.books || []);
            })
            .catch(() => {
                if (alive) setTop('failed');
            });
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    // Glass: mirrored into the framed Files column, as the Files flyout does.
    useEffect(() => syncFrameGlass(frameRef.current, glass), [glass]);

    useEffect(() => {
        const onMessage = (e: MessageEvent) => {
            if (e.origin !== location.origin || !e.data) return;
            // Esc inside the framed Files column is relayed by browse.html
            if (e.data.type === 'browse-flyout-close' && openRef.current) onClose();
            if (e.data.type === 'browse-reloaded') setReloading(false);
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [onClose]);

    // "Keep open": picking a file in the framed Files column navigates this
    // window to /reader/<slug>, a full page load that drops the flyout. So
    // when the page unloads with the flyout open, a same-tab flag asks the
    // next reader page to open it again (ReaderPage reads it on mount).
    useEffect(() => {
        const onHide = () => {
            if (!booksKeepOpen() || !openRef.current) return;
            try {
                sessionStorage.setItem(BOOKS_REOPEN_KEY, '1');
            } catch {
                /* private mode */
            }
        };
        window.addEventListener('pagehide', onHide);
        return () => window.removeEventListener('pagehide', onHide);
    }, []);

    const toggleFold = useCallback((col: ColName) => {
        setFolded((prev) => {
            const next = { ...prev, [col]: !prev[col] };
            store.setJSON(BOOKS_COLS_KEY, next);
            return next;
        });
    }, []);

    const live = (books || []).filter((b) => !b.trashedAt);
    const recent = booksRecent(live);
    const pinned = booksPinned(live);
    const topRows: TopRow[] | null | 'failed' = top === null || top === 'failed' ? top : rankThisWeek(top, live).map(({ book, stats }) => ({ book, meta: thisWeekMeta(stats) }));
    const rows = collections ? visibleCollections(collections, collectionId) : [];
    const chosenBooks = collectionBooks(chosen, live);
    const known = new Set(live.map((b) => b.id));

    const col = (name: ColName, label: string, body: React.ReactNode, extra?: React.ReactNode) => {
        const isFolded = !!folded[name];
        return (
            <section className={`books-col books-col-${name}${isFolded ? ' collapsed' : ''}`} data-col={name} aria-label={label}>
                <button className="books-col-head books-col-toggle" type="button" aria-expanded={!isFolded} title={isFolded ? 'Open this column' : 'Fold this column to a strip'} onClick={() => toggleFold(name)}>
                    <span>{label}</span>
                    {FOLD_ICON}
                </button>
                {extra}
                {body}
            </section>
        );
    };

    return (
        <div id="booksFlyout" className={`library-flyout books-flyout${open ? '' : ' hidden'}`} aria-label="Books" style={docked ? undefined : style}>
            <div className="library-flyout-head board-flyout-head">
                <span className="board-flyout-title">Books</span>
                <span className="browse-flyout-hint">Files on disk, your recent reads, this week's most-read, your pinned books and your collections, side by side — click a cover to switch.</span>
                <label className="books-keep-open" title="Picking a book here reopens this flyout with the new book, so you can keep switching. Untick to have the pick close it.">
                    <input
                        type="checkbox"
                        id="booksKeepOpen"
                        checked={keepOpen}
                        onChange={(e) => {
                            setKeepOpen(e.target.checked);
                            store.set(BOOKS_KEEP_OPEN_KEY, e.target.checked ? '1' : '0');
                        }}
                    />{' '}
                    Keep open
                </label>
                <span className="shelf-view-opts" role="group" aria-label="Books view">
                    <button
                        id="booksDockBtn"
                        className={`shelf-opt-btn${docked ? ' active' : ''}`}
                        type="button"
                        aria-pressed={docked}
                        title={docked ? 'Docked — the reader narrows to make room. Click to float the flyout over the page.' : 'Floating over the page. Click to dock it so the reader narrows instead.'}
                        onClick={() => {
                            setDocked(!docked);
                            store.set(BOOKS_DOCK_KEY, docked ? '0' : '1');
                        }}
                    >
                        {docked ? 'Dock' : 'Float'}
                    </button>
                    <PrefButton id="booksGlassBtn" pref={BooksGlass} title={GLASS_TITLE}>
                        Glass
                    </PrefButton>
                </span>
                <FlyoutAllLink to="/browse" title="Open the full Files page" />
            </div>
            <div className="books-flyout-body">
                <section className="books-col books-col-files" aria-label="Files">
                    <div className="books-col-head">
                        <span>Files</span>
                        {/* The framed page re-reads its folder and says when it is done */}
                        <button
                            id="booksFilesReload"
                            className={`books-col-reload${reloading ? ' busy' : ''}`}
                            type="button"
                            title="Reload the file list — re-reads this folder from disk"
                            aria-label="Reload the file list"
                            onClick={() => {
                                setReloading(true);
                                frameRef.current?.contentWindow?.postMessage({ type: 'browse-reload' }, location.origin);
                                setTimeout(() => setReloading(false), 8000); // frame never answered
                            }}
                        >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="23 4 23 10 17 10" />
                                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                            </svg>
                        </button>
                    </div>
                    <iframe id="booksFlyoutFrame" ref={frameRef} className="browse-flyout-frame" title="Browse files" src={src || undefined} onLoad={() => syncFrameGlass(frameRef.current, BooksGlass.get())} />
                </section>

                {col(
                    'recent',
                    'Recent',
                    <BooksColumn id="booksRecentList" name="recent" open={open} filled={filled}>
                        {!books && <div className="library-flyout-empty">Loading…</div>}
                        {books && !recent.length && <div className="library-flyout-empty">Nothing opened yet</div>}
                        {recent.map((b) => (
                            <BookTile key={b.id} b={b} currentBookId={currentBookId} />
                        ))}
                    </BooksColumn>,
                )}

                {col(
                    'top',
                    'This week',
                    <BooksColumn id="booksTopList" name="top" open={open} filled={filled && topRows !== null}>
                        {topRows === null && <div className="library-flyout-empty">Loading…</div>}
                        {topRows === 'failed' && <div className="library-flyout-empty">Could not load this week's reading</div>}
                        {Array.isArray(topRows) && !topRows.length && <div className="library-flyout-empty">Nothing opened or played this week</div>}
                        {Array.isArray(topRows) && topRows.map(({ book, meta }) => <BookTile key={book.id} b={book} currentBookId={currentBookId} meta={meta} />)}
                    </BooksColumn>,
                )}

                {col(
                    'pinned',
                    'Pinned',
                    <BooksColumn id="booksPinnedList" name="pinned" open={open} filled={filled}>
                        {!books && <div className="library-flyout-empty">Loading…</div>}
                        {books && !pinned.length && <div className="library-flyout-empty">No pinned books — pin one on the shelf or the library page</div>}
                        {pinned.map((b) => (
                            <BookTile key={b.id} b={b} currentBookId={currentBookId} meta={b.boardAt ? 'on the shelf' : 'library pin'} />
                        ))}
                    </BooksColumn>,
                )}

                {col(
                    'collections',
                    'Collections',
                    <BooksColumn id="booksCollectionList" name="collections" open={open} filled={filled && !!collections}>
                        {collections && rows.length > 0 && !chosen && <div className="library-flyout-empty">Pick a collection to see its books</div>}
                        {chosen && !chosenBooks.length && <div className="library-flyout-empty">Nothing in this collection yet</div>}
                        {chosenBooks.map((b) => (
                            <BookTile key={b.id} b={b} currentBookId={currentBookId} href={collectionBookHref(b, collectionId)} />
                        ))}
                    </BooksColumn>,
                    // The collections as rows, the chosen one's books as tiles
                    // under them. The choice is the Collections flyout's.
                    <div id="booksCollectionRows" className="books-coll-rows" role="listbox" aria-label="Your collections">
                        {!collections && !loadFailed && <div className="library-flyout-empty">Loading…</div>}
                        {!collections && loadFailed && <div className="library-flyout-empty">Could not load your collections</div>}
                        {collections && !rows.length && (
                            <div className="library-flyout-empty">
                                No collections yet — make one on the <a href="/library">library page</a>.
                            </div>
                        )}
                        {rows.map((c) => (
                            <CollectionRow
                                key={c.id}
                                c={c}
                                active={c.id === collectionId}
                                currentBookId={currentBookId}
                                known={known}
                                onSelect={(id) => {
                                    // Another collection's books start at the top
                                    const state = store.getJSON<Partial<Record<ColName, number>>>(BOOKS_SCROLL_KEY, {});
                                    state.collections = 0;
                                    store.setJSON(BOOKS_SCROLL_KEY, state);
                                    select(id);
                                }}
                            />
                        ))}
                    </div>,
                )}
            </div>
        </div>
    );
}
