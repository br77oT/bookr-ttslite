// Shelf view, the pure half: port of public/js/shelf.js without the DOM.
//
// The library as fake book spines standing on shelves. Each book's colour,
// width and lettering come from the server (utils/spine.js) and are stored on
// the book record, so a book keeps the same spine every time. Beyond plain
// spines the shelf mixes in, deterministically per book id, a few face-front
// books (the cover with a caption) and small piles of books lying flat.
//
// Two editable modes plus a list:
//   auto   — the arrangement is seeded-random, the order comes from the sort
//            dropdown (title / published year / last read / most read)
//   custom — the reader owns the order: drag to rearrange, × to hide a book,
//            and blank spaces or pictures can be slotted between books.
//            All of it is kept in localStorage (per browser).
//   list   — one text row per book.
//
// Rows are packed here rather than left to flex-wrap: a shelf needs a board
// under exactly the books standing on it, which means knowing where each row
// breaks. ShelfView.tsx re-packs on resize.

import { store } from './storage';
import { displayTitle } from './titles';
import type { BookSpine, BookSummary } from './types';

// Enough of a gap that a full row does not touch the shelf's end boards
export const SIDE_PADDING = 24;

// .shelf-books' height in px — mirrors the CSS, and only used to work out
// how much shelf a leaning book needs beside it, so it need not be exact.
export const ROW_HEIGHT = 276; // 17.25rem

// ------------------------------------------------- prefs & persistence
export const MODE_KEY = 'shelf-mode'; // 'auto' | 'custom' | 'list'
export const SORT_KEY = 'shelf-sort'; // key into SORTS
export const CUSTOM_KEY = 'shelf-custom-v1'; // { order: [tokens], hidden: [ids] }
export const ASPECT_KEY = 'shelf-cover-aspects';

export type ShelfMode = 'auto' | 'custom' | 'list';
export type SortKey = 'title' | 'published' | 'lastRead' | 'mostRead';

export interface CustomShelf {
    order: string[];
    hidden: string[];
}

export function getMode(): ShelfMode {
    const m = store.get(MODE_KEY);
    return m === 'custom' || m === 'list' ? m : 'auto';
}
export function setMode(m: ShelfMode) {
    store.set(MODE_KEY, m);
}
export function getSort(): SortKey {
    const s = store.get(SORT_KEY) as SortKey | null;
    return s && SORTS[s] ? s : 'title';
}
export function setSort(s: SortKey) {
    store.set(SORT_KEY, s);
}

export function loadCustom(): CustomShelf {
    return normalizeCustom(store.getJSON<unknown>(CUSTOM_KEY, {}));
}
export function saveCustom(c: CustomShelf) {
    store.setJSON(CUSTOM_KEY, c);
}
export function normalizeCustom(c: unknown): CustomShelf {
    const o = (c && typeof c === 'object' ? c : {}) as Partial<CustomShelf>;
    return {
        order: Array.isArray(o.order) ? o.order.filter((t): t is string => typeof t === 'string') : [],
        hidden: Array.isArray(o.hidden) ? o.hidden.filter((t): t is string => typeof t === 'string') : [],
    };
}

// ------------------------------------------------------------- sorting
export const yearOf = (b: Pick<BookSummary, 'publishDate'>): number => {
    const m = String(b.publishDate || '').match(/\d{4}/);
    return m ? Number(m[0]) : -Infinity;
};
const time = (s?: string | null) => new Date(s || 0).getTime() || 0;

export const SORTS: Record<SortKey, { label: string; cmp: (a: BookSummary, b: BookSummary) => number }> = {
    title: {
        label: 'Title A–Z',
        cmp: (a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }),
    },
    published: {
        label: 'Published year',
        cmp: (a, b) => yearOf(b) - yearOf(a),
    },
    lastRead: {
        label: 'Last read',
        cmp: (a, b) => time(b.lastOpened) - time(a.lastOpened),
    },
    mostRead: {
        label: 'Most read',
        cmp: (a, b) => (b.progressPercent || 0) - (a.progressPercent || 0),
    },
};
export const SORT_KEYS = Object.keys(SORTS) as SortKey[];

/** A sorted copy by the given dropdown choice. */
export function sortBooks(list: BookSummary[], sort: SortKey = getSort()): BookSummary[] {
    return [...list].sort(SORTS[sort].cmp);
}

// -------------------------------------------- deterministic "randomness"
// Seeded off the book id, so a book keeps its pose (front-facing, in a pile,
// standing) across renders and reloads — random-looking, not jumpy.
export function hash(s: string): number {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
}

export type Aspects = Record<string, number>;

export const isFront = (b: BookSummary, aspects: Aspects): boolean => {
    if (!b.coverUrl || hash('front:' + b.id) % 100 >= 12) return false;
    // A landscape "cover" is a banner, not a jacket — cropping it into a book
    // shape butchers it, so those books stand as spines instead. (Known only
    // once measured; the first render may briefly front it.)
    const a = aspects[b.id];
    return !(a && a > 1.02);
};
export const startsPile = (b: BookSummary) => hash('pile:' + b.id) % 100 < 9;

// Featured shelves (Settings ▸ Pinned & recent on top): the first shelf is the
// pinned books, the second the most recently added, and the whole library
// follows underneath. Auto mode only: a custom shelf is the reader's own
// arrangement and stays untouched.
export const pinnedFirst = (list: BookSummary[]) =>
    list.filter((b) => b.pinnedAt).sort((a, b) => time(b.pinnedAt) - time(a.pinnedAt));
export const newestFirst = (list: BookSummary[]) => [...list].sort((a, b) => time(b.dateAdded) - time(a.dateAdded));

// ------------------------------------------------------- entries model
// An entry is one slot the reader can rearrange: a book, a blank space, or a
// picture. Tokens are their stored form in the custom order.
//   b:<bookId>   sp:<uid>:<width>   im:<uid>:<encoded url>
export type Entry =
    | { kind: 'book'; book: BookSummary; token: string; hidden?: boolean }
    | { kind: 'space'; token: string; width: number }
    | { kind: 'image'; token: string; url: string };

export const tokenOf = (e: { token: string }) => e.token;
export const bookToken = (b: Pick<BookSummary, 'id'>) => 'b:' + b.id;

export function autoEntries(books: BookSummary[], sort: SortKey): Entry[] {
    return sortBooks(books, sort).map((b) => ({ kind: 'book', book: b, token: bookToken(b) }));
}

/** One token's entry, or null for a book token that matches no book / an unknown token. */
export function parseToken(tok: string, byId: Map<string, BookSummary>, hidden: Set<string>): Entry | null {
    if (tok.startsWith('b:')) {
        const id = tok.slice(2);
        const b = byId.get(id);
        return b ? { kind: 'book', book: b, token: tok, hidden: hidden.has(id) } : null;
    }
    if (tok.startsWith('sp:')) return { kind: 'space', token: tok, width: parseInt(tok.split(':')[2], 10) || 64 };
    if (tok.startsWith('im:')) {
        let url = tok.split(':').slice(2).join(':');
        try {
            url = decodeURIComponent(url);
        } catch {
            /* keep as is */
        }
        return { kind: 'image', token: tok, url };
    }
    return null;
}

// includeHidden keeps hidden books in place for order arithmetic, so a book
// unhidden later comes back where it stood.
export function customEntries(books: BookSummary[], c: CustomShelf, includeHidden: boolean): Entry[] {
    const byId = new Map(books.map((b) => [b.id, b]));
    const hidden = new Set(c.hidden);
    const entries: Entry[] = [];
    const seen = new Set<string>();
    for (const tok of c.order) {
        if (tok.startsWith('b:')) seen.add(tok.slice(2));
        const e = parseToken(tok, byId, hidden);
        if (!e) continue;
        if (e.kind === 'book' && !includeHidden && e.hidden) continue;
        entries.push(e);
    }
    // Books the order has never met go on the end
    for (const b of books) {
        if (!seen.has(b.id) && (includeHidden || !hidden.has(b.id))) {
            entries.push({ kind: 'book', book: b, token: bookToken(b), hidden: hidden.has(b.id) });
        }
    }
    return entries;
}

// Write the implicit order down before editing it, so reorder/insert have a
// concrete token list to work on.
export function materializeOrder(books: BookSummary[], c: CustomShelf): CustomShelf {
    return { order: customEntries(books, c, true).map(tokenOf), hidden: [...c.hidden] };
}

export const hiddenBooks = (books: BookSummary[], c: CustomShelf) => {
    const hidden = new Set(c.hidden);
    return books.filter((b) => hidden.has(b.id));
};

/** Hide a book (× on a spine) or remove an inserted space/picture. */
export function hideToken(books: BookSummary[], c: CustomShelf, token: string, kind: 'book' | 'insert'): CustomShelf {
    const next = materializeOrder(books, c);
    if (kind === 'book') {
        const id = token.slice(2);
        if (!next.hidden.includes(id)) next.hidden.push(id);
    } else {
        next.order = next.order.filter((t) => t !== token);
    }
    return next;
}

export function showBook(c: CustomShelf, id: string): CustomShelf {
    return { order: [...c.order], hidden: c.hidden.filter((h) => h !== id) };
}

/**
 * Move the dragged tokens so they stand just before `beforeToken` (or at the
 * end when it is null). Returns the same object when nothing should change
 * (an item dropped on itself).
 */
export function moveTokens(books: BookSummary[], c: CustomShelf, dragged: string[], beforeToken: string | null): CustomShelf {
    if (!Array.isArray(dragged) || !dragged.length) return c;
    if (beforeToken && dragged.includes(beforeToken)) return c;
    const next = materializeOrder(books, c);
    next.order = next.order.filter((t) => !dragged.includes(t));
    const at = beforeToken ? next.order.indexOf(beforeToken) : -1;
    if (at < 0) next.order.push(...dragged);
    else next.order.splice(at, 0, ...dragged);
    return next;
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function insertToken(books: BookSummary[], c: CustomShelf, tok: string): CustomShelf {
    const next = materializeOrder(books, c);
    next.order.push(tok);
    return next;
}
export const spaceToken = (width = 64) => `sp:${uid()}:${width}`;
export const imageToken = (url: string) => `im:${uid()}:${encodeURIComponent(url.trim())}`;

// ---------------------------------------------------------- variety
export type Item =
    | { kind: 'spine'; book: BookSummary; token: string }
    | { kind: 'front'; book: BookSummary; token: string }
    | { kind: 'pile'; entries: Extract<Entry, { kind: 'book' }>[]; token: string; tokens: string[] }
    | Extract<Entry, { kind: 'space' | 'image' }>;

/** The tokens an item stands for (a pile carries several). */
export const itemTokens = (item: Item): string[] => (item.kind === 'pile' ? item.tokens : [item.token]);

// Fold a flat entry list into shelf items: runs of plain books become spines,
// face-front books, and 2-4 book piles; spaces and pictures pass through
// untouched.
export function varietize(entries: Entry[], aspects: Aspects): Item[] {
    const items: Item[] = [];
    let i = 0;
    while (i < entries.length) {
        const e = entries[i];
        if (e.kind !== 'book') {
            items.push(e);
            i++;
            continue;
        }
        const b = e.book;
        if (isFront(b, aspects)) {
            items.push({ kind: 'front', book: b, token: e.token });
            i++;
            continue;
        }
        if (startsPile(b)) {
            const pile = [e];
            const want = 2 + (hash('pilesize:' + b.id) % 3); // 2-4 books
            for (let k = 1; k < want && i + k < entries.length; k++) {
                const ne = entries[i + k];
                if (ne.kind !== 'book' || isFront(ne.book, aspects)) break;
                pile.push(ne);
            }
            if (pile.length >= 2) {
                items.push({ kind: 'pile', entries: pile, token: pile[0].token, tokens: pile.map(tokenOf) });
                i += pile.length;
                continue;
            }
        }
        items.push({ kind: 'spine', book: b, token: e.token });
        i++;
    }
    return items;
}

// ---------------------------------------------------------- widths
// A face-front book keeps its cover's real proportions — the box is sized from
// the image's measured aspect, so nothing gets cropped away. The aspect is
// learned on first load (cached per book), and the shelf re-packs once when a
// new measurement changes a width.
let aspectCache: Aspects | null = null;
export function loadAspects(): Aspects {
    if (!aspectCache) aspectCache = store.getJSON<Aspects>(ASPECT_KEY, {}) || {};
    return aspectCache;
}

/** Clamp a measured cover to the aspect range a jacket can have. */
export const clampAspect = (w: number, h: number) => Math.max(0.45, Math.min(1.05, w / h));

/**
 * Record a cover's measured aspect. Returns true when it changed enough to
 * alter a width (the caller then re-packs once per batch of loads).
 */
export function learnAspect(bookId: string, naturalWidth: number, naturalHeight: number, aspects: Aspects = loadAspects()): boolean {
    if (!naturalWidth || !naturalHeight) return false;
    const a = clampAspect(naturalWidth, naturalHeight);
    const known = aspects[bookId];
    if (known && Math.abs(known - a) < 0.02) return false;
    aspects[bookId] = Math.round(a * 100) / 100;
    if (aspects === aspectCache) store.setJSON(ASPECT_KEY, aspects);
    return true;
}

export const frontWidth = (b: BookSummary, aspects: Aspects) => Math.round(ROW_HEIGHT * 0.92 * (aspects[b.id] || 0.68));
export const flatWidth = (b: BookSummary) => 128 + (hash('flat:' + b.id) % 44);
export const flatHeight = (b: BookSummary) => Math.max(15, Math.min(28, Math.round((b.spine?.width || 44) * 0.5)));
// A pile is never perfectly squared up
export const flatJitter = (b: BookSummary) => (hash('jit:' + b.id) % 13) - 6;
// Jitter room plus the pile's own side margins (see .book-pile in CSS)
export const pileWidth = (item: Extract<Item, { kind: 'pile' }>) => Math.max(...item.entries.map((e) => flatWidth(e.book))) + 42;

export interface LayoutOpts {
    aspects: Aspects;
    /** SpineLean preference: a few books stand at a slant. */
    lean: boolean;
    /** SpineGaps preference: a little shelf between some books. */
    gaps: boolean;
}

// A leaning book's top corner swings out past its own width; that much shelf
// has to be left free beside it, or it laps over its neighbour.
export function leanPad(spine: BookSpine, tilt: number): number {
    if (!tilt) return 0;
    const h = ROW_HEIGHT * ((spine.heightPct || 94) / 100);
    return Math.ceil(h * Math.abs(Math.sin((tilt * Math.PI) / 180)));
}

// Which way a book actually leans, once its place in the row is known. A book
// leans onto its neighbour, so the one on each end cannot lean off the end of
// the shelf: it leans back into the row instead. A row of one has no neighbour
// either side, so it stands up straight.
export function rowTilt(spine: BookSpine, first: boolean, last: boolean): number {
    let t = spine.tilt || 0;
    if (!t) return 0;
    if (first && t < 0) t = -t;
    if (last && t > 0) t = -t;
    return first && t < 0 ? 0 : t;
}

// Both are user preferences, so they are read per render rather than baked
// into the stored spine: the lean and the gap are a look, not a property of
// the book. Returns the px this spine takes beyond its own width. Packing runs
// before a book knows whether it is on the end of a row, so it books the room
// for the lean either way — the swing is the same width whichever side it goes.
export function extraWidth(spine: BookSpine, o: Pick<LayoutOpts, 'lean' | 'gaps'>): number {
    return (o.gaps ? spine.gap || 0 : 0) + (o.lean ? leanPad(spine, spine.tilt || 0) : 0);
}

export function itemWidth(item: Item, o: LayoutOpts): number {
    switch (item.kind) {
        case 'spine': {
            const spine = item.book.spine || {};
            return (spine.width || 44) + extraWidth(spine, o);
        }
        case 'front':
            return frontWidth(item.book, o.aspects);
        case 'pile':
            return pileWidth(item);
        case 'space':
            return item.width;
        case 'image':
            return 120;
    }
    return 44;
}

// ----------------------------------------------------------- packing
// Greedy packing: fill a shelf until the next item would overhang, then start
// another. Items are already in the order they should stand in.
export function pack(items: Item[], width: number, o: LayoutOpts): Item[][] {
    const rows: Item[][] = [];
    let row: Item[] = [];
    let used = 0;
    const avail = Math.max(200, width - SIDE_PADDING * 2);
    for (const item of items) {
        const w = itemWidth(item, o);
        if (used + w > avail && row.length) {
            rows.push(row);
            row = [];
            used = 0;
        }
        row.push(item);
        used += w;
    }
    if (row.length) rows.push(row);
    return rows;
}

// ---------------------------------------------------------- spine art
// How much of the cover the 'strip' and 'tile' treatments use: the first 3% of
// its width — the sliver that would be wrapped around the spine on a real
// jacket.
export const STRIP_FRACTION = 0.03;
// Scaling the image so that fraction fills the box: 1/0.03 = 33.3x
export const STRIP_ZOOM = `${100 / STRIP_FRACTION}% 100%`;
// One repeat of the strip in tile mode, in px
export const TILE_WIDTH = 12;
export const tileCount = (spine: BookSpine | null | undefined) => Math.ceil((spine?.width || 44) / TILE_WIDTH);

// ---------------------------------------------------------- titles
// "Title: subtitle" / "Title - subtitle" → the part after the separator is set
// smaller. Only a spaced hyphen (or a colon/dash) splits, so hyphenated words
// stay whole.
export function splitTitle(t: unknown): [string, string | null] {
    // displayTitle drops "(…)" groups and re-cases ALL CAPS
    const s = displayTitle(t);
    const m = s.match(/^(.{3,}?)\s*(?::|—|–|;|\s-\s|_ )\s*(.+)$/);
    return m ? [m[1].trim(), m[2]] : [s, null];
}

const unescapeHtml = (s: string) =>
    s.replace(/&(amp|lt|gt|quot|#39);/g, (_, c) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[c as string] || '');
export const escapeHtml = (s: string) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);

/**
 * A spine carries the main title only — real jackets leave the subtitle (and
 * any "(Author)" tacked on by a filename) to the cover. The full title stays
 * in the tooltip/preview. Works on the server-built `spine.html`.
 */
export function trimSpineHtml(html: string | null | undefined): string {
    if (!html) return '';
    return html.replace(/(<span class="spine-title">)([\s\S]*?)(<\/span>)/, (_, open, inner, close) => {
        const head = splitTitle(unescapeHtml(inner))[0].replace(/\s*\([^)]*\)\s*$/, '');
        return open + escapeHtml(head) + close;
    });
}

export const bookTooltip = (book: BookSummary) =>
    book.author ? `${displayTitle(book.title)} — ${book.author}` : displayTitle(book.title);

export const bookHref = (book: BookSummary) => `/reader/${book.slug || encodeURIComponent(book.id)}`;

// ---------------------------------------------------------- title fitting
// A title that still overruns its spine gets its lettering stepped down (to a
// floor) until it fits — like a printer choosing a smaller face for a long
// title. With vertical writing the text overflows in height, so scrollHeight
// against clientHeight is the measure. The measuring is injected so the loop
// itself stays testable.
export const SCALE_FLOOR = 0.56;
export const SCALE_STEP = 0.06;
export const MAX_FIT_STEPS = 9;

export interface SpineMeasure {
    /** The current --spine-scale (the stored one on first fit). */
    scale: number;
    /** Two-line spines already use the width for the author. */
    twoLine: boolean;
    /** Lettering overflows in height (the vertical axis). */
    overflowsHeight(): boolean;
    /** Lettering overflows in width. */
    overflowsWidth(): boolean;
    /** The spine's box width in px. */
    clientWidth: number;
    /** The title's rendered font size in px. */
    fontSize: number;
    /** Apply .wrap-title (a second column of type). */
    wrap(): void;
    /** Apply a new --spine-scale. */
    setScale(s: number): void;
}

export const stepScale = (scale: number) => Math.round((scale - SCALE_STEP) * 100) / 100;

/** Returns the final scale and whether the title was wrapped. */
export function fitSpineTitle(m: SpineMeasure): { scale: number; wrapped: boolean } {
    let scale = m.scale || 1;
    let wrapped = false;
    // First choice for an overrunning title: wrap it onto a second column, if
    // the spine is wide enough to hold two lines of type.
    if (!m.twoLine && m.overflowsHeight()) {
        const lineHeight = m.fontSize * 1.1;
        if (m.clientWidth >= lineHeight * 2 + 12) {
            m.wrap();
            wrapped = true;
            if (!m.overflowsHeight() && !m.overflowsWidth()) return { scale, wrapped };
        }
    }
    for (let i = 0; i < MAX_FIT_STEPS && scale > SCALE_FLOOR && (m.overflowsHeight() || m.overflowsWidth()); i++) {
        scale = stepScale(scale);
        m.setScale(scale);
    }
    return { scale, wrapped };
}

// ---------------------------------------------------------- list mode
/** The right-hand metadata of a list row: "1999 · 42%". */
export function listMeta(b: BookSummary): string {
    const year = String(b.publishDate || '').match(/\d{4}/);
    return [year && year[0], b.progressPercent ? `${Math.round(b.progressPercent)}%` : null].filter(Boolean).join(' · ');
}
