import { describe, expect, it } from 'vitest';
import {
    autoEntries,
    bookToken,
    customEntries,
    extraWidth,
    fitSpineTitle,
    hash,
    hideToken,
    insertToken,
    isFront,
    itemWidth,
    leanPad,
    learnAspect,
    listMeta,
    materializeOrder,
    moveTokens,
    normalizeCustom,
    pack,
    parseToken,
    pileWidth,
    rowTilt,
    showBook,
    sortBooks,
    splitTitle,
    startsPile,
    trimSpineHtml,
    varietize,
    yearOf,
    type Aspects,
    type Item,
    type SpineMeasure,
} from './shelf';
import type { BookSummary } from './types';

const book = (id: string, extra: Partial<BookSummary> = {}): BookSummary => ({
    id,
    title: id,
    type: 'epub',
    spine: { width: 44, heightPct: 94, tilt: 0, gap: 0 },
    ...extra,
});

const NONE: Aspects = {};
const plain = { aspects: NONE, lean: false, gaps: false };

describe('hash and poses', () => {
    it('is deterministic and non-negative', () => {
        expect(hash('abc')).toBe(hash('abc'));
        expect(hash('abc')).not.toBe(hash('abd'));
        expect(hash('anything')).toBeGreaterThanOrEqual(0);
    });

    it('a book without a cover never faces front', () => {
        for (let i = 0; i < 200; i++) expect(isFront(book('b' + i), NONE)).toBe(false);
    });

    it('fronts roughly 12% of covered books and piles roughly 9%', () => {
        const ids = Array.from({ length: 2000 }, (_, i) => 'id' + i);
        const fronts = ids.filter((id) => isFront(book(id, { coverUrl: '/c/cover.jpg' }), NONE)).length;
        const piles = ids.filter((id) => startsPile(book(id))).length;
        expect(fronts / ids.length).toBeGreaterThan(0.08);
        expect(fronts / ids.length).toBeLessThan(0.16);
        expect(piles / ids.length).toBeGreaterThan(0.06);
        expect(piles / ids.length).toBeLessThan(0.12);
    });

    it('a landscape cover (a banner) stands as a spine instead', () => {
        const ids = Array.from({ length: 300 }, (_, i) => 'id' + i);
        const front = ids.find((id) => isFront(book(id, { coverUrl: '/c/cover.jpg' }), NONE))!;
        expect(isFront(book(front, { coverUrl: '/c/cover.jpg' }), { [front]: 1.3 })).toBe(false);
        expect(isFront(book(front, { coverUrl: '/c/cover.jpg' }), { [front]: 0.7 })).toBe(true);
    });
});

describe('sorting', () => {
    const books = [
        book('b', { title: 'Beta', publishDate: '2001-01-01', lastOpened: '2024-01-02', progressPercent: 10 }),
        book('a', { title: 'alpha', publishDate: '1999', lastOpened: '2024-05-01', progressPercent: 80 }),
        book('c', { title: 'Gamma', publishDate: undefined, lastOpened: null, progressPercent: 0 }),
    ];
    it('by title ignores case', () => {
        expect(sortBooks(books, 'title').map((b) => b.id)).toEqual(['a', 'b', 'c']);
    });
    it('by published year, newest first, unknown last', () => {
        expect(sortBooks(books, 'published').map((b) => b.id)).toEqual(['b', 'a', 'c']);
        expect(yearOf({ publishDate: 'c. 1850' })).toBe(1850);
        expect(yearOf({ publishDate: '' })).toBe(-Infinity);
    });
    it('by last read and most read', () => {
        expect(sortBooks(books, 'lastRead').map((b) => b.id)).toEqual(['a', 'b', 'c']);
        expect(sortBooks(books, 'mostRead').map((b) => b.id)).toEqual(['a', 'b', 'c']);
    });
    it('does not mutate the input', () => {
        const copy = [...books];
        sortBooks(books, 'title');
        expect(books).toEqual(copy);
    });
});

describe('custom order tokens', () => {
    const books = [book('x'), book('y'), book('z')];

    it('normalizes a broken stored record', () => {
        expect(normalizeCustom(null)).toEqual({ order: [], hidden: [] });
        expect(normalizeCustom({ order: 'nope', hidden: ['x', 3] })).toEqual({ order: [], hidden: ['x'] });
    });

    it('parses the three token kinds', () => {
        const byId = new Map(books.map((b) => [b.id, b]));
        expect(parseToken('b:x', byId, new Set())).toMatchObject({ kind: 'book', token: 'b:x', hidden: false });
        expect(parseToken('b:missing', byId, new Set())).toBeNull();
        expect(parseToken('sp:u1:80', byId, new Set())).toEqual({ kind: 'space', token: 'sp:u1:80', width: 80 });
        expect(parseToken('sp:u1:junk', byId, new Set())).toMatchObject({ width: 64 });
        expect(parseToken('im:u2:' + encodeURIComponent('http://a/b:c.png'), byId, new Set())).toEqual({
            kind: 'image',
            token: 'im:u2:' + encodeURIComponent('http://a/b:c.png'),
            url: 'http://a/b:c.png',
        });
        expect(parseToken('??', byId, new Set())).toBeNull();
    });

    it('auto entries follow the sort', () => {
        expect(autoEntries([book('b', { title: 'B' }), book('a', { title: 'A' })], 'title').map((e) => e.token)).toEqual(['b:a', 'b:b']);
    });

    it('custom entries keep the stored order, append newcomers, and skip hidden unless asked', () => {
        const c = { order: ['b:z', 'sp:u:64', 'b:gone', 'b:x'], hidden: ['x'] };
        expect(customEntries(books, c, false).map((e) => e.token)).toEqual(['b:z', 'sp:u:64', 'b:y']);
        expect(customEntries(books, c, true).map((e) => e.token)).toEqual(['b:z', 'sp:u:64', 'b:x', 'b:y']);
    });

    it('materializeOrder writes the implicit order down', () => {
        expect(materializeOrder(books, { order: ['b:y'], hidden: [] })).toEqual({ order: ['b:y', 'b:x', 'b:z'], hidden: [] });
    });

    it('moves dragged tokens before a target, or to the end', () => {
        const c = { order: [], hidden: [] };
        expect(moveTokens(books, c, ['b:z'], 'b:x').order).toEqual(['b:z', 'b:x', 'b:y']);
        expect(moveTokens(books, c, ['b:x'], null).order).toEqual(['b:y', 'b:z', 'b:x']);
        expect(moveTokens(books, c, ['b:x', 'b:y'], 'b:z').order).toEqual(['b:x', 'b:y', 'b:z']);
    });

    it('a drop on itself or an empty drag changes nothing', () => {
        const c = { order: ['b:x'], hidden: [] };
        expect(moveTokens(books, c, ['b:x'], 'b:x')).toBe(c);
        expect(moveTokens(books, c, [], 'b:y')).toBe(c);
    });

    it('hides a book, removes an insert, and shows a book again', () => {
        let c = insertToken(books, { order: [], hidden: [] }, 'sp:u:64');
        expect(c.order).toEqual(['b:x', 'b:y', 'b:z', 'sp:u:64']);
        c = hideToken(books, c, 'b:y', 'book');
        expect(c.hidden).toEqual(['y']);
        expect(customEntries(books, c, false).map((e) => e.token)).toEqual(['b:x', 'b:z', 'sp:u:64']);
        c = hideToken(books, c, 'b:y', 'book');
        expect(c.hidden).toEqual(['y']);
        c = hideToken(books, c, 'sp:u:64', 'insert');
        expect(c.order).toEqual(['b:x', 'b:y', 'b:z']);
        c = showBook(c, 'y');
        expect(c.hidden).toEqual([]);
        expect(bookToken(book('q'))).toBe('b:q');
    });
});

describe('varietize', () => {
    it('passes spaces and pictures through and folds book runs', () => {
        const ids = Array.from({ length: 400 }, (_, i) => 'v' + i);
        const books = ids.map((id) => book(id));
        const entries = autoEntries(books, 'title');
        entries.splice(3, 0, { kind: 'space', token: 'sp:a:64', width: 64 });
        const items = varietize(entries, NONE);
        const kinds = new Set(items.map((i) => i.kind));
        expect(kinds.has('spine')).toBe(true);
        expect(kinds.has('pile')).toBe(true);
        expect(kinds.has('space')).toBe(true);
        // Every token accounted for exactly once
        const tokens = items.flatMap((i) => (i.kind === 'pile' ? i.tokens : [i.token]));
        expect(tokens).toEqual(entries.map((e) => e.token));
        for (const p of items) if (p.kind === 'pile') expect(p.entries.length).toBeGreaterThanOrEqual(2);
    });

    it('a pile stops at a space or a face-front book', () => {
        const ids = Array.from({ length: 500 }, (_, i) => 'p' + i);
        const starter = ids.find((id) => startsPile(book(id)))!;
        const entries = autoEntries([book(starter)], 'title');
        entries.push({ kind: 'space', token: 'sp:b:64', width: 64 });
        const items = varietize(entries, NONE);
        expect(items.map((i) => i.kind)).toEqual(['spine', 'space']);
    });
});

describe('widths, lean and packing', () => {
    it('spine width adds the gap and lean room only when those looks are on', () => {
        const spine = { width: 50, heightPct: 100, tilt: 10, gap: 12 };
        expect(extraWidth(spine, { lean: false, gaps: false })).toBe(0);
        expect(extraWidth(spine, { lean: false, gaps: true })).toBe(12);
        expect(extraWidth(spine, { lean: true, gaps: false })).toBe(leanPad(spine, 10));
        expect(leanPad(spine, 10)).toBe(Math.ceil(276 * Math.abs(Math.sin((10 * Math.PI) / 180))));
        expect(leanPad(spine, 0)).toBe(0);
    });

    it('a book on the end of a row leans back in; alone it stands straight', () => {
        const spine = { tilt: -6 };
        expect(rowTilt(spine, false, false)).toBe(-6);
        expect(rowTilt(spine, true, false)).toBe(6);
        expect(rowTilt({ tilt: 6 }, false, true)).toBe(-6);
        expect(rowTilt(spine, true, true)).toBe(0);
        expect(rowTilt({ tilt: 0 }, false, false)).toBe(0);
    });

    it('item widths', () => {
        const b = book('w', { spine: { width: 60 } });
        expect(itemWidth({ kind: 'spine', book: b, token: 'b:w' }, plain)).toBe(60);
        expect(itemWidth({ kind: 'spine', book: book('nospine', { spine: null }), token: 'b:n' }, plain)).toBe(44);
        expect(itemWidth({ kind: 'front', book: b, token: 'b:w' }, plain)).toBe(Math.round(276 * 0.92 * 0.68));
        expect(itemWidth({ kind: 'front', book: b, token: 'b:w' }, { ...plain, aspects: { w: 0.5 } })).toBe(Math.round(276 * 0.92 * 0.5));
        expect(itemWidth({ kind: 'space', token: 'sp:1:90', width: 90 }, plain)).toBe(90);
        expect(itemWidth({ kind: 'image', token: 'im:1:x', url: 'x' }, plain)).toBe(120);
        const pile: Item = { kind: 'pile', token: 'b:w', tokens: ['b:w'], entries: [{ kind: 'book', book: b, token: 'b:w' }] };
        expect(pileWidth(pile)).toBeGreaterThanOrEqual(128 + 42);
    });

    it('packs greedily to the available width and never splits an item', () => {
        const items: Item[] = Array.from({ length: 10 }, (_, i) => ({ kind: 'spine', book: book('s' + i, { spine: { width: 100 } }), token: 'b:s' + i }));
        // 348 - 48 = 300 → three per row
        const rows = pack(items, 348, plain);
        expect(rows.map((r) => r.length)).toEqual([3, 3, 3, 1]);
        // Narrower than the 200px floor still holds two 100s per row
        expect(pack(items, 50, plain).map((r) => r.length)).toEqual([2, 2, 2, 2, 2]);
        // An item wider than the shelf still gets its own row
        const huge: Item[] = [{ kind: 'space', token: 'sp:1:900', width: 900 }, items[0]];
        expect(pack(huge, 348, plain).map((r) => r.length)).toEqual([1, 1]);
        expect(pack([], 348, plain)).toEqual([]);
    });

    it('learns cover aspects into the cache and reports a change only when it matters', () => {
        const aspects: Aspects = {};
        expect(learnAspect('a', 0, 100, aspects)).toBe(false);
        expect(learnAspect('a', 70, 100, aspects)).toBe(true);
        expect(aspects.a).toBe(0.7);
        expect(learnAspect('a', 71, 100, aspects)).toBe(false);
        expect(learnAspect('a', 300, 100, aspects)).toBe(true);
        expect(aspects.a).toBe(1.05);
        expect(learnAspect('b', 10, 100, aspects)).toBe(true);
        expect(aspects.b).toBe(0.45);
    });
});

describe('titles', () => {
    it('splits a subtitle on a colon, dash or spaced hyphen only', () => {
        expect(splitTitle('Dune: a novel')).toEqual(['Dune', 'a novel']);
        expect(splitTitle('Hard — Times')).toEqual(['Hard', 'Times']);
        expect(splitTitle('Self-Reliance')).toEqual(['Self-Reliance', null]);
        expect(splitTitle('War - and Peace')).toEqual(['War', 'and Peace']);
        expect(splitTitle('')).toEqual(['', null]);
    });

    it('trims the server-built spine html to the main title', () => {
        expect(trimSpineHtml('<span class="spine-title">Dune: A Novel (Herbert)</span>')).toBe('<span class="spine-title">Dune</span>');
        expect(trimSpineHtml('<span class="spine-title">Tom &amp; Jerry</span><span class="spine-author">X</span>')).toBe(
            '<span class="spine-title">Tom &amp; Jerry</span><span class="spine-author">X</span>',
        );
        expect(trimSpineHtml('')).toBe('');
        expect(trimSpineHtml(null)).toBe('');
    });

    it('list meta shows the year and the rounded progress', () => {
        expect(listMeta(book('l', { publishDate: '1984-06-01', progressPercent: 33.4 }))).toBe('1984 · 33%');
        expect(listMeta(book('l', { progressPercent: 0 }))).toBe('');
    });
});

describe('fitSpineTitle', () => {
    function measurer(o: { scale?: number; twoLine?: boolean; width: number; fits: (scale: number, wrapped: boolean) => boolean }) {
        let scale = o.scale ?? 1;
        let wrapped = false;
        const m: SpineMeasure & { log: string[] } = {
            log: [],
            scale,
            twoLine: !!o.twoLine,
            clientWidth: o.width,
            fontSize: 14,
            overflowsHeight: () => !o.fits(scale, wrapped),
            overflowsWidth: () => false,
            wrap() {
                wrapped = true;
                this.log.push('wrap');
            },
            setScale(s) {
                scale = s;
                this.log.push('scale:' + s);
            },
        };
        return m;
    }

    it('leaves a fitting title alone', () => {
        const m = measurer({ width: 40, fits: () => true });
        expect(fitSpineTitle(m)).toEqual({ scale: 1, wrapped: false });
        expect(m.log).toEqual([]);
    });

    it('wraps onto a second column first when the spine is wide enough', () => {
        const m = measurer({ width: 60, fits: (_, wrapped) => wrapped });
        expect(fitSpineTitle(m)).toEqual({ scale: 1, wrapped: true });
        expect(m.log).toEqual(['wrap']);
    });

    it('steps the scale down to the floor on a narrow spine', () => {
        const m = measurer({ width: 30, fits: (scale) => scale <= 0.82 });
        expect(fitSpineTitle(m)).toEqual({ scale: 0.82, wrapped: false });
        expect(m.log).toEqual(['scale:0.94', 'scale:0.88', 'scale:0.82']);
    });

    it('never goes below the floor or past nine steps', () => {
        const m = measurer({ width: 30, fits: () => false });
        const r = fitSpineTitle(m);
        expect(r.scale).toBeGreaterThan(0.5);
        expect(r.scale).toBeLessThanOrEqual(0.56 + 0.06);
        expect(m.log.length).toBeLessThanOrEqual(9);
    });

    it('a two-line spine never wraps the title', () => {
        const m = measurer({ width: 90, twoLine: true, fits: (scale) => scale < 1 });
        expect(fitSpineTitle(m)).toEqual({ scale: 0.94, wrapped: false });
    });
});
