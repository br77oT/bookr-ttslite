/**
 * usePhotoread — the stateful half of reader-photoread.js: the photoreading
 * sessions for a book (list / create / switch / rename / delete), the wizard
 * step, the highlights and notes collected along the way, and the marks they
 * paint on the open section.
 *
 * A session is a file on the server (/api/me/photoread/:bookId/:id) holding
 * the purpose statement, per-step notes, and the highlights and anchored
 * notes. Highlights and notes taken here are also written into the global
 * bookmarks / notes (useNotes) so they show up everywhere else; the session
 * keeps its own copy for review in one place. Edits are PUT 800 ms after the
 * last change. The session this browser last used for the book is remembered
 * in localStorage (`photoread-session-<bookId>`).
 *
 * Keys while photoreading (body.photoread-mode): H highlights the selection,
 * N notes it. The panel itself is one of ReaderPage's right-hand panels
 * ('photoread'); this hook only asks for it to be shown or hidden.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../lib/api';
import {
    SAVE_DEBOUNCE_MS,
    bookmarkText,
    deleteConfirmText,
    isDuplicateHighlight,
    makeEntry,
    nextSessionTitle,
    normalizeSession,
    pickCurrent,
    sessionCount,
    sessionStorageKey,
    stepDef,
    type EntrySource,
    type PhotoreadEntry,
    type Session,
} from '../lib/photoread';
import { hasContentSelection } from '../lib/selection';
import { store } from '../lib/storage';
import type { PickedSentence } from '../lib/selection';
import type { NotesController } from './useNotes';
import type { ReaderController } from './useReader';
import { confirmDialog, promptDialog } from '../lib/dialog';

export type PhotoreadTab = 'guide' | 'collected';

export interface Composing {
    sentences: PickedSentence[];
    rawText: string;
}

interface Args {
    bookId: string;
    reader: ReaderController;
    notes: Pick<NotesController, 'addBookmark' | 'addNoteForSentence'>;
    /** The shared selection reader (useSentenceActions): paints `.sentence-selected` and fills the two refs. */
    selection: {
        captureSelection: (sentence?: null) => boolean;
        selectedSentences: React.RefObject<PickedSentence[]>;
        rawSelectionText: React.RefObject<string>;
    };
    getChapterTitle: (idx: number) => string;
    toast: (message: string) => void;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
    /** Only the PhotoRead step wants pages flying past (usePhotoreadMode). */
    onStepChange: (step: string | null) => void;
    /** Whether ReaderPage is showing the panel, and how to change that. */
    panelOpen: boolean;
    showPanel: () => void;
    hidePanel: () => void;
}

const isTyping = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    const tag = (el?.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!el?.isContentEditable;
};

export function usePhotoread(args: Args) {
    const { bookId, reader, panelOpen } = args;
    const argsRef = useRef(args);
    argsRef.current = args;

    const [sessions, setSessions] = useState<Session[]>([]);
    const [currentId, setCurrentId] = useState<string | null>(null);
    const [tab, setTab] = useState<PhotoreadTab>('guide');
    const [composing, setComposing] = useState<Composing | null>(null);

    const sessionsRef = useRef(sessions);
    sessionsRef.current = sessions;
    const currentIdRef = useRef(currentId);
    currentIdRef.current = currentId;

    const current = useMemo(() => sessions.find((s) => s.id === currentId) ?? null, [sessions, currentId]);
    const currentNow = () => sessionsRef.current.find((s) => s.id === currentIdRef.current) ?? null;
    const step = current?.step ?? null;

    // ---- persistence ------------------------------------------------------

    const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingSave = useRef<Session | null>(null);

    const flushSave = useCallback(() => {
        const s = pendingSave.current;
        pendingSave.current = null;
        if (!s) return;
        void API.updatePhotoreadSession(bookId, s.id, s).catch((err) => console.warn('Photoreading session save failed:', err));
    }, [bookId]);

    /** Debounced PUT of the session; the latest copy wins. */
    const scheduleSave = useCallback(
        (s: Session) => {
            pendingSave.current = s;
            if (saveTimer.current) clearTimeout(saveTimer.current);
            saveTimer.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
        },
        [flushSave],
    );

    useEffect(
        () => () => {
            if (saveTimer.current) clearTimeout(saveTimer.current);
            flushSave();
        },
        [flushSave],
    );

    /** Change the current session and queue its save. */
    const mutate = useCallback(
        (fn: (s: Session) => Session) => {
            const cur = currentNow();
            if (!cur) return null;
            const next = { ...fn(cur), updatedAt: new Date().toISOString() };
            sessionsRef.current = sessionsRef.current.map((s) => (s.id === cur.id ? next : s));
            setSessions(sessionsRef.current);
            scheduleSave(next);
            return next;
        },
        [scheduleSave],
    );

    const load = useCallback(async () => {
        try {
            const data = await API.getPhotoreadSessions(bookId);
            const list = (data.sessions || []).map(normalizeSession);
            const wanted = store.get(sessionStorageKey(bookId));
            sessionsRef.current = list;
            setSessions(list);
            setCurrentId(pickCurrent(list, wanted)?.id ?? null);
        } catch (err) {
            console.warn('Could not load photoreading sessions:', err);
        }
    }, [bookId]);

    useEffect(() => {
        void load();
    }, [load]);

    // ---- sessions -----------------------------------------------------------

    const setCurrent = useCallback((id: string | null) => {
        const s = sessionsRef.current.find((x) => x.id === id) ?? null;
        if ((s?.id ?? null) === currentIdRef.current) return;
        currentIdRef.current = s?.id ?? null;
        setCurrentId(s?.id ?? null);
        if (s) store.set(sessionStorageKey(argsRef.current.bookId), s.id);
        setComposing(null);
        argsRef.current.onStepChange(s?.step ?? null);
    }, []);

    const open = useCallback((which?: PhotoreadTab) => {
        if (which) setTab(which);
        argsRef.current.showPanel();
    }, []);

    const hide = useCallback(() => argsRef.current.hidePanel(), []);

    const toggle = useCallback(() => {
        if (argsRef.current.panelOpen) hide();
        else open();
    }, [hide, open]);

    const createSession = useCallback(async () => {
        const title = nextSessionTitle(sessionsRef.current);
        try {
            const created = normalizeSession(await API.createPhotoreadSession(bookId, { title }));
            sessionsRef.current = [created, ...sessionsRef.current];
            setSessions(sessionsRef.current);
            setCurrent(created.id);
            open('guide');
            argsRef.current.toast(`${title} started`);
        } catch (err) {
            console.error('Could not create photoreading session:', err);
            argsRef.current.toast('Could not start a session (are you logged in?)');
        }
    }, [bookId, open, setCurrent]);

    const renameSession = useCallback(async () => {
        const cur = currentNow();
        if (!cur) return;
        const title = await promptDialog('Session name', cur.title);
        if (title == null || !title.trim()) return;
        mutate((s) => ({ ...s, title: title.trim().slice(0, 120) }));
    }, [mutate]);

    const deleteSession = useCallback(async () => {
        const s = currentNow();
        if (!s) return;
        if (!await confirmDialog(deleteConfirmText(s))) return;
        try {
            await API.deletePhotoreadSession(bookId, s.id);
        } catch (err) {
            console.error('Could not delete session:', err);
            argsRef.current.toast('Could not delete the session');
            return;
        }
        if (pendingSave.current?.id === s.id) pendingSave.current = null;
        sessionsRef.current = sessionsRef.current.filter((x) => x.id !== s.id);
        setSessions(sessionsRef.current);
        currentIdRef.current = null;
        setCurrentId(null);
        store.remove(sessionStorageKey(bookId));
        const first = sessionsRef.current[0];
        if (first) setCurrent(first.id);
        else {
            setComposing(null);
            argsRef.current.onStepChange(null);
        }
    }, [bookId, setCurrent]);

    const setStep = useCallback(
        (key: string) => {
            const cur = currentNow();
            if (!cur || !stepDef(key) || cur.step === key) return;
            mutate((s) => ({ ...s, step: key }));
            setComposing(null);
            argsRef.current.onStepChange(key);
        },
        [mutate],
    );

    const setField = useCallback((key: string, value: string) => mutate((s) => ({ ...s, fields: { ...s.fields, [key]: value } })), [mutate]);
    const setStepNote = useCallback((key: string, value: string) => mutate((s) => ({ ...s, stepNotes: { ...s.stepNotes, [key]: value } })), [mutate]);

    // ---- capture ------------------------------------------------------------

    const hasSelection = useCallback(() => hasContentSelection(argsRef.current.reader.contentViewerRef.current), []);

    /** The selection as sentence records, via the shared reader. */
    const capture = useCallback((): Composing | null => {
        const sel = argsRef.current.selection;
        if (!sel.captureSelection()) return null;
        return { sentences: (sel.selectedSentences.current ?? []).slice(), rawText: sel.rawSelectionText.current ?? '' };
    }, []);

    const requireSession = useCallback(() => {
        if (currentNow()) return true;
        argsRef.current.toast('Start a photoreading session first');
        open('guide');
        return false;
    }, [open]);

    const highlightSelection = useCallback(() => {
        if (!requireSession()) return;
        const cap = capture();
        if (!cap || !cap.sentences.length) {
            argsRef.current.toast('Select some text first');
            return;
        }
        const { reader: r, notes, getChapterTitle, toast } = argsRef.current;
        const chapterIndex = r.currentChapterIndex;
        const s = currentNow()!;
        const first = cap.sentences[0];
        const last = cap.sentences[cap.sentences.length - 1];
        if (isDuplicateHighlight(s, chapterIndex, first.index, last.index)) {
            toast('Already highlighted in this session');
            return;
        }
        const entry = makeEntry('h', s, cap as EntrySource, chapterIndex, getChapterTitle(chapterIndex));
        // Mirror into the global bookmarks (quietly — one toast is enough).
        // A bookmark already on that sentence is left alone.
        const globalId = `pr-${entry.id}`;
        if (
            notes.addBookmark({
                id: globalId,
                chapterIndex,
                sentenceIndex: first.index,
                sentenceEndIndex: last.index,
                text: bookmarkText(cap),
                createdAt: entry.createdAt,
                source: 'photoread',
                sessionId: s.id,
            })
        ) {
            entry.globalId = globalId;
        }
        mutate((x) => ({ ...x, highlights: [...x.highlights, entry] }));
        window.getSelection()?.removeAllRanges();
        toast(`Highlighted (${stepDef(s.step)?.title || s.step})`);
    }, [capture, mutate, requireSession]);

    const noteOnSelection = useCallback(() => {
        if (!requireSession()) return;
        const cap = capture();
        if (!cap || !cap.sentences.length) {
            argsRef.current.toast('Select the text to note first');
            return;
        }
        setComposing(cap);
        open('collected');
    }, [capture, open, requireSession]);

    const closeComposer = useCallback(() => setComposing(null), []);

    const saveComposer = useCallback(
        (text: string) => {
            const cap = composing;
            const body = (text || '').trim();
            const s = currentNow();
            if (!cap || !body || !s) return;
            const { reader: r, notes, getChapterTitle, toast } = argsRef.current;
            const chapterIndex = r.currentChapterIndex;
            const entry: PhotoreadEntry = { ...makeEntry('n', s, cap, chapterIndex, getChapterTitle(chapterIndex)), note: body.slice(0, 5000) };
            const first = cap.sentences[0];
            if (first.element?.isConnected) {
                const g = notes.addNoteForSentence(first.element, body, { source: 'photoread', sessionId: s.id, quiet: true });
                if (g) entry.globalId = g.id;
            }
            mutate((x) => ({ ...x, notes: [...x.notes, entry] }));
            setComposing(null);
            toast('Note saved to session and Notes');
        },
        [composing, mutate],
    );

    const removeHighlight = useCallback((id: string) => mutate((s) => ({ ...s, highlights: s.highlights.filter((h) => h.id !== id) })), [mutate]);
    const removeNote = useCallback((id: string) => mutate((s) => ({ ...s, notes: s.notes.filter((n) => n.id !== id) })), [mutate]);

    // H / N act on the selection while photoreading; plain letters only,
    // never while typing in a field.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!document.body.classList.contains('photoread-mode')) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (isTyping(e.target)) return;
            const k = e.key.toLowerCase();
            if (k !== 'h' && k !== 'n') return;
            if (!hasSelection()) return;
            e.preventDefault();
            if (k === 'h') highlightSelection();
            else noteOnSelection();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [hasSelection, highlightSelection, noteOnSelection]);

    // ---- marks on the text ----------------------------------------------------

    /** Paint the current session's highlights / note anchors onto the open section. */
    const applyMarks = useCallback(() => {
        const viewer = argsRef.current.reader.contentViewerRef.current;
        if (!viewer) return;
        const els = Array.from(viewer.querySelectorAll<HTMLElement>('[data-sentence]'));
        els.forEach((el) => el.classList.remove('pr-hl', 'pr-noted'));
        const s = currentNow();
        if (!s) return;
        const ch = argsRef.current.reader.currentChapterIndex;
        const mark = (list: PhotoreadEntry[], cls: string) => {
            for (const e of list) {
                if (e.chapterIndex !== ch || e.sentenceIndex == null) continue;
                const end = e.sentenceEndIndex ?? e.sentenceIndex;
                for (const el of els) {
                    const ds = parseInt(el.dataset.sentence ?? '', 10);
                    if (ds >= e.sentenceIndex && ds <= end) el.classList.add(cls);
                }
            }
        };
        mark(s.highlights, 'pr-hl');
        mark(s.notes, 'pr-noted');
    }, []);

    // After each section render, and whenever the session's marks change
    // (not on every keystroke in a guide field — those leave the marks alone).
    const marksKey = current ? `${current.id}:${current.highlights.length}:${current.notes.length}` : '';
    useEffect(() => {
        if (reader.loadingChapter) return;
        applyMarks();
    }, [applyMarks, marksKey, reader.currentChapterIndex, reader.loadingChapter]);

    /** Jump to an entry. Photoreading gates the player's follow-scroll, so the scroll is done here as well once the section is in. */
    const goTo = useCallback(
        (entry: PhotoreadEntry) => {
            if (entry.chapterIndex == null || entry.sentenceIndex == null) return;
            const { reader: r, onNavigate } = argsRef.current;
            const same = entry.chapterIndex === r.currentChapterIndex;
            onNavigate(entry.chapterIndex, entry.sentenceIndex);
            setTimeout(
                () => {
                    const el = argsRef.current.reader.contentViewerRef.current?.querySelector<HTMLElement>(`[data-sentence="${entry.sentenceIndex}"]`);
                    if (!el) return;
                    argsRef.current.reader.pdfView.reveal(el);
                    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    el.classList.add('terms-flash');
                    setTimeout(() => el.classList.remove('terms-flash'), 1600);
                },
                same ? 0 : 700,
            );
            if (window.innerWidth < 768) hide();
        },
        [hide],
    );

    return {
        sessions,
        current,
        step,
        count: sessionCount(current),
        tab,
        composing,
        panelOpen,

        setTab,
        open,
        hide,
        toggle,

        createSession,
        setCurrent,
        renameSession,
        deleteSession,
        setStep,
        setField,
        setStepNote,

        highlightSelection,
        noteOnSelection,
        closeComposer,
        saveComposer,
        removeHighlight,
        removeNote,
        applyMarks,
        goTo,
    };
}

export type PhotoreadController = ReturnType<typeof usePhotoread>;
