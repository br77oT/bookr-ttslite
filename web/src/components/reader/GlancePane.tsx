/**
 * The "Beside" column: markup from reader.html #glanceResize / #glancePane.
 * Mount inside `.content-wrap`, right after the content <main>. The cards are
 * imperative DOM owned by useGlance (clones of live chapter nodes); this
 * component renders the chrome around `#glanceBody`.
 */

import { useEffect, useRef } from 'react';
import type { GlanceController } from '../../hooks/useGlance';
import { store } from '../../lib/storage';
import { GLANCE_RAIL_ICON } from './LearnRail';

const BTN_SVG = {
    width: 15,
    height: 15,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
};

export default function GlancePane({ glance }: { glance: GlanceController }) {
    const paneRef = useRef<HTMLElement>(null);
    const handleRef = useRef<HTMLDivElement>(null);
    const empty = glance.head.count === 0;

    // The width lives on .content-wrap, not on the column: the furniture that
    // floats at the pane's right edge offsets by it too.
    useEffect(() => {
        const wrap = paneRef.current?.parentElement;
        const saved = parseInt(store.get('glance-width') ?? '', 10);
        if (wrap && saved) wrap.style.setProperty('--glance-width', `${saved}px`);
    }, []);

    const onHandleDown = (e: React.PointerEvent<HTMLDivElement>) => {
        const handle = handleRef.current;
        const pane = paneRef.current;
        const wrap = pane?.parentElement;
        if (!handle || !pane || !wrap) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        handle.classList.add('dragging');
        const onMove = (ev: PointerEvent) => {
            // Measured from the column's right edge, which the drag does not
            // move — so the width tracks the pointer exactly.
            const right = pane.getBoundingClientRect().right;
            const width = Math.round(Math.min(Math.max(right - ev.clientX, 220), wrap.clientWidth * 0.7));
            wrap.style.setProperty('--glance-width', `${width}px`);
        };
        const onUp = () => {
            handle.classList.remove('dragging');
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
            store.set('glance-width', parseInt(wrap.style.getPropertyValue('--glance-width'), 10) || pane.offsetWidth);
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
    };

    return (
        <>
            <div
                id="glanceResize"
                ref={handleRef}
                className={`glance-resize${!glance.enabled || glance.floating ? ' hidden' : ''}`}
                title="Drag to resize, double-click to reset"
                onPointerDown={onHandleDown}
                onDoubleClick={() => {
                    paneRef.current?.parentElement?.style.removeProperty('--glance-width');
                    store.remove('glance-width');
                }}
            />
            <aside
                id="glancePane"
                ref={paneRef}
                className={`glance-pane${glance.enabled ? '' : ' hidden'}${glance.floating ? ' glance-float' : ''}${empty ? ' glance-empty-state' : ''}`}
                aria-label="The listings and figures this passage is about"
            >
                <div className="glance-head">
                    <span id="glanceKind" className="glance-kind">
                        {GLANCE_RAIL_ICON} Beside
                    </span>
                    <span id="glanceDist" className="glance-dist">
                        {glance.head.dist}
                    </span>
                    <button
                        id="glanceJumpBtn"
                        className={`glance-head-btn${empty ? ' hidden' : ''}`}
                        type="button"
                        title="Take the page to the newest listing or figure here"
                        aria-label="Go to it in the text"
                        onClick={glance.revealShown}
                    >
                        <svg {...BTN_SVG}>
                            <path d="M14 4h6v6" />
                            <path d="M20 4 10.5 13.5" />
                            <path d="M18 14.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V8a1.5 1.5 0 0 1 1.5-1.5H10" />
                        </svg>
                    </button>
                    <button
                        id="glanceWrapBtn"
                        className={`glance-head-btn${glance.wrap ? ' active' : ''}`}
                        type="button"
                        aria-pressed={glance.wrap}
                        title={
                            glance.wrap
                                ? 'Wrapping long lines — click for the listing’s own line breaks, scrolling sideways'
                                : 'Showing the listing’s own line breaks — click to wrap long lines into the column'
                        }
                        aria-label="Wrap long lines"
                        onClick={() => glance.setWrap(!glance.wrap)}
                    >
                        <svg {...BTN_SVG}>
                            <path d="M4 6h16" />
                            <path d="M4 12h13a3 3 0 0 1 0 6h-3" />
                            <polyline points="16 15 13 18 16 21" />
                            <path d="M4 18h5" />
                        </svg>
                    </button>
                    <button
                        id="glancePinBtn"
                        className={`glance-head-btn${glance.head.pinned ? ' active' : ''}${empty && !glance.head.pinned ? ' hidden' : ''}`}
                        type="button"
                        aria-pressed={glance.head.pinned}
                        title={glance.head.pinned ? 'Unpin — go back to following the reading' : 'Pin this one — hold it alone, past everything the reading goes on to'}
                        aria-label="Pin this one"
                        onClick={glance.togglePin}
                    >
                        <svg {...BTN_SVG}>
                            <path d="M9 3h6l-1 5 3.5 3.5V14H6.5v-2.5L10 8z" />
                            <path d="M12 14v7" />
                        </svg>
                    </button>
                    <button id="glanceCloseBtn" className="glance-head-btn" type="button" title="Close this column" aria-label="Close" onClick={() => glance.setEnabled(false)}>
                        <svg {...BTN_SVG}>
                            <path d="m6 6 12 12" />
                            <path d="m18 6-12 12" />
                        </svg>
                    </button>
                </div>
                <p id="glanceEmpty" className={`glance-empty${empty ? '' : ' hidden'}`}>
                    The last few code listings and figures you read past wait here, newest at the foot, until the reading leaves them behind.
                </p>
                {/* Cards are appended here imperatively by useGlance. */}
                <div id="glanceBody" className={`glance-body${glance.wrap ? ' glance-wrapped' : ''}`} />
                <span className="glance-watermark" aria-hidden="true">
                    beside
                </span>
            </aside>
        </>
    );
}
