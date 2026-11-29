// The list arithmetic behind the reader's rail flyouts — which books stand in
// which section, in what order, and what a search keeps. Pure functions over
// the library list so the components stay thin and this part is testable.
// Port of the sorting/partitioning inside renderBoardFlyout, renderBottomShelf,
// renderCollectionBooks, renderBooksColumns, renderChaptersFlyout and
// renderToreadFlyout in public/js/reader.js.

import type { ActivityBook, BookSummary, Collection, RecentChapterEntry, RecentChaptersBook, ToreadItem } from './types';

/** How many recent reads / recent imports the shelf shows per section. */
export const SHELF_RECENT_COUNT = 10;
/** How many tiles the Books flyout's Recent and This week columns hold. */
export const BOOKS_COLUMN_COUNT = 40;

const ts = (iso?: string | null): number => {
    if (!iso) return 0;
    const n = +new Date(iso);
    return Number.isFinite(n) ? n : 0;
};

/** Newest value of `key` first. */
export const byNewest =
    <T>(key: keyof T) =>
    (x: T, y: T) =>
        ts(y[key] as string | null | undefined) - ts(x[key] as string | null | undefined);
/** Oldest value of `key` first. */
export const byOldest =
    <T>(key: keyof T) =>
    (x: T, y: T) =>
        ts(x[key] as string | null | undefined) - ts(y[key] as string | null | undefined);

/** Most recently opened first; a never-opened book falls back to when it was added. */
export function byLastOpenedOrAdded(x: BookSummary, y: BookSummary): number {
    return ts(y.lastOpened || y.dateAdded) - ts(x.lastOpened || x.dateAdded);
}

const has = (v: string | null | undefined, q: string) => (v || '').toLowerCase().includes(q);

/** Case-insensitive query on title or author (the library flyout, the Files column). */
export function bookMatches(b: Pick<BookSummary, 'title' | 'author'>, query: string): boolean {
    const q = query.trim().toLowerCase();
    return !q || has(b.title, q) || has(b.author, q);
}

/** The library flyout: title/author matches, most recently opened first. */
export function libraryFlyoutList(books: BookSummary[], query: string): BookSummary[] {
    return books.filter((b) => bookMatches(b, query)).sort(byLastOpenedOrAdded);
}

// ---- Shelf ---------------------------------------------------------------

/** Shelf search: title, author or the "why am I reading this" note. */
export function shelfMatches(b: Pick<BookSummary, 'title' | 'author' | 'boardNote'>, query: string): boolean {
    const q = query.trim().toLowerCase();
    return !q || [b.title, b.author, b.boardNote].some((v) => has(v, q));
}

export interface ShelfSection {
    /** Also the `data-section` key the scroll memory is stored under. */
    title: string;
    /** Shown when the section is empty. */
    hint: string;
    books: BookSummary[];
    /** Rows are not pinned yet: their control pins, and a note pins too. */
    recent: boolean;
}

/**
 * The shelf's sections in order: library pins (optional, only when any),
 * Pinned, Recent reads, Recently added — and, while searching, a Library
 * section of other catalogue matches. A search narrows every section and
 * drops the ones left empty; `noMatches` says nothing matched anywhere.
 */
export function partitionShelf(
    all: BookSummary[],
    { libraryPins: showLibraryPins = false, query = '' }: { libraryPins?: boolean; query?: string } = {},
): { sections: ShelfSection[]; noMatches: boolean } {
    const pinned = all.filter((b) => b.boardAt).sort(byNewest<BookSummary>('boardAt'));
    const recent = all
        .filter((b) => !b.boardAt && b.lastOpened)
        .sort(byNewest<BookSummary>('lastOpened'))
        .slice(0, SHELF_RECENT_COUNT);
    // Books standing in the sections below are left out of the ones above —
    // two note boxes for one book would fight over the same note.
    const shownAbove = new Set([...pinned, ...recent].map((b) => b.id));
    const recentlyAdded = all
        .filter((b) => b.dateAdded && !shownAbove.has(b.id))
        .sort(byNewest<BookSummary>('dateAdded'))
        .slice(0, SHELF_RECENT_COUNT);
    recentlyAdded.forEach((b) => shownAbove.add(b.id));
    // Oldest pin first, so the most recently pinned book stands last in the
    // row — the newest pin is where the eye lands at the end.
    const libraryPins = showLibraryPins
        ? all.filter((b) => b.pinnedAt && !shownAbove.has(b.id)).sort(byOldest<BookSummary>('pinnedAt'))
        : [];

    const q = query.trim();
    const matches = (b: BookSummary) => shelfMatches(b, q);
    const sections: ShelfSection[] = [];
    const section = (title: string, hint: string, books: BookSummary[], recentRows: boolean, always: boolean) => {
        if (q) {
            books = books.filter(matches);
            if (!books.length) return;
        } else if (!always && !books.length) return;
        sections.push({ title, hint, books, recent: recentRows });
    };
    section('Pinned in library', '', libraryPins, true, false);
    section('Pinned', "Nothing pinned yet. Pin a recent read below, or write a note on one saying why you're reading it.", pinned, false, true);
    section('Recent reads', 'No recent reads yet.', recent, true, true);
    section('Recently added', 'Nothing new in the library.', recentlyAdded, true, true);

    let noMatches = false;
    if (q) {
        const inShelf = new Set([...libraryPins, ...pinned, ...recent, ...recentlyAdded].filter(matches).map((b) => b.id));
        const found = all.filter((b) => !inShelf.has(b.id) && matches(b)).sort(byLastOpenedOrAdded);
        if (found.length) sections.push({ title: 'Library', hint: '', books: found, recent: true });
        noMatches = !inShelf.size && !found.length;
    }
    return { sections, noMatches };
}

// ---- Bottom shelf ----------------------------------------------------------

/** The books on the bottom shelf, oldest pin first — a new pin lands at the right end. */
export function bottomShelfBooks(books: BookSummary[]): BookSummary[] {
    return books.filter((b) => b.bottomShelfAt).sort(byOldest<BookSummary>('bottomShelfAt'));
}

// ---- Collections -------------------------------------------------------------

/** The collections listed: hidden ones only while chosen; filtered by name. */
export function visibleCollections(list: Collection[], chosenId: number | null, query = ''): Collection[] {
    const q = query.trim().toLowerCase();
    return list.filter((c) => (!c.hidden || c.id === chosenId) && (!q || has(c.name, q)));
}

/** A collection's books as library records, most recently opened first. */
export function collectionBooks(c: Collection | null | undefined, books: BookSummary[]): BookSummary[] {
    if (!c) return [];
    const byId = new Map(books.map((b) => [b.id, b]));
    return (c.bookIds || [])
        .map((id) => byId.get(id))
        .filter((b): b is BookSummary => !!b)
        .sort(byNewest<BookSummary>('lastOpened'));
}

/** A reader link that keeps the collection context. */
export function collectionBookHref(b: Pick<BookSummary, 'id' | 'slug'>, collectionId: number | null): string {
    return `/reader/${encodeURIComponent(b.slug || b.id)}` + (collectionId ? `?collection=${collectionId}` : '');
}

// ---- Books flyout ------------------------------------------------------------

/** Ten minutes of listening weighs the same as one open. */
export function thisWeekScore(a: Pick<ActivityBook, 'opens' | 'seconds'>): number {
    return (a.opens || 0) + (a.seconds || 0) / 600;
}

/**
 * This week's most-read: activity rows for books still in the library,
 * best score first, capped. Returns the books with their stats alongside.
 */
export function rankThisWeek(rows: ActivityBook[], live: BookSummary[], limit = BOOKS_COLUMN_COUNT): { book: BookSummary; stats: ActivityBook }[] {
    const byId = new Map(live.map((b) => [b.id, b]));
    return rows
        .filter((a) => byId.has(a.bookId))
        .sort((x, y) => thisWeekScore(y) - thisWeekScore(x))
        .slice(0, limit)
        .map((a) => ({ book: byId.get(a.bookId) as BookSummary, stats: a }));
}

/**
 * The since-parameters for the last seven days. Opens are stamped in UTC ISO;
 * listening is bucketed by local hour, so both boundaries go over.
 */
export function weekSince(now: Date = new Date()): { since: string; sinceHour: string } {
    const d = new Date(now);
    d.setDate(d.getDate() - 7);
    const p2 = (n: number) => String(n).padStart(2, '0');
    return {
        since: d.toISOString(),
        sinceHour: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}`,
    };
}

/** '1h 5m' / '12m' / '40s' / '' for a listening total. */
export function booksHuman(seconds: number | undefined): string {
    const s = Math.round(seconds || 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m`;
    return s ? `${s}s` : '';
}

/** The This week tile byline: '3 opens · 1h 5m'. */
export function thisWeekMeta(a: Pick<ActivityBook, 'opens' | 'seconds'>): string {
    return [a.opens ? `${a.opens} open${a.opens === 1 ? '' : 's'}` : null, booksHuman(a.seconds) || null].filter(Boolean).join(' · ');
}

/** The Recent column: most recently opened first, capped. */
export function booksRecent(live: BookSummary[], limit = BOOKS_COLUMN_COUNT): BookSummary[] {
    return live.filter((b) => b.lastOpened).sort(byNewest<BookSummary>('lastOpened')).slice(0, limit);
}

/** The Pinned column: the shelf's pins (newest first), then the library page's pins not already among them. */
export function booksPinned(live: BookSummary[]): BookSummary[] {
    const shelfPins = live.filter((b) => b.boardAt).sort(byNewest<BookSummary>('boardAt'));
    const libraryPins = live.filter((b) => b.pinnedAt && !b.boardAt).sort(byNewest<BookSummary>('pinnedAt'));
    return [...shelfPins, ...libraryPins];
}

// ---- Chapters flyout -----------------------------------------------------------

export interface ChaptersGroup {
    book: RecentChaptersBook;
    chapters: RecentChapterEntry[];
}

/**
 * A query on a book's title or author keeps all its chapters; otherwise only
 * the chapters whose title matches. Books left with no chapters are dropped.
 */
export function chaptersFilter(books: RecentChaptersBook[], query: string): ChaptersGroup[] {
    const q = query.trim().toLowerCase();
    const out: ChaptersGroup[] = [];
    for (const b of books) {
        const all = b.chapters || b.entries || [];
        const bookHit = !q || has(b.title, q) || has(b.author, q);
        const chapters = bookHit ? all : all.filter((c) => has(c.title, q));
        if (chapters.length) out.push({ book: b, chapters });
    }
    return out;
}

// ---- To-read flyout ------------------------------------------------------------

/** Title, book title or author matches; this book's chapters first, each group newest first. */
export function toreadFilter(items: ToreadItem[], query: string, bookId: string): ToreadItem[] {
    const q = query.trim().toLowerCase();
    return items
        .filter((i) => !q || [i.title, i.bookTitle, i.bookAuthor].some((v) => has(v, q)))
        .sort((a, b) => Number(b.bookId === bookId) - Number(a.bookId === bookId));
}
