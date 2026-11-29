/**
 * Ask — a conversation with Claude about the section in front of you. Port of
 * the Ask half of public/js/reader-ask.js (ReaderAsk).
 *
 * One line in the foot bar expands into a dialog (POST /api/books/:id/ask,
 * streamed over SSE the way summaries are). Nothing is cached on the server:
 * a question is asked once, about a passage.
 *
 * Each turn is then stored as a note with `source: 'ai'` (useNotes.addAiNote),
 * which is what makes the conversation outlive the dialog — it syncs to the
 * account, survives a reload, and is read back both by the Ask sidebar on the
 * right rail and by the ordinary notes list. The dialog holds the live turn;
 * the notes hold the record.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../lib/api';
import { markAiDown, markAiUp, refreshAiStatus } from '../lib/aiStatus';
import { askBadge, groupAskTurns, type AskSidebarTurn } from '../lib/aiText';
import { SseError } from '../lib/sse';
import type { AskTurn } from '../lib/types';
import type { NotesController } from './useNotes';
import { confirmDialog } from '../lib/dialog';

export interface AskStatus {
    text: string;
    kind?: 'bad';
}

/** The exchange in flight, which no stored note covers yet. */
interface LiveExchange {
    chapterIndex: number;
    chapterTitle: string;
    question: string;
    answer: string;
}

interface Args {
    bookId: string;
    chapterIndex: number;
    getChapterTitle: (idx: number) => string;
    getBookTitle: () => string;
    /** The sentence the voice is on, when there is one — context for the model. */
    getExcerpt: () => string;
    /** Its data-sentence index, what lets a stored turn navigate back. */
    getSentenceIndex: () => number | null;
    /** Where the turns are kept. Without one the dialog still works; the conversation just does not outlive it. */
    notes: NotesController | null;
}

export function useAsk({ bookId, chapterIndex, getChapterTitle, getBookTitle, getExcerpt, getSentenceIndex, notes }: Args) {
    /** This section's thread, as shown in the dialog. */
    const [thread, setThread] = useState<AskTurn[]>([]);
    const threadChapter = useRef<number | null>(null);
    const [live, setLive] = useState<LiveExchange | null>(null);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<AskStatus>({ text: '' });
    const [dialogOpen, setDialogOpen] = useState(false);
    /** Text carried into the dialog from the box it was opened from. */
    const [carried, setCarried] = useState('');
    const [allSections, setAllSections] = useState(false);

    const abortRef = useRef<AbortController | null>(null);
    const threadRef = useRef<AskTurn[]>([]);
    const deps = useRef({ chapterIndex, getChapterTitle, getBookTitle, getExcerpt, getSentenceIndex, notes });
    deps.current = { chapterIndex, getChapterTitle, getBookTitle, getExcerpt, getSentenceIndex, notes };

    const setThreadBoth = (t: AskTurn[]) => {
        threadRef.current = t;
        setThread(t);
    };

    /** Rebuild the in-memory thread for a section from its stored turns. */
    const loadThread = useCallback((index: number) => {
        threadChapter.current = index;
        const turns = (deps.current.notes?.aiNotes(index) || []).map((n) => ({ role: n.role === 'assistant' ? ('assistant' as const) : ('user' as const), text: n.note }));
        setThreadBoth(turns);
    }, []);

    /**
     * A thread belongs to the section it was asked about; moving on loads that
     * section's own, so a follow-up can never be answered from the wrong text.
     */
    const ensureThread = useCallback(() => {
        const index = deps.current.chapterIndex;
        if (threadChapter.current !== index) loadThread(index);
        return index;
    }, [loadThread]);

    // The reader moved to another section: drop the thread so the next open
    // reloads against the section actually in front of the reader.
    useEffect(() => {
        if (threadChapter.current !== chapterIndex) threadChapter.current = null;
    }, [chapterIndex]);

    // ---- the dialog ---------------------------------------------------------

    const send = useCallback(
        async (question: string) => {
            const q = (question || '').trim();
            if (busy || !q || !bookId) return;

            // Asking from the panel may be the first thing that happens, with
            // the dialog never opened — so the thread is loaded here too.
            const index = ensureThread();
            const prior = threadRef.current;
            const answer: AskTurn = { role: 'assistant', text: '' };
            setThreadBoth([...prior, { role: 'user', text: q }, answer]);
            const chapterTitle = deps.current.getChapterTitle(index);
            setLive({ chapterIndex: index, chapterTitle, question: q, answer: '' });

            const abort = new AbortController();
            abortRef.current = abort;
            setBusy(true);
            setStatus({ text: 'Reading the section…' });
            // Captured now: by the time the answer lands the voice may have
            // moved on, and the turn belongs beside the sentence it was asked about.
            const excerpt = deps.current.getExcerpt();
            const sentenceIndex = deps.current.getSentenceIndex();

            const paint = () => {
                setThreadBoth([...prior, { role: 'user', text: q }, { ...answer }]);
                setLive({ chapterIndex: index, chapterTitle, question: q, answer: answer.text });
            };

            try {
                await API.ask(
                    bookId,
                    { question: q, chapterIndex: index, excerpt, history: prior },
                    {
                        status: (d: { phase?: string; position?: number }) => {
                            setStatus({ text: d.phase === 'queued' ? `Waiting for the AI server — ${d.position} job(s) ahead…` : 'Thinking…' });
                        },
                        delta: (d: { text?: string }) => {
                            answer.text += d.text || '';
                            paint();
                        },
                        done: (d: { text?: string }) => {
                            answer.text = d.text || answer.text;
                            paint();
                            setStatus({ text: '' });
                            markAiUp();
                        },
                    },
                    abort.signal,
                );
                if (!answer.text.trim()) {
                    // A stream that ended without ever producing text left an
                    // empty bubble; drop it rather than showing a blank answer.
                    setThreadBoth([...prior, { role: 'user', text: q }]);
                } else {
                    // Both sides are written only once there is an answer: a
                    // question whose answer never arrived is not a transcript.
                    const n = deps.current.notes;
                    n?.addAiNote({ role: 'user', message: q, excerpt, sentenceIndex, chapterIndex: index });
                    n?.addAiNote({ role: 'assistant', message: answer.text, excerpt, sentenceIndex, chapterIndex: index });
                }
                setLive(null); // the stored turns take over from here
            } catch (err) {
                const e = err as Error & { code?: string };
                setThreadBoth([...prior, { role: 'user', text: q }]); // the empty answer bubble goes
                setLive(null);
                if (e.name === 'AbortError') {
                    setStatus({ text: '' });
                } else if (e instanceof SseError && e.code === 'socket-down') {
                    // The pill in the header now says so, and carries the
                    // button that fixes it — so the status line just points at it.
                    markAiDown(e.message);
                    setStatus({ text: 'The AI server is not running. Use “Start it” above, then ask again.', kind: 'bad' });
                } else {
                    setStatus({ text: e.message || 'Asking failed.', kind: 'bad' });
                }
            } finally {
                setBusy(false);
                abortRef.current = null;
            }
        },
        [bookId, busy, ensureThread],
    );

    /**
     * Open the dialog. `text` is what was typed in the box it was opened from
     * and becomes the question; `sendNow` asks it straight away (Enter).
     */
    const openAsk = useCallback(
        (sendNow = false, text = '') => {
            if (dialogOpen) return;
            const q = (text || '').trim();
            ensureThread();
            // Say the server is down before they type a question into a dead box.
            void refreshAiStatus();
            setCarried(q);
            setDialogOpen(true);
            if (sendNow && q) void send(q);
        },
        [dialogOpen, ensureThread, send],
    );

    // The Learn flyout's own "Ask or Comment" box is a second doorway: Enter
    // there announces the question on `document` (LearnFlyout.tsx).
    useEffect(() => {
        const onLearnAsk = (e: Event) => {
            const q = (e as CustomEvent<{ question?: string }>).detail?.question;
            if (q) openAsk(true, q);
        };
        document.addEventListener('learn-ask', onLearnAsk);
        return () => document.removeEventListener('learn-ask', onLearnAsk);
    }, [openAsk]);

    const closeAsk = useCallback(() => {
        if (busy) abortRef.current?.abort();
        setDialogOpen(false);
        setStatus({ text: '' });
    }, [busy]);

    // ---- the sidebar --------------------------------------------------------
    //
    // A reading of the stored turns, not a second copy of them: everything
    // here comes from useNotes, so deleting a conversation here deletes the
    // notes, and a turn added in the dialog shows up as soon as it is saved.

    const aiNotes = notes?.aiNotes;
    const allTurns = useMemo(() => (aiNotes ? aiNotes() : []), [aiNotes]);

    const sidebar = useMemo(() => {
        const scoped = allSections ? allTurns : allTurns.filter((n) => n.chapterIndex === chapterIndex);
        // The exchange still streaming has no note behind it yet, so it is
        // added here as a pair of stand-ins with the same shape.
        const livePair: AskSidebarTurn[] =
            live && (allSections || live.chapterIndex === chapterIndex)
                ? [
                      { role: 'user', note: live.question, chapterIndex: live.chapterIndex, chapterTitle: live.chapterTitle, pending: true },
                      { role: 'assistant', note: live.answer, chapterIndex: live.chapterIndex, chapterTitle: live.chapterTitle, pending: true },
                  ]
                : [];
        const shown: AskSidebarTurn[] = scoped
            .map<AskSidebarTurn>((n) => ({
                role: n.role === 'assistant' ? 'assistant' : 'user',
                note: n.note,
                chapterIndex: n.chapterIndex,
                chapterTitle: n.chapterTitle,
                sentenceIndex: n.sentenceIndex,
                createdAt: n.createdAt,
            }))
            .concat(livePair);
        return {
            groups: groupAskTurns(shown),
            count: shown.length ? `(${Math.ceil(shown.length / 2)})` : '',
            // The rail badge counts exchanges (a question and its answer), not
            // messages — "3" beside the icon should mean three questions.
            badge: askBadge(allTurns.length + (live ? 2 : 0)),
            empty: shown.length === 0,
        };
    }, [allSections, allTurns, chapterIndex, live]);

    /** Delete a section's conversation (to the trash). Only stored turns can go. */
    const removeThread = useCallback(
        async (index: number, title: string, stored: number) => {
            const n = Math.ceil(stored / 2);
            if (!n) return;
            if (!await confirmDialog(`Delete ${n} question${n === 1 ? '' : 's'} about “${title}”?`)) return;
            deps.current.notes?.removeAiThread(index);
            // The dialog may be showing the thread that just went; reload it so
            // the two views cannot disagree.
            if (threadChapter.current === index) setThreadBoth([]);
        },
        [],
    );

    return {
        thread,
        busy,
        status,
        dialogOpen,
        carried,
        openAsk,
        closeAsk,
        send,
        contextTitle: getChapterTitle(chapterIndex) || getBookTitle() || '',
        live,
        allSections,
        setAllSections,
        sidebar,
        removeThread,
    };
}

export type AskController = ReturnType<typeof useAsk>;
