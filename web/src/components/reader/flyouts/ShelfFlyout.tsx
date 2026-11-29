import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { relTime } from '../../../lib/api';
import { isLocalhost } from '../../../lib/config';
import { partitionShelf, type ShelfSection } from '../../../lib/flyoutLists';
import { Icon, getTypeIcon } from '../../../lib/icons';
import { ShelfColumns, ShelfGlass, ShelfLibraryPins, ShelfShort, ShelfStrips, usePref } from '../../../lib/prefs';
import { store } from '../../../lib/storage';
import { displayTitle, shortTitle } from '../../../lib/titles';
import type { BookSummary } from '../../../lib/types';
import CoverImg from '../../common/CoverImg';
import { FlyoutAllLink, tileProgress } from './BookTile';
import PrefButton, { GLASS_TITLE } from './PrefButton';

/**
 * Where each list was scrolled to, kept across re-renders (a pin, a cleared
 * search), reopenings and reloads. The whole list scrolls in the plain view,
 * each section's strip sideways in Rows and each section's column down in
 * Columns — so a section keeps both axes, and whichever axis the current
 * view scrolls on gets applied.
 */
const SHELF_SCROLL_KEY = 'shelf-flyout-scroll-v1';
interface ShelfScroll {
    list?: number;
    sections?: Record<string, { x: number; y: number }>;
}
const readShelfScroll = (): ShelfScroll => store.getJSON<ShelfScroll>(SHELF_SCROLL_KEY, {}) || {};

function saveShelfScroll(list: HTMLElement) {
    // Only an axis that can scroll right now is recorded: switching Rows ↔
    // Columns zeroes the other axis, and that zero must not overwrite where
    // the strip (or column) was left.
    const state = readShelfScroll();
    state.sections = state.sections || {};
    if (list.scrollHeight > list.clientHeight + 1) state.list = list.scrollTop;
    list.querySelectorAll<HTMLElement>('.shelf-section-grid[data-section]').forEach((g) => {
        const key = g.dataset.section || '';
        const prev = state.sections![key] || { x: 0, y: 0 };
        if (g.scrollWidth > g.clientWidth + 1) prev.x = g.scrollLeft;
        if (g.scrollHeight > g.clientHeight + 1) prev.y = g.scrollTop;
        state.sections![key] = prev;
    });
    store.setJSON(SHELF_SCROLL_KEY, state);
}

function restoreShelfScroll(list: HTMLElement) {
    const state = readShelfScroll();
    list.scrollTop = state.list || 0;
    list.querySelectorAll<HTMLElement>('.shelf-section-grid[data-section]').forEach((g) => {
        const s = state.sections?.[g.dataset.section || ''];
        if (!s) return;
        g.scrollLeft = s.x || 0;
        g.scrollTop = s.y || 0;
    });
}

/**
 * The shelf: pinned books with a "why am I reading this" note, the recent
 * reads, the recent imports, optionally the library page's pins — and, while
 * searching, matches from the rest of the library. Port of the board flyout
 * in reader.js (renderBoardFlyout and friends).
 */
export default function ShelfFlyout({
    books,
    loading,
    currentBookId,
    style,
    onBoard,
    onBoardNote,
    onOpenCompanion,
}: {
    books: BookSummary[] | null;
    loading: boolean;
    currentBookId: string;
    style: React.CSSProperties;
    onBoard: (b: BookSummary, on: boolean) => Promise<void> | void;
    onBoardNote: (b: BookSummary, note: string) => Promise<void> | void;
    onOpenCompanion: (b: BookSummary) => void;
}) {
    const [query, setQuery] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const navigate = useNavigate();
    const libraryPins = usePref(ShelfLibraryPins);
    const strips = usePref(ShelfStrips);
    const columns = usePref(ShelfColumns);

    const q = query.trim();
    const { sections, noMatches } = useMemo(() => partitionShelf(books || [], { libraryPins, query: q }), [books, libraryPins, q]);
    const current = (books || []).find((b) => b.id === currentBookId);

    // Ready to type on desktop; no keyboard pop-up on touch screens
    useEffect(() => {
        if (matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
    }, []);

    // Ctrl/Cmd+O while open: back to the search box, text selected
    // (ReaderPage opens the shelf when it is closed).
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
            if (e.key !== 'o' && e.key !== 'O') return;
            e.preventDefault();
            inputRef.current?.focus();
            inputRef.current?.select();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    // A search starts at the top; the unfiltered shelf comes back where each
    // list was left — also after a change of arrangement (Rows ↔ Columns),
    // which resets the browser's scroll offsets.
    useLayoutEffect(() => {
        const list = listRef.current;
        if (!list) return;
        if (q) list.scrollTop = 0;
        else restoreShelfScroll(list);
    }, [sections, q, strips, columns]);

    // Remember where the lists are, debounced; grid scrolls don't bubble, so
    // they are caught in the capture phase on the list.
    useEffect(() => {
        const list = listRef.current;
        if (!list) return;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const onScroll = () => {
            if (timer) return;
            timer = setTimeout(() => {
                timer = null;
                if (!inputRef.current?.value.trim()) saveShelfScroll(list);
            }, 150);
        };
        list.addEventListener('scroll', onScroll, { passive: true, capture: true });
        return () => {
            list.removeEventListener('scroll', onScroll, { capture: true });
            if (timer) clearTimeout(timer);
        };
    }, []);

    const onFilterKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
        // Esc clears a query first; a second Esc (empty box) closes the shelf.
        if (e.key === 'Escape' && query) {
            e.stopPropagation();
            setQuery('');
            return;
        }
        // Enter opens the first match
        if (e.key === 'Enter') {
            const first = listRef.current?.querySelector<HTMLAnchorElement>('.board-item-main');
            if (first) {
                e.preventDefault();
                navigate(first.getAttribute('href') || '/');
            }
        }
    };

    return (
        <div id="boardFlyout" className="library-flyout board-flyout" aria-label="Shelf" style={style}>
            <div className="library-flyout-head board-flyout-head">
                <span className="board-flyout-title">Shelf</span>
                <input
                    ref={inputRef}
                    type="search"
                    id="boardFlyoutFilter"
                    className="search-input board-flyout-filter"
                    placeholder="Search shelf & library… (Ctrl+O)"
                    aria-label="Search the shelf and the library"
                    autoComplete="off"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={onFilterKey}
                />
                <span className="shelf-view-opts" role="group" aria-label="Shelf view">
                    <PrefButton id="shelfShortBtn" pref={ShelfShort} title="Short shelf — 60% height at the bottom, so the page shows above">
                        60%
                    </PrefButton>
                    <PrefButton id="shelfGlassBtn" pref={ShelfGlass} title={GLASS_TITLE}>
                        Glass
                    </PrefButton>
                    {/* Rows and Columns exclude each other (prefs.ts turns the other off) */}
                    <PrefButton id="shelfStripsBtn" pref={ShelfStrips} title="Rows — each section as a sideways strip of books instead of a list">
                        Rows
                    </PrefButton>
                    <PrefButton id="shelfColumnsBtn" pref={ShelfColumns} title="Columns — the sections side by side, each its own scrolling column">
                        Columns
                    </PrefButton>
                </span>
                {/* If the book being read isn't in the library list there's nothing to toggle */}
                {current && (
                    <button
                        id="boardAddThisBtn"
                        className={`board-add-this${current.boardAt ? ' on' : ''}`}
                        type="button"
                        title="Pin the book you're reading to the shelf"
                        onClick={() => void onBoard(current, !current.boardAt)}
                    >
                        {current.boardAt ? (
                            <>
                                <Icon name="check" size={14} /> Pinned
                            </>
                        ) : (
                            '+ Pin this book'
                        )}
                    </button>
                )}
                <FlyoutAllLink to="/library" title="Open the full library page" />
            </div>
            <p className="board-flyout-sub">Pinned books and your recent reads. Write why you're reading a book — a note on a recent read pins it.</p>
            <div id="boardFlyoutList" className="library-flyout-list" ref={listRef}>
                {loading && !books && <div className="library-flyout-empty">Loading…</div>}
                {!loading && !books && <div className="library-flyout-empty">Could not load the library</div>}
                {books && noMatches && <div className="library-flyout-empty shelf-section-empty">No books match.</div>}
                {books &&
                    sections.map((s) => (
                        <ShelfSectionView key={s.title} section={s} currentBookId={currentBookId} onBoard={onBoard} onBoardNote={onBoardNote} onOpenCompanion={onOpenCompanion} />
                    ))}
            </div>
        </div>
    );
}

function ShelfSectionView({
    section,
    currentBookId,
    onBoard,
    onBoardNote,
    onOpenCompanion,
}: {
    section: ShelfSection;
    currentBookId: string;
    onBoard: (b: BookSummary, on: boolean) => Promise<void> | void;
    onBoardNote: (b: BookSummary, note: string) => Promise<void> | void;
    onOpenCompanion: (b: BookSummary) => void;
}) {
    return (
        <section className="shelf-section">
            <h3 className="shelf-section-title">
                {section.title}
                <span className="shelf-section-count">{section.books.length}</span>
            </h3>
            {section.books.length === 0 ? (
                <div className="library-flyout-empty shelf-section-empty">{section.hint}</div>
            ) : (
                <div className="shelf-section-grid" data-section={section.title}>
                    {section.books.map((b) => (
                        <BoardItem key={b.id} b={b} recent={section.recent} current={b.id === currentBookId} onBoard={onBoard} onBoardNote={onBoardNote} onOpenCompanion={onOpenCompanion} />
                    ))}
                </div>
            )}
        </section>
    );
}

/**
 * A shelf row: cover thumb + title, an editable "why am I reading this" note,
 * and a pin / unpin control. Richer than a library tile because the note is
 * the point. `recent` rows are not pinned yet: their control pins, and
 * writing a note pins the book too (a reason is what makes it a pin).
 */
export function BoardItem({
    b,
    recent,
    current,
    onBoard,
    onBoardNote,
    onOpenCompanion,
}: {
    b: BookSummary;
    recent: boolean;
    current: boolean;
    onBoard: (b: BookSummary, on: boolean) => Promise<void> | void;
    onBoardNote: (b: BookSummary, note: string) => Promise<void> | void;
    onOpenCompanion: (b: BookSummary) => void;
}) {
    const [note, setNote] = useState(b.boardNote || '');
    useEffect(() => setNote(b.boardNote || ''), [b.boardNote]);
    const pct = tileProgress(b);
    const opened = relTime(b.lastOpened);
    const added = relTime(b.dateAdded);

    // Save on blur (and on Ctrl/Cmd+Enter) if the text actually changed
    const commit = async () => {
        const val = note.trim();
        if (val === (b.boardNote || '')) return;
        await onBoardNote(b, val);
        // A reason on a recent read promotes it to a pinned book
        if (recent && val && !b.boardAt) await onBoard(b, true);
    };

    return (
        <div className={`board-item${current ? ' current' : ''}${recent ? ' recent' : ''}`}>
            <Link className="board-item-main" to={`/reader/${encodeURIComponent(b.slug || b.id)}`} title={`${displayTitle(b.title)}${b.author ? ' — ' + b.author : ''}`}>
                <div className="board-item-cover">{b.coverUrl ? <CoverImg book={b} sizes="60px" /> : getTypeIcon(b.type)}</div>
                <div className="board-item-info">
                    <span className="board-item-title" title={displayTitle(b.title || '')}>
                        {shortTitle(b.title || b.id)}
                    </span>
                    <span className="board-item-author">{b.author || ''}</span>
                </div>
            </Link>
            {/* Meta line under the link: progress + how long ago, with the
                companion control beside it — outside the <a>, a real sibling. */}
            <div className="board-item-meta">
                <span className="board-item-when">{[pct !== null ? pct + '%' : null, opened || (added ? 'added ' + added : null)].filter(Boolean).join(' · ')}</span>
                {isLocalhost() && (
                    <button
                        type="button"
                        className={`board-item-companion${b.hasCompanion ? ' has-script' : ''}`}
                        title={b.hasCompanion ? 'Companion script — edit or run' : 'Add a companion script (e.g. open a notebook when you start this book)'}
                        aria-label={b.hasCompanion ? 'Companion script — edit or run' : 'Add a companion script'}
                        onClick={(e) => {
                            e.preventDefault();
                            onOpenCompanion(b);
                        }}
                    >
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <polygon points="6 4 20 12 6 20 6 4" />
                        </svg>
                    </button>
                )}
            </div>
            <textarea
                className="board-note"
                rows={2}
                placeholder={recent ? 'Why are you reading this? A note pins it to the shelf…' : 'Why this book? A note to yourself…'}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onBlur={() => void commit()}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        e.currentTarget.blur();
                    }
                }}
            />
            {recent ? (
                <button type="button" className="board-item-pin" title="Pin to the shelf" onClick={() => void onBoard(b, true)}>
                    <Icon name="pin" size={13} />
                    <span>Pin</span>
                </button>
            ) : (
                <button type="button" className="board-item-remove" title="Unpin — drops back into recent reads" onClick={() => void onBoard(b, false)}>
                    ×
                </button>
            )}
        </div>
    );
}
