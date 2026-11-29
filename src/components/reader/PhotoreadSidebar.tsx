/**
 * Photoreading panel — reader.html #photoreadSidebar: the step guide for the
 * current session (Guide tab: dots, title, time, goal, checklist, tip, the
 * step's fields and notes, Prev / Next) and everything collected in it
 * (Collected tab: purpose and prior knowledge, then per-step groups of
 * highlights and notes). Opened from the wizard row while photoreading, or
 * from the Tools row afterwards, to review. Ids and classes match
 * reader.html so the copied stylesheet applies unchanged.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { PhotoreadController } from '../../hooks/usePhotoread';
import { PHOTOREAD_STEPS, collectedGroups, composerQuote, formatDate, stepDef, stepHint, stepIndex, type Session } from '../../lib/photoread';
import PanelClose from './PanelClose';
import { PANEL_ICON } from './panelIcons';

interface Props {
    open: boolean;
    photoread: PhotoreadController;
    onClose: () => void;
}

export default function PhotoreadSidebar({ open, photoread, onClose }: Props) {
    const { sessions, current, tab, count } = photoread;
    const hasSessions = sessions.length > 0;

    return (
        <aside id="photoreadSidebar" className={`photoread-sidebar${open ? '' : ' hidden'}`} aria-label="Photoreading">
            <div className="sidebar-header">
                <PanelClose />
                <span>{PANEL_ICON.photoread} Photoreading</span>
                <span id="photoreadCount" className="sidebar-count">
                    {current ? `(${count})` : ''}
                </span>
                <button id="prSideCloseBtn" className="toc-close-btn pr-side-close" type="button" title="Close" aria-label="Close photoreading panel" onClick={onClose}>
                    <svg className="ico" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m6 6 12 12" />
                        <path d="m18 6-12 12" />
                    </svg>
                </button>
            </div>
            <div className="pr-session-bar">
                <select
                    id="prSideSessionSelect"
                    className={`speed-select pr-session-select${hasSessions ? '' : ' hidden'}`}
                    title="Photoreading session"
                    value={current?.id ?? ''}
                    onChange={(e) => photoread.setCurrent(e.target.value)}
                >
                    {sessions.map((s) => (
                        <option key={s.id} value={s.id}>
                            {s.title}
                        </option>
                    ))}
                </select>
                <button id="prSideNewBtn" className="code-scan-btn" type="button" title="Start a new session" onClick={() => void photoread.createSession()}>
                    + New
                </button>
                <button id="prSideRenameBtn" className={`code-scan-btn${current ? '' : ' hidden'}`} type="button" title="Rename this session" onClick={photoread.renameSession}>
                    Rename
                </button>
                <button id="prSideDeleteBtn" className={`code-scan-btn${current ? '' : ' hidden'}`} type="button" title="Delete this session" onClick={() => void photoread.deleteSession()}>
                    Delete
                </button>
            </div>
            <div className={`pr-tabs${current ? '' : ' hidden'}`}>
                <button id="prTabGuide" className={`pr-tab${tab === 'guide' ? ' active' : ''}`} type="button" data-tab="guide" onClick={() => photoread.setTab('guide')}>
                    Guide
                </button>
                <button id="prTabCollected" className={`pr-tab${tab === 'collected' ? ' active' : ''}`} type="button" data-tab="collected" onClick={() => photoread.setTab('collected')}>
                    Collected
                </button>
            </div>
            <div id="prGuide" className={`pr-guide${tab === 'guide' ? '' : ' hidden'}`}>
                {current && <Guide session={current} photoread={photoread} />}
            </div>
            <div id="prCollected" className={`pr-collected${tab === 'collected' ? '' : ' hidden'}`}>
                {current && <Collected session={current} photoread={photoread} />}
            </div>
            <p id="noPhotoread" className={`toc-empty${current ? ' hidden' : ''}`}>
                No photoreading session yet. Start one to walk through Prepare → Preview → PhotoRead → Activate → Postview, collecting highlights and notes as you go.
            </p>
        </aside>
    );
}

/** Typing in a panel field must not reach the reader's key handlers. */
const stopKeys = (e: KeyboardEvent) => e.stopPropagation();

function Guide({ session: s, photoread }: { session: Session; photoread: PhotoreadController }) {
    const def = stepDef(s.step) ?? PHOTOREAD_STEPS[0];
    const idx = stepIndex(def.key);
    const prev = PHOTOREAD_STEPS[idx - 1];
    const next = PHOTOREAD_STEPS[idx + 1];
    const hint = stepHint(def.key);

    return (
        <>
            <div className="pr-guide-nav">
                {PHOTOREAD_STEPS.map((st, i) => (
                    <button
                        key={st.key}
                        type="button"
                        className={`pr-guide-dot${st.key === def.key ? ' active' : ''}${i < idx ? ' done' : ''}`}
                        data-step={st.key}
                        title={st.title}
                        onClick={() => photoread.setStep(st.key)}
                    >
                        {st.num}
                    </button>
                ))}
            </div>
            <h3 className="pr-guide-title">
                {def.num} · {def.title} <span className="pr-guide-time">{def.time}</span>
            </h3>
            <p className="pr-guide-goal">{def.goal}</p>
            <ol className="pr-guide-list">
                {def.list.map((l, i) => (
                    <li key={i}>{l}</li>
                ))}
            </ol>
            <p className="pr-guide-tip">{def.tip}</p>
            {hint === 'pace' && <p className="pr-guide-hint">Set the pace in the bar below (1–2 s), press Play, and keep a soft gaze on the page.</p>}
            {hint === 'capture' && (
                <p className="pr-guide-hint">
                    Select text, then <kbd>H</kbd> to highlight or <kbd>N</kbd> to note it. Both go into this session and your global Bookmarks / Notes.
                </p>
            )}
            {def.fields.map((f) => (
                <label key={f.key} className="pr-field">
                    <span>{f.label}</span>
                    <textarea data-field={f.key} rows={3} placeholder={f.placeholder || ''} value={s.fields[f.key] || ''} onChange={(e) => photoread.setField(f.key, e.target.value)} onKeyDown={stopKeys} />
                </label>
            ))}
            <label className="pr-field">
                <span>Notes for this step</span>
                <textarea
                    data-stepnotes=""
                    rows={4}
                    placeholder="Anything worth keeping from this step…"
                    value={s.stepNotes[def.key] || ''}
                    onChange={(e) => photoread.setStepNote(def.key, e.target.value)}
                    onKeyDown={stopKeys}
                />
            </label>
            <div className="pr-guide-actions">
                {prev ? (
                    <button type="button" className="pr-guide-btn" data-go={prev.key} onClick={() => photoread.setStep(prev.key)}>
                        ← {prev.title}
                    </button>
                ) : (
                    <span />
                )}
                {next ? (
                    <button type="button" className="pr-guide-btn primary" data-go={next.key} onClick={() => photoread.setStep(next.key)}>
                        Next: {next.title} →
                    </button>
                ) : (
                    <span className="pr-guide-done">Session complete</span>
                )}
            </div>
        </>
    );
}

function Composer({ photoread }: { photoread: PhotoreadController }) {
    const cap = photoread.composing;
    const [text, setText] = useState('');
    const ref = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
        setText('');
        ref.current?.focus();
    }, [cap]);
    if (!cap) return null;
    const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        e.stopPropagation();
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            photoread.saveComposer(text);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            photoread.closeComposer();
        }
    };
    return (
        <div className="pr-composer">
            <div className="pr-item-quote">{composerQuote(cap)}</div>
            <textarea ref={ref} rows={4} placeholder="Your note…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
            <div className="pr-composer-actions">
                <button type="button" className="pr-guide-btn" data-act="cancel" onClick={photoread.closeComposer}>
                    Cancel
                </button>
                <button type="button" className="pr-guide-btn primary" data-act="save" onClick={() => photoread.saveComposer(text)}>
                    Save note
                </button>
            </div>
        </div>
    );
}

function Collected({ session: s, photoread }: { session: Session; photoread: PhotoreadController }) {
    const purpose = (s.fields.purpose || '').trim();
    const known = (s.fields.known || '').trim();
    const groups = collectedGroups(s);

    return (
        <>
            {photoread.composing && <Composer photoread={photoread} />}
            {(purpose || known) && (
                <div className="pr-purpose">
                    {purpose && (
                        <div>
                            <span className="pr-purpose-label">Purpose</span>
                            {purpose}
                        </div>
                    )}
                    {known && (
                        <div>
                            <span className="pr-purpose-label">Already know</span>
                            {known}
                        </div>
                    )}
                </div>
            )}
            {groups.map((g) => (
                <div key={g.def.key}>
                    <div className="pr-collected-head">
                        <span>
                            {g.def.num} · {g.def.title}
                        </span>
                        <span className="sidebar-count">{g.counts}</span>
                    </div>
                    {g.extra.map((f) => (
                        <div key={f.key} className="pr-stepnote">
                            <span className="pr-purpose-label">{f.label}</span>
                            {f.value}
                        </div>
                    ))}
                    {g.stepNote && <div className="pr-stepnote">{g.stepNote}</div>}
                    {g.items.map((i) => (
                        <div key={i.id} className={`pr-item pr-kind-${i.kind}`} data-id={i.id} data-kind={i.kind} onClick={() => photoread.goTo(i)}>
                            <div className="pr-item-head">
                                <span className="pr-item-chapter">{i.chapterTitle || ''}</span>
                                <button
                                    type="button"
                                    className="pr-item-remove"
                                    title={`Remove from this session (your global ${i.kind === 'note' ? 'note' : 'bookmark'} is kept)`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (i.kind === 'note') photoread.removeNote(i.id);
                                        else photoread.removeHighlight(i.id);
                                    }}
                                >
                                    ×
                                </button>
                            </div>
                            <div className="pr-item-quote">{i.text}</div>
                            {i.note && <div className="pr-item-note">{i.note}</div>}
                            <div className="pr-item-date">{formatDate(i.createdAt)}</div>
                        </div>
                    ))}
                </div>
            ))}
            {!groups.length && !photoread.composing && (
                <p className="toc-empty">
                    Nothing collected yet. Select text and press <kbd>H</kbd> to highlight it, or <kbd>N</kbd> to write a note about it.
                </p>
            )}
        </>
    );
}
