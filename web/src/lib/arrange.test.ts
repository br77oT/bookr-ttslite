import { describe, expect, it } from 'vitest';
import {
    applyBoardFilters,
    boardSize,
    cleanLayoutName,
    cleanWish,
    dropItems,
    itemKey,
    filterShelf,
    listOrder,
    newGroupSpot,
    normalizeLayout,
    placedCount,
    rangeKeys,
    shelfDateLine,
    tidy,
    type ArrangeGroup,
    type ShelfEntry,
} from './arrange';

const group = (id: string, items: ArrangeGroup['items'] = [], geo: Partial<ArrangeGroup> = {}): ArrangeGroup => ({
    id,
    title: id,
    desc: '',
    tint: '',
    x: 0,
    y: 0,
    w: 300,
    h: 240,
    items,
    ...geo,
});

const entry = (p: Partial<ShelfEntry> & { key: string; title: string }): ShelfEntry => ({
    kind: 'book',
    author: '',
    tags: [],
    ...p,
});

describe('normalizeLayout', () => {
    it('fills in items and default sizes', () => {
        const l = normalizeLayout({ groups: [{ id: 'a', title: '', desc: '', tint: '', x: 1, y: 2 }] });
        expect(l.groups[0].items).toEqual([]);
        expect(l.groups[0].w).toBe(300);
        expect(l.groups[0].h).toBe(240);
    });
    it('tolerates garbage', () => {
        expect(normalizeLayout(null).groups).toEqual([]);
        expect(normalizeLayout({ groups: 'x' }).groups).toEqual([]);
    });
});

describe('cleanLayoutName', () => {
    it('trims, collapses spaces and caps the length', () => {
        expect(cleanLayoutName('  My   layout ')).toBe('My layout');
        expect(cleanLayoutName('x'.repeat(100))).toHaveLength(80);
        expect(cleanLayoutName(null)).toBe('');
    });
});

describe('placedCount', () => {
    it('counts groups holding a book or a file', () => {
        const groups = [group('a', [{ bookId: 'b1', note: '' }]), group('b', [{ bookId: 'b1', note: '' }, { path: '/f', note: '' }])];
        expect(placedCount(groups, 'b1')).toBe(2);
        expect(placedCount(groups, '/f')).toBe(1);
        expect(placedCount(groups, 'zz')).toBe(0);
    });
});

describe('filterShelf', () => {
    const entries = [
        entry({ key: '1', title: 'Zebra', author: 'Adams', tags: ['stripes'], dateAdded: '2024-01-01', lastOpened: null }),
        entry({ key: '2', title: 'Apple', author: 'Brown', tags: [], dateAdded: '2024-06-01', lastOpened: '2024-07-01' }),
        entry({ key: '3', title: 'Mango', author: 'Adams', tags: ['fruit'], dateAdded: '2023-01-01', lastOpened: '2024-01-01' }),
    ];
    it('sorts by title by default', () => {
        expect(filterShelf(entries, '', false, [], 'title').map((e) => e.key)).toEqual(['2', '3', '1']);
    });
    it('matches title, author and tags', () => {
        expect(filterShelf(entries, 'adams', false, [], 'title').map((e) => e.key)).toEqual(['3', '1']);
        expect(filterShelf(entries, 'FRUIT', false, [], 'title').map((e) => e.key)).toEqual(['3']);
    });
    it('hides placed books when asked', () => {
        const groups = [group('g', [{ bookId: '2', note: '' }])];
        expect(filterShelf(entries, '', true, groups, 'title').map((e) => e.key)).toEqual(['3', '1']);
    });
    it('orders by added, oldest first, author and last opened', () => {
        expect(filterShelf(entries, '', false, [], 'added').map((e) => e.key)).toEqual(['2', '1', '3']);
        expect(filterShelf(entries, '', false, [], 'added-old').map((e) => e.key)).toEqual(['3', '1', '2']);
        expect(filterShelf(entries, '', false, [], 'author').map((e) => e.key)).toEqual(['3', '1', '2']);
        // never-opened sinks to the bottom
        expect(filterShelf(entries, '', false, [], 'opened').map((e) => e.key)).toEqual(['2', '3', '1']);
    });
    it('shows the date the list is ordered by', () => {
        expect(shelfDateLine(entries[1], 'opened')).toMatch(/^opened /);
        expect(shelfDateLine(entries[1], 'added-old')).toMatch(/^added /);
        expect(shelfDateLine(entries[0], 'opened')).toBe('');
        expect(shelfDateLine(entries[0], 'title')).toBe('');
    });
});

describe('rangeKeys', () => {
    it('returns the inclusive span in list order, either direction', () => {
        expect(rangeKeys(['a', 'b', 'c', 'd'], 'b', 'd')).toEqual(['b', 'c', 'd']);
        expect(rangeKeys(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['b', 'c', 'd']);
        expect(rangeKeys(['a', 'b'], 'zz', 'b')).toEqual([]);
    });
});

describe('board geometry', () => {
    it('sizes the board past the farthest group', () => {
        expect(boardSize([])).toEqual({ w: 400, h: 400 });
        expect(boardSize([group('a', [], { x: 100, y: 50, w: 300, h: 240 })])).toEqual({ w: 800, h: 690 });
    });
    it('lists groups in reading order without touching the source', () => {
        const groups = [group('a', [], { x: 500, y: 0 }), group('b', [], { x: 0, y: 300 }), group('c', [], { x: 0, y: 0 })];
        expect(listOrder(groups).map((g) => g.id)).toEqual(['c', 'a', 'b']);
        expect(groups.map((g) => g.id)).toEqual(['a', 'b', 'c']);
    });
    it('tidies into rows that wrap at the view width', () => {
        const groups = [group('a', [], { w: 300 }), group('b', [], { w: 300 }), group('c', [], { w: 300, h: 100 })];
        const t = tidy(groups, 700);
        // maxW = max(600, 700-24) = 676: a at 24, b at 348 (ends 648 ok), c wraps
        expect(t.map((g) => [g.x, g.y])).toEqual([
            [24, 24],
            [348, 24],
            [24, 24 + 240 + 24],
        ]);
        expect(groups[0].x).toBe(0); // untouched
    });
    it('finds a spot for a new group', () => {
        expect(newGroupSpot([], false, { left: 0, top: 0 })).toEqual({ x: 24, y: 24 });
        expect(newGroupSpot([group('a', [], { x: 24, y: 24 })], false, { left: 0, top: 0 })).toEqual({ x: 60, y: 60 });
        expect(newGroupSpot([group('a', [], { x: 0, y: 100, h: 50 })], true, { left: 999, top: 999 })).toEqual({ x: 24, y: 174 });
    });
});

describe('dropItems', () => {
    it('adds a shelf book to a group at the index dropped on', () => {
        const groups = [group('g', [{ bookId: 'a', note: '' }, { bookId: 'b', note: '' }])];
        const r = dropItems(groups, { kind: 'book', bookId: 'c' }, { groupId: 'g', at: 1 });
        expect(r.items).toEqual([{ bookId: 'c', note: '' }]);
        expect(r.groups[0].items.map((i) => i.bookId)).toEqual(['a', 'c', 'b']);
        expect(groups[0].items).toHaveLength(2); // source untouched
    });
    it('skips a book already in the target group', () => {
        const groups = [group('g', [{ bookId: 'a', note: '' }])];
        const r = dropItems(groups, { kind: 'book', bookId: 'a' }, { groupId: 'g', at: 0 });
        expect(r.items).toEqual([]);
        expect(r.groups).toBe(groups);
    });
    it('moves a card between groups, keeping its note', () => {
        const groups = [group('g1', [{ bookId: 'a', note: 'why' }]), group('g2', [])];
        const r = dropItems(groups, { kind: 'card', groupId: 'g1', index: 0 }, { groupId: 'g2', at: 0 });
        expect(r.groups[0].items).toEqual([]);
        expect(r.groups[1].items).toEqual([{ bookId: 'a', note: 'why' }]);
    });
    it('reorders inside a group, adjusting for the removed card', () => {
        const groups = [group('g', [{ bookId: 'a', note: '' }, { bookId: 'b', note: '' }, { bookId: 'c', note: '' }])];
        // drag a (index 0) onto c (index 2) -> a lands before c
        const r = dropItems(groups, { kind: 'card', groupId: 'g', index: 0 }, { groupId: 'g', at: 2 });
        expect(r.groups[0].items.map((i) => i.bookId)).toEqual(['b', 'a', 'c']);
        // drag c (index 2) onto a (index 0)
        const r2 = dropItems(groups, { kind: 'card', groupId: 'g', index: 2 }, { groupId: 'g', at: 0 });
        expect(r2.groups[0].items.map((i) => i.bookId)).toEqual(['c', 'a', 'b']);
    });
    it('refuses to move a card into a group that already has that book', () => {
        const groups = [group('g1', [{ bookId: 'a', note: '' }]), group('g2', [{ bookId: 'a', note: 'x' }])];
        const r = dropItems(groups, { kind: 'card', groupId: 'g1', index: 0 }, { groupId: 'g2', at: 0 });
        expect(r.items).toEqual([]);
        expect(r.groups).toBe(groups);
    });
    it('takes a multi-selection, deduped, skipping ones already there', () => {
        const groups = [group('g', [{ bookId: 'a', note: '' }])];
        const r = dropItems(
            groups,
            {
                kind: 'multi',
                items: [
                    { kind: 'book', bookId: 'a' },
                    { kind: 'book', bookId: 'b' },
                    { kind: 'file', path: '/p', name: 'p.pdf' },
                    { kind: 'book', bookId: 'b' },
                ],
            },
            { groupId: 'g', at: 99 },
        );
        expect(r.items).toEqual([
            { bookId: 'b', note: '' },
            { path: '/p', name: 'p.pdf', note: '' },
        ]);
        expect(r.groups[0].items).toHaveLength(3);
    });
    it('with no target, removes a moved card and hands the items back for a new group', () => {
        const groups = [group('g1', [{ bookId: 'a', note: 'n' }])];
        const r = dropItems(groups, { kind: 'card', groupId: 'g1', index: 0 }, null);
        expect(r.groups[0].items).toEqual([]);
        expect(r.items).toEqual([{ bookId: 'a', note: 'n' }]);
    });
    it('ignores a missing payload or an unknown target', () => {
        expect(dropItems([], null, null).items).toEqual([]);
        expect(dropItems([], { kind: 'book', bookId: 'a' }, { groupId: 'nope', at: 0 }).items).toEqual([]);
    });
});

describe('applyBoardFilters', () => {
    const groups = [
        { ...group('g1', [{ bookId: 'a', note: 'about ships' }, { bookId: 'b', note: '' }]), title: 'Sea' },
        { ...group('g2', [{ bookId: 'c', note: '' }]), title: 'Land', desc: 'dry things' },
    ];
    const titles: Record<string, string> = { a: 'Moby Dick', b: 'Dune', c: 'Walden' };
    const searchOf = (it: { bookId?: string; note: string }) => `${titles[it.bookId || '']} ${it.note}`.toLowerCase();

    it('hides nothing with no filter', () => {
        const r = applyBoardFilters(groups, '', '', new Set(), searchOf);
        expect(r.hiddenGroups.size).toBe(0);
        expect(r.hiddenCards.size).toBe(0);
        expect(r.cardsTotal).toBe(3);
        expect(r.groupsShown).toBe(2);
    });
    it('filters groups by name or description', () => {
        const r = applyBoardFilters(groups, 'dry', '', new Set(), searchOf);
        expect([...r.hiddenGroups]).toEqual(['g1']);
    });
    it('filters cards and drops groups left empty', () => {
        const r = applyBoardFilters(groups, '', 'ships', new Set(), searchOf);
        expect(r.hiddenCards.has('g1|b:b')).toBe(true);
        expect(r.hiddenCards.has('g1|b:a')).toBe(false);
        expect([...r.hiddenGroups]).toEqual(['g2']);
        expect(r.cardsShown).toBe(1);
    });
    it('keeps pinned groups and cards visible', () => {
        const pinned = new Set(['g2', 'g1|b:b']);
        const r = applyBoardFilters(groups, '', 'ships', pinned, searchOf);
        expect(r.hiddenGroups.size).toBe(0); // g2 is pinned although nothing in it matches
        expect(r.hiddenCards.has('g1|b:b')).toBe(false); // the pinned card stays
        expect([...r.hiddenCards]).toEqual(['g2|b:c']); // an unpinned non-match still hides
    });
});

describe('wishes', () => {
    it('cleanWish needs a title and tidies both fields', () => {
        expect(cleanWish('  ', 'x')).toBeNull();
        expect(cleanWish(null, null)).toBeNull();
        expect(cleanWish('  Dune   Messiah ', '  Frank  Herbert ')).toEqual({ title: 'Dune Messiah', author: 'Frank Herbert' });
        expect(cleanWish('Dune', undefined)).toEqual({ title: 'Dune', author: '' });
    });

    it('a wish card has its own key and counts as placed', () => {
        expect(itemKey({ wishId: 'w1', note: '' })).toBe('w:w1');
        const groups = [group('a', [{ wishId: 'w1', note: '' }]), group('b', [{ wishId: 'w1', note: '' }, { bookId: 'b1', note: '' }])];
        expect(placedCount(groups, 'w1')).toBe(2);
    });

    it('drops a wish into a group once', () => {
        const groups = [group('a', [{ bookId: 'b1', note: '' }])];
        const r = dropItems(groups, { kind: 'wish', wishId: 'w1' }, { groupId: 'a', at: 0 });
        expect(r.groups[0].items.map(itemKey)).toEqual(['w:w1', 'b:b1']);
        const again = dropItems(r.groups, { kind: 'wish', wishId: 'w1' }, { groupId: 'a', at: 2 });
        expect(again.items).toEqual([]);
    });

    it('moves a wish card between groups', () => {
        const groups = [group('a', [{ wishId: 'w1', note: 'n' }]), group('b')];
        const r = dropItems(groups, { kind: 'card', groupId: 'a', index: 0 }, { groupId: 'b', at: 0 });
        expect(r.groups[0].items).toEqual([]);
        expect(r.groups[1].items).toEqual([{ wishId: 'w1', note: 'n' }]);
    });
});
