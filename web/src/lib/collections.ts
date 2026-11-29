// Collections: the pure half of public/js/collections.js — sort order, due
// labels, membership and picker filtering, the drag payload format. No DOM,
// no network; the store (hooks/useCollections.ts) and the components build
// on these.

import type { BookSummary, Collection, CollectionTask, CollectionVisibility } from './types';

export const PRIORITY = ['', 'Low', 'Medium', 'High'] as const;

export const VISIBILITY: { value: CollectionVisibility; label: string }[] = [
    { value: 'private', label: 'Only me' },
    { value: 'connections', label: 'My connections' },
    { value: 'public', label: 'Public page' },
];

/** Priority dot title: "High priority" / "No priority". */
export function priorityTitle(p: number): string {
    return PRIORITY[p] ? `${PRIORITY[p]} priority` : 'No priority';
}

/** The page key prefix: <body data-coll-store> ('library' | 'page' | 'browse'), default 'library'. */
export function collStore(): string {
    if (typeof document === 'undefined' || !document.body) return 'library';
    return document.body.dataset.collStore || 'library';
}

/** `<store>-coll-<k>`: the localStorage key for a piece of per-page dock/panel state. */
export function collKey(k: string): string {
    return `${collStore()}-coll-${k}`;
}

// ---- dates ---------------------------------------------------------------

export function today(): string {
    return new Date().toISOString().slice(0, 10);
}

/** 'overdue' / 'due-today' / '' for a YYYY-MM-DD due date (nothing once done). */
export function dueClass(date: string | null | undefined, done?: boolean, t: string = today()): string {
    if (!date || done) return '';
    if (date < t) return 'overdue';
    if (date === t) return 'due-today';
    return '';
}

/** today / tomorrow / yesterday / 3d overdue / in 5d / Oct 24 */
export function dueLabel(date: string | null | undefined, t: string = today()): string {
    if (!date) return '';
    const d = new Date(date + 'T00:00:00');
    const days = Math.round((d.getTime() - new Date(t + 'T00:00:00').getTime()) / 86400000);
    if (days === 0) return 'today';
    if (days === 1) return 'tomorrow';
    if (days === -1) return 'yesterday';
    if (days < 0) return `${-days}d overdue`;
    if (days < 14) return `in ${days}d`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "opened Nd ago" from an ISO timestamp: the due label read backwards. */
export function openedLabel(iso: string | null | undefined, t: string = today()): string {
    if (!iso) return '';
    return dueLabel(iso.slice(0, 10), t).replace(/d overdue$/, 'd ago');
}

// ---- collections ---------------------------------------------------------

/** /collection/<id>-<slug>: the collection's own page. The server reads the leading id only. */
export function pageHref(c: { id: number; name?: string }): string {
    const slug = String(c.name || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
    return `/collection/${c.id}${slug ? '-' + slug : ''}`;
}

/** The id in a /collection/<id>-<slug> path segment (or a bare id), or null. */
export function parsePageId(segment: string | undefined | null): number | null {
    const m = String(segment || '').match(/^(\d+)/);
    const id = m ? parseInt(m[1], 10) : NaN;
    return id > 0 ? id : null;
}

/** Priority desc, then collections with a due date first, then due date, then name. Sorts in place and returns the list. */
export function sortCollections<T extends Pick<Collection, 'priority' | 'dueDate' | 'name'>>(list: T[]): T[] {
    return list.sort(
        (a, b) =>
            b.priority - a.priority ||
            (a.dueDate ? 0 : 1) - (b.dueDate ? 0 : 1) ||
            (a.dueDate || '').localeCompare(b.dueDate || '') ||
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );
}

/** Hidden collections are left out unless shown — except the one being filtered on. */
export function visibleCollections(all: Collection[], showHidden: boolean, currentId: number | null): Collection[] {
    return all.filter((c) => showHidden || !c.hidden || c.id === currentId);
}

/** Name or description contains the query (case-insensitive); everything on an empty query. */
export function matchesQuery(c: Pick<Collection, 'name' | 'description'>, q: string): boolean {
    const s = q.trim().toLowerCase();
    return !s || c.name.toLowerCase().includes(s) || (c.description || '').toLowerCase().includes(s);
}

/** The first non-blank line of a description. */
export function firstLine(text: string | null | undefined): string {
    return (
        (text || '')
            .split('\n')
            .map((s) => s.trim())
            .find(Boolean) || ''
    );
}

export function openTasks(c: Pick<Collection, 'tasks'>): CollectionTask[] {
    return (c.tasks || []).filter((t) => !t.done);
}

/** The collection's own due date, else the earliest due date among its open tasks. */
export function effectiveDue(c: Pick<Collection, 'tasks' | 'dueDate'>): string | null {
    if (c.dueDate) return c.dueDate;
    const next = openTasks(c)
        .map((t) => t.dueDate)
        .filter((d): d is string => !!d)
        .sort()[0];
    return next || null;
}

/** Items shown on a dock row: books that are in the library plus every file. */
export function itemCount(c: Pick<Collection, 'bookIds' | 'files'>, knownBookIds?: Set<string>): number {
    const books = knownBookIds ? c.bookIds.filter((id) => knownBookIds.has(id)).length : c.bookIds.length;
    return books + (c.files || []).length;
}

export function plural(n: number, word: string): string {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// ---- membership (pill / picker) ------------------------------------------

/** What a pill stands for: a library book, or a not-yet-imported file. */
export interface ItemRef {
    bookId?: string;
    path?: string;
    name?: string;
}

export function refKey(ref: ItemRef): string {
    return `${ref.bookId || ''}|${ref.bookId ? '' : ref.path || ''}`;
}

export function refLists(ref: ItemRef): { ids: string[]; paths: string[] } {
    return { ids: ref.bookId ? [ref.bookId] : [], paths: !ref.bookId && ref.path ? [ref.path] : [] };
}

export function membershipsOf(all: Collection[], ref: ItemRef): Collection[] {
    return all.filter(
        (c) =>
            (!!ref.bookId && c.bookIds.includes(ref.bookId)) ||
            (!!ref.path && (c.files || []).some((x) => x.path === ref.path)),
    );
}

export function exactMatch(all: Collection[], name: string): Collection | null {
    const n = name.trim().toLowerCase();
    return all.find((c) => c.name.toLowerCase() === n) || null;
}

/**
 * Rows of the "+ collection" picker: every collection the item is in plus the
 * non-hidden ones, narrowed by the typed text. `create` says whether a
 * "Create <q>" row belongs on top (text typed, no collection named exactly that).
 */
export function pickerRows(all: Collection[], ref: ItemRef, q: string): { rows: Collection[]; inIds: Set<string | number>; create: boolean } {
    const s = q.trim();
    const inIds = new Set<string | number>(membershipsOf(all, ref).map((c) => c.id));
    const rows = all.filter((c) => (!c.hidden || inIds.has(c.id)) && (!s || c.name.toLowerCase().includes(s.toLowerCase())));
    return { rows, inIds, create: !!s && !exactMatch(all, s) };
}

// ---- books -----------------------------------------------------------------

const opened = (b: Pick<BookSummary, 'lastOpened'>) => new Date(b.lastOpened || 0).getTime();

/** Most recently opened first. Returns a new array. */
export function sortByLastOpened<T extends Pick<BookSummary, 'lastOpened'>>(books: T[]): T[] {
    return books.slice().sort((a, b) => opened(b) - opened(a));
}

/** Multi-word title/author match: every word must appear somewhere. */
export function bookMatches(b: Pick<BookSummary, 'title' | 'author'>, q: string): boolean {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = `${b.title || ''} ${b.author || ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
}

/** "+ book" picker candidates: library books not yet in the collection, matching the text, recently opened first. */
export function bookPickerRows<T extends BookSummary>(books: T[], c: Pick<Collection, 'bookIds'>, q: string): T[] {
    const inIds = new Set(c.bookIds);
    return sortByLastOpened(books.filter((b) => !inIds.has(b.id) && bookMatches(b, q)));
}

export const PANEL_SORTS = ['opened', 'added', 'title', 'author', 'progress', 'noted'] as const;
export type PanelSort = (typeof PANEL_SORTS)[number];

export function isPanelSort(v: string | null | undefined): v is PanelSort {
    return (PANEL_SORTS as readonly string[]).includes(v || '');
}

const byTitle = (a: BookSummary, b: BookSummary) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
const SORTS: Record<PanelSort, (a: BookSummary, b: BookSummary, c: Collection) => number> = {
    opened: (a, b) => opened(b) - opened(a),
    added: (a, b, c) => (c.added?.[b.id] || '').localeCompare(c.added?.[a.id] || ''),
    title: byTitle,
    author: (a, b) => (a.author || '').localeCompare(b.author || '', undefined, { sensitivity: 'base' }) || byTitle(a, b),
    progress: (a, b) => (b.progressPercent || 0) - (a.progressPercent || 0),
    noted: (a, b, c) => (c.notes?.[b.id] ? 1 : 0) - (c.notes?.[a.id] ? 1 : 0) || opened(b) - opened(a),
};

/** The collection's books that are in the library, in the panel's chosen order. */
export function panelMembers<T extends BookSummary>(c: Collection, byBook: Map<string, T>, sort: string): T[] {
    const cmp = SORTS[isPanelSort(sort) ? sort : 'opened'];
    return c.bookIds
        .map((id) => byBook.get(id))
        .filter((b): b is T => !!b)
        .sort((a, b) => cmp(a, b, c));
}

/** The drawer's member list: most recently opened first, so "resume" is the top item. */
export function drawerMembers<T extends BookSummary>(c: Pick<Collection, 'bookIds'>, byBook: Map<string, T>): T[] {
    return sortByLastOpened(c.bookIds.map((id) => byBook.get(id)).filter((b): b is T => !!b));
}

// ---- drag payloads ---------------------------------------------------------

export interface DropRefs {
    bookIds: string[];
    paths: string[];
}

/**
 * What a drop carries: a JSON array of book ids (grid cards), shelf tokens
 * ('b:<id>' per book, shelf view), or {path, name, bookId?} objects (the
 * browse page, one bare object per drag — bookId set when already imported).
 */
export function readDropData(dt: Pick<DataTransfer, 'getData'>): DropRefs | null {
    let items: unknown;
    try {
        const shelf = dt.getData('text/shelf-tokens');
        items = shelf
            ? (JSON.parse(shelf) as unknown[]).filter((t) => typeof t === 'string' && t.startsWith('b:')).map((t) => (t as string).slice(2))
            : JSON.parse(dt.getData('text/plain'));
    } catch {
        return null;
    }
    if (items && typeof items === 'object' && !Array.isArray(items)) items = [items];
    if (!Array.isArray(items)) return null;
    const objs = items.filter((x): x is { path?: string; bookId?: string } => !!x && typeof x === 'object');
    return {
        bookIds: [...items.filter((x): x is string => typeof x === 'string'), ...objs.map((x) => x.bookId).filter((x): x is string => !!x)],
        paths: objs.filter((x) => x.path && !x.bookId).map((x) => x.path as string),
    };
}

/** The dock row / drawer / strip drop handlers all accept the same payloads. */
export function dropHasPayload(dt: Pick<DataTransfer, 'types'>): boolean {
    const types = Array.from(dt.types || []);
    return types.includes('text/plain') || types.includes('text/shelf-tokens');
}

/** The grid's empty message, which depends on whether a collection is the filter. */
export function emptyMessage(o: { filtered: boolean; collection: boolean }): string {
    if (!o.filtered && !o.collection) return 'No books in your library.';
    if (o.collection && !o.filtered) return 'This collection has no books yet. Drag books onto it in the dock.';
    return 'No books match this filter.';
}

/** The confirm text before deleting a collection. */
export function deleteConfirm(c: Pick<Collection, 'name' | 'bookIds' | 'files'>): string {
    const n = c.bookIds.length + (c.files || []).length;
    return `Delete the collection “${c.name}”?` + (n ? ` The ${n} item${n === 1 ? '' : 's'} in it stay in the library.` : '');
}
