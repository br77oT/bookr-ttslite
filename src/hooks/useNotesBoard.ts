/**
 * The notes board of one book (Arrange notes), kept in this browser and on
 * the account. Same three-tier bargain as useNotes: localStorage is written
 * at once, the server copy is the authority once there is one, and a board
 * the account has never seen is pushed up the first time.
 *
 * A drag updates the board on every pointer move; only the release is saved
 * (`persist: false` during the gesture), so a long drag is one PUT, not
 * hundreds.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../lib/api';
import { emptyBoard, isEmptyBoard, normalizeBoard, type NotesBoard } from '../lib/notesBoard';
import { store } from '../lib/storage';

export type BoardSaveStatus = 'idle' | 'saving' | 'saved' | 'offline';

const SAVE_DELAY = 700;

export function useNotesBoard(bookId: string) {
    const [board, setBoard] = useState<NotesBoard>(emptyBoard);
    const ref = useRef(board);
    const [status, setStatus] = useState<BoardSaveStatus>('idle');
    const dirty = useRef(false);
    const pending = useRef(false);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const key = `notes-board-${bookId}`;

    const push = useCallback(
        (b: NotesBoard) => {
            pending.current = false;
            setStatus('saving');
            API.saveNotesBoard(bookId, { items: b.items, links: b.links, strokes: b.strokes })
                .then(() => setStatus('saved'))
                .catch(() => setStatus('offline'));
        },
        [bookId],
    );

    useEffect(() => {
        if (!bookId) return;
        dirty.current = false;
        const local = normalizeBoard(store.getJSON<unknown>(key, null));
        ref.current = local;
        setBoard(local);
        setStatus('idle');
        let cancelled = false;
        API.getNotesBoard(bookId)
            .then((server) => {
                if (cancelled || dirty.current) return; // an edit made here is already on its way up
                if (server) {
                    const b = normalizeBoard(server);
                    ref.current = b;
                    setBoard(b);
                    store.setJSON(key, b);
                } else if (!isEmptyBoard(local)) {
                    push(local);
                }
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [bookId, key, push]);

    /** Change the board. The local copy is written now; the server after a pause, unless `persist` is off (mid-gesture). */
    const update = useCallback(
        (fn: (b: NotesBoard) => NotesBoard, opts: { persist?: boolean } = {}) => {
            const next = fn(ref.current);
            if (next === ref.current) return;
            ref.current = next;
            setBoard(next);
            if (opts.persist === false) return;
            dirty.current = true;
            pending.current = true;
            store.setJSON(key, next);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => push(ref.current), SAVE_DELAY);
        },
        [key, push],
    );

    // Leaving the page (or the book) with a save still waiting: send it now.
    useEffect(
        () => () => {
            clearTimeout(timer.current);
            if (pending.current) push(ref.current);
        },
        [push],
    );

    return { board, update, status };
}

export type NotesBoardController = ReturnType<typeof useNotesBoard>;
