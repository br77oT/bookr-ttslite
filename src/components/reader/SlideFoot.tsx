/**
 * The foot of the slide: the section's progress bar, the chapter it belongs
 * to, and the button that moves on. The button is always there in slide mode
 * — it is the way forward whether or not the mode is allowed to move on by
 * itself — and the other two parts are optional. Rendered inside the sticky
 * `.reader-foot` band (ReaderFoot.tsx) at the bottom of the reader pane.
 */

import type { SlideshowController } from '../../hooks/useSlideshow';
import { continueHint, sectionProgress } from '../../lib/slides';

export default function SlideFoot({ slideshow }: { slideshow: SlideshowController }) {
    const { view } = slideshow;
    if (!view.enabled) return null;

    const progress = sectionProgress(view.sentenceTotal, view.readAt);
    const hint = continueHint(view.building, view.sentencesLeft, view.holding, view.nextTitle);

    return (
        <>
            <div id="slideFoot" className={`slide-foot${view.holding ? ' waiting' : ''}`}>
                {/* How far through *this section* the reading has got, in
                    sentences. Optional; off by default. */}
                <div
                    id="slideSectionBar"
                    className={`slide-section-bar${view.showProgress ? '' : ' hidden'}`}
                    role="progressbar"
                    aria-label="Progress through this section"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progress.pct}
                    title={progress.title}
                >
                    <span id="slideSectionFill" className="slide-section-fill" style={{ width: `${progress.pct}%` }} />
                </div>
                <div className="slide-foot-row">
                    <span id="slideChapterName" className={`slide-chapter-name${view.showChapter ? '' : ' hidden'}`}>
                        {view.chapterTitle}
                    </span>
                    <div id="slideContinue" className="slide-continue">
                        {/* The [1] keycap sits on the button it fires, which is
                            the only place anyone will look for it. */}
                        <button id="slideContinueBtn" className="slide-continue-btn" type="button" title="Press 1" onClick={() => slideshow.advance()}>
                            <span id="slideContinueLabel">{view.building ? 'Continue' : 'Next section'}</span>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="9 5 16 12 9 19" />
                            </svg>
                            <span className="slide-continue-key" aria-hidden="true">
                                1
                            </span>
                        </button>
                        <span id="slideContinueHint" className="slide-continue-hint">
                            {hint}
                        </span>
                    </div>
                </div>
            </div>
        </>
    );
}
