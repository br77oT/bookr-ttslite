/**
 * Arrange notes — the mode switch. On, the reading pane is covered by the
 * book's notes board (NotesBoardView); the right-hand rail's button and
 * Escape toggle it. The mode and the chapter chip picked are mirrored into
 * the address (?arrange=notes&arrangeCh=N) so a reload or a shared link
 * opens the same board on the same chapter, and `body.arrange-notes-mode`
 * is set for the stylesheet.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { arrangeChapterFrom, hasArrangeFlag, withArrangeFlag } from '../lib/notesBoard';

interface Args {
    bookId: string;
    /** The book is up and its first section has landed. */
    ready: boolean;
}

export function useArrangeNotes({ bookId, ready }: Args) {
    const [active, setActive] = useState(false);
    const [chapter, setChapterState] = useState<number | null>(() => arrangeChapterFrom(location.search));
    const activeRef = useRef(false);
    const chapterRef = useRef(chapter);
    chapterRef.current = chapter;

    const mirror = useCallback((on: boolean, ch: number | null) => {
        history.replaceState(history.state, '', withArrangeFlag(new URL(location.href), on, ch).href);
    }, []);

    const setMode = useCallback(
        (on: boolean) => {
            if (on === activeRef.current) return;
            activeRef.current = on;
            setActive(on);
            mirror(on, chapterRef.current);
        },
        [mirror],
    );

    const toggle = useCallback(() => setMode(!activeRef.current), [setMode]);

    const setChapter = useCallback(
        (idx: number | null) => {
            chapterRef.current = idx;
            setChapterState(idx);
            if (activeRef.current) mirror(true, idx);
        },
        [mirror],
    );

    useEffect(() => {
        document.body.classList.toggle('arrange-notes-mode', active);
        return () => {
            document.body.classList.remove('arrange-notes-mode');
        };
    }, [active]);

    // Another book opens on the same page: its own address decides whether
    // the board is up, so the mode starts over.
    const booted = useRef<string | null>(null);
    useEffect(() => {
        if (booted.current === null) return; // first mount is handled below
        activeRef.current = false;
        setActive(false);
        booted.current = null;
    }, [bookId]);

    // Arrived with ?arrange=notes: open the board once the book is up.
    useEffect(() => {
        if (!ready || booted.current === bookId) return;
        booted.current = bookId;
        if (!hasArrangeFlag(location.search)) return;
        chapterRef.current = arrangeChapterFrom(location.search);
        setChapterState(chapterRef.current);
        setMode(true);
    }, [ready, bookId, setMode]);

    return { active, chapter, setChapter, setMode, toggle };
}

export type ArrangeNotesController = ReturnType<typeof useArrangeNotes>;
