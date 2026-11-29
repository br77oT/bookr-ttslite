// Pure helpers for the Files page (browse.html): the listing's sort/filter
// rules, tag vocabulary merging, the tag cart and the storage keys. Nothing
// here touches the DOM, so it is unit-tested on its own.

export interface FsDir {
    name: string;
    path: string;
}

export interface FsImported {
    id: string;
    title?: string;
    coverUrl?: string | null;
}

export interface FsFile {
    name: string;
    path: string;
    ext: string;
    size: number;
    created?: string | null;
    tags?: string[];
    imported?: FsImported | null;
    /** A scanned thumbnail for a file not yet in the library. */
    coverUrl?: string | null;
}

/** One hit from /api/fs/search carries where it lives in the index. */
export interface FsHit {
    root?: string;
    rootName?: string;
    rel?: string;
}
export type FsDirHit = FsDir & FsHit;
export type FsFileHit = FsFile & FsHit;

export interface FsListing {
    root: string;
    path: string;
    parent: string | null;
    dirs: FsDir[];
    files: FsFile[];
    vocab?: string[];
}

export interface FsSearch {
    query?: string;
    noIndexes?: boolean;
    dirs: FsDirHit[];
    files: FsFileHit[];
    truncated?: boolean;
}

export interface FsIndexRoot {
    path: string;
    name: string;
    dirs: number;
    files: number;
    builtAt?: string | null;
    truncated?: boolean;
    watched?: boolean;
    dropbox?: boolean;
    remote?: boolean;
}

export interface CartItem {
    path: string;
    name: string;
}

export type SortBy = 'name' | 'size' | 'date' | 'tag';
export type SortDir = 1 | -1;
export type ViewMode = 'list' | 'grid';

/** Sentinel value of the tag filter <select> meaning "files with no tags". */
export const UNTAGGED = ' untagged';

/** localStorage keys, as the original page named them. */
export const BrowseKeys = {
    lastDir: 'browse-last-dir',
    sortBy: 'browse-sort-by',
    sortDir: 'browse-sort-dir',
    tagFilter: 'browse-tag-filter',
    view: 'browse-view',
    dirsOnly: 'browse-dirs-only',
    noDirs: 'browse-no-dirs',
    collPills: 'browse-coll-pills',
    cart: 'browse-tag-cart',
    cartOpen: 'browse-cart-open',
    railOpen: 'browse-rail-open',
    narrowScroll: 'browse-narrow-scroll',
    /** The last folder listing ({ path, data }), shown at once while a fresh one loads. */
    listingCache: 'browse-listing-cache',
} as const;

export const isSortBy = (v: string | null | undefined): v is SortBy => v === 'name' || v === 'size' || v === 'date' || v === 'tag';

/** Dropbox and peer files are not on this disk. */
export const isRemotePath = (p: string) => /^(dropbox|remote):/.test(p);
export const isDropboxRoot = (root: string) => root.startsWith('dropbox:');

/** The sort direction a fresh click on a sort button starts with. */
export function defaultSortDir(by: SortBy): SortDir {
    // size = biggest first, date = newest first, name/tag = A→Z
    return by === 'size' || by === 'date' ? -1 : 1;
}

/** Same button again reverses; a new one starts at its default direction. */
export function nextSort(cur: { sortBy: SortBy; sortDir: SortDir }, by: SortBy): { sortBy: SortBy; sortDir: SortDir } {
    if (cur.sortBy === by) return { sortBy: by, sortDir: cur.sortDir === 1 ? -1 : 1 };
    return { sortBy: by, sortDir: defaultSortDir(by) };
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/** For tag sorting, untagged files sort to one end (U+FFFF key). */
export const tagKey = (f: Pick<FsFile, 'tags'>): string =>
    f.tags && f.tags.length ? f.tags.slice().sort().join(',').toLowerCase() : '￿';

export function fileCompare(sortBy: SortBy): (a: FsFile, b: FsFile) => number {
    return (a, b) => {
        if (sortBy === 'size') return a.size - b.size || byName(a, b);
        if (sortBy === 'date') return Date.parse(a.created || '') - Date.parse(b.created || '') || byName(a, b);
        if (sortBy === 'tag') return tagKey(a).localeCompare(tagKey(b)) || byName(a, b);
        return byName(a, b);
    };
}

export function tagMatches(f: Pick<FsFile, 'tags'>, tagFilter: string): boolean {
    if (!tagFilter) return true;
    if (tagFilter === UNTAGGED) return !(f.tags && f.tags.length);
    return (f.tags || []).some((t) => t.toLowerCase() === tagFilter.toLowerCase());
}

export interface ListingOptions {
    filter: string;
    sortBy: SortBy;
    sortDir: SortDir;
    tagFilter: string;
    dirsOnly: boolean;
    noDirs: boolean;
}

/**
 * What the listing shows. While a server search is answering, the current
 * folder is filtered locally by name; once search results land they take
 * over (already name-filtered server-side) and cover every indexed folder.
 */
export function visibleEntries<D extends FsDir, F extends FsFile>(
    current: { dirs: D[]; files: F[] } | null,
    search: { dirs: D[]; files: F[] } | null,
    o: ListingOptions,
): { dirs: D[]; files: F[] } {
    const searching = !!search;
    const src = search || current;
    if (!src) return { dirs: [], files: [] };
    const filter = o.filter.trim().toLowerCase();
    const dirs = o.noDirs
        ? []
        : src.dirs
              .filter((d) => searching || !filter || d.name.toLowerCase().includes(filter))
              .slice()
              .sort((a, b) => byName(a, b) * (o.sortBy === 'name' ? o.sortDir : 1));
    const cmp = fileCompare(o.sortBy);
    const files = o.dirsOnly
        ? []
        : src.files
              .filter(
                  (f) =>
                      tagMatches(f, o.tagFilter) &&
                      (searching || !filter || f.name.toLowerCase().includes(filter) || (f.tags || []).some((t) => t.toLowerCase().includes(filter))),
              )
              .slice()
              .sort((a, b) => cmp(a, b) * o.sortDir);
    return { dirs, files };
}

/** Where an index hit lives: "RootName" or "RootName/sub/dir". */
export const hitLoc = (h: FsHit): string => (h.rootName || '') + (h.rel ? '/' + h.rel : '');

/** Maps a file extension to the page's icon set. */
export function fileIcon(ext: string): 'book' | 'fileText' | 'globe' | 'file' {
    switch (ext) {
        case 'epub':
        case 'mobi':
        case 'azw3':
            return 'book';
        case 'txt':
        case 'rtf':
        case 'md':
        case 'markdown':
            return 'fileText';
        case 'html':
        case 'htm':
            return 'globe';
        default:
            return 'file';
    }
}

export function formatSize(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

/** The meta line under a file: "[Root/sub · ]EXT · size[ · date]". */
export function fileMeta(f: FsFileHit, searching: boolean): string {
    return (
        (searching ? `${hitLoc(f)} · ` : '') +
        `${f.ext.toUpperCase()} · ${formatSize(f.size)}` +
        (f.created ? ` · ${new Date(f.created).toLocaleDateString()}` : '')
    );
}

/** The breadcrumb parts for a folder: the root, then one per segment below it. */
export function breadcrumbParts(root: string, path: string): { label: string; path: string }[] {
    const rel = path === root ? '' : path.slice(root.length + 1);
    const parts = rel ? rel.split('/') : [];
    let acc = root;
    return parts.map((part) => {
        acc += '/' + part;
        return { label: part, path: acc };
    });
}

/** The known-tag vocabulary with any just-created tags folded in, case-insensitively, sorted. */
export function mergeVocab(vocab: string[] | undefined, extra?: string[]): string[] {
    const set = new Map<string, string>();
    for (const t of vocab || []) set.set(t.toLowerCase(), t);
    for (const t of extra || []) if (!set.has(t.toLowerCase())) set.set(t.toLowerCase(), t);
    return [...set.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** The distinct tags present on the files of a folder, sorted, first spelling kept. */
export function folderTags(files: Pick<FsFile, 'tags'>[]): string[] {
    const seen = new Map<string, string>();
    for (const f of files) for (const t of f.tags || []) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
    return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** A stored tag filter for a tag not in this folder falls back to "All tags". */
export function validTagFilter(tagFilter: string, tags: string[]): string {
    if (!tagFilter || tagFilter === UNTAGGED) return tagFilter;
    return tags.some((t) => t.toLowerCase() === tagFilter.toLowerCase()) ? tagFilter : '';
}

/** Adds a tag unless the file already has it (case-insensitively); null means no change. */
export function withTag(tags: string[], raw: string): string[] | null {
    const t = raw.trim();
    if (!t) return null;
    if (tags.some((x) => x.toLowerCase() === t.toLowerCase())) return null;
    return [...tags, t];
}

export const withoutTag = (tags: string[], t: string): string[] => tags.filter((x) => x.toLowerCase() !== t.toLowerCase());

/** Cart merge: items already in the cart (by path) are skipped. */
export function addToCart(cart: CartItem[], items: CartItem[]): { cart: CartItem[]; added: number } {
    const have = new Set(cart.map((it) => it.path));
    const next = cart.slice();
    let added = 0;
    for (const it of items) {
        if (!it || !it.path || have.has(it.path)) continue;
        next.push(it);
        have.add(it.path);
        added++;
    }
    return { cart: next, added };
}

export function parseCart(raw: unknown): CartItem[] {
    return Array.isArray(raw) ? raw.filter((it): it is CartItem => !!it && typeof it === 'object' && typeof (it as CartItem).path === 'string') : [];
}

/** The payload a dragged entry carries: the tag cart takes the path, a collection the book when there is one. */
export function dragPayload(f: Pick<FsFile, 'path' | 'name' | 'imported'>): { path?: string; name: string; bookId?: string } {
    return { path: f.path || undefined, name: f.name, bookId: f.imported ? f.imported.id : undefined };
}

/** Which cover a file shows: the library's once imported, else the scanned one. */
export const fileCover = (f: Pick<FsFile, 'imported' | 'coverUrl'>): string | null | undefined =>
    (f.imported && f.imported.coverUrl) || f.coverUrl;

/** The badge text while an import job runs. */
export function importingLabel(job: { status: string; step?: string | null; queuePosition?: number | null }): string {
    if (job.status === 'queued') return job.queuePosition && job.queuePosition > 1 ? `Queued (#${job.queuePosition})` : 'Queued…';
    return job.step || 'Converting…';
}
