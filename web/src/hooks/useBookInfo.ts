/**
 * Data behind the Book panel (port of public/js/reader-bookinfo.js).
 *
 *   tags     — per reader, the same tags the library page filters by
 *   rating   — one to five stars, per reader
 *   note     — a paragraph about the whole book, per reader (debounced)
 *   title, tagline, author, description, cover — describe the book, so they
 *              are shared and only the owner may change them
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../lib/api';
import type { Book, BookInfo, BookRatings } from '../lib/types';

/** How long after the last keystroke the note is saved. */
export const NOTE_DEBOUNCE_MS = 900;
const STATUS_CLEAR_MS = 1800;

export type BookInfoStatus = { text: string; kind: '' | 'ok' | 'bad' };
export type BookPatch = Partial<Pick<Book, 'title' | 'author' | 'tagline' | 'coverUrl'>>;

export function useBookInfo(bookId: string, open: boolean, onBookChanged?: (patch: BookPatch) => void) {
    const [info, setInfo] = useState<BookInfo | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [status, setStatusState] = useState<BookInfoStatus>({ text: '', kind: '' });
    const [suggestions, setSuggestions] = useState<string[] | null>(null);
    const [ratings, setRatings] = useState<BookRatings | null | 'loading' | 'error'>(null);
    const loadedFor = useRef<string | null>(null);
    const loading = useRef<Promise<void> | null>(null);
    const statusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const noteDraft = useRef<string | null>(null);
    const infoRef = useRef<BookInfo | null>(null);
    infoRef.current = info;
    const changedRef = useRef(onBookChanged);
    changedRef.current = onBookChanged;

    const setStatus = useCallback((text: string, kind: BookInfoStatus['kind'] = '') => {
        clearTimeout(statusTimer.current);
        setStatusState({ text, kind });
        if (text && kind !== 'bad') statusTimer.current = setTimeout(() => setStatusState({ text: '', kind: '' }), STATUS_CLEAR_MS);
    }, []);

    const load = useCallback(
        (force = false) => {
            if (!bookId) return Promise.resolve();
            if (loading.current) return loading.current;
            if (loadedFor.current === bookId && !force) return Promise.resolve();
            loading.current = (async () => {
                try {
                    const next = await API.getBookInfo(bookId);
                    loadedFor.current = bookId;
                    setInfo(next);
                    setError(null);
                    setRatings(next.ratings ?? null);
                } catch (err) {
                    setError(`Could not load the book: ${(err as Error).message}`);
                } finally {
                    loading.current = null;
                }
            })();
            return loading.current;
        },
        [bookId],
    );

    useEffect(() => {
        if (open) void load();
    }, [open, load]);

    // Goodreads and Amazon ratings: looked up on first view (the server caches
    // the answer on the book), or again on refresh.
    const lookupRatings = useCallback(
        async (refresh = false) => {
            if (!bookId) return;
            setRatings('loading');
            try {
                const r = await API.getBookRatings(bookId, refresh);
                setRatings(r);
                setInfo((prev) => (prev ? { ...prev, ratings: r } : prev));
            } catch {
                setRatings('error');
            }
        },
        [bookId],
    );
    useEffect(() => {
        if (info && !info.ratings && ratings === null) void lookupRatings();
    }, [info, ratings, lookupRatings]);

    const saveShared = useCallback(
        async (patch: Partial<Pick<BookInfo, 'title' | 'tagline' | 'author' | 'description' | 'publisher' | 'publishDate'>>) => {
            setStatus('Saving…');
            try {
                const saved = await API.saveBookInfo(bookId, patch);
                const { success: _s, ...fields } = saved;
                void _s;
                setInfo((prev) => (prev ? { ...prev, ...fields } : prev));
                setStatus('Saved', 'ok');
                const out: BookPatch = {};
                if (saved.title !== undefined) out.title = saved.title;
                if (saved.author !== undefined) out.author = saved.author;
                if (saved.tagline !== undefined) out.tagline = saved.tagline;
                changedRef.current?.(out);
                return true;
            } catch (err) {
                setStatus((err as Error).message, 'bad');
                return false;
            }
        },
        [bookId, setStatus],
    );

    const saveReview = useCallback(
        async (patch: { rating?: number; note?: string }) => {
            setStatus('Saving…');
            try {
                const saved = await API.saveBookReview(bookId, patch);
                setInfo((prev) => (prev ? { ...prev, rating: saved.rating, note: saved.note, reviewedAt: saved.reviewedAt } : prev));
                setStatus('Saved', 'ok');
            } catch (err) {
                setStatus((err as Error).message, 'bad');
            }
        },
        [bookId, setStatus],
    );

    const saveTags = useCallback(
        async (tags: string[]) => {
            setStatus('Saving…');
            try {
                const saved = await API.setBookTags(bookId, tags);
                setInfo((prev) => (prev ? { ...prev, tags: saved.tags || tags } : prev));
                setStatus('Saved', 'ok');
            } catch (err) {
                setStatus((err as Error).message, 'bad');
            }
        },
        [bookId, setStatus],
    );

    /** The tag vocabulary, for the datalist: the user's own list plus every tag on a library book. */
    const fillSuggestions = useCallback(async () => {
        if (suggestions) return;
        setSuggestions([]);
        try {
            const [vocab, lib] = await Promise.all([API.getTags().catch(() => [] as string[]), API.getLibrary().catch(() => [])]);
            const seen = new Map<string, string>();
            const push = (t: unknown) => {
                if (typeof t === 'string' && t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
            };
            vocab.forEach((t) => push(typeof t === 'string' ? t : (t as { tag?: string })?.tag));
            (Array.isArray(lib) ? lib : (lib as { books?: { tags?: string[] }[] })?.books || []).forEach((b) => (b.tags || []).forEach(push));
            setSuggestions([...seen.values()].sort((a, b) => a.localeCompare(b)));
        } catch {
            /* suggestions are a nicety */
        }
    }, [suggestions]);

    // --- the whole-book note: debounced, flushed on blur / close ------------
    const flushNote = useCallback(() => {
        if (!noteTimer.current) return;
        clearTimeout(noteTimer.current);
        noteTimer.current = null;
        const draft = noteDraft.current;
        noteDraft.current = null;
        if (draft != null && draft.trim() !== (infoRef.current?.note || '')) void saveReview({ note: draft });
    }, [saveReview]);

    const noteInput = useCallback(
        (value: string) => {
            noteDraft.current = value;
            if (noteTimer.current) clearTimeout(noteTimer.current);
            noteTimer.current = setTimeout(() => {
                noteTimer.current = null;
                noteDraft.current = null;
                void saveReview({ note: value });
            }, NOTE_DEBOUNCE_MS);
        },
        [saveReview],
    );

    // Closing the panel (or leaving the page) saves a pending note now.
    const wasOpen = useRef(open);
    useEffect(() => {
        if (wasOpen.current && !open) flushNote();
        wasOpen.current = open;
    }, [open, flushNote]);
    useEffect(() => () => flushNote(), [flushNote]);

    const replaceCover = useCallback(
        async (run: () => Promise<{ coverUrl: string }>) => {
            setStatus('Updating cover…');
            try {
                const r = await run();
                setInfo((prev) => (prev ? { ...prev, coverUrl: r.coverUrl } : prev));
                setStatus('Cover updated', 'ok');
                changedRef.current?.({ coverUrl: r.coverUrl });
                return true;
            } catch (err) {
                setStatus((err as Error).message, 'bad');
                return false;
            }
        },
        [setStatus],
    );

    return {
        info,
        error,
        status,
        suggestions,
        ratings,
        load,
        lookupRatings,
        saveShared,
        saveReview,
        saveTags,
        fillSuggestions,
        noteInput,
        flushNote,
        replaceCover,
        uploadCover: (file: File) => replaceCover(() => API.uploadCover(bookId, file)),
        coverFromUrl: (url: string) => replaceCover(() => API.coverFromUrl(bookId, url)),
    };
}

export type BookInfoController = ReturnType<typeof useBookInfo>;
