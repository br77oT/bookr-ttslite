import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../lib/api';
import { store } from '../lib/storage';
import type { SentenceElement } from '../lib/decorations';
import { loadCategories, rememberCategoryId, saveCategories } from '../lib/noteCategories';
import {
    addRememberEntry,
    coversSentence,
    emptyRecord,
    noteImageFile,
    normalizeRecord,
    pushToTrash,
    purgeFromTrash as purgeRow,
    reconcileRecords,
    restoreFromTrash as restoreRow,
    toggleReaction,
} from '../lib/notesRecord';
import type { Bookmark, Note, NotesRecord, RememberItem, TrashItem, TrashKind } from '../lib/types';

export interface UseNotesOptions {
    /** The chapter open now — what a note written against a sentence element belongs to. */
    chapterIndex?: number;
    toast?: (message: string) => void;
    /** "Find a picture": the note has just been written; the picture panel searches and saves. */
    onFindPicture?: (note: Note, subject: string) => void;
}

// Also the quote and extent, when the note is about a selection rather than the whole sentence.
type NoteProvenance = { quiet?: boolean } & Partial<Pick<Note, 'source' | 'sessionId' | 'role' | 'media' | 'text' | 'context' | 'sentenceEndIndex' | 'minor'>>;

const newId = () => String(Date.now());
const nowIso = () => new Date().toISOString();

/**
 * Bookmarks, notes, things to remember and their trash, for one book.
 *
 * Three collections over the same machinery, all keyed to a sentence so every
 * entry can navigate back to where it came from:
 *   bookmarks — "come back to this spot"
 *   notes     — a bookmark with your own text attached (or a picture, or a
 *               turn of an AI conversation)
 *   remember  — ideas to commit to memory; these keep the *exact selection*
 *               rather than the whole sentence
 * Deleting any of them moves it to the trash rather than dropping it.
 *
 * Three-tier persistence, deliberately not collapsed:
 *  - localStorage is the immediate write — it survives an offline save and lets
 *    the next load paint without waiting on the network;
 *  - the account copy on the server is the authority once it has one, so a
 *    delete on another device sticks instead of being resurrected by this
 *    browser's leftovers;
 *  - the first time a book has no server record, whatever is local is pushed up
 *    so nothing saved before accounts existed is lost.
 */
export function useNotes(bookId: string, getChapterTitle: (idx: number) => string, opts: UseNotesOptions = {}) {
    const [rec, setRec] = useState<NotesRecord>(emptyRecord);
    // Mirror of the state for synchronous reads inside callbacks, so a toggle
    // sees the bookmark the previous keypress just added.
    const recRef = useRef<NotesRecord>(rec);
    const storageKey = `reader-notes-${bookId}`;
    const dirty = useRef(false);
    const serverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

    const titleRef = useRef(getChapterTitle);
    titleRef.current = getChapterTitle;
    const optsRef = useRef(opts);
    optsRef.current = opts;
    const toast = useCallback((m: string) => optsRef.current.toast?.(m), []);
    const chapterNow = () => optsRef.current.chapterIndex ?? 0;

    // Load local, then reconcile with the account copy.
    useEffect(() => {
        if (!bookId) return;
        dirty.current = false;
        const local = normalizeRecord(store.getJSON<Partial<NotesRecord>>(storageKey, {}));
        recRef.current = local;
        setRec(local);

        let cancelled = false;
        void (async () => {
            const server = await API.getServerBookmarks(bookId).catch(() => null);
            if (cancelled || dirty.current) return; // a local edit beat the response
            const { record, pushLocal } = reconcileRecords(local, server);
            if (pushLocal) {
                void API.saveBookmarks(bookId, local);
                return;
            }
            if (!server) return;
            recRef.current = record;
            setRec(record);
            store.setJSON(storageKey, record);
        })();

        return () => {
            cancelled = true;
        };
    }, [bookId, storageKey]);

    /** The one write path: state, the ref mirror, localStorage, then the server (debounced). */
    const commit = useCallback(
        (next: NotesRecord) => {
            recRef.current = next;
            setRec(next);
            dirty.current = true;
            store.setJSON(storageKey, next);
            clearTimeout(serverTimer.current);
            serverTimer.current = setTimeout(() => {
                void API.saveBookmarks(bookId, next);
            }, 1200);
        },
        [bookId, storageKey],
    );

    /**
     * Move, bring back or unlink the picture a note carries. Fire and forget:
     * the note's own record is the thing that must be right.
     */
    const noteImageRequest = (entry: TrashItem['entry'] | null | undefined, action: 'delete' | 'purge' | 'restore') => {
        const file = noteImageFile(entry);
        if (!file) return;
        if (action === 'restore') void API.restoreNoteImage(file);
        else if (action === 'purge') void API.purgeNoteImage(file);
        else void API.trashNoteImage(file);
    };

    /** Put one deleted entry in the trash (and its picture in the server's). */
    const trashed = (current: NotesRecord, kind: TrashKind, entry: TrashItem['entry'] | undefined): NotesRecord => {
        if (!entry) return current;
        const { record, dropped } = pushToTrash(current, kind, entry);
        noteImageRequest(entry, 'delete');
        // The oldest fall out of the bottom of a full trash — those really are gone.
        for (const row of dropped) noteImageRequest(row.entry, 'purge');
        return record;
    };

    // ---- bookmarks ---------------------------------------------------------

    const addBookmark = useCallback(
        (bm: Omit<Bookmark, 'id' | 'chapterTitle'> & { id?: string }): boolean => {
            const cur = recRef.current;
            const exists = cur.bookmarks.some((b) => b.chapterIndex === bm.chapterIndex && b.sentenceIndex === bm.sentenceIndex);
            if (exists) return false;
            const entry: Bookmark = {
                ...bm,
                id: bm.id || newId(),
                createdAt: bm.createdAt || nowIso(),
                chapterTitle: titleRef.current(bm.chapterIndex),
            };
            commit({ ...cur, bookmarks: [...cur.bookmarks, entry] });
            return true;
        },
        [commit],
    );

    const removeBookmark = useCallback(
        (id: string) => {
            const cur = recRef.current;
            const next = trashed(cur, 'bookmark', cur.bookmarks.find((b) => b.id === id));
            commit({ ...next, bookmarks: cur.bookmarks.filter((b) => b.id !== id) });
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [commit],
    );

    /** The bookmark whose span covers any of these data-sentence ids in this chapter. */
    const bookmarkCovering = useCallback(
        (chapterIndex: number, ...indices: number[]) =>
            recRef.current.bookmarks.find((b) => b.chapterIndex === chapterIndex && indices.some((i) => coversSentence(b, i))),
        [],
    );

    /**
     * Bookmark one sentence, or un-bookmark it if it already sits inside one.
     * The keyboard-free way to mark a line while reading (Ctrl/Cmd+click).
     */
    const toggleBookmarkOnSentence = useCallback(
        (el: SentenceElement, chapterIndex = chapterNow()): 'added' | 'removed' | null => {
            const index = parseInt(el.dataset.sentence ?? '', 10);
            if (!Number.isFinite(index)) return null;
            const existing = bookmarkCovering(chapterIndex, index);
            if (existing) {
                removeBookmark(existing.id);
                toast('Bookmark removed');
                return 'removed';
            }
            const text = (el.textContent ?? '').trim();
            addBookmark({
                chapterIndex,
                sentenceIndex: index,
                sentenceEndIndex: index,
                text: text.substring(0, 200) + (text.length > 200 ? '...' : ''),
                createdAt: nowIso(),
            });
            toast('Bookmark added');
            return 'added';
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [addBookmark, bookmarkCovering, removeBookmark, toast],
    );

    /**
     * A run of sentences becomes one bookmark (Shift+drag). Painting again
     * from a bookmarked sentence redraws that bookmark's extent rather than
     * being refused as a duplicate.
     */
    const bookmarkRange = useCallback(
        (chapterIndex: number, first: number, last: number, text: string) => {
            const cur = recRef.current;
            const bm = {
                chapterIndex,
                sentenceIndex: first,
                sentenceEndIndex: last,
                text: text.substring(0, 200) + (text.length > 200 ? '...' : ''),
                createdAt: nowIso(),
            };
            const existing = cur.bookmarks.find((b) => b.chapterIndex === chapterIndex && b.sentenceIndex === first);
            if (existing) {
                if ((existing.sentenceEndIndex ?? existing.sentenceIndex) === last) {
                    toast('Already bookmarked');
                    return;
                }
                const updated: Bookmark = { ...existing, ...bm, id: newId(), createdAt: existing.createdAt };
                commit({ ...cur, bookmarks: [...cur.bookmarks.filter((b) => b.id !== existing.id), updated] });
                toast('Bookmark updated');
                return;
            }
            if (addBookmark(bm)) toast('Bookmark added');
        },
        [addBookmark, commit, toast],
    );

    const getBookmarksForChapter = useCallback((chapterIndex: number) => rec.bookmarks.filter((b) => b.chapterIndex === chapterIndex), [rec.bookmarks]);

    // ---- things to remember -------------------------------------------------

    const addRemember = useCallback(
        (entry: Omit<RememberItem, 'id' | 'chapterTitle'> & { id?: string }): 'added' | 'duplicate' | 'empty' => {
            const cur = recRef.current;
            const { record, status } = addRememberEntry(cur, entry, titleRef.current(entry.chapterIndex));
            if (status === 'duplicate') toast('Already in Things to Remember');
            if (status !== 'added') return status;
            commit(record);
            toast('Added to Things to Remember');
            return status;
        },
        [commit, toast],
    );

    const removeRemember = useCallback(
        (id: string) => {
            const cur = recRef.current;
            const next = trashed(cur, 'remember', cur.remember.find((r) => r.id === id));
            commit({ ...next, remember: cur.remember.filter((r) => r.id !== id) });
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [commit],
    );

    const getRememberForChapter = useCallback((chapterIndex: number) => rec.remember.filter((r) => r.chapterIndex === chapterIndex), [rec.remember]);

    // ---- notes --------------------------------------------------------------

    const pushNote = useCallback(
        (note: Note) => {
            const cur = recRef.current;
            commit({ ...cur, notes: [...cur.notes, note] });
            return note;
        },
        [commit],
    );

    const addNote = useCallback(
        (note: Omit<Note, 'id' | 'chapterTitle'> & { id?: string }): Note =>
            pushNote({ ...note, id: note.id || newId(), createdAt: note.createdAt || nowIso(), chapterTitle: titleRef.current(note.chapterIndex) }),
        [pushNote],
    );

    /**
     * "Remember this": a note filed under Things to Remember. The words to
     * remember are the note itself — the exact selection, or the sentence(s)
     * when nothing narrower was picked — and the sentence(s) it came from
     * are kept as the quote. The same words twice in one section are not
     * written twice.
     */
    const addRememberNote = useCallback(
        ({ chapterIndex, sentenceIndex, sentenceEndIndex, text, context }: { chapterIndex: number; sentenceIndex: number; sentenceEndIndex?: number; text: string; context?: string }): 'added' | 'duplicate' | 'empty' => {
            const body = (text || '').trim().substring(0, 600);
            if (!body) return 'empty';
            const cats = loadCategories();
            const { id: category, list } = rememberCategoryId(cats);
            if (list !== cats) saveCategories(list);
            const cur = recRef.current;
            if (cur.notes.some((n) => n.category === category && n.chapterIndex === chapterIndex && (n.note || '').trim() === body)) {
                toast('Already in Things to Remember');
                return 'duplicate';
            }
            pushNote({
                id: newId(),
                chapterIndex,
                sentenceIndex,
                sentenceEndIndex: sentenceEndIndex ?? sentenceIndex,
                text: (context || text).trim().substring(0, 500),
                note: body,
                category,
                chapterTitle: titleRef.current(chapterIndex),
                createdAt: nowIso(),
            });
            toast('Added to Things to Remember');
            return 'added';
        },
        [pushNote, toast],
    );

    /**
     * Save a note straight against a sentence, with no modal in between — what
     * the margin does. Same record as any other note, so it shows up in the
     * sidebar and syncs like the rest.
     */
    const addNoteForSentence = useCallback(
        (sentenceEl: SentenceElement | null, text: string, extra: NoteProvenance = {}): Note | null => {
            const body = (text || '').trim();
            if (!sentenceEl || !body) return null;
            const { quiet = false, ...provenance } = extra;
            const quoted = (sentenceEl.textContent ?? '').trim();
            const index = parseInt(sentenceEl.dataset.sentence ?? '', 10);
            const chapterIndex = chapterNow();
            const note = pushNote({
                id: newId(),
                chapterIndex,
                sentenceIndex: index,
                sentenceEndIndex: index,
                text: quoted.substring(0, 500) + (quoted.length > 500 ? '...' : ''),
                note: body,
                chapterTitle: titleRef.current(chapterIndex),
                createdAt: nowIso(),
                // e.g. { source: 'photoread', sessionId } — provenance the caller wants kept
                ...provenance,
            });
            if (!quiet) toast(provenance.minor ? 'Minor note saved' : 'Note saved');
            return note;
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [pushNote, toast],
    );

    /** Replace a note's text in place. The anchor, quote and createdAt stay. */
    const updateNote = useCallback(
        (id: string, text: string): Note | null => {
            const body = (text || '').trim();
            const cur = recRef.current;
            const note = cur.notes.find((n) => n.id === id);
            if (!note || !body) return null;
            if (note.note === body) return note;
            const updated: Note = { ...note, note: body, updatedAt: nowIso() };
            commit({ ...cur, notes: cur.notes.map((n) => (n.id === id ? updated : n)) });
            return updated;
        },
        [commit],
    );

    /** Flip one emoji reaction on a note. A reaction is on or off, never counted. */
    const toggleNoteReaction = useCallback(
        (id: string, emoji: string) => {
            const cur = recRef.current;
            const note = cur.notes.find((n) => n.id === id);
            if (!note) return;
            const updated: Note = { ...note, reactions: toggleReaction(note.reactions, emoji) };
            if (updated.reactions!.length === 0) delete updated.reactions;
            commit({ ...cur, notes: cur.notes.map((n) => (n.id === id ? updated : n)) });
        },
        [commit],
    );

    /**
     * File a note under a category and/or give it a colour of its own. A field
     * left out is kept; null takes it off (an uncoloured note wears its
     * category's colour).
     */
    const setNoteTag = useCallback(
        (id: string, tag: { category?: string | null; color?: string | null }) => {
            const cur = recRef.current;
            const note = cur.notes.find((n) => n.id === id);
            if (!note) return;
            const updated: Note = { ...note };
            for (const key of ['category', 'color'] as const) {
                if (!(key in tag)) continue;
                const v = tag[key];
                if (v) updated[key] = v;
                else delete updated[key];
            }
            commit({ ...cur, notes: cur.notes.map((n) => (n.id === id ? updated : n)) });
        },
        [commit],
    );

    const removeNote = useCallback(
        (id: string) => {
            const cur = recRef.current;
            const next = trashed(cur, 'note', cur.notes.find((n) => n.id === id));
            commit({ ...next, notes: cur.notes.filter((n) => n.id !== id) });
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [commit],
    );

    /** A chapter's notes — what the margin draws. AI turns have their own panel. */
    const getNotesForChapter = useCallback(
        (chapterIndex: number) => rec.notes.filter((n) => n.chapterIndex === chapterIndex && n.source !== 'ai'),
        [rec.notes],
    );

    const noteById = useCallback((id: string) => recRef.current.notes.find((n) => n.id === id) ?? null, []);

    // ---- picture notes ------------------------------------------------------
    //
    // A note whose point is an image rather than words: `media: 'picture'`
    // says so, `note` holds what the picture is of (the selected name, which
    // is also the caption) and `image` the path of the saved copy, empty until
    // one is chosen.

    /** The note a picture is being chosen for, written before the search. */
    const addPictureNote = useCallback(
        ({ chapterIndex, sentenceIndex, sentenceEndIndex, text, subject }: { chapterIndex: number; sentenceIndex: number; sentenceEndIndex?: number; text: string; subject: string }): Note | null => {
            const caption = (subject || '').trim();
            if (!caption) return null;
            return pushNote({
                id: newId(),
                media: 'picture',
                chapterIndex,
                sentenceIndex,
                sentenceEndIndex,
                text: (text || '').substring(0, 500),
                note: caption,
                image: null,
                chapterTitle: titleRef.current(chapterIndex),
                createdAt: nowIso(),
            });
        },
        [pushNote],
    );

    /** A picture note against one sentence chosen by position, then the picture panel on the name. */
    const findPictureFor = useCallback(
        (sentenceEl: SentenceElement | null, subject: string): Note | null => {
            if (!sentenceEl) return null;
            const index = parseInt(sentenceEl.dataset.sentence ?? '', 10);
            const note = addPictureNote({
                chapterIndex: chapterNow(),
                sentenceIndex: index,
                sentenceEndIndex: index,
                text: (sentenceEl.textContent ?? '').trim(),
                subject,
            });
            if (note) optsRef.current.onFindPicture?.(note, subject);
            return note;
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [addPictureNote],
    );

    /** Put a chosen picture in a note: one of this account's saved images (/api/me/note-images/…). */
    const setNoteImage = useCallback(
        (id: string, { image, source = '', title = '' }: { image: string; source?: string; title?: string }): Note | null => {
            const cur = recRef.current;
            const note = cur.notes.find((n) => n.id === id);
            if (!note || !image) return null;
            const updated: Note = {
                ...note,
                media: 'picture',
                image,
                imageSource: source,
                imageTitle: title && !note.imageTitle ? title.substring(0, 200) : note.imageTitle,
                updatedAt: nowIso(),
            };
            commit({ ...cur, notes: cur.notes.map((n) => (n.id === id ? updated : n)) });
            toast('Picture saved in the note');
            return updated;
        },
        [commit, toast],
    );

    /** Take the picture off a note, leaving the note itself alone. */
    const clearNoteImage = useCallback(
        (id: string): Note | null => {
            const cur = recRef.current;
            const note = cur.notes.find((n) => n.id === id);
            if (!note) return null;
            const updated: Note = { ...note, image: null, imageSource: '', updatedAt: nowIso() };
            commit({ ...cur, notes: cur.notes.map((n) => (n.id === id ? updated : n)) });
            return updated;
        },
        [commit],
    );

    // ---- AI conversation turns ---------------------------------------------
    //
    // Ordinary notes with `source: 'ai'` and a `role`, so they sync to the
    // account and navigate back to the sentence they were asked about. Quiet:
    // no toast, this fires twice per question.

    const addAiNote = useCallback(
        ({ role, message, excerpt, chapterIndex, sentenceIndex }: { role: 'user' | 'assistant'; message: string; excerpt?: string; chapterIndex?: number | null; sentenceIndex?: number | null }): Note | null => {
            const body = (message || '').trim();
            if (!body) return null;
            const index = Number.isInteger(chapterIndex) ? (chapterIndex as number) : chapterNow();
            const at = Number.isInteger(sentenceIndex) ? (sentenceIndex as number) : null;
            return pushNote({
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                source: 'ai',
                role: role === 'assistant' ? 'assistant' : 'user',
                chapterIndex: index,
                sentenceIndex: at,
                sentenceEndIndex: at,
                text: (excerpt || '').substring(0, 500),
                note: body,
                chapterTitle: titleRef.current(index),
                createdAt: nowIso(),
            });
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [pushNote],
    );

    /** Every AI turn, oldest first — a section's if given one, else the book's. */
    const aiNotes = useCallback(
        (chapterIndex: number | null = null) =>
            rec.notes
                .filter((n) => n.source === 'ai')
                .filter((n) => chapterIndex == null || n.chapterIndex === chapterIndex)
                .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt)),
        [rec.notes],
    );

    /** Drop a whole section's conversation into the trash. Returns turns removed. */
    const removeAiThread = useCallback(
        (chapterIndex: number): number => {
            const cur = recRef.current;
            const going = cur.notes.filter((n) => n.source === 'ai' && n.chapterIndex === chapterIndex);
            if (!going.length) return 0;
            let next = cur;
            for (const turn of going) next = trashed(next, 'note', turn);
            commit({ ...next, notes: cur.notes.filter((n) => !(n.source === 'ai' && n.chapterIndex === chapterIndex)) });
            return going.length;
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [commit],
    );

    // ---- the trash ----------------------------------------------------------

    const restoreFromTrash = useCallback(
        (id: string) => {
            const { record, row } = restoreRow(recRef.current, id);
            if (!row) return null;
            noteImageRequest(row.entry, 'restore');
            commit(record);
            toast('Restored');
            return row.entry;
        },
        [commit, toast],
    );

    /** Throw one away for good, picture and all. The panel asks first. */
    const purgeFromTrash = useCallback(
        (id: string) => {
            const { record, row } = purgeRow(recRef.current, id);
            if (!row) return;
            noteImageRequest(row.entry, 'purge');
            commit(record);
        },
        [commit],
    );

    /** Throw the lot away. The panel asks first. */
    const emptyTrash = useCallback(() => {
        const cur = recRef.current;
        for (const row of cur.trash) noteImageRequest(row.entry, 'purge');
        const n = cur.trash.length;
        commit({ ...cur, trash: [] });
        if (n) toast(`Deleted ${n} item${n === 1 ? '' : 's'} for good`);
    }, [commit, toast]);

    return {
        bookmarks: rec.bookmarks,
        notes: rec.notes,
        remember: rec.remember,
        trash: rec.trash,

        addBookmark,
        removeBookmark,
        bookmarkCovering,
        toggleBookmarkOnSentence,
        bookmarkRange,
        getBookmarksForChapter,

        addRemember,
        addRememberNote,
        removeRemember,
        getRememberForChapter,

        addNote,
        addNoteForSentence,
        updateNote,
        toggleNoteReaction,
        setNoteTag,
        removeNote,
        getNotesForChapter,
        noteById,

        addPictureNote,
        findPictureFor,
        setNoteImage,
        clearNoteImage,

        addAiNote,
        aiNotes,
        removeAiThread,

        restoreFromTrash,
        purgeFromTrash,
        emptyTrash,
    };
}

export type NotesController = ReturnType<typeof useNotes>;

/** One free-form autosaving note per section, localStorage only. */
export function useSectionNotes(bookId: string) {
    const storageKey = `reader-section-notes-${bookId}`;
    const [notes, setNotes] = useState<Record<string, { text: string; updatedAt: string }>>({});

    useEffect(() => {
        setNotes(store.getJSON<{ notes?: Record<string, { text: string; updatedAt: string }> }>(storageKey, {}).notes || {});
    }, [storageKey]);

    const setNote = useCallback(
        (chapterIndex: number, text: string) => {
            setNotes((prev) => {
                const key = String(chapterIndex);
                const trimmed = text.trim();
                const next = { ...prev };
                if (trimmed) next[key] = { text: trimmed, updatedAt: new Date().toISOString() };
                else delete next[key];
                store.setJSON(storageKey, { notes: next });
                return next;
            });
        },
        [storageKey],
    );

    return { notes, setNote };
}
