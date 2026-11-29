// Pure helpers for the Arrange board: ordering the shelf list, the geometry
// of groups on the board, resolving a drop, and the two view filters. No DOM
// here — ArrangePage owns the rendering, this owns the rules.

import type { ArrangeGroup, ArrangeItem, ArrangeLayout } from './apiPages';

export type { ArrangeGroup, ArrangeItem, ArrangeLayout };

export const DEFAULT_W = 300;
export const DEFAULT_H = 240;
export const MIN_W = 160;
export const MIN_H = 90;
export const TINTS = ['', 'panel2', 'ac', 'ok', 'warn', 'bad'] as const;
export const DEFAULT_LAYOUT_NAME = 'Default';
/** With 20k indexed files the whole list is too much DOM. */
export const SHELF_SHOW_MAX = 400;

export const uid = () => 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** One card per book (or file, or wish) per group. */
export const itemKey = (it: ArrangeItem) => (it.bookId ? `b:${it.bookId}` : it.wishId ? `w:${it.wishId}` : `f:${it.path}`);
export const sameItem = (a: ArrangeItem, b: ArrangeItem) => itemKey(a) === itemKey(b);

/** A layout name as typed: trimmed, single-spaced, at most 80 characters. */
export function cleanLayoutName(raw: string | null | undefined): string {
    return (raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
}

/** Fill in what an older saved layout may lack. */
export function normalizeLayout(saved: unknown): ArrangeLayout {
    const groups = Array.isArray((saved as ArrangeLayout)?.groups) ? (saved as ArrangeLayout).groups : [];
    return {
        groups: groups.map((g) => ({
            ...g,
            items: Array.isArray(g.items) ? g.items : [],
            w: g.w || DEFAULT_W,
            h: g.h || DEFAULT_H,
        })),
    };
}

/** How many groups hold this book (by id), file (by path) or wish (by id). */
export function placedCount(groups: ArrangeGroup[], key: string): number {
    let n = 0;
    for (const g of groups) for (const it of g.items) if (it.bookId === key || it.path === key || it.wishId === key) n++;
    return n;
}

// --- shelf list ---------------------------------------------------------------

export type ShelfSort = 'title' | 'added' | 'added-old' | 'opened' | 'author';

export interface ShelfEntry {
    kind: 'book' | 'file' | 'wish';
    key: string;
    title: string;
    author: string;
    dateAdded?: string | null;
    lastOpened?: string | null;
    coverUrl?: string | null;
    tags: string[];
}

const when = (s?: string | null) => (s ? new Date(s).getTime() || 0 : 0);
const byTitle = (a: ShelfEntry, b: ShelfEntry) => (a.title || '').localeCompare(b.title || '');

export const SHELF_SORTS: Record<ShelfSort, (a: ShelfEntry, b: ShelfEntry) => number> = {
    title: byTitle,
    author: (a, b) => (a.author || '').localeCompare(b.author || '') || byTitle(a, b),
    added: (a, b) => when(b.dateAdded) - when(a.dateAdded) || byTitle(a, b),
    'added-old': (a, b) => when(a.dateAdded) - when(b.dateAdded) || byTitle(a, b),
    // Never-opened books sink to the bottom
    opened: (a, b) => when(b.lastOpened) - when(a.lastOpened) || byTitle(a, b),
};

export function isShelfSort(v: string | null | undefined): v is ShelfSort {
    return !!v && Object.prototype.hasOwnProperty.call(SHELF_SORTS, v);
}

/** The filter matches title, author/folder and tags; "unplaced" hides what is on the board. */
export function filterShelf(
    entries: ShelfEntry[],
    query: string,
    onlyUnplaced: boolean,
    groups: ArrangeGroup[],
    sort: ShelfSort,
): ShelfEntry[] {
    const q = query.trim().toLowerCase();
    return entries
        .filter((b) => {
            if (q && !`${b.title} ${b.author} ${b.tags.join(' ')}`.toLowerCase().includes(q)) return false;
            if (onlyUnplaced && placedCount(groups, b.key)) return false;
            return true;
        })
        .sort(SHELF_SORTS[sort] || byTitle);
}

export function formatShelfDate(s?: string | null): string {
    const t = when(s);
    return t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
}

/** The date line under a row: the date the list is ordered by. */
export function shelfDateLine(entry: ShelfEntry, sort: ShelfSort): string {
    if (sort === 'opened') return entry.lastOpened ? 'opened ' + formatShelfDate(entry.lastOpened) : '';
    if (sort.startsWith('added')) return entry.dateAdded ? 'added ' + formatShelfDate(entry.dateAdded) : '';
    return '';
}

/** Shift-click range: every key between the anchor and the clicked row, in list order. */
export function rangeKeys(orderedKeys: string[], anchor: string, target: string): string[] {
    const a = orderedKeys.indexOf(anchor);
    const b = orderedKeys.indexOf(target);
    if (a < 0 || b < 0) return [];
    return orderedKeys.slice(Math.min(a, b), Math.max(a, b) + 1);
}

// --- board geometry -----------------------------------------------------------

/** The board grows to hold the farthest group, plus room to drop beyond it. */
export function boardSize(groups: ArrangeGroup[]): { w: number; h: number } {
    let w = 0;
    let h = 0;
    for (const g of groups) {
        w = Math.max(w, g.x + g.w);
        h = Math.max(h, g.y + g.h);
    }
    return { w: w + 400, h: h + 400 };
}

/** Groups in reading order (top to bottom, then left to right) — a sorted copy. */
export function listOrder(groups: ArrangeGroup[]): ArrangeGroup[] {
    return [...groups].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Line the groups up in rows, left to right, wrapping at `maxW`. Returns new group objects. */
export function tidy(groups: ArrangeGroup[], viewWidth: number, gap = 24): ArrangeGroup[] {
    const maxW = Math.max(600, viewWidth - gap);
    let x = gap;
    let y = gap;
    let rowH = 0;
    return groups.map((g) => {
        if (x + g.w > maxW && x > gap) {
            x = gap;
            y += rowH + gap;
            rowH = 0;
        }
        const placed = { ...g, x, y };
        x += g.w + gap;
        rowH = Math.max(rowH, g.h);
        return placed;
    });
}

/** The y just below the lowest group — where list mode puts anything new. */
export function bottomOf(groups: ArrangeGroup[]): number {
    return groups.reduce((m, g) => Math.max(m, g.y + g.h), 0);
}

/**
 * Where a new empty group goes: in list mode below the lowest group; on the
 * board at the top-left of the view, nudged past anything already there.
 */
export function newGroupSpot(
    groups: ArrangeGroup[],
    listMode: boolean,
    scroll: { left: number; top: number },
): { x: number; y: number } {
    if (listMode) return { x: 24, y: bottomOf(groups) + 24 };
    let x = scroll.left + 24;
    let y = scroll.top + 24;
    while (groups.some((g) => Math.abs(g.x - x) < 30 && Math.abs(g.y - y) < 30)) {
        x += 36;
        y += 36;
    }
    return { x, y };
}

export const wishId = () => 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** A wish as typed: title required (single-spaced, ≤300), author optional (≤200). */
export function cleanWish(title: string | null | undefined, author: string | null | undefined): { title: string; author: string } | null {
    const t = (title ?? '').trim().replace(/\s+/g, ' ').slice(0, 300);
    if (!t) return null;
    return { title: t, author: (author ?? '').trim().replace(/\s+/g, ' ').slice(0, 200) };
}

export function makeGroup(opts: Partial<ArrangeGroup> & { items?: ArrangeItem[] }): ArrangeGroup {
    return {
        id: uid(),
        title: opts.title || '',
        desc: '',
        tint: '',
        x: Math.round(opts.x || 0),
        y: Math.round(opts.y || 0),
        w: DEFAULT_W,
        h: DEFAULT_H,
        items: opts.items || [],
    };
}

export function clampAlpha(alpha: unknown): number {
    return typeof alpha === 'number' ? Math.min(1, Math.max(0.1, alpha)) : 1;
}

// --- drag payloads and drops --------------------------------------------------

export const DRAG_MIME = 'application/x-arrange';

export type DragPayload =
    | { kind: 'book'; bookId: string }
    | { kind: 'file'; path: string; name?: string }
    | { kind: 'wish'; wishId: string }
    | { kind: 'card'; groupId: string; index: number }
    | { kind: 'multi'; items: DragPayload[] };

export interface DropResult {
    groups: ArrangeGroup[];
    /** What landed in the target (or what a new group should hold). */
    items: ArrangeItem[];
}

/**
 * Resolve a drop. For a drop *into* a group, `target` names it and `at` is the
 * index of the card dropped on (or the end). For a drop on empty board space,
 * `target` is null and the caller makes a group from `items`. A moved card is
 * taken out of its old group; a book already in the target is skipped. The
 * groups array and every touched group are new objects.
 */
export function dropItems(
    groups: ArrangeGroup[],
    data: DragPayload | null,
    target: { groupId: string; at: number } | null,
): DropResult {
    if (!data) return { groups, items: [] };
    const next = groups.map((g) => ({ ...g, items: [...g.items] }));
    const targetGroup = target ? next.find((g) => g.id === target.groupId) || null : null;
    if (target && !targetGroup) return { groups, items: [] };
    let at = target ? target.at : 0;

    const take = (d: DragPayload): ArrangeItem | null => {
        if (d.kind === 'book') {
            if (targetGroup && targetGroup.items.some((it) => it.bookId === d.bookId)) return null;
            return { bookId: d.bookId, note: '' };
        }
        if (d.kind === 'file') {
            if (!d.path || (targetGroup && targetGroup.items.some((it) => it.path === d.path))) return null;
            return { path: d.path, name: d.name || '', note: '' };
        }
        if (d.kind === 'wish') {
            if (!d.wishId || (targetGroup && targetGroup.items.some((it) => it.wishId === d.wishId))) return null;
            return { wishId: d.wishId, note: '' };
        }
        if (d.kind === 'card') {
            const from = next.find((g) => g.id === d.groupId);
            if (!from) return null;
            const it = from.items[d.index];
            if (!it) return null;
            if (targetGroup && targetGroup !== from && targetGroup.items.some((x) => sameItem(x, it))) return null;
            from.items.splice(d.index, 1);
            // Index of the card dropped on, read before the move disturbed the list
            if (targetGroup === from && at > d.index) at--;
            return it;
        }
        return null;
    };

    const items: ArrangeItem[] = [];
    const list = data.kind === 'multi' ? data.items || [] : [data];
    for (const d of list) {
        const it = take(d);
        if (it && !items.some((x) => itemKey(x) === itemKey(it))) items.push(it);
    }
    if (!items.length) return { groups, items: [] };
    if (targetGroup) targetGroup.items.splice(Math.min(at, targetGroup.items.length), 0, ...items);
    return { groups: next, items };
}

// --- the second toolbar row: filters that only hide ---------------------------

export interface BoardFilterResult {
    hiddenGroups: Set<string>;
    /** `${groupId}|${itemKey}` */
    hiddenCards: Set<string>;
    groupsShown: number;
    cardsShown: number;
    cardsTotal: number;
}

export const cardSearchText = (title: string, tags: string[], note: string) =>
    `${title} ${tags.join(' ')} ${note || ''}`.toLowerCase();

/**
 * Which groups and cards the filters hide. `pinned` holds groups and cards the
 * user dropped while a filter was on — they stay visible even though they do
 * not match, otherwise a fresh group would vanish mid-gesture. With a card
 * filter on, a group with nothing left to show goes too.
 */
export function applyBoardFilters(
    groups: ArrangeGroup[],
    groupQuery: string,
    cardQuery: string,
    pinned: Set<string>,
    searchOf: (it: ArrangeItem) => string,
): BoardFilterResult {
    const gq = groupQuery.trim().toLowerCase();
    const cq = cardQuery.trim().toLowerCase();
    const hiddenGroups = new Set<string>();
    const hiddenCards = new Set<string>();
    let groupsShown = 0;
    let cardsShown = 0;
    let cardsTotal = 0;
    for (const g of groups) {
        let visibleCards = 0;
        for (const it of g.items) {
            const key = `${g.id}|${itemKey(it)}`;
            const hit = pinned.has(key) || !cq || searchOf(it).includes(cq);
            cardsTotal++;
            if (hit) visibleCards++;
            else hiddenCards.add(key);
        }
        const nameHit = !gq || `${g.title} ${g.desc || ''}`.toLowerCase().includes(gq);
        const show = pinned.has(g.id) || (nameHit && (!cq || visibleCards > 0));
        if (show) {
            groupsShown++;
            cardsShown += visibleCards;
        } else hiddenGroups.add(g.id);
    }
    return { hiddenGroups, hiddenCards, groupsShown, cardsShown, cardsTotal };
}

export function boardCountText(r: BoardFilterResult, total: number, active: boolean): string {
    return active ? `${r.groupsShown} of ${total} groups · ${r.cardsShown} of ${r.cardsTotal} cards` : '';
}

/** Scroll memory: the board keeps one position per layout, and another for list mode. */
export const boardScrollKey = (layoutName: string, listMode: boolean) => `board:${layoutName}${listMode ? ':list' : ''}`;
