/**
 * Arrange notes — the pure half of the reader's notes board.
 *
 * One board per book: copies of the book's notes placed on a free canvas,
 * pictures beside them, lines drawn between cards (with a word on the line
 * if wanted) and freehand strokes over the lot. The notes themselves stay
 * where they are (useNotes); a card on the board only points at one by id,
 * so editing or deleting the note shows through on the board.
 *
 * Everything here is data and arithmetic — no DOM, no React — so it can be
 * tested on its own; NotesBoardView is the DOM and useNotesBoard the saving.
 */

import type { Chapter, Note } from './types';

export const NB_DRAG_MIME = 'application/x-bkr-board-note';

/** Query flags that mirror the mode: ?arrange=notes, plus the chapter chip picked. */
export const ARRANGE_PARAM = 'arrange';
export const ARRANGE_VALUE = 'notes';
export const ARRANGE_CH_PARAM = 'arrangeCh';

export const CARD_W = 240;
export const CARD_MIN_W = 150;
export const CARD_MIN_H = 60;
export const IMAGE_W = 240;
export const BOARD_MARGIN = 400;
export const MIN_BOARD_W = 1600;
export const MIN_BOARD_H = 1200;
/** Keep a stroke's points this far apart — a pen reports hundreds a second. */
export const STROKE_MIN_STEP = 2;
export const ERASE_RADIUS = 12;
export const STROKE_POINTS_MAX = 4000;

export const PEN_COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#0090ff', '#6e56cf', '#8d8d8d', '#1b1b1b'] as const;
export const PEN_WIDTHS = [2, 4, 8] as const;

export type BoardTool = 'select' | 'connect' | 'draw' | 'erase';

export interface BoardNoteItem {
    id: string;
    kind: 'note';
    noteId: string;
    x: number;
    y: number;
    w: number;
    /** Null: the card is as tall as its text. */
    h: number | null;
}

export interface BoardImageItem {
    id: string;
    kind: 'image';
    /** A saved note image (/api/me/note-images/…), a book image (/library/…) or an https URL. */
    src: string;
    x: number;
    y: number;
    w: number;
    h: number | null;
    caption?: string;
}

export type BoardItem = BoardNoteItem | BoardImageItem;

export interface BoardLink {
    id: string;
    from: string;
    to: string;
    label?: string;
}

export interface BoardStroke {
    id: string;
    color: string;
    width: number;
    points: [number, number][];
}

export interface NotesBoard {
    items: BoardItem[];
    links: BoardLink[];
    strokes: BoardStroke[];
    updatedAt?: string | null;
}

export const emptyBoard = (): NotesBoard => ({ items: [], links: [], strokes: [] });

export const isEmptyBoard = (b: NotesBoard) => b.items.length + b.links.length + b.strokes.length === 0;

let seq = 0;
export const newId = (prefix = 'b') => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * A board read from storage or the server, with every key present and every
 * number a number. Anything that is not a board (null, an old shape, junk)
 * comes back empty rather than throwing.
 */
export function normalizeBoard(raw: unknown): NotesBoard {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const items: BoardItem[] = [];
    for (const it of Array.isArray(r.items) ? (r.items as Record<string, unknown>[]) : []) {
        if (!it || typeof it !== 'object') continue;
        const base = { id: str(it.id) || newId(), x: Math.max(0, num(it.x, 0)), y: Math.max(0, num(it.y, 0)) };
        const h = it.h === null || it.h === undefined ? null : Math.max(CARD_MIN_H, num(it.h, CARD_MIN_H));
        if (it.kind === 'image' && str(it.src)) {
            items.push({ ...base, kind: 'image', src: str(it.src), w: Math.max(CARD_MIN_W, num(it.w, IMAGE_W)), h, caption: str(it.caption) || undefined });
        } else if ((it.kind === 'note' || it.kind === undefined) && str(it.noteId)) {
            items.push({ ...base, kind: 'note', noteId: str(it.noteId), w: Math.max(CARD_MIN_W, num(it.w, CARD_W)), h });
        }
    }
    const ids = new Set(items.map((i) => i.id));
    const links: BoardLink[] = [];
    for (const l of Array.isArray(r.links) ? (r.links as Record<string, unknown>[]) : []) {
        if (!l || typeof l !== 'object') continue;
        const from = str(l.from);
        const to = str(l.to);
        if (!ids.has(from) || !ids.has(to) || from === to) continue;
        links.push({ id: str(l.id) || newId('l'), from, to, label: str(l.label) || undefined });
    }
    const strokes: BoardStroke[] = [];
    for (const s of Array.isArray(r.strokes) ? (r.strokes as Record<string, unknown>[]) : []) {
        if (!s || typeof s !== 'object' || !Array.isArray(s.points)) continue;
        const points: [number, number][] = [];
        for (const p of s.points as unknown[]) {
            if (Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])) points.push([+p[0], +p[1]]);
            if (points.length >= STROKE_POINTS_MAX) break;
        }
        if (points.length === 0) continue;
        strokes.push({ id: str(s.id) || newId('s'), color: str(s.color) || PEN_COLORS[0], width: Math.min(32, Math.max(1, num(s.width, 3))), points });
    }
    return { items, links, strokes, updatedAt: str(r.updatedAt) || null };
}

// --- chapters & notes ----------------------------------------------------------

export interface ChapterCount {
    index: number;
    title: string;
    count: number;
}

export const chapterTitleOf = (chapters: Chapter[], idx: number) => chapters[idx]?.title?.trim() || `Chapter ${idx + 1}`;

/** Every chapter in order, with how many notes it holds. A note with a chapter the book no longer has is counted under its own number. */
export function chapterCounts(chapters: Chapter[], notes: Note[]): ChapterCount[] {
    const counts = new Map<number, number>();
    for (const n of notes) counts.set(n.chapterIndex, (counts.get(n.chapterIndex) ?? 0) + 1);
    const out: ChapterCount[] = chapters.map((_, i) => ({ index: i, title: chapterTitleOf(chapters, i), count: counts.get(i) ?? 0 }));
    for (const [idx, count] of counts) {
        if (idx >= chapters.length || idx < 0) out.push({ index: idx, title: `Chapter ${idx + 1}`, count });
    }
    return out.sort((a, b) => a.index - b.index);
}

/** The chapter a freshly opened board should show: the one asked for, else the first with notes, else the first. */
export function defaultChapter(counts: ChapterCount[], wanted: number | null): number {
    if (wanted !== null && counts.some((c) => c.index === wanted)) return wanted;
    const first = counts.find((c) => c.count > 0) ?? counts[0];
    return first ? first.index : 0;
}

/** One chapter's notes in reading order. */
export function notesOfChapter(notes: Note[], chapterIndex: number): Note[] {
    return notes
        .filter((n) => n.chapterIndex === chapterIndex)
        .sort((a, b) => (a.sentenceIndex ?? -1) - (b.sentenceIndex ?? -1) || a.createdAt.localeCompare(b.createdAt));
}

/** Which notes already have a card on the board. */
export function placedNoteIds(board: NotesBoard): Set<string> {
    const s = new Set<string>();
    for (const it of board.items) if (it.kind === 'note') s.add(it.noteId);
    return s;
}

/** Cards whose note has gone (deleted, or in the trash) — shown as ghosts, not dropped: an undelete brings them back. */
export function orphanItemIds(board: NotesBoard, notes: Note[]): Set<string> {
    const have = new Set(notes.map((n) => n.id));
    const s = new Set<string>();
    for (const it of board.items) if (it.kind === 'note' && !have.has(it.noteId)) s.add(it.id);
    return s;
}

// --- placing ----------------------------------------------------------------------

/** Where the next card goes when nothing says where: under the lowest card, in the first column. */
export function nextSpot(board: NotesBoard, sizes: Map<string, { w: number; h: number }> = new Map()): { x: number; y: number } {
    if (board.items.length === 0) return { x: 40, y: 40 };
    let bottom = 0;
    for (const it of board.items) {
        const h = sizes.get(it.id)?.h ?? it.h ?? 120;
        bottom = Math.max(bottom, it.y + h);
    }
    return { x: 40, y: Math.round(bottom + 24) };
}

/** Put a note on the board. A note already there is not copied twice: its card is returned instead. */
export function addNoteItem(board: NotesBoard, noteId: string, at: { x: number; y: number }): { board: NotesBoard; item: BoardNoteItem; added: boolean } {
    const existing = board.items.find((it): it is BoardNoteItem => it.kind === 'note' && it.noteId === noteId);
    if (existing) return { board, item: existing, added: false };
    const item: BoardNoteItem = { id: newId(), kind: 'note', noteId, x: Math.max(0, Math.round(at.x)), y: Math.max(0, Math.round(at.y)), w: CARD_W, h: null };
    return { board: { ...board, items: [...board.items, item] }, item, added: true };
}

export function addImageItem(board: NotesBoard, src: string, at: { x: number; y: number }, size?: { w: number; h: number }): { board: NotesBoard; item: BoardImageItem } {
    const item: BoardImageItem = {
        id: newId(),
        kind: 'image',
        src,
        x: Math.max(0, Math.round(at.x)),
        y: Math.max(0, Math.round(at.y)),
        w: size ? Math.max(CARD_MIN_W, Math.round(size.w)) : IMAGE_W,
        h: size ? Math.max(CARD_MIN_H, Math.round(size.h)) : null,
    };
    return { board: { ...board, items: [...board.items, item] }, item };
}

export function patchItem(board: NotesBoard, id: string, patch: Partial<Omit<BoardNoteItem, 'id' | 'kind'>> & Partial<Omit<BoardImageItem, 'id' | 'kind'>>): NotesBoard {
    return { ...board, items: board.items.map((it) => (it.id === id ? ({ ...it, ...patch } as BoardItem) : it)) };
}

/** Taking a card off the board takes its lines with it. */
export function removeItem(board: NotesBoard, id: string): NotesBoard {
    return {
        ...board,
        items: board.items.filter((it) => it.id !== id),
        links: board.links.filter((l) => l.from !== id && l.to !== id),
    };
}

// --- links --------------------------------------------------------------------------

/** A line between two cards. One per pair, whichever way it was drawn; none from a card to itself. */
export function addLink(board: NotesBoard, from: string, to: string): { board: NotesBoard; link: BoardLink | null } {
    if (from === to) return { board, link: null };
    const have = board.items.map((i) => i.id);
    if (!have.includes(from) || !have.includes(to)) return { board, link: null };
    const dup = board.links.find((l) => (l.from === from && l.to === to) || (l.from === to && l.to === from));
    if (dup) return { board, link: dup };
    const link: BoardLink = { id: newId('l'), from, to };
    return { board: { ...board, links: [...board.links, link] }, link };
}

export function setLinkLabel(board: NotesBoard, id: string, label: string): NotesBoard {
    const clean = label.trim().slice(0, 200);
    return { ...board, links: board.links.map((l) => (l.id === id ? { ...l, label: clean || undefined } : l)) };
}

export function removeLink(board: NotesBoard, id: string): NotesBoard {
    return { ...board, links: board.links.filter((l) => l.id !== id) };
}

export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

/**
 * The line between two cards, from the edge of one to the edge of the other
 * (a line into the middle of a card would be hidden under it). A slight
 * curve so two lines through the same gap can be told apart.
 */
export function linkPath(a: Rect, b: Rect): { d: string; mid: [number, number] } {
    const ac: [number, number] = [a.x + a.w / 2, a.y + a.h / 2];
    const bc: [number, number] = [b.x + b.w / 2, b.y + b.h / 2];
    const p = edgePoint(a, bc);
    const q = edgePoint(b, ac);
    const mx = (p[0] + q[0]) / 2;
    const my = (p[1] + q[1]) / 2;
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy) || 1;
    // Control point a little off the straight line, to the right of travel
    const bend = Math.min(40, len * 0.15);
    const cx = mx - (dy / len) * bend;
    const cy = my + (dx / len) * bend;
    // The curve's own midpoint (t = 0.5) is where the label sits
    const mid: [number, number] = [0.25 * p[0] + 0.5 * cx + 0.25 * q[0], 0.25 * p[1] + 0.5 * cy + 0.25 * q[1]];
    return { d: `M${r1(p[0])} ${r1(p[1])} Q${r1(cx)} ${r1(cy)} ${r1(q[0])} ${r1(q[1])}`, mid };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Where a line from the rect's centre towards `toward` leaves the rect. */
export function edgePoint(r: Rect, toward: [number, number]): [number, number] {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const dx = toward[0] - cx;
    const dy = toward[1] - cy;
    if (dx === 0 && dy === 0) return [cx, cy];
    const sx = dx !== 0 ? r.w / 2 / Math.abs(dx) : Infinity;
    const sy = dy !== 0 ? r.h / 2 / Math.abs(dy) : Infinity;
    const t = Math.min(sx, sy);
    return [cx + dx * t, cy + dy * t];
}

// --- strokes ------------------------------------------------------------------------

/** Append a point to the stroke being drawn, unless it is on top of the last one. */
export function extendStroke(points: [number, number][], p: [number, number]): [number, number][] {
    if (points.length >= STROKE_POINTS_MAX) return points;
    const last = points[points.length - 1];
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < STROKE_MIN_STEP) return points;
    return [...points, [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]];
}

export function addStroke(board: NotesBoard, color: string, width: number, points: [number, number][]): NotesBoard {
    if (points.length === 0) return board;
    return { ...board, strokes: [...board.strokes, { id: newId('s'), color, width, points }] };
}

/** The SVG path of a stroke: a dot for a tap, a polyline otherwise. */
export function strokePath(points: [number, number][]): string {
    if (points.length === 0) return '';
    if (points.length === 1) return `M${points[0][0]} ${points[0][1]} l0.01 0`;
    return 'M' + points.map((p) => `${p[0]} ${p[1]}`).join(' L');
}

/** Distance from a point to a segment. */
function segDist(p: [number, number], a: [number, number], b: [number, number]): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    let t = l2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function strokeNear(s: BoardStroke, p: [number, number], radius = ERASE_RADIUS): boolean {
    const r = radius + s.width / 2;
    if (s.points.length === 1) return Math.hypot(p[0] - s.points[0][0], p[1] - s.points[0][1]) <= r;
    for (let i = 1; i < s.points.length; i++) if (segDist(p, s.points[i - 1], s.points[i]) <= r) return true;
    return false;
}

/** The eraser: every stroke passing within reach of the point goes. */
export function eraseAt(board: NotesBoard, p: [number, number], radius = ERASE_RADIUS): NotesBoard {
    const keep = board.strokes.filter((s) => !strokeNear(s, p, radius));
    return keep.length === board.strokes.length ? board : { ...board, strokes: keep };
}

export const clearStrokes = (board: NotesBoard): NotesBoard => (board.strokes.length ? { ...board, strokes: [] } : board);

// --- the canvas -----------------------------------------------------------------------

/** How big the scrollable canvas is: everything on it plus room to grow, never smaller than a screenful. */
export function boardSize(board: NotesBoard, sizes: Map<string, { w: number; h: number }> = new Map()): { w: number; h: number } {
    let w = 0;
    let h = 0;
    for (const it of board.items) {
        const s = sizes.get(it.id);
        w = Math.max(w, it.x + (s?.w ?? it.w));
        h = Math.max(h, it.y + (s?.h ?? it.h ?? 120));
    }
    for (const s of board.strokes) {
        for (const [x, y] of s.points) {
            w = Math.max(w, x);
            h = Math.max(h, y);
        }
    }
    return { w: Math.max(MIN_BOARD_W, Math.ceil(w + BOARD_MARGIN)), h: Math.max(MIN_BOARD_H, Math.ceil(h + BOARD_MARGIN)) };
}

// --- the address ----------------------------------------------------------------------

export const hasArrangeFlag = (search: string) => new URLSearchParams(search).get(ARRANGE_PARAM) === ARRANGE_VALUE;

/** The chapter chip the address asks for, or null. */
export function arrangeChapterFrom(search: string): number | null {
    const v = new URLSearchParams(search).get(ARRANGE_CH_PARAM);
    if (v === null || v === '') return null;
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Mirror the mode (and the chapter shown) into the URL so a reload or a shared link opens the same board. */
export function withArrangeFlag(url: URL, on: boolean, chapter: number | null = null): URL {
    const next = new URL(url.href);
    if (on) {
        next.searchParams.set(ARRANGE_PARAM, ARRANGE_VALUE);
        if (chapter !== null) next.searchParams.set(ARRANGE_CH_PARAM, String(chapter));
        else next.searchParams.delete(ARRANGE_CH_PARAM);
    } else {
        next.searchParams.delete(ARRANGE_PARAM);
        next.searchParams.delete(ARRANGE_CH_PARAM);
    }
    return next;
}

// --- drops ------------------------------------------------------------------------------

/** What a drop onto the board brought: a card from the column, an image URL, or nothing we take. */
export type BoardDrop = { kind: 'note'; noteId: string } | { kind: 'image'; src: string } | null;

const IMAGE_URL_RE = /\.(png|jpe?g|webp|gif|svg|avif)(\?|#|$)/i;

/**
 * Read a drop. Book images arrive as an <img> in text/html with a same-origin
 * src (used as is); a picture dragged from another site as a URL (https only
 * — the server copies it). A note card from the column carries its own type.
 */
export function readBoardDrop(types: readonly string[], getData: (type: string) => string, origin = ''): BoardDrop {
    if (types.includes(NB_DRAG_MIME)) {
        try {
            const p = JSON.parse(getData(NB_DRAG_MIME)) as { noteId?: string };
            if (p && typeof p.noteId === 'string') return { kind: 'note', noteId: p.noteId };
        } catch {
            /* fall through */
        }
        return null;
    }
    if (types.includes('text/html')) {
        const m = /<img[^>]+src\s*=\s*["']([^"']+)["']/i.exec(getData('text/html'));
        if (m) {
            const src = imageSrc(m[1], origin);
            return src ? { kind: 'image', src } : null;
        }
    }
    for (const t of ['text/uri-list', 'text/plain']) {
        if (!types.includes(t)) continue;
        const line = getData(t)
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => l && !l.startsWith('#'));
        if (line && (IMAGE_URL_RE.test(line) || /^https?:\/\//i.test(line))) {
            const src = imageSrc(line, origin);
            if (src) return { kind: 'image', src };
        }
    }
    return null;
}

/** A same-origin image keeps its path; a foreign one keeps its https URL (to be copied); anything else is refused. */
export function imageSrc(raw: string, origin = ''): string | null {
    const s = raw.trim();
    if (!s) return null;
    if (s.startsWith('data:')) return s.startsWith('data:image/') ? s : null;
    if (s.startsWith('/')) return s;
    if (origin && s.startsWith(origin + '/')) return s.slice(origin.length);
    if (/^https:\/\//i.test(s)) return s;
    return null;
}

/** A picture copied to the account's own store, or one of the book's own — no upload needed. */
export const isLocalImage = (src: string) => src.startsWith('/');
