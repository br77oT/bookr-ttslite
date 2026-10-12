import { describe, expect, it } from 'vitest';
import type { BookSummary, Collection } from './types';
import {
    bookMatches,
    bookPickerRows,
    deleteConfirm,
    drawerMembers,
    dueClass,
    dueLabel,
    effectiveDue,
    emptyMessage,
    exactMatch,
    firstLine,
    itemCount,
    matchesQuery,
    membershipsOf,
    openedLabel,
    pageHref,
    panelMembers,
    parsePageId,
    pickerRows,
    readDropData,
    refKey,
    refLists,
    sortCollections,
    visibleCollections,
} from './collections';

const coll = (o: Partial<Collection> & { id: number; name: string }): Collection => ({
    priority: 0,
    bookIds: [],
    files: [],
    tasks: [],
    ...o,
});

const book = (o: Partial<BookSummary> & { id: string }): BookSummary => ({ title: o.id, type: 'epub', ...o });

const T = '2026-10-09';

describe('due labels', () => {
    it('names the near days and counts the rest', () => {
        expect(dueLabel('2026-10-09', T)).toBe('today');
        expect(dueLabel('2026-10-10', T)).toBe('tomorrow');
        expect(dueLabel('2026-10-08', T)).toBe('yesterday');
        expect(dueLabel('2026-10-06', T)).toBe('3d overdue');
        expect(dueLabel('2026-10-14', T)).toBe('in 5d');
        expect(dueLabel('2026-10-22', T)).toBe('in 13d');
        expect(dueLabel('', T)).toBe('');
        expect(dueLabel(null, T)).toBe('');
    });

    it('falls back to a short date two weeks out', () => {
        const label = dueLabel('2026-11-30', T);
        expect(label).not.toMatch(/^in \d+d$/);
        expect(label).toMatch(/30/);
    });

    it('classes overdue and today, nothing once done', () => {
        expect(dueClass('2026-10-01', false, T)).toBe('overdue');
        expect(dueClass('2026-10-09', false, T)).toBe('due-today');
        expect(dueClass('2026-10-20', false, T)).toBe('');
        expect(dueClass('2026-10-01', true, T)).toBe('');
        expect(dueClass(null, false, T)).toBe('');
    });

    it('reads a last-opened time backwards as "ago"', () => {
        expect(openedLabel('2026-10-04T12:00:00Z', T)).toBe('5d ago');
        expect(openedLabel('2026-10-09T01:00:00Z', T)).toBe('today');
        expect(openedLabel(null, T)).toBe('');
    });
});

describe('sortCollections', () => {
    it('orders by priority, then dated first, then date, then name', () => {
        const list = [
            coll({ id: 1, name: 'zeta', priority: 0 }),
            coll({ id: 2, name: 'Alpha', priority: 0 }),
            coll({ id: 3, name: 'later', priority: 0, dueDate: '2026-12-01' }),
            coll({ id: 4, name: 'soon', priority: 0, dueDate: '2026-10-10' }),
            coll({ id: 5, name: 'urgent', priority: 3 }),
            coll({ id: 6, name: 'mid', priority: 2, dueDate: '2027-01-01' }),
        ];
        expect(sortCollections(list).map((c) => c.id)).toEqual([5, 6, 4, 3, 2, 1]);
    });
});

describe('visibility and queries', () => {
    const all = [coll({ id: 1, name: 'Shown' }), coll({ id: 2, name: 'Secret', hidden: true, description: 'quiet\nsecond line' })];

    it('hides hidden collections unless shown or current', () => {
        expect(visibleCollections(all, false, null).map((c) => c.id)).toEqual([1]);
        expect(visibleCollections(all, true, null).map((c) => c.id)).toEqual([1, 2]);
        expect(visibleCollections(all, false, 2).map((c) => c.id)).toEqual([1, 2]);
    });

    it('matches name or description, case-insensitively', () => {
        expect(matchesQuery(all[1], 'SEC')).toBe(true);
        expect(matchesQuery(all[1], 'quiet')).toBe(true);
        expect(matchesQuery(all[0], 'quiet')).toBe(false);
        expect(matchesQuery(all[0], '  ')).toBe(true);
    });

    it('takes the first non-blank description line', () => {
        expect(firstLine('\n  \nfirst\nsecond')).toBe('first');
        expect(firstLine(undefined)).toBe('');
    });
});

describe('dock row data', () => {
    it('counts only books in the library, plus every file', () => {
        const c = coll({ id: 1, name: 'x', bookIds: ['a', 'b', 'gone'], files: [{ path: '/p', name: 'p' }] });
        expect(itemCount(c, new Set(['a', 'b']))).toBe(3);
        expect(itemCount(c)).toBe(4);
    });

    it('uses the own due date, else the earliest open task date', () => {
        expect(effectiveDue(coll({ id: 1, name: 'x', dueDate: '2026-10-20', tasks: [{ id: 1, title: 't', dueDate: '2026-10-01' }] }))).toBe('2026-10-20');
        expect(
            effectiveDue(
                coll({
                    id: 1,
                    name: 'x',
                    tasks: [
                        { id: 1, title: 'done', dueDate: '2026-09-01', done: true },
                        { id: 2, title: 'b', dueDate: '2026-10-15' },
                        { id: 3, title: 'a', dueDate: '2026-10-12' },
                    ],
                }),
            ),
        ).toBe('2026-10-12');
        expect(effectiveDue(coll({ id: 1, name: 'x' }))).toBeNull();
    });
});

describe('page links', () => {
    it('slugs the name after the id and parses the id back', () => {
        expect(pageHref({ id: 7, name: 'Deep Work: Focus!' })).toBe('/collection/7-deep-work-focus');
        expect(pageHref({ id: 7, name: '' })).toBe('/collection/7');
        expect(parsePageId('7-deep-work')).toBe(7);
        expect(parsePageId('7')).toBe(7);
        expect(parsePageId('deep')).toBeNull();
        expect(parsePageId(undefined)).toBeNull();
    });
});

describe('membership and the collection picker', () => {
    const all = [
        coll({ id: 1, name: 'Reading', bookIds: ['a'] }),
        coll({ id: 2, name: 'Hidden one', hidden: true, bookIds: ['b'] }),
        coll({ id: 3, name: 'Files', files: [{ path: '/x.pdf', name: 'x.pdf' }] }),
    ];

    it('keys a ref by book id or path', () => {
        expect(refKey({ bookId: 'a', path: '/ignored' })).toBe('a|');
        expect(refKey({ path: '/x.pdf' })).toBe('|/x.pdf');
        expect(refLists({ bookId: 'a' })).toEqual({ ids: ['a'], paths: [] });
        expect(refLists({ path: '/x.pdf' })).toEqual({ ids: [], paths: ['/x.pdf'] });
    });

    it('finds the collections an item is in', () => {
        expect(membershipsOf(all, { bookId: 'a' }).map((c) => c.id)).toEqual([1]);
        expect(membershipsOf(all, { path: '/x.pdf' }).map((c) => c.id)).toEqual([3]);
        expect(membershipsOf(all, { bookId: 'zz' })).toEqual([]);
    });

    it('matches a name exactly, ignoring case and surrounding space', () => {
        expect(exactMatch(all, ' reading ')?.id).toBe(1);
        expect(exactMatch(all, 'read')).toBeNull();
    });

    it('lists non-hidden rows plus the hidden ones the item is in, and offers to create', () => {
        expect(pickerRows(all, { bookId: 'a' }, '').rows.map((c) => c.id)).toEqual([1, 3]);
        expect(pickerRows(all, { bookId: 'b' }, '').rows.map((c) => c.id)).toEqual([1, 2, 3]);
        const typed = pickerRows(all, { bookId: 'a' }, 'rea');
        expect(typed.rows.map((c) => c.id)).toEqual([1]);
        expect(typed.create).toBe(true);
        expect(pickerRows(all, { bookId: 'a' }, 'Reading').create).toBe(false);
        expect(pickerRows(all, { bookId: 'a' }, '').create).toBe(false);
        expect(typed.inIds.has(1)).toBe(true);
    });
});

describe('book picker and sorts', () => {
    const books = [
        book({ id: 'a', title: 'Deep Work', author: 'Cal Newport', lastOpened: '2026-10-01', progressPercent: 40 }),
        book({ id: 'b', title: 'Atomic Habits', author: 'James Clear', lastOpened: '2026-10-08', progressPercent: 90 }),
        book({ id: 'c', title: 'Work Rules', author: 'Laszlo Bock', lastOpened: null, progressPercent: 0 }),
    ];
    const byBook = new Map(books.map((b) => [b.id, b]));

    it('matches every typed word against title and author', () => {
        expect(bookMatches(books[0], 'deep newport')).toBe(true);
        expect(bookMatches(books[0], 'deep clear')).toBe(false);
        expect(bookMatches(books[0], '')).toBe(true);
    });

    it('offers books not yet in the collection, recently opened first', () => {
        const c = coll({ id: 1, name: 'x', bookIds: ['b'] });
        expect(bookPickerRows(books, c, '').map((b) => b.id)).toEqual(['a', 'c']);
        expect(bookPickerRows(books, c, 'work').map((b) => b.id)).toEqual(['a', 'c']);
        expect(bookPickerRows(books, c, 'rules').map((b) => b.id)).toEqual(['c']);
    });

    it('sorts panel members by each mode', () => {
        const c = coll({
            id: 1,
            name: 'x',
            bookIds: ['a', 'b', 'c', 'missing'],
            added: { a: '2026-01-01', b: '2026-03-01', c: '2026-02-01' },
            notes: { c: 'a note' },
        });
        expect(panelMembers(c, byBook, 'opened').map((b) => b.id)).toEqual(['b', 'a', 'c']);
        expect(panelMembers(c, byBook, 'added').map((b) => b.id)).toEqual(['b', 'c', 'a']);
        expect(panelMembers(c, byBook, 'title').map((b) => b.id)).toEqual(['b', 'a', 'c']);
        expect(panelMembers(c, byBook, 'author').map((b) => b.id)).toEqual(['a', 'b', 'c']);
        expect(panelMembers(c, byBook, 'progress').map((b) => b.id)).toEqual(['b', 'a', 'c']);
        expect(panelMembers(c, byBook, 'noted').map((b) => b.id)).toEqual(['c', 'b', 'a']);
        expect(panelMembers(c, byBook, 'bogus').map((b) => b.id)).toEqual(['b', 'a', 'c']);
        expect(drawerMembers(c, byBook).map((b) => b.id)).toEqual(['b', 'a', 'c']);
    });
});

describe('readDropData', () => {
    const dt = (data: Record<string, string>) => ({ getData: (t: string) => data[t] || '' });

    it('reads a JSON array of book ids', () => {
        expect(readDropData(dt({ 'text/plain': '["a","b"]' }))).toEqual({ bookIds: ['a', 'b'], paths: [] });
    });

    it('prefers shelf tokens and keeps only the book ones', () => {
        expect(readDropData(dt({ 'text/shelf-tokens': '["b:a","sp:1:64","b:c"]', 'text/plain': '["zzz"]' }))).toEqual({
            bookIds: ['a', 'c'],
            paths: [],
        });
    });

    it('reads a bare browse-page object, as a path or a book', () => {
        expect(readDropData(dt({ 'text/plain': '{"path":"/x.pdf","name":"x"}' }))).toEqual({ bookIds: [], paths: ['/x.pdf'] });
        expect(readDropData(dt({ 'text/plain': '{"path":"/x.pdf","bookId":"k"}' }))).toEqual({ bookIds: ['k'], paths: [] });
    });

    it('rejects anything else', () => {
        expect(readDropData(dt({ 'text/plain': 'not json' }))).toBeNull();
        expect(readDropData(dt({ 'text/plain': '42' }))).toBeNull();
        expect(readDropData(dt({}))).toBeNull();
    });
});

describe('messages', () => {
    it('picks the empty message for the situation', () => {
        expect(emptyMessage({ filtered: false, collection: false })).toBe('No books in your library.');
        expect(emptyMessage({ filtered: false, collection: true })).toMatch(/no books yet/);
        expect(emptyMessage({ filtered: true, collection: true })).toBe('No books match this filter.');
    });

    it('mentions the item count when deleting', () => {
        expect(deleteConfirm(coll({ id: 1, name: 'A' }))).toBe('Delete the collection “A”?');
        expect(deleteConfirm(coll({ id: 1, name: 'A', bookIds: ['x'] }))).toMatch(/The 1 item in it stay/);
        expect(deleteConfirm(coll({ id: 1, name: 'A', bookIds: ['x'], files: [{ path: '/p', name: 'p' }] }))).toMatch(/The 2 items/);
    });
});
