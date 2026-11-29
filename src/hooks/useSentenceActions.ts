import { useCallback, useMemo, useRef } from 'react';
import type { ReaderController } from './useReader';
import type { NotesController } from './useNotes';
import type { NotesIntegrations } from './useNotesIntegrations';
import type { ContextAction } from '../components/reader/SentenceContextMenu';
import type { SentenceElement } from '../lib/decorations';
import type { ComposerDraft } from './useMargin';
import { sentenceLink } from '../lib/notesRecord';
import { captureSelection as readSelection, clip, hasContentSelection as selectionInside, highlightSentences, type PickedSentence } from '../lib/selection';

export interface NoteDraft {
    text: string;
    /** The whole sentence(s), when `text` is just the selected phrase. */
    context?: string;
    sentenceIndex: number;
    sentenceEndIndex: number;
    /** Opened as a minor note (running commentary); the dialog's checkbox starts ticked. */
    minor?: boolean;
}

interface Args {
    bookId: string;
    reader: ReaderController;
    notes: NotesController;
    integrations: NotesIntegrations;
    showToast: (message: string) => void;
    /** Open the note dialog over this quote; saving writes the note. */
    openNoteModal: (draft: NoteDraft) => void;
    /** A lone B with nothing selected. */
    quickBookmark: () => void;
    /** The margin column: a note about a sentence is written there, beside the text, rather than in a dialog over it. */
    margin?: { isEnabled: () => boolean; addNoteFor: (el: SentenceElement, clientY?: number, draft?: ComposerDraft) => boolean };
}

/**
 * Two-letter chords rather than single keys because B is already taken by
 * quick-bookmark, and because a stray keypress should not silently file
 * something away.
 */
const SAVE_CHORD_MS = 800;

/**
 * Everything the sentence context menu and the bb / rr chords do with the
 * current selection. Both read the selection through `captureSelection`, so
 * they act on exactly the same thing: every sentence the range touches
 * (`selectedSentences`) plus the exact highlighted string (`rawSelectionText`).
 */
export function useSentenceActions(args: Args) {
    const argsRef = useRef(args);
    argsRef.current = args;

    const selectedSentences = useRef<PickedSentence[]>([]);
    const rawSelectionText = useRef('');
    const pendingSaveKey = useRef<string | null>(null);
    const pendingSaveAt = useRef(0);

    const viewer = () => argsRef.current.reader.contentViewerRef.current;

    /** Gather the sentences under a right-click / long-press, selection-aware; paints `.sentence-selected`. */
    const captureSelection = useCallback((sentence: SentenceElement | null = null): boolean => {
        const { sentences, rawText } = readSelection(viewer(), sentence);
        selectedSentences.current = sentences;
        rawSelectionText.current = rawText;
        highlightSentences(sentences.map((s) => s.element));
        return sentences.length > 0;
    }, []);

    /** A note against one sentence chosen by position (a click on its mark bar): the margin composer if the margin is on, else the dialog. */
    const noteOnSentence = useCallback((el: SentenceElement, e?: MouseEvent) => {
        // A margin that is open is where notes are written — the composer
        // opens level with the click rather than a dialog over the sentence.
        const { margin } = argsRef.current;
        if (margin?.isEnabled()) {
            margin.addNoteFor(el, e?.clientY);
            return;
        }
        const index = parseInt(el.dataset.sentence ?? '', 10);
        const text = (el.textContent ?? '').trim();
        selectedSentences.current = [{ index, text, element: el }];
        rawSelectionText.current = '';
        argsRef.current.openNoteModal({ text: clip(text, 500), sentenceIndex: index, sentenceEndIndex: index });
    }, []);

    const hasContentSelection = useCallback(() => selectionInside(viewer()), []);

    /** The wording of the "do not read" entry has to follow the sentence the menu was opened on. */
    const noReadStateForMenu = useCallback(() => {
        const first = selectedSentences.current[0];
        if (!first) return null;
        const { reader, integrations } = argsRef.current;
        return integrations.noReadState(reader.currentChapterIndex, first.index);
    }, []);

    const copyToClipboard = (text: string, toast = 'Copied to clipboard') => {
        const { showToast } = argsRef.current;
        void navigator.clipboard
            .writeText(text)
            .then(() => showToast(toast))
            .catch(() => showToast('Could not copy'));
    };

    const handleContextAction = useCallback((action: ContextAction) => {
        const { bookId, reader, notes, integrations, showToast, openNoteModal } = argsRef.current;
        const picked = selectedSentences.current;
        if (!picked.length) return;
        const first = picked[0];
        const last = picked[picked.length - 1];
        const text = picked.map((s) => s.text).join(' ');
        const chapterIndex = reader.currentChapterIndex;
        const raw = rawSelectionText.current;

        switch (action) {
            case 'play-from-here':
                reader.movePlayPositionTo(first.element, { play: true });
                break;
            case 'move-play-position':
                reader.movePlayPositionTo(first.element);
                break;
            case 'bookmark':
                if (notes.addBookmark({ chapterIndex, sentenceIndex: first.index, sentenceEndIndex: last.index, text: clip(text, 200), createdAt: new Date().toISOString() })) {
                    showToast('Bookmark added');
                }
                break;
            case 'remember':
                // A note filed under Things to Remember: the exact highlight
                // is what to remember, the full sentence the quote it came from.
                notes.addRememberNote({ chapterIndex, sentenceIndex: first.index, sentenceEndIndex: last.index, text: raw || text, context: text });
                break;
            case 'no-read': {
                const state = integrations.noReadState(chapterIndex, first.index);
                // Marked by hand: the same entry takes it off the list. Caught by
                // a rule: the mark is not the thing to undo, so open the panel.
                if (state === 'rule') integrations.onNoReadShow();
                else if (state === 'marked') integrations.onNoReadUndo(chapterIndex, first.index);
                else integrations.onNoRead({ chapterIndex, sentenceIndex: first.index, sentenceEndIndex: last.index, text: text.substring(0, 300) });
                break;
            }
            case 'no-read-rule':
                // A heading offers to skip its whole section, not just the line.
                integrations.onNoReadRule(text, first.element?._sentenceData?.heading ?? null);
                break;
            case 'note':
            case 'minor-note': {
                // The highlighted phrase is what the note is about; the full
                // sentence is kept as the context it came from. A minor note
                // is the same record flagged as running commentary.
                const phrase = raw.trim();
                const draft = {
                    text: clip(phrase || text, 500),
                    ...(phrase && phrase !== text ? { context: clip(text, 500) } : {}),
                    sentenceEndIndex: last.index,
                    ...(action === 'minor-note' ? { minor: true } : {}),
                };
                // Written in the margin beside the line, so the page stays
                // readable while typing; the dialog only where the margin
                // has no room to show.
                const { margin } = argsRef.current;
                if (margin && first.element && margin.addNoteFor(first.element, first.element.getBoundingClientRect().top + 10, draft)) break;
                openNoteModal({ ...draft, sentenceIndex: first.index });
                break;
            }
            case 'find-picture': {
                // What to picture is the highlighted words when there are any —
                // a person's name, usually — and the whole sentence otherwise.
                const subject = (raw || text || '').trim().substring(0, 120);
                const note = notes.addPictureNote({ chapterIndex, sentenceIndex: first.index, sentenceEndIndex: last.index, text: text.substring(0, 500), subject });
                if (note) integrations.onFindPicture(note, subject);
                break;
            }
            case 'copy':
                copyToClipboard(text);
                break;
            case 'copy-link':
                copyToClipboard(sentenceLink(bookId, chapterIndex, first.index), 'Link copied');
                break;
            case 'web-search':
                integrations.onWebSearch((raw || text).substring(0, 300));
                break;
        }
    }, []);

    /** File the selection as a bookmark or a thing to remember (bb / rr). */
    const saveSelectionAs = useCallback(
        (kind: 'bookmark' | 'remember') => {
            const { reader, notes } = argsRef.current;
            const sel = window.getSelection();
            const rawText = sel ? sel.toString().trim() : '';

            if (captureSelection()) {
                handleContextAction(kind);
            } else if (kind === 'remember' && rawText) {
                // The selection touched no sentence span (a heading, a caption, a
                // code block). Worth keeping anyway — it just has no sentence to
                // navigate back to, so it anchors to the top of the section.
                notes.addRememberNote({ chapterIndex: reader.currentChapterIndex, sentenceIndex: 0, text: rawText });
            } else {
                return;
            }
            // Drop the highlight so the next chord starts from a clean state.
            sel?.removeAllRanges();
            highlightSentences([]);
        },
        [captureSelection, handleContextAction],
    );

    /**
     * B / R from the keyboard handler. With text selected a single press does
     * nothing; the same key twice within the chord window saves the selection
     * (bb → bookmark, rr → remember). With nothing selected, B quick-bookmarks
     * and R rewinds five sentences.
     */
    const onSaveKey = useCallback(
        (key: 'b' | 'r') => {
            if (hasContentSelection()) {
                // The first press is swallowed rather than acted on, so a selected
                // passage never gets bookmarked by a stray single B.
                const now = Date.now();
                if (pendingSaveKey.current === key && now - pendingSaveAt.current < SAVE_CHORD_MS) {
                    pendingSaveKey.current = null;
                    saveSelectionAs(key === 'r' ? 'remember' : 'bookmark');
                } else {
                    pendingSaveKey.current = key;
                    pendingSaveAt.current = now;
                }
                return;
            }
            pendingSaveKey.current = null;
            if (key === 'b') argsRef.current.quickBookmark();
            else argsRef.current.reader.jumpSentences(-5);
        },
        [hasContentSelection, saveSelectionAs],
    );

    /**
     * xx puts a line on the "do not read" list — the selection when there is
     * one, otherwise wherever playback has reached. Always the doubled key,
     * never a single press: a stray x must not silence a sentence.
     */
    const onNoReadKey = useCallback(() => {
        const now = Date.now();
        if (!(pendingSaveKey.current === 'x' && now - pendingSaveAt.current < SAVE_CHORD_MS)) {
            pendingSaveKey.current = 'x';
            pendingSaveAt.current = now;
            return;
        }
        pendingSaveKey.current = null;
        const { reader, integrations } = argsRef.current;
        if (hasContentSelection() && captureSelection()) {
            const picked = selectedSentences.current;
            integrations.onNoRead({
                chapterIndex: reader.currentChapterIndex,
                sentenceIndex: picked[0].index,
                sentenceEndIndex: picked[picked.length - 1].index,
                text: picked.map((p) => p.text).join(' ').substring(0, 300),
            });
            window.getSelection()?.removeAllRanges();
            highlightSentences([]);
        } else {
            const player = reader.playerRef.current;
            const current = player?.sentences[player.currentIndex];
            if (current) integrations.onNoReadCurrent(current.index);
        }
    }, [hasContentSelection, captureSelection]);

    // One stable object, so effects that take it as a dependency bind once.
    return useMemo(
        () => ({
            selectedSentences,
            rawSelectionText,
            captureSelection,
            hasContentSelection,
            noteOnSentence,
            noReadStateForMenu,
            handleContextAction,
            saveSelectionAs,
            onSaveKey,
            onNoReadKey,
        }),
        [captureSelection, hasContentSelection, noteOnSentence, noReadStateForMenu, handleContextAction, saveSelectionAs, onSaveKey, onNoReadKey],
    );
}
