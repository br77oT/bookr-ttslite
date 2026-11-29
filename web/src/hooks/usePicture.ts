/**
 * Find a Picture (port of reader-picture.js).
 *
 * "Find a picture" in the sentence menu (or on a picture note in the Notes
 * panel) writes a picture note first, then hands it here: the panel searches
 * the web for images of the selected words (the same /api/imagesearch
 * DuckDuckGo proxy the character avatars use). Clicking a result copies the
 * image into the reader's own userdata (POST /api/me/note-images) and hands
 * the saved path back to the note, so the picture keeps working when the
 * source page disappears. The search box also takes a direct https image URL.
 */

import { useCallback, useRef, useState } from 'react';
import { API } from '../lib/api';
import type { ImageSearchResult, Note } from '../lib/types';

export interface PickedPicture {
    image: string;
    source: string;
    title: string;
}

interface Args {
    /** The book's title, read live — it prefixes short subjects. */
    getBookTitle: () => string;
    /** (noteId, picked) — where a picked picture goes (useNotes.setNoteImage). */
    onPicked: (noteId: string, picked: PickedPicture) => void;
    /** Panels on the right are exclusive; the page opens this one and closes the others. */
    show: () => void;
    hide: () => void;
}

/**
 * The words the search starts from. A name goes in with the book's title in
 * front of it — "Kristin Ortega" alone finds strangers, "Altered Carbon
 * Kristin Ortega" finds the character — but a whole sentence is narrow enough
 * already, and a title the selection repeats is left out.
 */
export function pictureQueryFor(query: string, bookTitle: string): string {
    const subject = (query || '').trim();
    const title = (bookTitle || '').trim();
    const short = subject.split(/\s+/).length <= 6;
    const repeats = !!title && subject.toLowerCase().includes(title.toLowerCase());
    const use = title && subject && short && !repeats ? `${title} ${subject}` : subject;
    return use.slice(0, 200);
}

/** A pasted image URL is not a search — it is used as the picture. */
export const isDirectImageUrl = (q: string) => /^https:\/\/\S+$/i.test(q);

export function usePicture({ getBookTitle, onPicked, show, hide }: Args) {
    const [note, setNote] = useState<Note | null>(null);
    const [forText, setForText] = useState('');
    const [query, setQuery] = useState('');
    const [status, setStatus] = useState('');
    const [results, setResults] = useState<ImageSearchResult[]>([]);
    const [saving, setSaving] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const lastQuery = useRef('');
    // Which search the grid belongs to: a slow first reply must not land on
    // top of the results of a search started after it.
    const seq = useRef(0);
    const noteRef = useRef<Note | null>(null);
    noteRef.current = note;

    const close = useCallback(() => hide(), [hide]);

    /** Copy the chosen image into the account and hand it to the note. The
     *  thumbnail rides along as a fallback: a result's full-size URL often
     *  points at a page that serves anything but the picture. */
    const use = useCallback(
        async (url: string, title = '', fallback = '') => {
            const target = noteRef.current;
            if (!target) {
                setStatus('No note to put a picture in — start from the right-click menu.');
                return;
            }
            setSaving(url);
            setStatus('Saving…');
            try {
                const data = await API.saveNoteImage(url, fallback || undefined);
                onPicked(target.id, { image: data.image, source: url, title });
                setStatus('Saved into the note.');
                setSaving(null);
                hide();
            } catch (err) {
                setSaving(null);
                setStatus(`Could not use that image: ${(err as Error).message}`);
            }
        },
        [onPicked, hide],
    );

    const search = useCallback(
        async (text: string, { force = false } = {}) => {
            const q = text.trim();
            if (!q || (!force && q === lastQuery.current)) return;
            lastQuery.current = q;

            if (isDirectImageUrl(q)) {
                setStatus('Saving that image…');
                void use(q);
                return;
            }

            const mine = ++seq.current;
            setStatus('Searching…');
            setResults([]);
            try {
                const data = await API.imageSearch(q);
                if (mine !== seq.current) return; // overtaken by a newer search
                const images = data.images || [];
                if (!images.length) {
                    setStatus('No images found. Try different words.');
                    return;
                }
                setStatus(`${images.length} results — click one to put it in the note.`);
                setResults(images);
            } catch (err) {
                if (mine !== seq.current) return;
                lastQuery.current = '';
                setStatus(`Search failed: ${(err as Error).message}`);
            }
        },
        [use],
    );

    /** Open the panel against one picture note and search for its words. */
    const openFor = useCallback(
        (target: Note, subject: string) => {
            setNote(target);
            setForText(subject ? `Picture for “${subject}”` : 'Picture for this note');
            seq.current++;
            setResults([]);
            setStatus('');
            setSaving(null);
            show();
            const q = pictureQueryFor(subject, getBookTitle());
            setQuery(q);
            setTimeout(() => {
                inputRef.current?.focus();
                inputRef.current?.select();
            }, 0);
            void search(q, { force: true });
        },
        [getBookTitle, show, search],
    );

    return { note, forText, query, setQuery, status, results, saving, inputRef, openFor, search, use, close };
}

export type PictureController = ReturnType<typeof usePicture>;
