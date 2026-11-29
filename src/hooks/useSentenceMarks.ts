import { useEffect, useRef, useState } from 'react';
import type { ReaderController } from './useReader';
import type { NotesController } from './useNotes';
import { useNoteCategories } from './useNoteCategories';
import type { SentenceElement } from '../lib/decorations';
import { noteColor } from '../lib/noteCategories';
import { highlightSentences, sentencesBetween } from '../lib/selection';
import { store } from '../lib/storage';

/** Underline the sentences a note was written about — on unless switched off. */
export const NOTES_UNDERLINE_KEY = 'notes-underline';

interface Args {
    reader: ReaderController;
    notes: NotesController;
    /** A plain click on a sentence's bookmark flag or Remember bar: write a note about it. */
    onAnnotate: (el: SentenceElement, e: MouseEvent) => void;
}

/**
 * Whether a click landed on a sentence's mark bar: the bookmark bar (and its
 * flag) at the left edge of the sentence's first line, or the Remember bar at
 * the right edge of its last. Inset box-shadows on an inline element only
 * draw at the ends of the unbroken box, which is why it is the first and last
 * line fragment that count.
 */
export function clickedMarkBar(sentence: Element, e: MouseEvent): boolean {
    const rects = sentence.getClientRects();
    if (!rects.length) return false;
    const within = (r: DOMRect, x0: number, x1: number) => e.clientY >= r.top && e.clientY <= r.bottom && e.clientX >= x0 && e.clientX <= x1;
    // With bookmarks drawn in the margin there is no flag in the text to hit
    const barsInText = !document.body.classList.contains('bookmarks-in-margin');
    if (barsInText && sentence.classList.contains('bookmark-start')) {
        const r = rects[0];
        // The ~0.8em flag at the start of the first sentence of the run
        if (within(r, r.left - 2, r.left + 18)) return true;
    }
    if (sentence.classList.contains('remembered')) {
        const r = rects[rects.length - 1];
        if (within(r, r.right - 10, r.right + 2)) return true;
    }
    return false;
}

/**
 * The in-text marks a sentence can carry and the pointer gestures that make
 * them: `.remembered` bars for Things to Remember, Ctrl/Cmd+click to toggle a
 * bookmark, Shift+drag to paint a run of sentences into one range bookmark,
 * and a plain click on a mark bar to annotate the sentence. Also lands a
 * `?ds=` deep link on its sentence once the chapter is on screen.
 */
export function useSentenceMarks({ reader, notes, onAnnotate }: Args) {
    const ref = useRef({ reader, notes, onAnnotate });
    ref.current = { reader, notes, onAnnotate };

    // Mark sentences holding a remembered idea, on the opposite edge to the
    // bookmark marker so a sentence can carry both.
    const { getRememberForChapter } = notes;
    useEffect(() => {
        const els = reader.sentenceElementsRef.current;
        els.forEach((el) => el.classList.remove('remembered'));
        for (const entry of getRememberForChapter(reader.currentChapterIndex)) {
            const start = entry.sentenceIndex;
            const end = entry.sentenceEndIndex ?? entry.sentenceIndex;
            for (const el of els) {
                const ds = parseInt(el.dataset.sentence ?? '', 10);
                if (ds >= start && ds <= end) el.classList.add('remembered');
            }
        }
    }, [getRememberForChapter, reader.currentChapterIndex, reader.loadingChapter, reader.sentenceElementsRef]);

    // Underline each sentence a note covers, in the note's colour (its own or
    // its category's). Where two notes share a line the earlier one's colour
    // wins. Settings → "Underline noted sentences", or the Notes panel.
    const [underline, setUnderline] = useState(() => store.get(NOTES_UNDERLINE_KEY) !== '0');
    useEffect(() => {
        const onSetting = (e: Event) => {
            const { key, value } = (e as CustomEvent<{ key: string; value: unknown }>).detail ?? {};
            if (key === NOTES_UNDERLINE_KEY) setUnderline(value === true || value === '1' || value === 'true');
        };
        document.addEventListener('bkr:setting', onSetting);
        return () => document.removeEventListener('bkr:setting', onSetting);
    }, []);
    const { categories } = useNoteCategories();
    const { getNotesForChapter } = notes;
    useEffect(() => {
        const els = reader.sentenceElementsRef.current;
        els.forEach((el) => {
            el.classList.remove('noted');
            el.style.removeProperty('--note-underline');
        });
        if (!underline || reader.loadingChapter) return;
        const chapterNotes = getNotesForChapter(reader.currentChapterIndex)
            .filter((n) => Number.isInteger(n.sentenceIndex))
            .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
        if (!chapterNotes.length) return;
        for (const el of els) {
            const ds = parseInt(el.dataset.sentence ?? '', 10);
            const note = chapterNotes.find((n) => ds >= (n.sentenceIndex as number) && ds <= (n.sentenceEndIndex ?? (n.sentenceIndex as number)));
            if (!note) continue;
            el.classList.add('noted');
            const color = noteColor(note, categories);
            if (color) el.style.setProperty('--note-underline', color);
        }
    }, [underline, categories, getNotesForChapter, reader.currentChapterIndex, reader.loadingChapter, reader.sentenceElementsRef]);

    // Pointer gestures on the content viewer. Delegated, so they survive the
    // decoration passes that rebuild sentence markup.
    useEffect(() => {
        const viewer = reader.contentViewerRef.current;
        if (!viewer) return;

        let drag: { start: SentenceElement; end: SentenceElement } | null = null;

        const dragRange = () => {
            if (!drag) return [];
            return sentencesBetween(viewer, parseInt(drag.start.dataset.sentence ?? '', 10), parseInt(drag.end.dataset.sentence ?? '', 10));
        };
        const paint = () => highlightSentences(dragRange());
        const cancelDrag = () => {
            if (!drag) return;
            drag = null;
            document.body.classList.remove('highlight-dragging');
            highlightSentences([]);
        };
        /** Release: the painted run becomes a bookmark. */
        const finishDrag = () => {
            const range = dragRange();
            cancelDrag();
            if (!range.length) return;
            const first = parseInt(range[0].dataset.sentence ?? '', 10);
            const last = parseInt(range[range.length - 1].dataset.sentence ?? '', 10);
            const text = range.map((el) => (el.textContent ?? '').trim()).join(' ');
            ref.current.notes.bookmarkRange(ref.current.reader.currentChapterIndex, first, last, text);
        };

        const onMouseDown = (e: MouseEvent) => {
            const sentence = (e.target as HTMLElement).closest('[data-sentence]') as SentenceElement | null;
            if (!sentence || e.button !== 0) return;
            // Stopping the default here also stops the browser extending its
            // own text selection.
            if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                window.getSelection()?.removeAllRanges();
                drag = { start: sentence, end: sentence };
                document.body.classList.add('highlight-dragging');
                paint();
            }
        };
        const onMouseMove = (e: MouseEvent) => {
            if (!drag) return;
            const sentence = (e.target as HTMLElement).closest?.('[data-sentence]') as SentenceElement | null;
            if (sentence && viewer.contains(sentence) && drag.end !== sentence) {
                drag.end = sentence;
                paint();
            }
        };
        const onMouseUp = (e: MouseEvent) => {
            if (drag && e.button === 0) finishDrag();
        };

        // While Shift is held the text shows it is ready to be painted
        const shiftHeld = (on: boolean) => document.body.classList.toggle('shift-held', on);
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Shift') shiftHeld(true);
            if (e.key === 'Escape') cancelDrag();
        };
        const onKeyUp = (e: KeyboardEvent) => {
            if (e.key === 'Shift') shiftHeld(false);
        };
        const onBlur = () => {
            cancelDrag();
            shiftHeld(false);
        };

        // Ctrl+click (Cmd+click on a Mac) toggles the sentence's bookmark. A
        // plain click *on* the flag, or on the Remember bar at the right edge,
        // opens a note against the sentence.
        const onClick = (e: MouseEvent) => {
            if (e.button !== 0) return;
            const sentence = (e.target as HTMLElement).closest('[data-sentence]') as SentenceElement | null;
            if (!sentence) return;
            // Ctrl+Shift+click (Cmd+Shift on a Mac) reads from here — same as
            // Alt+click, for desktops whose window manager eats Alt+click. On
            // a link it stays the global "pin to bottom shelf" (linkClicks.ts).
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey) {
                if ((e.target as HTMLElement).closest('a[href]')) return;
                e.preventDefault();
                window.getSelection()?.removeAllRanges();
                ref.current.reader.playFromElement(sentence);
                return;
            }
            if ((e.ctrlKey || e.metaKey) && !e.altKey) {
                // Ctrl+click on a link is "open in a new tab" — leave that alone
                if ((e.target as HTMLElement).closest('a[href]')) return;
                e.preventDefault();
                // Ctrl/Shift+click can extend the text selection; not what was meant
                window.getSelection()?.removeAllRanges();
                ref.current.notes.toggleBookmarkOnSentence(sentence, ref.current.reader.currentChapterIndex);
                return;
            }
            // Alt+click reads from here. preventDefault also stops Chrome
            // downloading a link the click happened to land on.
            if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                e.preventDefault();
                ref.current.reader.playFromElement(sentence);
                return;
            }
            if (e.shiftKey || e.altKey) return;
            if (clickedMarkBar(sentence, e)) {
                e.preventDefault();
                ref.current.onAnnotate(sentence, e);
            }
        };

        viewer.addEventListener('mousedown', onMouseDown);
        viewer.addEventListener('click', onClick);
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
        document.addEventListener('keydown', onKeyDown);
        document.addEventListener('keyup', onKeyUp);
        window.addEventListener('blur', onBlur);
        return () => {
            cancelDrag();
            shiftHeld(false);
            viewer.removeEventListener('mousedown', onMouseDown);
            viewer.removeEventListener('click', onClick);
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
            document.removeEventListener('keydown', onKeyDown);
            document.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('blur', onBlur);
        };
    }, [reader.contentViewerRef, reader.loadingChapter]);

    // `?ch=&ds=` deep link (what "Copy link to sentence" makes): `ch` is honoured
    // by useReader's position restore; `ds` is a DOM data-sentence id, resolved
    // here once that chapter's sentences are on screen.
    const deepLinkDone = useRef(false);
    // The 150 ms timer lives in a ref: `reader` is a new object every render,
    // so an effect cleanup would cancel it before it fired and the link would
    // silently land at the top of the chapter. Cleared only on unmount.
    const deepLinkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
        () => () => {
            if (deepLinkTimer.current) clearTimeout(deepLinkTimer.current);
        },
        [],
    );
    useEffect(() => {
        if (deepLinkDone.current || reader.loadingChapter) return;
        const qs = new URLSearchParams(location.search);
        const ds = parseInt(qs.get('ds') ?? '', 10);
        if (!Number.isFinite(ds)) {
            deepLinkDone.current = true;
            return;
        }
        const ch = parseInt(qs.get('ch') ?? qs.get('chapter') ?? '', 10);
        if (Number.isFinite(ch) && ch !== reader.currentChapterIndex) return; // not there yet
        const els = reader.sentenceElementsRef.current;
        if (!els.length) return;
        deepLinkDone.current = true;
        const el = els.find((e) => parseInt(e.dataset.sentence ?? '', 10) === ds);
        if (!el) return;
        // After useReader's own landing scroll (100 ms) so it does not win.
        deepLinkTimer.current = setTimeout(() => {
            deepLinkTimer.current = null;
            if (reader.movePlayPositionTo(el)) reader.highlightSentence(reader.playerRef.current?.getCurrentIndex() ?? 0, true);
        }, 150);
    }, [reader, reader.loadingChapter, reader.currentChapterIndex]);
}
