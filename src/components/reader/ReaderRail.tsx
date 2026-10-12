import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { store } from '../../lib/storage';
import ThemeToggle from '../common/ThemeToggle';
import type { AuthUser } from '../../lib/types';

/** Which rail flyout is open (one at a time); 'toc' toggles the sidebar instead. */
export type RailPanel = 'toc' | 'books' | 'board' | 'bottomShelf' | 'collections' | 'chapters' | 'toread' | 'library' | 'stats' | 'browse' | 'extra' | 'settings' | null;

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
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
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
            <svg className="ico settings-lock-open" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
                <path d="M8 10.5V7a4 4 0 0 1 7.6-1.7" />
            </svg>
            <svg className="ico settings-lock-shut" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
                <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
            </svg>
        </button>
    );
}

export default function ReaderRail({ open, tocOpen, boardHasItems, bottomShelfHasItems, toreadHasItems, hasCollection, user, onToggle, onAccountClick, slideshow }: Props) {
    const photoread = usePhotoreadActive();
    // Modified clicks on the link-shaped buttons keep the link (new tab etc.)
    const linkToggle = (panel: Exclude<RailPanel, null>) => (e: React.MouseEvent) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onToggle(panel);
    };

    return (
        <nav className="side-rail" aria-label="Pages">
            <Link to="/" className="rail-logo" title="Bkr2 home">
                <svg className="logo-mark" viewBox="0 0 64 64" aria-hidden="true">
                    <g transform="translate(-4 -1)">
                        <path fill="currentColor" d="M25.5 23.2 C19.5 20 13 20.3 9 22.7 L9 40.3 C13 38 19.5 38.3 25.5 41.8 Z" />
                        <path fill="currentColor" d="M27.5 23.2 C33.5 20 40 20.3 44 22.7 L44 40.3 C40 38 33.5 38.3 27.5 41.8 Z" />
                        <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M48.7 26.3 A8 8 0 0 1 48.7 37.7" />
                        <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M51.5 23.5 A12 12 0 0 1 51.5 40.5" />
                    </g>
                </svg>
            </Link>

            <button id="railTocBtn" className={`rail-btn rail-toc${tocOpen ? ' active' : ''}`} title="Table of contents" aria-label="Table of contents" onClick={() => onToggle('toc')}>
                {RAIL_ICON.toc}
            </button>

            <button
                id="railBooksBtn"
                className={`rail-btn rail-books${open === 'books' ? ' active' : ''}`}
                title="Books — files on disk, your recent reads and this week's most-read, side by side (l l)"
                aria-label="Books"
                onClick={() => onToggle('books')}
            >
                {RAIL_ICON.books}
            </button>

            <button
                id="railBoardBtn"
                className={`rail-btn rail-board${open === 'board' ? ' active' : ''}${boardHasItems ? ' has-items' : ''}`}
                title="Shelf — pinned books and recent reads, with a note on why you're reading each (Ctrl+O to search)"
                aria-label="Shelf"
                onClick={() => onToggle('board')}
            >
                {RAIL_ICON.board}
            </button>

            <button
                id="railBottomShelfBtn"
                className={`rail-btn rail-bottomshelf${open === 'bottomShelf' ? ' active' : ''}${bottomShelfHasItems ? ' has-items' : ''}`}
                title="Bottom shelf — one row of the books you're reading now; click a cover to switch. Ctrl+Shift+click a book anywhere to pin it"
                aria-label="Bottom shelf"
                onClick={() => onToggle('bottomShelf')}
            >
                {RAIL_ICON.bottomShelf}
            </button>

            <button
                id="railCollectionsBtn"
                className={`rail-btn rail-collections${open === 'collections' ? ' active' : ''}${hasCollection ? ' has-collection' : ''}`}
                title="Collections — pick a collection and skip between its books; the choice stays in the address so you can come back to it"
                aria-label="Collections"
                aria-expanded={open === 'collections'}
                onClick={() => onToggle('collections')}
            >
                {RAIL_ICON.collections}
            </button>

            <button
                id="railChaptersBtn"
                className={`rail-btn rail-chapters${open === 'chapters' ? ' active' : ''}`}
                title="Chapters — every chapter of your recent books in one searchable list, with how far you are into each"
                aria-label="Chapters"
                onClick={() => onToggle('chapters')}
            >
                {RAIL_ICON.chapters}
            </button>

            <button
                id="railToreadBtn"
                className={`rail-btn rail-toread${open === 'toread' ? ' active' : ''}${toreadHasItems ? ' has-items' : ''}`}
                title="To-read chapters — chapters you've marked to come back to, from any book (right-click a TOC entry to add one)"
                aria-label="To-read chapters"
                onClick={() => onToggle('toread')}
            >
                {RAIL_ICON.toread}
            </button>

            {slideshow && (
                // Left in place when the book cannot do it (a fixed-layout PDF)
                // so the rail doesn't reshuffle between books; the tooltip says why.
                <button
                    id="railSlideshowBtn"
                    className={`rail-btn rail-slideshow${slideshow.enabled ? ' active' : ''}${slideshow.available ? '' : ' rail-unavailable'}`}
                    title={slideshow.title}
                    aria-label="Slide show mode"
                    disabled={!slideshow.available}
                    onClick={slideshow.onToggle}
                >
                    {RAIL_ICON.slideshow}
                </button>
            )}

            <button
                id="railPhotoreadBtn"
                className={`rail-btn rail-photoread${photoread ? ' active' : ''}`}
                title={PHOTOREAD_TITLE}
                aria-label="Photoreading mode"
                aria-pressed={photoread}
                onClick={() => document.dispatchEvent(new CustomEvent(PHOTOREAD_TOGGLE_EVENT))}
            >
                {RAIL_ICON.photoread}
            </button>

            <Link to="/library" id="railLibraryBtn" className={`rail-btn${open === 'library' ? ' active' : ''}`} title="Library" onClick={linkToggle('library')}>
                {RAIL_ICON.library}
            </Link>

            <button id="railStatsBtn" className={`rail-btn rail-stats${open === 'stats' ? ' active' : ''}`} title="Listening stats — time by hour of day" aria-label="Listening stats" onClick={() => onToggle('stats')}>
                {RAIL_ICON.stats}
            </button>

            <Link to="/upload" id="railUploadBtn" className="rail-btn" title="Upload a document">
                {RAIL_ICON.upload}
            </Link>

            {/* /browse and /paste are pages the library backend serves (proxied by the host), not SPA routes */}
            <a
                href="/browse"
                id="railBrowseBtn"
                className={`rail-btn${open === 'browse' ? ' active' : ''}`}
                title="Files — browse and import books from disk without leaving this one (Ctrl+Shift+O; Ctrl+click opens the full page)"
                onClick={linkToggle('browse')}
            >
                {RAIL_ICON.browse}
            </a>
            <a href="/paste" id="railPasteBtn" className="rail-btn" title="Paste & read">
                {RAIL_ICON.paste}
            </a>

            {/* Mobile only (CSS): stats/browse/paste collapse into this button's horizontal flyout */}
            <button id="railExtraBtn" className={`rail-btn rail-extra${open === 'extra' ? ' active' : ''}`} title="Extra modes" aria-label="Extra modes" aria-expanded={open === 'extra'} onClick={() => onToggle('extra')}>
                {RAIL_ICON.extra}
            </button>

            <span className="rail-spacer" />

            <ThemeToggle id="railThemeBtn" className="rail-btn" />

            <button id="railSettingsBtn" className={`rail-btn rail-settings${open === 'settings' ? ' active' : ''}`} title="Settings" aria-label="Settings" onClick={() => onToggle('settings')}>
                {RAIL_ICON.settings}
            </button>
            <SettingsLockButton visible={open === 'settings'} />

            <button
                id="railUserChip"
                className={`rail-user${user?.local ? ' local' : ''}`}
                title={user ? (user.local ? 'Local account (this machine) — click to sign in' : `${user.username} — click to log out`) : 'Signed in'}
                onClick={onAccountClick}
            >
                {user ? user.username[0] : '·'}
            </button>

            <Link to="/help" className="rail-btn rail-help" title="How Bkr2 works">
                ?
            </Link>
        </nav>
    );
}
