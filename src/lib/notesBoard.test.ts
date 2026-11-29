import { describe, expect, it } from 'vitest';
import {
    NB_DRAG_MIME,
    addImageItem,
    addLink,
    addNoteItem,
    addStroke,
    arrangeChapterFrom,
    boardSize,
    chapterCounts,
    defaultChapter,
    edgePoint,
    emptyBoard,
    eraseAt,
    extendStroke,
    hasArrangeFlag,
    imageSrc,
    linkPath,
    nextSpot,
    normalizeBoard,
    notesOfChapter,
    orphanItemIds,
    placedNoteIds,
    readBoardDrop,
    removeItem,
    removeLink,
    setLinkLabel,
    strokeNear,
    strokePath,
    withArrangeFlag,
} from './notesBoard';
import type { Chapter, Note } from './types';

const note = (id: string, chapterIndex: number, sentenceIndex: number | null = 0): Note => ({
    id,
    chapterIndex,
    sentenceIndex,
    text: 'quote ' + id,
    note: 'note ' + id,
    createdAt: '2026-10-0' + (id.length % 9) + 'T00:00:00Z',
});
const chapters: Chapter[] = [{ index: 0, title: 'One' }, { index: 1, title: ' ' }, { index: 2, title: 'Three' }];

describe('normalizeBoard', () => {
    it('tolerates garbage and fills defaults', () => {
        expect(normalizeBoard(null)).toEqual({ items: [], links: [], strokes: [], updatedAt: null });
        expect(normalizeBoard({ items: 'x', links: 3 }).items).toEqual([]);
        const b = normalizeBoard({ items: [{ noteId: 'n1', x: -5, y: 'a' }, { kind: 'image', src: '/library/b/i.png', w: 10 }, { kind: 'image' }] });
        expect(b.items).toHaveLength(2);
        expect(b.items[0]).toMatchObject({ kind: 'note', noteId: 'n1', x: 0, y: 0, w: 240, h: null });
        expect(b.items[1]).toMatchObject({ kind: 'image', w: 150 });
    });
    it('drops links to cards that are not there and self links', () => {
        const b = normalizeBoard({
            items: [{ id: 'a', noteId: 'n1' }, { id: 'b', noteId: 'n2' }],
            links: [{ from: 'a', to: 'b', label: 'so' }, { from: 'a', to: 'zz' }, { from: 'a', to: 'a' }],
        });
        expect(b.links).toHaveLength(1);
        expect(b.links[0]).toMatchObject({ from: 'a', to: 'b', label: 'so' });
    });
    it('keeps only well-formed stroke points', () => {
        const b = normalizeBoard({ strokes: [{ color: '#000', width: 99, points: [[1, 2], ['x', 1], [3, 4, 9]] }, { points: [] }] });
        expect(b.strokes).toHaveLength(1);
        expect(b.strokes[0].points).toEqual([[1, 2], [3, 4]]);
        expect(b.strokes[0].width).toBe(32);
    });
});

describe('chapters and notes', () => {
    const notes = [note('a', 0), note('b', 2, 5), note('c', 2, 1), note('d', 7)];
    it('counts notes per chapter, naming untitled ones, and keeps notes from chapters the book lost', () => {
        const c = chapterCounts(chapters, notes);
        expect(c.map((x) => [x.index, x.title, x.count])).toEqual([
            [0, 'One', 1],
            [1, 'Chapter 2', 0],
            [2, 'Three', 2],
            [7, 'Chapter 8', 1],
        ]);
    });
    it('opens on the chapter asked for, else the first with notes', () => {
        const c = chapterCounts(chapters, notes);
        expect(defaultChapter(c, 2)).toBe(2);
        expect(defaultChapter(c, 9)).toBe(0);
        expect(defaultChapter(chapterCounts(chapters, [note('z', 2)]), null)).toBe(2);
        expect(defaultChapter(chapterCounts(chapters, []), null)).toBe(0);
        expect(defaultChapter([], null)).toBe(0);
    });
    it('lists a chapter in sentence order', () => {
        expect(notesOfChapter(notes, 2).map((n) => n.id)).toEqual(['c', 'b']);
    });
});

describe('placing cards', () => {
    it('copies a note once', () => {
        const r1 = addNoteItem(emptyBoard(), 'n1', { x: 10.6, y: -3 });
        expect(r1.added).toBe(true);
        expect(r1.item).toMatchObject({ x: 11, y: 0, w: 240 });
        const r2 = addNoteItem(r1.board, 'n1', { x: 500, y: 500 });
        expect(r2.added).toBe(false);
        expect(r2.item).toBe(r1.item);
        expect(r2.board).toBe(r1.board);
        expect(placedNoteIds(r1.board)).toEqual(new Set(['n1']));
    });
    it('stacks the next card under the lowest one', () => {
        expect(nextSpot(emptyBoard())).toEqual({ x: 40, y: 40 });
        const b = addNoteItem(emptyBoard(), 'n1', { x: 300, y: 100 }).board;
        expect(nextSpot(b, new Map([[b.items[0].id, { w: 240, h: 80 }]]))).toEqual({ x: 40, y: 204 });
        expect(nextSpot(b)).toEqual({ x: 40, y: 244 }); // unmeasured: assumed 120 tall
    });
    it('a removed card takes its lines along', () => {
        let b = addNoteItem(emptyBoard(), 'n1', { x: 0, y: 0 }).board;
        b = addNoteItem(b, 'n2', { x: 0, y: 0 }).board;
        const [a, c] = b.items;
        b = addLink(b, a.id, c.id).board;
        expect(b.links).toHaveLength(1);
        b = removeItem(b, a.id);
        expect(b.items).toHaveLength(1);
        expect(b.links).toHaveLength(0);
    });
    it('flags cards whose note is gone', () => {
        const b = addNoteItem(addNoteItem(emptyBoard(), 'n1', { x: 0, y: 0 }).board, 'gone', { x: 0, y: 0 }).board;
        expect(orphanItemIds(b, [note('n1', 0)])).toEqual(new Set([b.items[1].id]));
    });
    it('places an image at its own size', () => {
        const { item } = addImageItem(emptyBoard(), '/x.png', { x: 1, y: 2 }, { w: 300, h: 200 });
        expect(item).toMatchObject({ kind: 'image', src: '/x.png', w: 300, h: 200 });
        expect(addImageItem(emptyBoard(), '/x.png', { x: 1, y: 2 }).item.h).toBeNull();
    });
});

describe('links', () => {
    const two = () => {
        let b = addNoteItem(emptyBoard(), 'n1', { x: 0, y: 0 }).board;
        b = addNoteItem(b, 'n2', { x: 0, y: 0 }).board;
        return b;
    };
    it('one per pair, either way round, never to itself or a missing card', () => {
        const b = two();
        const [a, c] = b.items;
        const r = addLink(b, a.id, c.id);
        expect(r.link).not.toBeNull();
        expect(addLink(r.board, c.id, a.id).link).toBe(r.link);
        expect(addLink(r.board, c.id, a.id).board.links).toHaveLength(1);
        expect(addLink(b, a.id, a.id).link).toBeNull();
        expect(addLink(b, a.id, 'nope').link).toBeNull();
    });
    it('labels and removes', () => {
        const b = two();
        const r = addLink(b, b.items[0].id, b.items[1].id);
        const labelled = setLinkLabel(r.board, r.link!.id, '  leads to ');
        expect(labelled.links[0].label).toBe('leads to');
        expect(setLinkLabel(labelled, r.link!.id, ' ').links[0].label).toBeUndefined();
        expect(removeLink(labelled, r.link!.id).links).toEqual([]);
    });
    it('draws from edge to edge', () => {
        const a = { x: 0, y: 0, w: 100, h: 50 };
        const b = { x: 300, y: 0, w: 100, h: 50 };
        expect(edgePoint(a, [350, 25])).toEqual([100, 25]);
        expect(edgePoint(b, [50, 25])).toEqual([300, 25]);
        expect(edgePoint(a, [50, 25])).toEqual([50, 25]);
        const { d, mid } = linkPath(a, b);
        expect(d.startsWith('M100 25 Q')).toBe(true);
        expect(d.endsWith(' 300 25')).toBe(true);
        expect(mid[0]).toBe(200);
    });
});

describe('strokes', () => {
    it('skips points on top of the last one', () => {
        let p = extendStroke([], [0, 0]);
        p = extendStroke(p, [1, 1]);
        expect(p).toEqual([[0, 0]]);
        p = extendStroke(p, [5, 0.04]);
        expect(p).toEqual([[0, 0], [5, 0]]);
    });
    it('paths a tap as a dot', () => {
        expect(strokePath([])).toBe('');
        expect(strokePath([[1, 2]])).toBe('M1 2 l0.01 0');
        expect(strokePath([[1, 2], [3, 4]])).toBe('M1 2 L3 4');
    });
    it('erases strokes within reach and nothing else', () => {
        let b = addStroke(emptyBoard(), '#000', 2, [[0, 0], [100, 0]]);
        b = addStroke(b, '#000', 2, [[0, 200], [100, 200]]);
        expect(addStroke(b, '#000', 2, [])).toBe(b);
        expect(strokeNear(b.strokes[0], [50, 10])).toBe(true);
        expect(strokeNear(b.strokes[0], [50, 20])).toBe(false);
        const after = eraseAt(b, [50, 5]);
        expect(after.strokes).toHaveLength(1);
        expect(after.strokes[0].points[0][1]).toBe(200);
        expect(eraseAt(after, [500, 500])).toBe(after);
    });
    it('sizes the canvas around everything, with room to grow', () => {
        expect(boardSize(emptyBoard())).toEqual({ w: 1600, h: 1200 });
        const b = addStroke(addNoteItem(emptyBoard(), 'n', { x: 2000, y: 10 }).board, '#000', 2, [[5, 3000]]);
        expect(boardSize(b)).toEqual({ w: 2640, h: 3400 });
    });
});

describe('the address', () => {
    it('mirrors the mode and the chapter', () => {
        const u = new URL('http://x/reader/b?pr=1#ch=2');
        const on = withArrangeFlag(u, true, 3);
        expect(on.search).toBe('?pr=1&arrange=notes&arrangeCh=3');
        expect(on.hash).toBe('#ch=2');
        expect(hasArrangeFlag(on.search)).toBe(true);
        expect(arrangeChapterFrom(on.search)).toBe(3);
        const noCh = withArrangeFlag(on, true, null);
        expect(arrangeChapterFrom(noCh.search)).toBeNull();
        const off = withArrangeFlag(on, false);
        expect(off.search).toBe('?pr=1');
        expect(hasArrangeFlag(off.search)).toBe(false);
        expect(arrangeChapterFrom('?arrangeCh=x')).toBeNull();
    });
});

describe('drops', () => {
    const drop = (data: Record<string, string>) => readBoardDrop(Object.keys(data), (t) => data[t] ?? '', 'http://x');
    it('reads a card from the column', () => {
        expect(drop({ [NB_DRAG_MIME]: JSON.stringify({ noteId: 'n9' }) })).toEqual({ kind: 'note', noteId: 'n9' });
        expect(drop({ [NB_DRAG_MIME]: '{' })).toBeNull();
    });
    it("takes a book image by its path and a foreign one by its https URL", () => {
        expect(drop({ 'text/html': '<img src="http://x/library/b/img/1.png" alt="">' })).toEqual({ kind: 'image', src: '/library/b/img/1.png' });
        expect(drop({ 'text/uri-list': 'https://pics.example/a.jpg' })).toEqual({ kind: 'image', src: 'https://pics.example/a.jpg' });
        expect(drop({ 'text/plain': 'hello there' })).toBeNull();
        expect(drop({ 'text/html': '<p>no picture</p>' })).toBeNull();
    });
    it('refuses what cannot be shown', () => {
        expect(imageSrc('http://insecure/a.png')).toBeNull();
        expect(imageSrc('data:text/plain,hi')).toBeNull();
        expect(imageSrc('data:image/png;base64,AAA')).toBe('data:image/png;base64,AAA');
        expect(imageSrc('http://x/library/a.png', 'http://x')).toBe('/library/a.png');
    });
});
