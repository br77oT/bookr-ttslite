/**
 * The Ask sidebar (#askSidebar) on the right rail: everything asked about
 * this book, section by section. The turns are notes (source: 'ai'), so this
 * panel is a view of stored data rather than a second place it lives. It has
 * its own composer — asking happens here, not in the dialog, because the
 * conversation is already on screen. Port of the sidebar half of reader-ask.js.
 */

import { useEffect, useRef, useState } from 'react';
import type { AskController } from '../../hooks/useAsk';
import type { AskSidebarTurn } from '../../lib/aiText';
import { renderMiniMarkdown } from '../../lib/markdown';
import AiStatusPill from './AiStatusPill';
import { LearnRailButton } from './LearnRail';

export const ASK_ICON = (
    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 4.5H4a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 4 15.5h3v4l4.5-4H20a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 20 4.5z" />
    </svg>
);

const RAIL_ASK_ICON = (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 4.5H4a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 4 15.5h3v4l4.5-4H20a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 20 4.5z" />
        <path d="M9.6 8.4a2.4 2.4 0 1 1 2.9 2.4v1" />
        <path d="M12.5 13.4h.01" />
    </svg>
);

/** The rail button (#railAskBtn) with its exchange-count badge. */
export function AskRailButton({ ask, active, onClick }: { ask: AskController; active: boolean; onClick: () => void }) {
    return (
        <LearnRailButton
            id="railAskBtn"
            active={active}
            title="Ask — the questions you have asked about this book, and the answers"
            ariaLabel="Ask conversation"
            badge={ask.sidebar.badge || null}
            onClick={onClick}
        >
            {RAIL_ASK_ICON}
        </LearnRailButton>
    );
}

function TurnCard({ turn, onNavigate }: { turn: AskSidebarTurn; onNavigate: (chapterIndex: number, sentenceIndex: number | null) => void }) {
    const cls = `ask-turn-card ask-turn-card-${turn.role === 'assistant' ? 'answer' : 'user'}${turn.pending ? ' ask-turn-card-pending' : ''}`;
    // A turn still streaming has nowhere to navigate to yet — it is happening
    // where the reader already is. Both sides of a stored exchange carry the
    // same anchor, so either takes you back to the sentence it was asked from.
    const nav = turn.pending ? {} : { title: 'Go to where this was asked', onClick: () => onNavigate(turn.chapterIndex, turn.sentenceIndex ?? null) };
    if (turn.role === 'assistant') {
        return turn.note.trim() ? (
            <div className={cls} {...nav} dangerouslySetInnerHTML={{ __html: renderMiniMarkdown(turn.note) }} />
        ) : (
            <div className={cls} {...nav}>
                <p className="ask-typing">…</p>
            </div>
        );
    }
    return (
        <div className={cls} {...nav}>
            {turn.note}
        </div>
    );
}

interface Props {
    open: boolean;
    ask: AskController;
    onNavigate: (chapterIndex: number, sentenceIndex: number | null) => void;
}

export default function AskSidebar({ open, ask, onNavigate }: Props) {
    const { sidebar, busy, status, live } = ask;
    const [text, setText] = useState('');
    const listRef = useRef<HTMLDivElement>(null);

    // Follow the answer as it fills in, the way the dialog's thread does.
    useEffect(() => {
        if (live && listRef.current) listRef.current.scrollTop = 0;
    }, [live]);

    const submit = () => {
        const q = text.trim();
        if (!q || busy) return;
        setText('');
        void ask.send(q);
    };

    return (
        <aside id="askSidebar" className={`ask-sidebar${open ? '' : ' hidden'}`} aria-label="Ask conversation">
            <div className="sidebar-header">
                <span>{ASK_ICON} Ask</span>
                <span id="askSidebarCount" className="sidebar-count">
                    {sidebar.count}
                </span>
                <AiStatusPill id="askSidebarAiState" />
            </div>
            <div className="ask-sidebar-actions">
                <span className="ask-sidebar-scope-label">Showing</span>
                <label className="ask-sidebar-scope">
                    <input type="checkbox" id="askSidebarAllSections" checked={ask.allSections} onChange={(e) => ask.setAllSections(e.target.checked)} /> Whole book
                </label>
            </div>
            <div id="askSidebarList" className="ask-sidebar-list" ref={listRef}>
                {sidebar.groups.map(([chapterIndex, turns]) => {
                    const title = turns[0].chapterTitle || `Section ${chapterIndex + 1}`;
                    const stored = turns.filter((t) => !t.pending).length;
                    return (
                        <div className="ask-group" key={chapterIndex}>
                            <div className="ask-group-head">
                                <span className="ask-group-title">{title}</span>
                                <button
                                    className="ask-group-delete"
                                    type="button"
                                    title="Delete this conversation"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        ask.removeThread(chapterIndex, title, stored);
                                    }}
                                >
                                    &times;
                                </button>
                            </div>
                            {turns.map((turn, i) => (
                                <TurnCard key={`${turn.createdAt ?? 'live'}-${i}`} turn={turn} onNavigate={onNavigate} />
                            ))}
                        </div>
                    );
                })}
            </div>
            <p id="noAskTurns" className={`toc-empty${sidebar.empty ? '' : ' hidden'}`}>
                Nothing asked yet. Use the box below, or the button above — every question and answer is kept here as a note.
            </p>
            {/* What this column is, in the background: the same trick the
                margin plays with the word "notes". Decoration, no clicks. */}
            <span className="ask-sidebar-watermark" aria-hidden="true">
                ask ai
            </span>
            <div className="ask-sidebar-foot">
                <p id="askSidebarStatus" className={`ask-status${status.kind ? ` ${status.kind}` : ''}`}>
                    {status.text}
                </p>
                <textarea
                    id="askSidebarField"
                    className="ask-panel-field"
                    rows={3}
                    placeholder="Ask or Comment …"
                    aria-label="Ask a question about this section"
                    value={text}
                    disabled={busy}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            submit();
                        }
                    }}
                />
                <button id="askSidebarSend" className="btn ask-panel-send" type="button" disabled={busy} onClick={submit}>
                    {busy ? 'Asking…' : 'Ask'}
                </button>
            </div>
        </aside>
    );
}
