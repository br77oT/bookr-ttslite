/**
 * The slide-show bar: sticks to the top of the reader pane so the section
 * you're on, and the ones either side of it, are always in reach. Also the
 * options popover and the "Show header" tab the bar collapses to. Ids and
 * classes are those of the original markup, so its stylesheet applies.
 */

import { useEffect, useRef } from 'react';
import type { SlideshowController } from '../../hooks/useSlideshow';
import { padCount } from '../../lib/slides';

function Padded({ n, total }: { n: number; total: number }) {
    const { zeros, digits } = padCount(n, total);
    return (
        <>
            {zeros && <span className="pad0">{zeros}</span>}
            {digits}
        </>
    );
}

export default function SlideBar({ slideshow }: { slideshow: SlideshowController }) {
    const { view } = slideshow;
    const panelRef = useRef<HTMLDivElement>(null);

    // Anywhere outside closes the popover; inside (the labels) must not.
    useEffect(() => {
        if (!view.settingsOpen) return;
        const onClick = (e: MouseEvent) => {
            if (panelRef.current?.contains(e.target as Node)) return;
            slideshow.setSettingsOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') slideshow.setSettingsOpen(false);
        };
        document.addEventListener('click', onClick);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('click', onClick);
            document.removeEventListener('keydown', onKey);
        };
    }, [view.settingsOpen, slideshow]);

    if (!view.enabled) return null;

    const total = view.titles.length;
    const atFirst = view.index === 0;
    const atLast = view.index === total - 1;
    const restoreLabel = view.bookPos >= 0 ? `Show header (${view.bookPos + 1}/${view.bookTotal})` : 'Show header';

    return (
        <>
            <div id="slideBar" className={`slide-bar${view.barMin ? ' hidden' : ''}`}>
                <button
                    id="slidePrev"
                    className="slide-nav"
                    type="button"
                    title={`${atFirst ? 'Previous chapter' : 'Previous section'} — press Alt+←`}
                    aria-label="Previous section"
                    onClick={() => slideshow.step(-1)}
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="15 5 8 12 15 19" />
                    </svg>
                </button>
                <select
                    id="slideSelect"
                    className="slide-select"
                    aria-label="Jump to a section"
                    value={String(view.index)}
                    onChange={(e) => slideshow.select(Number(e.target.value))}
                >
                    {view.titles.map((t, i) => (
                        <option key={i} value={String(i)}>
                            {t}
                        </option>
                    ))}
                </select>
                <button
                    id="slideNext"
                    className="slide-nav"
                    type="button"
                    title={`${atLast ? 'Next chapter' : 'Next section'} — press 1 (or Alt+→)`}
                    aria-label="Next section"
                    onClick={() => slideshow.step(1)}
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="9 5 16 12 9 19" />
                    </svg>
                </button>
                {/* Where you are out of how many: first within this chapter,
                    then within the book. */}
                <span id="slideCount" className="slide-count">
                    {total > 0 && (
                        <>
                            <Padded n={view.index + 1} total={total} />/{total}
                        </>
                    )}
                </span>
                <span id="slideCountBook" className="slide-count-book" title="This section's place in the whole book">
                    {view.bookPos >= 0 && (
                        <>
                            · <Padded n={view.bookPos + 1} total={view.bookTotal} />/{view.bookTotal}
                        </>
                    )}
                </span>
                {/* Slide-show options: a popover on the bar rather than a trip to
                    the settings panel — every toggle changes how the slide in
                    front of you behaves. */}
                <div className="slide-settings-wrap">
                    <button
                        id="slideSettingsBtn"
                        className="slide-nav slide-settings-btn"
                        type="button"
                        title="Slide-show options"
                        aria-label="Slide-show options"
                        aria-expanded={view.settingsOpen}
                        onClick={(e) => {
                            e.stopPropagation();
                            slideshow.setSettingsOpen(!view.settingsOpen);
                        }}
                    >
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="3" />
                            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                        </svg>
                    </button>
                    <div
                        ref={panelRef}
                        id="slideSettings"
                        className={`slide-settings${view.settingsOpen ? '' : ' hidden'}`}
                        role="dialog"
                        aria-label="Slide-show options"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <label className="slide-setting">
                            <input type="checkbox" id="slideRevealToggle" checked={view.reveal} onChange={(e) => slideshow.setReveal(e.target.checked)} />
                            <span>
                                Start blank, reveal sentence by sentence
                                <small>
                                    A section opens with no text; each sentence appears as it is read, or one at a time on <strong>Continue</strong>.
                                </small>
                            </span>
                        </label>
                        <label className="slide-setting">
                            <input type="checkbox" id="slideManualToggle" checked={view.manual} onChange={(e) => slideshow.setManual(e.target.checked)} />
                            <span>
                                Wait for “Continue” between sections
                                <small>Reading stops at the end of a section instead of sliding on by itself.</small>
                            </span>
                        </label>
                        <label className="slide-setting">
                            <input type="checkbox" id="slideChapterToggle" checked={view.showChapter} onChange={(e) => slideshow.setShowChapter(e.target.checked)} />
                            <span>
                                Show the chapter name at the foot
                                <small>Which chapter this section belongs to, beside the Continue button.</small>
                            </span>
                        </label>
                        <label className="slide-setting">
                            <input type="checkbox" id="slideProgressToggle" checked={view.showProgress} onChange={(e) => slideshow.setShowProgress(e.target.checked)} />
                            <span>
                                Show a progress bar for the section
                                <small>How far through the section in front of you the reading has got, counted in sentences.</small>
                            </span>
                        </label>
                        <p className="slide-settings-keys">
                            <kbd>Alt</kbd>+<kbd>←</kbd> <kbd>→</kbd> previous / next section · <kbd>1</kbd> continue
                            <br />
                            <kbd>2</kbd> replay the last 5 sentences · <kbd>3</kbd> the last 10 · <kbd>7</kbd> top of the section
                        </p>
                    </div>
                </div>
                {/* Minimize: collapses the bar to a small tab so the slide fills
                    the pane; remembered per browser. */}
                <button id="slideMinBtn" className="slide-nav" type="button" title="Minimize this bar" aria-label="Minimize the slide bar" onClick={() => slideshow.setBarMin(true)}>
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="6 14 12 8 18 14" />
                    </svg>
                </button>
            </div>
            {/* The minimized slide bar: a small tab in the pane's top-right
                corner that brings the full bar back. */}
            <button
                id="slideBarRestore"
                className={`slide-bar-restore${view.barMin ? '' : ' hidden'}`}
                type="button"
                title="Show the slide-show header"
                aria-label="Show the slide-show header"
                onClick={() => slideshow.setBarMin(false)}
            >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="6 10 12 16 18 10" />
                </svg>
                <span id="slideBarRestoreLabel">{restoreLabel}</span>
            </button>
        </>
    );
}
