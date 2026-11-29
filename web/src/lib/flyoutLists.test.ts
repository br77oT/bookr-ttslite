import { describe, expect, it } from 'vitest';
import {
    SHELF_RECENT_COUNT,
    bookMatches,
    booksHuman,
    booksPinned,
    bottomShelfBooks,
    chaptersFilter,
    collectionBookHref,
    collectionBooks,
    libraryFlyoutList,
    partitionShelf,
    rankThisWeek,
    shelfMatches,
    thisWeekMeta,
    thisWeekScore,
    toreadFilter,
    visibleCollections,
    weekSince,
} from './flyoutLists';
import type { BookSummary, Collection, RecentChaptersBook, ToreadItem } from './types';

const book = (id: string, extra: Partial<BookSummary> = {}): BookSummary => ({ id, title: id, type: 'epub', ...extra });
const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString();

describe('this-week score', () => {
    it('counts ten minutes of listening as one open', () => {
        expect(thisWeekScore({ opens: 1, seconds: 600 })).toBe(2);
        expect(thisWeekScore({ opens: 0, seconds: 300 })).toBe(0.5);
        expect(thisWeekScore({ opens: 3, seconds: 0 })).toBe(3);
    });

    it('ranks books still in the library by score and caps the list', () => {
        const live = [book('a'), book('b'), book('c')];
        const rows = [
            { bookId: 'a', opens: 1, seconds: 0 },
            { bookId: 'b', opens: 0, seconds: 1200 },
            { bookId: 'gone', opens: 99, seconds: 0 },
            { bookId: 'c', opens: 1, seconds: 300 },
        ];
        expect(rankThisWeek(rows, live).map((r) => r.book.id)).toEqual(['b', 'c', 'a']);
        expect(rankThisWeek(rows, live, 1).map((r) => r.book.id)).toEqual(['b']);
    });

    it('formats the byline', () => {
        expect(thisWeekMeta({ opens: 1, seconds: 3661 })).toBe('1 open · 1h 1m');
        expect(thisWeekMeta({ opens: 2, seconds: 0 })).toBe('2 opens');
        expect(thisWeekMeta({ opens: 0, seconds: 45 })).toBe('45s');
        expect(booksHuman(0)).toBe('');
        expect(booksHuman(120)).toBe('2m');
    });

    it('since-parameters go back seven days, in UTC ISO and local hour', () => {
        const now = new Date(2026, 5, 10, 14, 30);
        const { since, sinceHour } = weekSince(now);
        expect(sinceHour).toBe('2026-06-03T14');
        expect(new Date(since).getTime()).toBe(new Date(2026, 5, 3, 14, 30).getTime());
    });
});

describe('shelf partitioning', () => {
    const all = [
        book('p1', { boardAt: day(5), lastOpened: day(9), boardNote: 'why not' }),
        book('p2', { boardAt: day(7) }),
        book('r1', { lastOpened: day(8), dateAdded: day(1) }),
        book('r2', { lastOpened: day(6), dateAdded: day(2), author: 'Zed' }),
        book('n1', { dateAdded: day(10) }),
        // No import date: a dated one would stand in Recently added instead
        book('lp', { pinnedAt: day(3) }),
    ];

    it('orders the sections: library pins, Pinned (newest pin first), Recent reads, Recently added', () => {
        const { sections, noMatches } = partitionShelf(all, { libraryPins: true });
        expect(noMatches).toBe(false);
        expect(sections.map((s) => s.title)).toEqual(['Pinned in library', 'Pinned', 'Recent reads', 'Recently added']);
        expect(sections[0].books.map((b) => b.id)).toEqual(['lp']);
        expect(sections[1].books.map((b) => b.id)).toEqual(['p2', 'p1']);
        expect(sections[1].recent).toBe(false);
        expect(sections[2].books.map((b) => b.id)).toEqual(['r1', 'r2']);
        expect(sections[2].recent).toBe(true);
        // Already standing above: r1/r2/p* stay out of Recently added
        expect(sections[3].books.map((b) => b.id)).toEqual(['n1']);
    });

    it('leaves library pins out when the option is off, and when the book stands elsewhere', () => {
        const { sections } = partitionShelf(all);
        expect(sections.map((s) => s.title)).toEqual(['Pinned', 'Recent reads', 'Recently added']);
        const pinnedRecent = [book('x', { pinnedAt: day(1), lastOpened: day(2) })];
        expect(partitionShelf(pinnedRecent, { libraryPins: true }).sections[0].title).toBe('Pinned');
    });

    it('caps recent reads and recent imports', () => {
        const many = Array.from({ length: 25 }, (_, i) => book('b' + i, { lastOpened: day(i + 1), dateAdded: day(i + 1) }));
        const { sections } = partitionShelf(many);
        expect(sections[1].books).toHaveLength(SHELF_RECENT_COUNT);
        expect(sections[1].books[0].id).toBe('b24');
        expect(sections[2].books).toHaveLength(SHELF_RECENT_COUNT);
        expect(sections[2].books[0].id).toBe('b14');
    });

    it('a search narrows every section, drops empty ones and adds library matches', () => {
        // Never opened and no import date: neither stands in a shelf section
        const wide = [...all, book('lib1', { title: 'Zebra stripes', dateAdded: day(3), lastOpened: day(2) }), book('far', { title: 'Zenith' })];
        // 'ze' hits r2 (author Zed) in Recent reads; lib1 is only a recent read
        // (hits), far is nowhere on the shelf so it goes under Library
        const { sections, noMatches } = partitionShelf(wide, { query: 'ze' });
        expect(noMatches).toBe(false);
        expect(sections.map((s) => s.title)).toEqual(['Recent reads', 'Library']);
        expect(sections[0].books.map((b) => b.id)).toEqual(['r2', 'lib1']);
        expect(sections[1].books.map((b) => b.id)).toEqual(['far']);
        expect(partitionShelf(all, { query: 'nothing here' })).toEqual({ sections: [], noMatches: true });
    });

    it('matches on the note too', () => {
        expect(shelfMatches(all[0], 'WHY')).toBe(true);
        expect(shelfMatches(all[1], 'why')).toBe(false);
        expect(shelfMatches(all[1], '  ')).toBe(true);
    });
});

describe('filter matching', () => {
    it('library tiles match title or author, most recently opened first', () => {
        const books = [book('a', { title: 'Alpha', dateAdded: day(1) }), book('b', { title: 'Beta', author: 'Al', lastOpened: day(5) }), book('c', { title: 'Gamma' })];
        expect(libraryFlyoutList(books, 'al').map((b) => b.id)).toEqual(['b', 'a']);
        expect(bookMatches(books[2], '')).toBe(true);
        expect(bookMatches(books[2], 'al')).toBe(false);
    });

    it('chapters keep a whole book on a title/author hit, else only matching chapters', () => {
        const books: RecentChaptersBook[] = [
            { id: 'x', title: 'Dune', type: 'epub', chapters: [{ title: 'Arrakis' }, { title: 'Caladan' }] },
            { id: 'y', title: 'Emma', author: 'Austen', type: 'epub', chapters: [{ title: 'Highbury' }] },
        ];
        expect(chaptersFilter(books, '').map((g) => g.chapters.length)).toEqual([2, 1]);
        expect(chaptersFilter(books, 'cala').map((g) => [g.book.id, g.chapters.length])).toEqual([['x', 1]]);
        expect(chaptersFilter(books, 'austen').map((g) => [g.book.id, g.chapters.length])).toEqual([['y', 1]]);
        expect(chaptersFilter(books, 'zzz')).toEqual([]);
    });

    it('to-read rows match title, book or author and put this book first, keeping order', () => {
        const items: ToreadItem[] = [
            { id: '1', bookId: 'other', href: 'a', title: 'One', chapterIndex: 0, addedAt: day(3), bookTitle: 'Dune' },
            { id: '2', bookId: 'me', href: 'b', title: 'Two', chapterIndex: 1, addedAt: day(2), bookAuthor: 'Herbert' },
            { id: '3', bookId: 'other', href: 'c', title: 'Three', chapterIndex: 2, addedAt: day(1) },
            { id: '4', bookId: 'me', href: 'd', title: 'Four', chapterIndex: 3, addedAt: day(0) },
        ];
        expect(toreadFilter(items, '', 'me').map((i) => i.id)).toEqual(['2', '4', '1', '3']);
        expect(toreadFilter(items, 'herb', 'me').map((i) => i.id)).toEqual(['2']);
        expect(toreadFilter(items, 'dune', 'me').map((i) => i.id)).toEqual(['1']);
    });

    it('collections: hidden ones only while chosen, filtered by name', () => {
        const list = [
            { id: 1, name: 'Alpha', bookIds: [] },
            { id: 2, name: 'Beta', hidden: true, bookIds: [] },
        ] as unknown as Collection[];
        expect(visibleCollections(list, null).map((c) => c.id)).toEqual([1]);
        expect(visibleCollections(list, 2).map((c) => c.id)).toEqual([1, 2]);
        expect(visibleCollections(list, 2, 'bet').map((c) => c.id)).toEqual([2]);
    });
});

describe('ordering helpers', () => {
    it('bottom shelf is oldest pin first', () => {
        const books = [book('new', { bottomShelfAt: day(9) }), book('off'), book('old', { bottomShelfAt: day(1) })];
        expect(bottomShelfBooks(books).map((b) => b.id)).toEqual(['old', 'new']);
    });

    it("a collection's books are library records, most recently opened first, unknown ids dropped", () => {
        const c = { id: 7, name: 'c', bookIds: ['a', 'missing', 'b'] } as unknown as Collection;
        const books = [book('a', { lastOpened: day(1) }), book('b', { lastOpened: day(5) })];
        expect(collectionBooks(c, books).map((b) => b.id)).toEqual(['b', 'a']);
        expect(collectionBooks(null, books)).toEqual([]);
        expect(collectionBookHref({ id: 'x y', slug: undefined }, 7)).toBe('/reader/x%20y?collection=7');
        expect(collectionBookHref({ id: 'x', slug: 'x-slug' }, null)).toBe('/reader/x-slug');
    });

    it('the Pinned column is shelf pins then library pins, each newest first', () => {
        const books = [
            book('lp-old', { pinnedAt: day(1) }),
            book('both', { boardAt: day(2), pinnedAt: day(9) }),
            book('sp-new', { boardAt: day(8) }),
            book('lp-new', { pinnedAt: day(5) }),
        ];
        expect(booksPinned(books).map((b) => b.id)).toEqual(['sp-new', 'both', 'lp-new', 'lp-old']);
    });
});
