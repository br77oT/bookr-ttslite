import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import ThemeToggle from '../../common/ThemeToggle';
import { RAIL_ICON } from '../ReaderRail';

export type ExtraPick = 'board' | 'bottomShelf' | 'stats' | 'browse';

/**
 * On phones the stats / shelf / files / paste rail items collapse behind one
 * "extra modes" button; this is its horizontal flyout. Fixed-positioned
 * beside the button because the mobile rail scrolls and would clip an
 * absolute child. The copies carry the same ids with an `Extra` suffix so the
 * stylesheet's dot and active states apply.
 */
export default function ExtraModesFlyout({
    boardHasItems,
    bottomShelfHasItems,
    photoreadActive,
    onPick,
    onPhotoread,
}: {
    boardHasItems: boolean;
    bottomShelfHasItems: boolean;
    photoreadActive: boolean;
    /** Closes this strip and opens that flyout. */
    onPick: (which: ExtraPick) => void;
    onPhotoread: () => void;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<React.CSSProperties>({ visibility: 'hidden' });

    useLayoutEffect(() => {
        const el = ref.current;
        const btn = document.getElementById('railExtraBtn');
        if (!el || !btn) return;
        const r = btn.getBoundingClientRect();
        const left = Math.min(r.right + 8, window.innerWidth - el.offsetWidth - 4);
        // Center the strip on the button so its icons line up with it.
        const centered = r.top + r.height / 2 - el.offsetHeight / 2;
        const top = Math.max(4, Math.min(centered, window.innerHeight - el.offsetHeight - 4));
        setPos({ left, top });
    }, []);

    const pick = (which: ExtraPick) => (e: React.MouseEvent) => {
        e.preventDefault();
        onPick(which);
    };

    return (
        <div id="extraModesFlyout" className="extra-modes-flyout" aria-label="Extra modes" ref={ref} style={pos}>
            <button
                id="railPhotoreadBtnExtra"
                className={`rail-btn rail-photoread${photoreadActive ? ' active' : ''}`}
                title="Photoreading — auto-flip one page every few seconds to skim; doesn't move your reading position (Esc to leave)"
                aria-label="Photoreading mode"
                onClick={(e) => {
                    e.preventDefault();
                    onPhotoread();
                }}
            >
                {RAIL_ICON.photoread}
            </button>
            <button
                id="railBoardBtnExtra"
                className={`rail-btn rail-board${boardHasItems ? ' has-items' : ''}`}
                title="Shelf — pinned books and recent reads, with a note on why you're reading each (Ctrl+O to search)"
                aria-label="Shelf"
                onClick={pick('board')}
            >
                {RAIL_ICON.board}
            </button>
            <button
                id="railBottomShelfBtnExtra"
                className={`rail-btn rail-bottomshelf${bottomShelfHasItems ? ' has-items' : ''}`}
                title="Bottom shelf — one row of the books you're reading now; click a cover to switch. Ctrl+Shift+click a book anywhere to pin it"
                aria-label="Bottom shelf"
                onClick={pick('bottomShelf')}
            >
                {RAIL_ICON.bottomShelf}
            </button>
            <button id="railStatsBtnExtra" className="rail-btn rail-stats" title="Listening stats — time by hour of day" aria-label="Listening stats" onClick={pick('stats')}>
                {RAIL_ICON.stats}
            </button>
            <Link to="/upload" className="rail-btn" title="Upload a document">
                {RAIL_ICON.upload}
            </Link>
            <a
                href="/browse"
                id="railBrowseBtnExtra"
                className="rail-btn"
                title="Browse files on disk"
                onClick={(e) => {
                    // Plain left-click opens the flyout; modified clicks keep the link
                    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
                    e.preventDefault();
                    onPick('browse');
                }}
            >
                {RAIL_ICON.browse}
            </a>
            <a href="/paste" className="rail-btn" title="Paste & read">
                {RAIL_ICON.paste}
            </a>
            <ThemeToggle id="railThemeBtnExtra" className="rail-btn" />
        </div>
    );
}
