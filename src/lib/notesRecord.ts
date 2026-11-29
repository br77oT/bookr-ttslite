// Pure helpers behind useNotes: the stored record's shape, the trash, the
// Remember dedupe and the sentence deep link. No DOM, no React — so they can
// be tested on their own and the hook stays a thin stateful wrapper.

import type { Bookmark, Note, NotesRecord, RememberItem, TrashItem, TrashKind } from './types';

/**
 * How many deleted items one book keeps. Past this the oldest are let go for
 * good — the trash is a second chance, not an archive.
 */
export const TRASH_MAX = 300;

/**
 * The reactions a note can carry — a fixed set, so an editor's pass over a
 * manuscript reads the same on every note: agree, disagree, done, query,
 * caution, idea, love it, funny.
 */
export const REACTIONS = ['👍', '👎', '✅', '❓', '⚠️', '💡', '❤️', '😂'] as const;

/** Add the reaction if the note lacks it, take it off if it has it. Order of the rest is kept. */
export function toggleReaction(reactions: string[] | undefined, emoji: string): string[] {
    const cur = reactions || [];
    return cur.includes(emoji) ? cur.filter((r) => r !== emoji) : [...cur, emoji];
}

export const emptyRecord = (): NotesRecord => ({ bookmarks: [], notes: [], remember: [], trash: [] });

/**
 * A record read from storage or the server, with every key present. Records
 * written before Remember and the trash existed have no such keys; an absent
 * one means "none yet", not "wipe what is here".
 */
export function normalizeRecord(raw: Partial<NotesRecord> | null | undefined): NotesRecord {
    return {
        bookmarks: raw?.bookmarks || [],
        notes: raw?.notes || [],
        remember: raw?.remember || [],
        trash: raw?.trash || [],
    };
}

export const hasEntries = (rec: NotesRecord) =>
    rec.bookmarks.length + rec.notes.length + rec.remember.length + rec.trash.length > 0;

/**
 * Reconcile this browser's copy with the account's. The server holds the real
 * set once it has one, so a delete on another device sticks instead of being
 * resurrected by this browser's leftovers. The first time a book has no
 * server record, whatever is local is the record — and `pushLocal` says so
 * the caller can migrate it up.
 */
export function reconcileRecords(
    local: NotesRecord,
    server: Partial<NotesRecord> | null | undefined,
): { record: NotesRecord; pushLocal: boolean } {
    if (!server) return { record: local, pushLocal: hasEntries(local) };
    return { record: normalizeRecord(server), pushLocal: false };
}

/** An entry's span of data-sentence ids; a single sentence when it has no end. */
export const coversSentence = (b: { sentenceIndex: number; sentenceEndIndex?: number | null }, i: number) =>
    i >= b.sentenceIndex && i <= (b.sentenceEndIndex ?? b.sentenceIndex);

/**
 * Put one deleted entry in the trash. Returns the new record and any entries
 * that fell out of the bottom (their pictures are to be purged for good).
 */
export function pushToTrash(
    rec: NotesRecord,
    kind: TrashKind,
    entry: Bookmark | Note | RememberItem,
    now = new Date().toISOString(),
): { record: NotesRecord; dropped: TrashItem[] } {
    const trash = [...rec.trash, { id: entry.id, kind, entry, deletedAt: now }];
    const dropped: TrashItem[] = [];
    while (trash.length > TRASH_MAX) dropped.push(trash.shift()!);
    return { record: { ...rec, trash }, dropped };
}

/** Put one back where it came from. Restoring twice must not make two copies. */
export function restoreFromTrash(rec: NotesRecord, id: string): { record: NotesRecord; row: TrashItem | null } {
    const i = rec.trash.findIndex((t) => t.id === id);
    if (i === -1) return { record: rec, row: null };
    const row = rec.trash[i];
    const trash = rec.trash.filter((_, j) => j !== i);
    const next: NotesRecord = { ...rec, trash };
    const put = <T extends { id: string }>(list: T[], entry: T) => (list.some((e) => e.id === entry.id) ? list : [...list, entry]);
    if (row.kind === 'bookmark') next.bookmarks = put(rec.bookmarks, row.entry as Bookmark);
    else if (row.kind === 'note') next.notes = put(rec.notes, row.entry as Note);
    else if (row.kind === 'remember') next.remember = put(rec.remember, row.entry as RememberItem);
    else return { record: rec, row: null };
    return { record: next, row };
}

export function purgeFromTrash(rec: NotesRecord, id: string): { record: NotesRecord; row: TrashItem | null } {
    const row = rec.trash.find((t) => t.id === id) ?? null;
    if (!row) return { record: rec, row: null };
    return { record: { ...rec, trash: rec.trash.filter((t) => t.id !== id) }, row };
}

/**
 * Add a "thing to remember". Unlike a bookmark, the same sentence may hold
 * several — you can pull out more than one idea from a paragraph — so the
 * duplicate check is on the captured text, not the position.
 */
export function addRememberEntry(
    rec: NotesRecord,
    entry: Omit<RememberItem, 'id' | 'chapterTitle'> & { id?: string; chapterTitle?: string },
    chapterTitle: string,
    now = Date.now(),
): { record: NotesRecord; status: 'added' | 'duplicate' | 'empty'; item: RememberItem | null } {
    const text = (entry.text || '').trim();
    if (!text) return { record: rec, status: 'empty', item: null };
    const exists = rec.remember.some((r) => r.chapterIndex === entry.chapterIndex && (r.text || '').trim() === text);
    if (exists) return { record: rec, status: 'duplicate', item: null };
    const item: RememberItem = {
        ...entry,
        id: entry.id || 'r' + String(now),
        createdAt: entry.createdAt || new Date(now).toISOString(),
        chapterTitle,
    };
    return { record: { ...rec, remember: [...rec.remember, item] }, status: 'added', item };
}

/** The file name a picture note's image is stored under, or '' when it has none. */
export function noteImageFile(entry: Bookmark | Note | RememberItem | null | undefined): string {
    if (!entry || (entry as Note).media !== 'picture') return '';
    return ((entry as Note).image || '').split('/').pop() || '';
}

/**
 * Absolute URL that opens this book at one sentence. Built on the page's own
 * origin and path so it works the same on the LAN, a tunnel, or a deployed
 * host; any other query (?pr=1, ?collection=) is dropped so the link is just
 * "this book, this sentence". `ds` is the DOM data-sentence value — the same
 * thing bookmarks store — so the link survives a reprocess that keeps
 * sentence numbering.
 */
export function sentenceLink(
    bookId: string,
    chapterIndex: number,
    dataSentence: number,
    origin = location.origin,
    pathname = location.pathname,
): string {
    const url = new URL(pathname, origin);
    url.searchParams.set('id', bookId);
    url.searchParams.set('ch', String(chapterIndex));
    url.searchParams.set('ds', String(dataSentence));
    return url.href;
}
