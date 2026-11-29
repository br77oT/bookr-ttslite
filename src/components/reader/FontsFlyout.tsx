/**
 * Every reader font at once, in a flyout that sits against the Settings
 * flyout's right edge — opened from the "All fonts" button beside
 * Settings → Font. Picking one applies it straight away, so the book text
 * shows the result. It is a .library-flyout, so a click inside it does not
 * count as a click away from Settings.
 */

import { useEffect, useState, type CSSProperties, type RefObject } from 'react';
import { ReaderFont, usePref } from '../../lib/prefs';
import { FontSample, READER_FONTS, VANITY_FONTS, type FontChoice } from './DisplaySettings';
import PanelClose from './PanelClose';

/** Follows the Settings flyout's box, so this one stays flush with its right edge. */
function useBesideStyle(anchor: RefObject<HTMLElement | null>): CSSProperties {
    const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' });
    useEffect(() => {
        const el = anchor.current;
        if (!el) return;
        const measure = () => {
            const r = el.getBoundingClientRect();
            setStyle({ left: r.right, top: r.top, bottom: window.innerHeight - r.bottom });
        };
        measure();
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        ro?.observe(el);
        window.addEventListener('resize', measure);
        return () => {
            ro?.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, [anchor]);
    return style;
}

export default function FontsFlyout({ anchor, onClose }: { anchor: RefObject<HTMLElement | null>; onClose: () => void }) {
    const font = usePref(ReaderFont);
    const style = useBesideStyle(anchor);
    const option = (o: { value: FontChoice; label: string }) => (
        <li key={o.value}>
            <button type="button" className="font-pick-opt fonts-panel-opt" aria-pressed={o.value === font} onClick={() => ReaderFont.set(o.value)}>
                <span className="font-pick-name">{o.label}</span>
                <FontSample value={o.value} />
            </button>
        </li>
    );
    return (
        <div className="library-flyout fonts-flyout" aria-label="Fonts" style={style}>
            <div className="library-flyout-head">
                <span className="board-flyout-title">Fonts</span>
                <span className="sidebar-count">({READER_FONTS.length + VANITY_FONTS.length})</span>
                <PanelClose onClose={onClose} label="Close the fonts" />
            </div>
            <div className="fonts-panel-list">
                <ol>{READER_FONTS.map(option)}</ol>
                <div className="font-pick-group">Vanity</div>
                <ol style={{ counterReset: `font-row ${READER_FONTS.length}` }}>{VANITY_FONTS.map(option)}</ol>
            </div>
        </div>
    );
}
