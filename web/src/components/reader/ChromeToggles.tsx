/**
 * The buttons that drive the chrome flags (hooks/useChromeToggles.ts), with
 * the ids and classes of reader.html so the copied stylesheet applies:
 *
 *   #railToggleBtn        header, beside the title — the left rail
 *   #chromeToggleBtn      translucent top-left corner — rail + header
 *   #bottomRaiseBtn       translucent bottom-left corner — lift the app 100px
 *   #progressBarsToggle   transport bar — the chapter/book bars
 *   #transportInfoToggle  transport bar — the chapter title / time column
 *   #miniPlayBtn          transport bar — play from the top of the viewer
 */

import type { ReaderController } from '../../hooks/useReader';
import { BottomRaised, ChromeHidden, ProgressHidden, RailHidden, TransportInfoHidden, useChromeFlag } from '../../hooks/useChromeToggles';
import type { SentenceElement } from '../../lib/decorations';

export function RailToggleButton() {
    const [hidden, setHidden] = useChromeFlag(RailHidden);
    return (
        <button
            id="railToggleBtn"
            className={`toc-toggle rail-toggle-btn${hidden ? ' active' : ''}`}
            type="button"
            title="Show / hide the left rail"
            aria-label="Show or hide the left rail"
            onClick={() => setHidden(!hidden)}
        >
            {/* A plain chevron: points at the rail to tuck it away, away from it to bring it back */}
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points={hidden ? '9 6 15 12 9 18' : '15 6 9 12 15 18'} />
            </svg>
        </button>
    );
}

/**
 * Translucent corner buttons. Top-left: hide/show the rail and header
 * together. Bottom-left: lift the whole app 100px so a browser's own bottom
 * chrome (address bar, gesture strip) stops covering the transport.
 */
export function CornerButtons() {
    const [chromeHidden, setChromeHidden] = useChromeFlag(ChromeHidden);
    const [raised, setRaised] = useChromeFlag(BottomRaised);
    return (
        <>
            <button
                type="button"
                id="chromeToggleBtn"
                className={`corner-btn corner-btn-top${chromeHidden ? ' active' : ''}`}
                title="Show / hide the left rail and header"
                aria-label="Show or hide the left rail and header"
                onClick={() => setChromeHidden(!chromeHidden)}
            >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <line x1="3" y1="9" x2="21" y2="9" />
                    <line x1="9" y1="9" x2="9" y2="21" />
                </svg>
            </button>
            <button
                type="button"
                id="bottomRaiseBtn"
                className={`corner-btn corner-btn-bottom${raised ? ' active' : ''}`}
                title="Raise the bottom of the app by 100px (clears the browser's bottom bar)"
                aria-label="Raise the bottom of the app"
                onClick={() => setRaised(!raised)}
            >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="6 15 12 9 18 15" />
                    <line x1="4" y1="20" x2="20" y2="20" />
                </svg>
            </button>
        </>
    );
}

/** Same preference as Settings ▸ Appearance ▸ Show progress bars, one click from the transport bar. */
export function ProgressBarsToggle() {
    const [hidden, setHidden] = useChromeFlag(ProgressHidden);
    return (
        <button
            id="progressBarsToggle"
            className={`options-rows-toggle progress-bars-toggle${hidden ? ' collapsed' : ''}`}
            title="Show / hide the chapter and book progress bars"
            aria-label="Show or hide the progress bars"
            onClick={() => setHidden(!hidden)}
        >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="4" y1="8" x2="20" y2="8" />
                <line x1="4" y1="16" x2="14" y2="16" />
            </svg>
        </button>
    );
}

/** Third transport chevron: hides the chapter title + time-remaining column. */
export function TransportInfoToggle() {
    const [hidden, setHidden] = useChromeFlag(TransportInfoHidden);
    return (
        <button
            id="transportInfoToggle"
            className={`options-rows-toggle transport-info-toggle${hidden ? ' collapsed' : ''}`}
            title="Show / hide the chapter title and time remaining"
            aria-label="Show or hide the chapter title and time remaining"
            onClick={() => setHidden(!hidden)}
        >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 6h16" />
                <path d="M4 12h12" />
                <path d="M4 18h8" />
                <circle cx="18" cy="17" r="3" />
                <path d="M18 15.5v1.5l1 1" />
            </svg>
        </button>
    );
}

/**
 * The first sentence still on screen: what the secondary play button reads
 * from. Walks the sentences in document order and takes the first whose
 * bottom edge is below the top of the reading pane — a sentence half-scrolled
 * off the top is the one you are looking at, so it counts. Zero-height
 * elements are skipped (in slide mode every section but the showing one is
 * display:none), as is anything the player has no sentence for.
 */
export function topVisibleSentence(area: HTMLElement, els: SentenceElement[], playerIndexOf: (el: SentenceElement) => number): SentenceElement | null {
    const line = area.getBoundingClientRect().top + 4;
    for (const el of els) {
        if (!el.isConnected) continue;
        const rect = el.getBoundingClientRect();
        if (rect.height === 0) continue;
        if (rect.bottom > line && playerIndexOf(el) >= 0) return el;
    }
    return null;
}

/**
 * Secondary play button, beside the bookmark (Settings ▸ Appearance ▸ Second
 * play button; body.mini-play-off hides it). Unlike the transport button it
 * ignores the saved play position and starts at the top of the viewer — the
 * "read from here" move you want after scrolling to find a passage. It does
 * that whether or not the voice is already reading, so it never changes its
 * icon; pausing stays the main button's job.
 */
export function MiniPlayButton({ reader }: { reader: ReaderController }) {
    return (
        <button
            id="miniPlayBtn"
            className="transport-btn mini-play-btn"
            type="button"
            title="Play from top of viewer"
            aria-label="Play from top of viewer"
            onClick={() => {
                const area = reader.contentAreaRef.current;
                const el = area ? topVisibleSentence(area, reader.sentenceElementsRef.current, reader.resolvePlayerIndex) : null;
                if (el) reader.movePlayPositionTo(el, { play: true });
                else void reader.playerRef.current?.play();
            }}
        >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeLinejoin="round">
                {/* Bar + triangle span x 1.9–20.75, centred at 11.3: shift right to sit in the
                    middle of the round button (plus a hair for the triangle's optical weight) */}
                <g transform="translate(1 0)">
                    <polygon points="7 4 20 12 7 20 7 4" />
                    <line x1="3.2" y1="3.4" x2="3.2" y2="20.6" strokeLinecap="round" />
                </g>
            </svg>
        </button>
    );
}
