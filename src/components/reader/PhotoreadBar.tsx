/**
 * Photoreading control strip — reader.html #photoreadBar. Floats above the
 * transport bar while the mode is on. Row one pages and scrubs the section
 * and sets the pace; row two scrubs the whole book (weighted by section
 * length, hidden for single-section books); row three is the wizard: the
 * session picker, the five step chips, and Highlight / Note / Guide.
 * Ids and classes match reader.html so the copied stylesheet applies.
 */

import { useState } from 'react';
import type { PhotoreadController } from '../../hooks/usePhotoread';
import type { PhotoreadModeController } from '../../hooks/usePhotoreadMode';
import { INTERVALS, PHOTOREAD_STEPS, PR_BOOK_RES, stepIndex } from '../../lib/photoread';

interface Props {
    mode: PhotoreadModeController;
    photoread: PhotoreadController;
}

export default function PhotoreadBar({ mode, photoread }: Props) {
    const { view } = mode;
    const s = photoread.current;
    const cur = s ? stepIndex(s.step) : -1;
    const hasSessions = photoread.sessions.length > 0;
    // The book scrubber's value while it is being dragged (React's onChange on
    // a range is the native `input`); the jump is made on release.
    const [drag, setDrag] = useState<number | null>(null);
    const commitDrag = () => {
        if (drag === null) return;
        setDrag(null);
        mode.goToBook(drag);
    };

    return (
        <div id="photoreadBar" className={`photoread-bar${mode.active ? '' : ' hidden'}`}>
            <div className="pr-row">
                <button
                    id="prPlayBtn"
                    className={`pr-btn pr-play${mode.running ? ' running' : ''}`}
                    type="button"
                    title={mode.running ? 'Pause auto-advance' : 'Resume auto-advance'}
                    onClick={() => mode.run(!mode.running)}
                >
                    <svg className="pr-icon-play" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="7 4 20 12 7 20 7 4" />
                    </svg>
                    <svg className="pr-icon-pause" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="5" y="4" width="4.5" height="16" rx="1.2" />
                        <rect x="14.5" y="4" width="4.5" height="16" rx="1.2" />
                    </svg>
                </button>
                <button id="prPrevBtn" className="pr-btn" type="button" title="Previous page" onClick={mode.prevPage}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="14 6 8 12 14 18" />
                    </svg>
                </button>
                <button id="prNextBtn" className="pr-btn" type="button" title="Next page" onClick={mode.nextPage}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="10 6 16 12 10 18" />
                    </svg>
                </button>
                <input
                    type="range"
                    id="prScrub"
                    className="pr-scrub"
                    min={0}
                    max={Math.max(0, view.pages - 1)}
                    value={view.page}
                    step={1}
                    title="Scrub through this section one page at a time"
                    onChange={(e) => mode.goTo(parseInt(e.target.value, 10))}
                />
                <span id="prPageLabel" className="pr-page-label">
                    {view.pageLabel}
                </span>
                <label className="pr-every" title="How long each page stays on screen">
                    every
                    <select id="prIntervalSelect" className="speed-select" value={String(mode.interval)} onChange={(e) => mode.setInterval(parseFloat(e.target.value))}>
                        {INTERVALS.map((n) => (
                            <option key={n} value={String(n)}>
                                {n}s
                            </option>
                        ))}
                    </select>
                </label>
                <button id="prExitBtn" className="pr-btn pr-exit" type="button" title="Leave photoreading (Esc)" onClick={() => mode.setPhotoread(false)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                </button>
            </div>

            {/* Whole-book scrubber: weighted by each section's length, so the
                thumb tracks real progress through the book, not just section
                count. While dragging, the label previews the section under
                the thumb; the jump happens on release. */}
            <div id="prBookRow" className={`pr-row pr-row-book${view.bookRow ? '' : ' hidden'}`}>
                <span className="pr-book-tag">book</span>
                <input
                    type="range"
                    id="prBookScrub"
                    className="pr-scrub"
                    min={0}
                    max={PR_BOOK_RES}
                    step={1}
                    title="Scrub through the whole book"
                    value={drag ?? view.bookValue}
                    onChange={(e) => {
                        const v = parseInt(e.target.value, 10);
                        setDrag(v);
                        mode.previewBook(v);
                    }}
                    onPointerUp={commitDrag}
                    onKeyUp={commitDrag}
                    onBlur={commitDrag}
                />
                <span id="prBookLabel" className="pr-page-label">
                    {mode.bookPreview ?? view.bookLabel}
                </span>
            </div>

            {/* Wizard: which of the five PhotoReading steps you are on, for the
                session picked on the left. Highlight / Note act on the selection
                (H / N do the same); Guide opens the right-hand panel. */}
            <div id="prWizard" className={`pr-row pr-row-wizard${s ? '' : ' pr-no-session'}`}>
                <div className="pr-session">
                    <select
                        id="prSessionSelect"
                        className={`speed-select pr-session-select${hasSessions ? '' : ' hidden'}`}
                        title="Photoreading session"
                        value={s?.id ?? ''}
                        onChange={(e) => photoread.setCurrent(e.target.value)}
                    >
                        {photoread.sessions.map((x) => (
                            <option key={x.id} value={x.id}>
                                {x.title}
                            </option>
                        ))}
                    </select>
                    <button
                        id="prSessionNewBtn"
                        className="pr-wiz-btn pr-wiz-new"
                        type="button"
                        title={hasSessions ? 'Start another session' : 'Start a photoreading session for this book'}
                        onClick={() => void photoread.createSession()}
                    >
                        {hasSessions ? '+' : 'Start a session'}
                    </button>
                </div>
                <div id="prSteps" className="pr-steps" role="tablist" aria-label="Photoreading steps">
                    {PHOTOREAD_STEPS.map((st, i) => (
                        <button
                            key={st.key}
                            type="button"
                            className={`pr-step${i === cur ? ' active' : ''}${i < cur ? ' done' : ''}`}
                            data-step={st.key}
                            title={`${st.num}. ${st.title} — ${st.goal}`}
                            disabled={!s}
                            onClick={() => photoread.setStep(st.key)}
                        >
                            <span className="pr-step-num">{st.num}</span>
                            <span className="pr-step-name">{st.title}</span>
                        </button>
                    ))}
                </div>
                <div className="pr-wiz-actions">
                    <button id="prHlBtn" className="pr-wiz-btn" type="button" title="Highlight the selected text into this session and your bookmarks (H)" disabled={!s} onClick={photoread.highlightSelection}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="m9 11-6 6v3h9l3-3" />
                            <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
                        </svg>
                        Highlight
                    </button>
                    <button id="prNoteBtn" className="pr-wiz-btn" type="button" title="Write a note on the selected text (N)" disabled={!s} onClick={photoread.noteOnSelection}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                        </svg>
                        Note
                    </button>
                    <button id="prGuideBtn" className="pr-wiz-btn" type="button" title="Open the step guide and everything collected in this session" onClick={() => photoread.open('guide')}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="10" />
                            <path d="M12 16v-4" />
                            <path d="M12 8h.01" />
                        </svg>
                        Guide
                    </button>
                </div>
            </div>
        </div>
    );
}
