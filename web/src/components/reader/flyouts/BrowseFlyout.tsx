import { useEffect, useRef, useState } from 'react';
import { BrowseGlass, BrowseShort, usePref } from '../../../lib/prefs';
import { FlyoutAllLink } from './BookTile';
import PrefButton, { GLASS_TITLE, SHORT_TITLE } from './PrefButton';

/**
 * Mirror an <html> class into a same-origin frame's document: the framed
 * page has its own opaque body, so Glass is set on it directly — on toggle,
 * and again when the frame (re)loads, since a load starts from a clean
 * document. The host proxies /browse to the library backend, so it is
 * same-origin; a cross-origin frame just throws and is left alone.
 */
export function syncFrameGlass(frame: HTMLIFrameElement | null, on: boolean) {
    try {
        frame?.contentDocument?.documentElement.classList.toggle('glass', on);
    } catch {
        /* not loaded yet, or cross-origin */
    }
}

/** sessionStorage: the next reader page opens the Files flyout again. */
export const BROWSE_REOPEN_KEY = 'browse-flyout-reopen';

/**
 * The /browse page in a frame, full width like the shelf, so a book on disk
 * can be found and imported without leaving the one being read. Always
 * mounted: the frame loads on first open (?embed=1 strips the page chrome)
 * and keeps its folder across closings; once a book is ready the framed page
 * navigates this window to its reader. Esc inside the frame never reaches
 * this document — the framed page relays it as a `browse-flyout-close`
 * message.
 */
export default function BrowseFlyout({ open, style, onClose }: { open: boolean; style: React.CSSProperties; onClose: () => void }) {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const [src, setSrc] = useState<string | null>(null);
    const openRef = useRef(open);
    openRef.current = open;
    const glass = usePref(BrowseGlass);

    useEffect(() => {
        if (!open) return;
        if (!src) {
            setSrc('/browse?embed=1');
            return;
        }
        // Reopened: put the cursor back in the page's search box (the page
        // focuses it itself on first load). Desktop only — no keyboard pop-up.
        if (matchMedia('(pointer: fine)').matches) frameRef.current?.contentWindow?.postMessage({ type: 'browse-focus' }, location.origin);
    }, [open, src]);

    useEffect(() => syncFrameGlass(frameRef.current, glass), [glass]);

    // A book picked in the frame navigates this window to its reader, a full
    // page load that drops the flyout; a same-tab flag asks the next reader
    // page to open it again (ReaderPage reads it on mount).
    useEffect(() => {
        const onHide = () => {
            if (!openRef.current) return;
            try {
                sessionStorage.setItem(BROWSE_REOPEN_KEY, '1');
            } catch {
                /* private mode */
            }
        };
        window.addEventListener('pagehide', onHide);
        return () => window.removeEventListener('pagehide', onHide);
    }, []);

    useEffect(() => {
        const onMessage = (e: MessageEvent) => {
            if (e.origin === location.origin && e.data && e.data.type === 'browse-flyout-close' && openRef.current) onClose();
        };
        // Ctrl/Cmd+Shift+O while open: focus the framed page's search box
        // (ReaderPage opens the flyout when it is closed).
        const onKey = (e: KeyboardEvent) => {
            if (!openRef.current || !(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
            if (e.key !== 'o' && e.key !== 'O') return;
            e.preventDefault();
            frameRef.current?.contentWindow?.postMessage({ type: 'browse-focus' }, location.origin);
        };
        window.addEventListener('message', onMessage);
        document.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('message', onMessage);
            document.removeEventListener('keydown', onKey);
        };
    }, [onClose]);

    return (
        <div id="browseFlyout" className={`library-flyout browse-flyout${open ? '' : ' hidden'}`} aria-label="Files" style={style}>
            <div className="library-flyout-head board-flyout-head">
                <span className="board-flyout-title">Files</span>
                <span className="browse-flyout-hint">Search or browse the indexed folders — a click imports the book and opens it here.</span>
                <span className="shelf-view-opts" role="group" aria-label="Files view">
                    <PrefButton id="browseShortBtn" pref={BrowseShort} title={SHORT_TITLE}>
                        60%
                    </PrefButton>
                    <PrefButton id="browseGlassBtn" pref={BrowseGlass} title={GLASS_TITLE}>
                        Glass
                    </PrefButton>
                </span>
                <FlyoutAllLink to="/browse" title="Open the full Files page" />
            </div>
            <iframe id="browseFlyoutFrame" ref={frameRef} className="browse-flyout-frame" title="Browse files" src={src || undefined} onLoad={() => syncFrameGlass(frameRef.current, BrowseGlass.get())} />
        </div>
    );
}
