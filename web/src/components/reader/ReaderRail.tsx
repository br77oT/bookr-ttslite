import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { store } from '../../lib/storage';
import { withLetterHint } from '../../hooks/useLetterShortcuts';
import ThemeToggle from '../common/ThemeToggle';
import { RailNamesToggle, useRailLabels } from './LearnRail';
import type { AuthUser } from '../../lib/types';

/** Which rail flyout is open (one at a time); 'toc' toggles the sidebar instead. */
export type RailPanel = 'toc' | 'books' | 'board' | 'bottomShelf' | 'collections' | 'chapters' | 'toread' | 'library' | 'stats' | 'readingLog' | 'noteCategories' | 'browse' | 'extra' | 'more' | 'toreadMenu' | 'modes' | 'settings' | null;

interface Props {
    open: RailPanel;
    tocOpen: boolean;
    boardHasItems: boolean;
    bottomShelfHasItems?: boolean;
    toreadHasItems?: boolean;
    /** A collection is chosen (?collection=): the Collections button gets its dot. */
    hasCollection?: boolean;
    user: AuthUser | null;
    onToggle: (panel: Exclude<RailPanel, null>) => void;
    onAccountClick: () => void;
    /** Slide-show mode: a button that holds the mode open (useSlideshow). */
    slideshow?: { enabled: boolean; available: boolean; title: string; onToggle: () => void };
}

const svg = (paths: React.ReactNode) => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {paths}
    </svg>
);

/** The rail's glyphs, in reader.html's order; the mobile extra-modes strip reuses them. */
export const RAIL_ICON = {
    toc: svg(
        <>
            <line x1="9" y1="6" x2="20" y2="6" />
            <line x1="9" y1="12" x2="20" y2="12" />
            <line x1="9" y1="18" x2="20" y2="18" />
            <line x1="4" y1="6" x2="4.01" y2="6" />
            <line x1="4" y1="12" x2="4.01" y2="12" />
            <line x1="4" y1="18" x2="4.01" y2="18" />
        </>,
    ),
    books: svg(
        <>
            <rect x="3" y="4" width="8" height="16" rx="1.5" />
            <rect x="13.5" y="4" width="3.5" height="16" rx="1.2" />
            <rect x="19.5" y="4" width="1.5" height="16" rx="0.75" />
        </>,
    ),
    board: svg(
        <>
            <path d="M3 4h18" />
            <path d="M3 12h18" />
            <path d="M3 20h18" />
            <rect x="5" y="6" width="3" height="6" />
            <rect x="9.5" y="6" width="3" height="6" />
            <path d="m14.5 6.8 2.6-.7 1.4 5.4-2.6.7z" />
            <rect x="5" y="14" width="3" height="6" />
            <rect x="10" y="14" width="4" height="6" />
            <rect x="16" y="14" width="3" height="6" />
        </>,
    ),
    bottomShelf: svg(
        <>
            <path d="M3 20h18" />
            <rect x="4" y="9" width="3.5" height="11" />
            <rect x="9" y="6" width="3.5" height="14" />
            <path d="m14.2 8.3 3.3-.9 3.2 11.8-3.3.9z" />
        </>,
    ),
    collections: svg(<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />),
    chapters: svg(
        <>
            <path d="M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
            <path d="M8 8h3" />
            <path d="M8 12h8" />
            <path d="M8 16h8" />
            <path d="M17 3v6l-2-1.5L13 9V3" />
        </>,
    ),
    toread: svg(
        <>
            <path d="M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
            <path d="M8 9h5" />
            <path d="M8 13h8" />
            <path d="M8 17h6" />
            <path d="M19 2v7l-2.25-1.6L14.5 9V2" />
        </>,
    ),
    slideshow: svg(
        <>
            <rect x="3" y="4" width="18" height="12" rx="2" />
            <path d="M12 16v4" />
            <path d="M8.5 20h7" />
        </>,
    ),
    photoread: svg(
        <>
            <path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z" />
            <polyline points="14 2 14 7 19 7" />
            <polyline points="9 11 12 14 9 17" />
            <polyline points="13 11 16 14 13 17" />
        </>,
    ),
    library: svg(
        <>
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
        </>,
    ),
    stats: svg(
        <>
            <line x1="6" y1="20" x2="6" y2="14" />
            <line x1="12" y1="20" x2="12" y2="4" />
            <line x1="18" y1="20" x2="18" y2="10" />
        </>,
    ),
    readingLog: svg(
        <>
            <rect x="3" y="4" width="18" height="17" rx="2" />
            <line x1="3" y1="9" x2="21" y2="9" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="7.5" y1="9" x2="7.5" y2="21" />
            <line x1="12" y1="9" x2="12" y2="21" />
            <line x1="16.5" y1="9" x2="16.5" y2="21" />
        </>,
    ),
    noteCategories: svg(
        <>
            <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
            <circle cx="7.5" cy="7.5" r="1.5" />
        </>,
    ),
    upload: svg(
        <>
            <path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />
            <path d="M16 7l-4-4-4 4" />
            <path d="M12 3v13" />
        </>,
    ),
    browse: svg(<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />),
    paste: svg(
        <>
            <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
            <rect x="8" y="2" width="8" height="4" rx="1" />
        </>,
    ),
    user: svg(
        <>
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21a8 8 0 0 1 16 0" />
        </>,
    ),
    more: svg(
        <>
            <rect x="4" y="4" width="6.5" height="6.5" rx="1.2" />
            <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" />
            <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" />
            <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" />
        </>,
    ),
    extra: svg(
        <>
            <circle cx="5" cy="12" r="1.4" />
            <circle cx="12" cy="12" r="1.4" />
            <circle cx="19" cy="12" r="1.4" />
        </>,
    ),
    settings: svg(
        <>
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </>,
    ),
};

/** Photoreading is another module's mode; the rail only asks for it and mirrors `body.photoread-mode`. */
export const PHOTOREAD_TOGGLE_EVENT = 'bkr:photoread-toggle';
export function usePhotoreadActive(): boolean {
    const [active, setActive] = useState(() => typeof document !== 'undefined' && document.body.classList.contains('photoread-mode'));
    useEffect(() => {
        const sync = () => setActive(document.body.classList.contains('photoread-mode'));
        const mo = new MutationObserver(sync);
        mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        sync();
        return () => mo.disconnect();
    }, []);
    return active;
}
export const PHOTOREAD_TITLE = "Photoreading — auto-flip one page every few seconds to skim; doesn't move your reading position (Esc to leave)";

/**
 * Appears beside the gear only while Settings is open: pin the panel so a
 * click in the book (or Escape) leaves it there — ReaderPage reads the same
 * `settings-lock` key before closing. Remembered, because someone who wants
 * it pinned generally wants it pinned tomorrow too, but never opened on load.
 */
function SettingsLockButton({ visible }: { visible: boolean }) {
    const [locked, setLocked] = useState(() => store.get('settings-lock') === '1');
    return (
        <button
            id="settingsLockBtn"
            type="button"
            className={`rail-btn rail-settings-lock${locked ? ' locked' : ''}${visible ? '' : ' hidden'}`}
            aria-pressed={locked}
            aria-label="Pin the settings panel open"
            title={locked ? 'Panel is pinned open — click to unpin' : 'Keep this panel open'}
            onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const next = !locked;
                setLocked(next);
                store.set('settings-lock', next ? '1' : '0');
            }}
        >
            <svg className="ico settings-lock-open" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
                <path d="M8 10.5V7a4 4 0 0 1 7.6-1.7" />
            </svg>
            <svg className="ico settings-lock-shut" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
                <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
            </svg>
        </button>
    );
}

/** The rail panels opened from the More menu — More stays lit while one is open. */
const MORE_PANELS: RailPanel[] = ['more', 'readingLog', 'stats', 'noteCategories', 'browse'];

/**
 * The More menu: the rail's own items, laid out sideways in a strip that
 * continues the More button's row out of the rail. It renders inside the
 * rail (position: fixed, since the rail scrolls and would clip it), so the
 * reader's outside-click handler already treats clicks in it as rail clicks.
 */
/** Place a sub-menu strip flush against the rail, level with the button that opened it. */
function useStripPosition(buttonId: string) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<React.CSSProperties>({ visibility: 'hidden' });
    useLayoutEffect(() => {
        const el = ref.current;
        const btn = document.getElementById(buttonId);
        if (!el || !btn) return;
        const r = btn.getBoundingClientRect();
        // Flush against the rail and level with the More button: the strip
        // reads as that row of the rail carried on sideways.
        // Exactly the button's height, so the strip continues its row. The
        // icon-only rail's buttons are too short for names under the icons:
        // there the strip shows icons alone.
        const h = r.height;
        const rail = btn.closest('.side-rail')?.getBoundingClientRect().right ?? r.right;
        el.classList.toggle('icons-only', h < 50);
        setPos({ left: rail, top: r.top, height: h });
    }, [buttonId]);
    return { ref, pos };
}

/** The rail panels opened from the To-read menu — its button stays lit while one is open. */
const TOREAD_PANELS: RailPanel[] = ['toreadMenu', 'bottomShelf', 'chapters', 'toread', 'collections'];

/** The To-read menu: Chapters, To read and Collections, in the same sideways strip as More. */
function ToReadMenu({ onToggle, toreadHasItems, hasCollection, bottomShelfHasItems }: { onToggle: (p: Exclude<RailPanel, null>) => void; toreadHasItems: boolean; hasCollection: boolean; bottomShelfHasItems: boolean }) {
    const { ref, pos } = useStripPosition('railToreadMenuBtn');
    const item = (id: string, label: string, title: string, icon: React.ReactNode, panel: Exclude<RailPanel, null>, dot = false) => (
        <button id={id} type="button" className={`rail-more-tile${dot ? ' has-dot' : ''}`} title={title} onClick={() => onToggle(panel)}>
            {icon}
            <span>{label}</span>
        </button>
    );
    return (
        <div ref={ref} id="railToreadMenu" className="rail-more-menu" role="menu" aria-label="To read" style={pos}>
            {item('railToreadBottomBtn', 'Bottom', "Bottom shelf — one row of the books you're reading now; click a cover to switch. Ctrl+Shift+click a book anywhere to pin it", RAIL_ICON.bottomShelf, 'bottomShelf', bottomShelfHasItems)}
            {item('railToreadChaptersBtn', 'Chapters', 'Chapters — every chapter of your recent books in one searchable list, with how far you are into each', RAIL_ICON.chapters, 'chapters')}
            {item('railToreadListBtn', 'To read', "To-read chapters — chapters you've marked to come back to, from any book (right-click a TOC entry to add one)", RAIL_ICON.toread, 'toread', toreadHasItems)}
            {item('railToreadCollectionsBtn', 'Collections', 'Collections — pick a collection and skip between its books; the choice stays in the address so you can come back to it', RAIL_ICON.collections, 'collections', hasCollection)}
        </div>
    );
}

/** The Modes menu: Slides and Photoread as tiles; each toggles its mode and closes the strip. */
function ModesMenu({ slideshow, photoread, onClose }: { slideshow: Props['slideshow']; photoread: boolean; onClose: () => void }) {
    const { ref, pos } = useStripPosition('railModesBtn');
    return (
        <div ref={ref} id="railModesMenu" className="rail-more-menu" role="menu" aria-label="Modes" style={pos}>
            {slideshow && (
                // Left in place when the book cannot do it (a fixed-layout PDF); the tooltip says why.
                <button
                    id="railModesSlidesBtn"
                    type="button"
                    className={`rail-more-tile${slideshow.enabled ? ' on' : ''}`}
                    title={slideshow.title}
                    aria-pressed={slideshow.enabled}
                    disabled={!slideshow.available}
                    onClick={() => {
                        slideshow.onToggle();
                        onClose();
                    }}
                >
                    {RAIL_ICON.slideshow}
                    <span>Slides</span>
                </button>
            )}
            <button
                id="railModesPhotoreadBtn"
                type="button"
                className={`rail-more-tile${photoread ? ' on' : ''}`}
                title={PHOTOREAD_TITLE}
                aria-pressed={photoread}
                onClick={() => {
                    document.dispatchEvent(new CustomEvent(PHOTOREAD_TOGGLE_EVENT));
                    onClose();
                }}
            >
                {RAIL_ICON.photoread}
                <span>Photoread</span>
            </button>
        </div>
    );
}

function MoreMenu({ onToggle }: { onToggle: (p: Exclude<RailPanel, null>) => void }) {
    const { ref, pos } = useStripPosition('railMoreBtn');
    const item = (id: string, label: string, title: string, icon: React.ReactNode, panel: Exclude<RailPanel, null>) => (
        <button id={id} type="button" className="rail-more-tile" title={title} onClick={() => onToggle(panel)}>
            {icon}
            <span>{label}</span>
        </button>
    );
    return (
        <div ref={ref} id="railMoreMenu" className="rail-more-menu" role="menu" aria-label="More" style={pos}>
            {item('railMoreLogBtn', 'Log', "Reading log — the last four days side by side, each day's books most-read first; pin or hide a book per day", RAIL_ICON.readingLog, 'readingLog')}
            {item('railMoreStatsBtn', 'Stats', 'Listening stats — time by hour of day', RAIL_ICON.stats, 'stats')}
            {item('railMoreCategoriesBtn', 'Categories', "Note categories — name and colour them, and see this book's notes sorted into them", RAIL_ICON.noteCategories, 'noteCategories')}
            {/* /browse is a page the library backend serves; a plain click opens it as a flyout, Ctrl+click the full page */}
            <a
                href="/browse"
                id="railMoreFilesBtn"
                className="rail-more-tile"
                title={withLetterHint('Files — browse and import books from disk without leaving this one (Ctrl+Shift+O); Ctrl+click opens the full page', 'browse')}
                onClick={(e) => {
                    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
                    e.preventDefault();
                    onToggle('browse');
                }}
            >
                {RAIL_ICON.browse}
                <span>Files</span>
            </a>
            <Link to="/upload" id="railMoreUploadBtn" className="rail-more-tile" title="Upload a document">
                {RAIL_ICON.upload}
                <span>Upload</span>
            </Link>
            {/* /paste is a backend page, not an SPA route */}
            <a href="/paste" id="railMorePasteBtn" className="rail-more-tile" title="Paste & read">
                {RAIL_ICON.paste}
                <span>Paste</span>
            </a>
        </div>
    );
}

export default function ReaderRail({ open, tocOpen, boardHasItems, bottomShelfHasItems, toreadHasItems, hasCollection, user, onToggle, onAccountClick, slideshow }: Props) {
    const photoread = usePhotoreadActive();
    // Modified clicks on the link-shaped buttons keep the link (new tab etc.)
    const [labels, toggleLabels] = useRailLabels('side-rail-labels');
    const linkToggle = (panel: Exclude<RailPanel, null>) => (e: React.MouseEvent) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onToggle(panel);
    };

    return (
        <nav className={`side-rail${labels ? ' with-labels' : ''}`} aria-label="Pages">
            <Link to="/" className="rail-logo" title="Bkr2 home">
                <svg className="logo-mark" viewBox="0 0 64 64" aria-hidden="true">
                    <g transform="translate(-4 -1)">
                        <path fill="currentColor" d="M25.5 17.5 C19.5 14.3 13 14.6 9 17 L9 46 C13 43.7 19.5 44 25.5 47.5 Z" />
                        <path fill="currentColor" d="M27.5 17.5 C33.5 14.3 40 14.6 44 17 L44 46 C40 43.7 33.5 44 27.5 47.5 Z" />
                        <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M48.7 26.3 A8 8 0 0 1 48.7 37.7" />
                        <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M51.5 23.5 A12 12 0 0 1 51.5 40.5" />
                    </g>
                </svg>
            </Link>

            <button id="railTocBtn" className={`rail-btn rail-toc${tocOpen ? ' active' : ''}`} title={withLetterHint('Table of contents', 'toc')} aria-label="Table of contents" onClick={() => onToggle('toc')}>
                {RAIL_ICON.toc}
            </button>

            <button
                id="railBooksBtn"
                className={`rail-btn rail-books${open === 'books' ? ' active' : ''}`}
                title={withLetterHint("Books — files on disk, your recent reads and this week's most-read, side by side", 'books')}
                aria-label="Books"
                onClick={() => onToggle('books')}
            >
                {RAIL_ICON.books}
            </button>

            <Link to="/library" id="railLibraryBtn" className={`rail-btn${open === 'library' ? ' active' : ''}`} title="Library" onClick={linkToggle('library')}>
                {RAIL_ICON.library}
            </Link>

            <button
                id="railBoardBtn"
                className={`rail-btn rail-board${open === 'board' ? ' active' : ''}${boardHasItems ? ' has-items' : ''}`}
                title={withLetterHint("Shelf — pinned books and recent reads, with a note on why you're reading each; Ctrl+O to search", 'shelf')}
                aria-label="Shelf"
                onClick={() => onToggle('board')}
            >
                {RAIL_ICON.board}
            </button>

            {/* Bottom shelf, Chapters, To read and Collections live behind one button (ToReadMenu above). */}
            <button
                id="railToreadMenuBtn"
                className={`rail-btn rail-more rail-toread${open && TOREAD_PANELS.includes(open) ? ' active' : ''}${toreadHasItems || hasCollection || bottomShelfHasItems ? ' has-items' : ''}`}
                title="To read — bottom shelf, chapters across your books, your to-read list, collections"
                aria-label="To read"
                aria-expanded={open === 'toreadMenu'}
                onClick={() => onToggle('toreadMenu')}
            >
                {RAIL_ICON.toread}
            </button>
            {open === 'toreadMenu' && <ToReadMenu onToggle={onToggle} toreadHasItems={!!toreadHasItems} hasCollection={!!hasCollection} bottomShelfHasItems={!!bottomShelfHasItems} />}

            {/* Slides and Photoread: reading modes, behind one button (ModesMenu above).
                The button wears the mode colour while either is on. */}
            <button
                id="railModesBtn"
                className={`rail-btn rail-more rail-modes${open === 'modes' ? ' active' : ''}${slideshow?.enabled || photoread ? ' mode-on' : ''}`}
                title="Modes — slide show, photoreading"
                aria-label="Modes"
                aria-expanded={open === 'modes'}
                onClick={() => onToggle('modes')}
            >
                {RAIL_ICON.slideshow}
            </button>
            {open === 'modes' && <ModesMenu slideshow={slideshow} photoread={photoread} onClose={() => onToggle('modes')} />}


            {/* Log, Stats, Categories, Files, Upload and Paste live behind one button, in a
                small menu beside the rail (MoreMenu below). */}
            <button
                id="railMoreBtn"
                className={`rail-btn rail-more${open && MORE_PANELS.includes(open) ? ' active' : ''}`}
                title="More — reading log, listening stats, note categories, files, upload, paste"
                aria-label="More"
                aria-expanded={open === 'more'}
                onClick={() => onToggle('more')}
            >
                {RAIL_ICON.more}
            </button>
            {open === 'more' && <MoreMenu onToggle={onToggle} />}

            {/* /browse and /paste are pages the library backend serves (proxied by the host), not SPA routes */}

            {/* Mobile only (CSS): stats/browse/paste collapse into this button's horizontal flyout */}
            <button id="railExtraBtn" className={`rail-btn rail-extra${open === 'extra' ? ' active' : ''}`} title="Extra modes" aria-label="Extra modes" aria-expanded={open === 'extra'} onClick={() => onToggle('extra')}>
                {RAIL_ICON.extra}
            </button>

            <span className="rail-spacer" />

            <RailNamesToggle id="sideRailLabelsBtn" on={labels} onToggle={toggleLabels} />

            <ThemeToggle id="railThemeBtn" className="rail-btn" />

            <button id="railSettingsBtn" className={`rail-btn rail-settings${open === 'settings' ? ' active' : ''}`} title={withLetterHint('Settings', 'settings')} aria-label="Settings" onClick={() => onToggle('settings')}>
                {RAIL_ICON.settings}
            </button>
            <SettingsLockButton visible={open === 'settings'} />

            <button
                id="railUserChip"
                className={`rail-btn rail-account${user?.local ? ' local' : ''}`}
                title={user ? (user.local ? 'Local account (this machine) — click to sign in' : `${user.username} — click to log out`) : 'Signed in'}
                aria-label="Account"
                data-label={user ? (user.local ? 'Local' : user.username) : 'Account'}
                onClick={onAccountClick}
            >
                {RAIL_ICON.user}
            </button>

            <Link to="/help" className="rail-btn rail-help" title="How Bkr2 works">
                ?
            </Link>
        </nav>
    );
}
