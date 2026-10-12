/**
 * The two dialogs behind the foot bar (port of the dialogs in reader-ask.js):
 *
 *   AskPanel            #askModal — the question box expanded into a transcript.
 *                       The passage stays the same, so follow-ups ("why?",
 *                       "who is she?") are the normal second question.
 *   ReportProblemModal  #reportModal — the thumbs-down: a message to whoever
 *                       runs this library about the book itself, with where the
 *                       reader was sent along.
 *
 * The original gave the report dialog the ids `reportStatus` and
 * `reportCancelBtn`, which the Reports sidebar also uses; here they are
 * `reportProblemStatus` and `reportProblemCancelBtn`. The stylesheet keys off
 * classes, so nothing is lost.
 */

import { useEffect, useRef, useState } from 'react';
import type { AskController } from '../../hooks/useAsk';
import { API } from '../../lib/api';
import { renderMiniMarkdown } from '../../lib/markdown';
import type { AskTurn } from '../../lib/types';
import AiStatusPill from './AiStatusPill';

export const ASK_PLACEHOLDER = 'Questions are answered from the section you are reading — what a term means, who someone is, what just happened. Nothing later in the book is given away.';

/** One side of the conversation, as the dialog draws it. */
export function AskTurnView({ turn }: { turn: AskTurn }) {
    if (turn.role === 'user') return <div className="ask-turn ask-turn-user">{turn.text}</div>;
    return turn.text.trim() ? (
        <div className="ask-turn ask-turn-answer" dangerouslySetInnerHTML={{ __html: renderMiniMarkdown(turn.text) }} />
    ) : (
        <div className="ask-turn ask-turn-answer">
            <p className="ask-typing">…</p>
        </div>
    );
}

export default function AskPanel({ ask }: { ask: AskController }) {
    const { dialogOpen: open, thread, busy, status } = ask;
    const [text, setText] = useState('');
    const fieldRef = useRef<HTMLTextAreaElement>(null);
    const threadRef = useRef<HTMLDivElement>(null);
    const askRef = useRef(ask);
    askRef.current = ask;

    // Opening carries the doorway's text in and takes focus.
    useEffect(() => {
        if (!open) return;
        setText(ask.carried);
        fieldRef.current?.focus();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    // Esc closes (and aborts a question in flight).
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') askRef.current.closeAsk();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open]);

    // Follow the answer as it fills in.
    useEffect(() => {
        const el = threadRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [thread]);

    // The field is cleared as the question goes, and refocused after.
    useEffect(() => {
        if (!busy && open) fieldRef.current?.focus();
    }, [busy, open]);

    const submit = () => {
        const q = text.trim();
        if (!q || busy) return;
        setText('');
        void ask.send(q);
    };

    if (!open) return null;

    return (
        <div id="askModal" className="modal" onMouseDown={(e) => e.target === e.currentTarget && ask.closeAsk()}>
            <div className="modal-content ask-modal">
                <div className="ask-head">
                    <div>
                        <h3>Ask about this book</h3>
                        <p id="askContext" className="ask-context">
                            {ask.contextTitle}
                        </p>
                    </div>
                    {/* Whether the AI server behind this box is up, and the
                        button that tries to start it when it is not. */}
                    <AiStatusPill id="askAiState" />
                    <button id="askCloseBtn" className="ask-close" type="button" aria-label="Close" onClick={ask.closeAsk}>
                        <svg className="ico" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="m6 6 12 12" />
                            <path d="m18 6-12 12" />
                        </svg>
                    </button>
                </div>
                <div id="askThread" className="ask-thread" ref={threadRef}>
                    {thread.length ? thread.map((turn, i) => <AskTurnView key={i} turn={turn} />) : <p className="ask-placeholder">{ASK_PLACEHOLDER}</p>}
                </div>
                <div className="ask-compose">
                    <textarea
                        id="askField"
                        className="ask-field"
                        rows={2}
                        placeholder="Ask a question about this section…"
                        aria-label="Your question"
                        ref={fieldRef}
                        value={text}
                        disabled={busy}
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => {
                            // Enter asks; Shift+Enter is a newline, for a question worth two lines.
                            if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                submit();
                            }
                        }}
                    />
                    <button id="askSendBtn" className="btn ask-send" type="button" disabled={busy} onClick={submit}>
                        {busy ? 'Asking…' : 'Ask'}
                    </button>
                </div>
                <p id="askStatus" className={`ask-status${status.kind ? ` ${status.kind}` : ''}`}>
                    {status.text}
                </p>
            </div>
        </div>
    );
}

interface ReportProps {
    open: boolean;
    onClose: () => void;
    bookId: string;
    getBookTitle: () => string;
    getChapterIndex: () => number;
    getChapterTitle: () => string;
    getExcerpt: () => string;
}

/** Thumbs-down: "Share Feedback" about the book, sent to the store's reports. */
export function ReportProblemModal({ open, onClose, bookId, getBookTitle, getChapterIndex, getChapterTitle, getExcerpt }: ReportProps) {
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [sent, setSent] = useState(false);
    const [status, setStatus] = useState<{ text: string; kind?: 'ok' | 'bad' }>({ text: '' });
    const fieldRef = useRef<HTMLTextAreaElement>(null);
    const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const closeRef = useRef(onClose);
    closeRef.current = onClose;

    useEffect(() => {
        if (!open) return;
        setText('');
        setSending(false);
        setSent(false);
        setStatus({ text: '' });
        fieldRef.current?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') closeRef.current();
        };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            clearTimeout(closeTimer.current);
        };
    }, [open]);

    if (!open) return null;

    // Say what is being sent along with the message — this goes to a person,
    // and a reader should not have to guess what the form knows about them.
    const where = [getBookTitle(), getChapterTitle()].filter(Boolean).join(' · ');

    const send = async () => {
        const message = text.trim();
        if (!message || sending || sent) return;
        setSending(true);
        setStatus({ text: '' });
        try {
            await API.sendStoreReport({
                book_id: bookId,
                book_title: getBookTitle(),
                chapter_index: getChapterIndex(),
                chapter_title: getChapterTitle(),
                excerpt: getExcerpt(),
                message,
            });
            setStatus({ text: 'Thank you — this has gone to the team.', kind: 'ok' });
            setSent(true);
            closeTimer.current = setTimeout(() => closeRef.current(), 1400);
        } catch (err) {
            setStatus({ text: (err as Error).message || 'Could not send that. Try again.', kind: 'bad' });
        } finally {
            setSending(false);
        }
    };

    return (
        <div id="reportModal" className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal-content report-modal">
                <h3>Share Feedback</h3>
                <p className="report-sub">Your input helps us improve. Tell us what is wrong with this book — a typo, a missing page, bad audio — and we will look into it.</p>
                <textarea
                    id="reportField"
                    className="report-field"
                    rows={5}
                    placeholder="What went wrong?"
                    aria-label="What went wrong?"
                    ref={fieldRef}
                    value={text}
                    disabled={sent}
                    onChange={(e) => setText(e.target.value)}
                />
                <p id="reportWhere" className="report-where">
                    {where ? `Sent with your message: ${where}, and the sentence you are on.` : ''}
                </p>
                <p id="reportProblemStatus" className={`report-status${status.kind ? ` ${status.kind}` : ''}`}>
                    {status.text}
                </p>
                <div className="modal-actions">
                    <button id="reportSendBtn" className="btn" type="button" disabled={!text.trim() || sending || sent} onClick={() => void send()}>
                        {sent ? 'Sent' : sending ? 'Sending…' : 'Ok'}
                    </button>
                    <button id="reportProblemCancelBtn" className="btn btn-secondary" type="button" onClick={onClose}>
                        Cancel
                    </button>
                </div>
            </div>
        </div>
    );
}
