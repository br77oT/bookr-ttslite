import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ReaderController } from '../../hooks/useReader';
import { ZOOM_STEP } from '../../hooks/usePdfView';
import { API } from '../../lib/api';
import { isLocalhost, lib } from '../../lib/config';
import type { AuthUser } from '../../lib/types';
import { bookPublicationYear } from '../../lib/bookYear';
import CodeDebugStats from './CodeDebugStats';
import RemoteStatusButton from './RemoteStatusButton';
import BookCover from './BookCover';
import { RailToggleButton } from './ChromeToggles';

export type SidePanel =
    | 'search'
    | 'bookmarks'
    | 'remember'
    | 'notes'
    | 'minorNotes'
    | 'trash'
    | 'sectionNotes'
    | 'nouns'
    | 'images'
    | 'quotes'
    | 'code'
    | 'noRead'
    | 'terms'
    | 'picture'
    | 'webSearch'
    | 'structure'
    | 'analysis'
    | 'summary'
    | 'reports'
    | 'ask'
    | 'photoread'
    | 'bookInfo'
    | 'secondView'
    | null;
export type DiscoverPanel = 'author' | 'similar' | 'reviews' | 'characters' | null;

/** How the Skim row treats the text between headings: left alone, hidden, or faded to 20%. */
export type TitlesMode = 'off' | 'hide' | 'fade';

interface Props {
    reader: ReaderController;
    user: AuthUser | null;
    onAccountClick: () => void;

    toolsOpen: boolean;
    setToolsOpen: (v: boolean) => void;
    debugRowOpen: boolean;
    setDebugRowOpen: (v: boolean) => void;

    tocOpen: boolean;
    toggleToc: () => void;

    panel: SidePanel;
    setPanel: (p: SidePanel) => void;
    discover: DiscoverPanel;
    setDiscover: (p: DiscoverPanel) => void;

    zoom: number;
    setZoom: (z: number) => void;
    opacity: number;
    setOpacity: (o: number) => void;

    readingMode: boolean;
    setReadingMode: (v: boolean) => void;
    /** Skim by titles: the text between headings hidden or faded (click a heading to read from there). */
    titlesOnly: TitlesMode;
    setTitlesOnly: (v: TitlesMode) => void;
    mobileMode: boolean;
    setMobileMode: (v: boolean) => void;

    onOpenShortcuts: () => void;
    onOpenGenerateAudio: () => void;
    onOpenCompanion: () => void;
    onOpenBookInfo: () => void;
    /** Share this book — zip, GitHub Pages or your own server (ShareModal). */
    onOpenShare: () => void;
    /** Tools ▸ Re-import: re-run the sentence processor, then reload at the same place. Localhost only. */
    onReimport?: () => void;
    /** The companion button gets a dot when a script exists for this book. */
    companionHasScript?: boolean;
    /** Header ↗: look the book up in the reader's own web-search panel. Without it, a DuckDuckGo tab. */
    onBookSearch?: () => void;
    onPreviewDeck: () => void;
    speakingAvatarMode: 'off' | 'float' | 'stack';
    cycleSpeakingAvatar: () => void;

    /** Learn flyout (code samples + definitions, right edge). */
    learnOpen?: boolean;
    onToggleLearn?: () => void;
}

const ICONS = {
    search: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
        </svg>
    ),
    bookmark: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
        </svg>
    ),
    note: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
        </svg>
    ),
    remember: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3a6 6 0 0 0-4 10.5V17h8v-3.5A6 6 0 0 0 12 3z" />
            <line x1="10" y1="21" x2="14" y2="21" />
        </svg>
    ),
    trash: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 7h16" />
            <path d="M10 11v6" />
            <path d="M14 11v6" />
            <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
            <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
        </svg>
    ),
    keyboard: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2" y="6" width="20" height="12" rx="2" />
            <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" />
        </svg>
    ),
    people: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
            <circle cx="12" cy="7" r="4" />
        </svg>
    ),
    image: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path d="m21 15-5-5L5 21" />
        </svg>
    ),
    sectionNote: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
        </svg>
    ),
    audio: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 18V5l12-2v13" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="18" cy="16" r="3" />
        </svg>
    ),
    author: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 19l7-7 3 3-7 7-3 0z" />
            <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
            <path d="M2 2l7.586 7.586" />
            <circle cx="11" cy="11" r="2" />
        </svg>
    ),
    similar: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
        </svg>
    ),
    star: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
        </svg>
    ),
    quote: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            <path d="M9 9h.01M13 9h.01" />
        </svg>
    ),
    characters: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
    ),
    speaking: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="9" cy="7" r="4" />
            <path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2" />
            <path d="M16.5 5.5a5 5 0 0 1 0 7" />
            <path d="M19.5 3.5a9 9 0 0 1 0 11" />
        </svg>
    ),
    citations: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10 11H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2z" />
            <path d="M20 11h-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2z" />
            <path d="M8 11v2a4 4 0 0 1-2 3.5" />
            <path d="M18 11v2a4 4 0 0 1-2 3.5" />
        </svg>
    ),
    speakers: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
    ),
    bug: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="13" r="5" />
            <path d="M12 8V6M9 5a3 3 0 0 1 6 0M7 11 4 9M17 11l3-2M7 15H4M17 15h3M8 18l-2 2M16 18l2 2" />
        </svg>
    ),
    quoteAvatars: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            <circle cx="12" cy="8" r="2.2" />
            <path d="M8 14.5c0-2 1.8-3 4-3s4 1 4 3" />
        </svg>
    ),
    vcenter: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="3" y1="12" x2="21" y2="12" strokeDasharray="2 2" />
            <rect x="8" y="6" width="8" height="12" rx="1" />
        </svg>
    ),
};

const SPEAKING_TITLES = {
    off: 'Who’s speaking: off — click for the floating avatar',
    float: 'Who’s speaking: floating avatar — click for the recent-speakers card deck',
    stack: 'Who’s speaking: card deck (last 4 speakers, newest on the right) — click to turn off',
};

export default function ReaderHeader(props: Props) {
    const { reader, panel, setPanel, discover, setDiscover, display, setDisplay } = { ...props, display: props.reader.display, setDisplay: props.reader.setDisplay };
    const [pageInputOpen, setPageInputOpen] = useState(false);
    const [pageValue, setPageValue] = useState('');
    const book = reader.book;
    const { pdfView } = reader;

    const togglePanel = (p: Exclude<SidePanel, null>) => setPanel(panel === p ? null : p);
    const bookYear = bookPublicationYear(book);
    const bookQuery = book ? [book.title, book.author].filter(Boolean).join(' ').trim() : '';
    // Zoom buttons sit in the Display row on desktop; on a phone they move up
    // into the Read row so they are one tap away under the header chevron
    // (placeZoomControls in the original).
    const zoomButtons = (
        <>
            <button id="zoomOutBtn" className="toc-toggle" title="Zoom out (or Ctrl+scroll)" onClick={() => props.setZoom(props.zoom - ZOOM_STEP)}>
                −
            </button>
            <button id="zoomLevelBtn" className="toc-toggle" title="Click to reset zoom to 100%" onClick={() => props.setZoom(1)}>
                <svg className="zoom-mag" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
                        {Math.round(props.zoom * 100)}%
            </button>
            <button id="zoomInBtn" className="toc-toggle" title="Zoom in (or Ctrl+scroll)" onClick={() => props.setZoom(props.zoom + ZOOM_STEP)}>
                +
            </button>
            {/* "Fit width" (sticky, in the PDF row) replaces the one-shot Fit for page books */}
            <button id="zoomFitBtn" className="toc-toggle" title="Fit content to the viewer width" hidden={pdfView.fixed} onClick={reader.zoomToFit}>
                Fit
            </button>
        </>
    );

    return (
        <header className="reader-header">
            <div className="header-row">
                <RailToggleButton />
                <BookCover id="headerCover" className="header-cover" book={book} />
                <div className="header-title-group">
                    <h1 className="book-title" style={{ cursor: 'pointer' }} onClick={props.onOpenBookInfo}>
                        {book?.title ?? 'Loading...'}
                    </h1>
                    <span className={`book-author-header${book?.author ? '' : ' hidden'}`}>{book?.author}</span>
                    <span id="bookYear" className={`book-year-header${bookYear ? '' : ' hidden'}`} title="Publication year">
                        {bookYear}
                    </span>
                    <button
                        id="bookSearchBtn"
                        className={`book-search-btn${bookQuery ? '' : ' hidden'}`}
                        type="button"
                        title={book ? `Look up "${book.title}" on DuckDuckGo` : 'Look this book up on DuckDuckGo'}
                        aria-label="Search the web for this book"
                        onClick={() => {
                            if (!bookQuery) return;
                            if (props.onBookSearch) props.onBookSearch();
                            else window.open(`https://duckduckgo.com/?q=${encodeURIComponent(bookQuery)}`, '_blank', 'noopener');
                        }}
                    >
                        <svg className="ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M14 4h6v6" />
                            <path d="M20 4 10.5 13.5" />
                            <path d="M18 14.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V8a1.5 1.5 0 0 1 1.5-1.5H10" />
                        </svg>
                    </button>
                </div>

                <button className="toc-toggle" title="Back to previous position" disabled={!props.reader.navState.back} onClick={reader.navigateBack}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="9 14 4 9 9 4" />
                        <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                    </svg>
                </button>
                <button className="toc-toggle" title="Forward" disabled={!props.reader.navState.forward} onClick={reader.navigateForward}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="15 14 20 9 15 4" />
                        <path d="M4 20v-7a4 4 0 0 1 4-4h12" />
                    </svg>
                </button>

                <span className="header-spacer" />

                {/* Header copies of the zoom controls: shown by styles.css only
                    when the window is wide enough (the Display row under the
                    chevron always has them). On a page book "Fit" becomes the
                    sticky Fit width ("Fit W") with Fit height and vertical
                    centring beside it; all three only light while on. */}
                {/* The account chip sits just before the zoom control */}
                {props.user && (
                    <button
                        id="headerUsername"
                        className={`header-username${props.user.local ? ' local' : ''}`}
                        title={props.user.local ? 'Local account (this machine) — click to sign in' : `${props.user.username} — click to log out`}
                        onClick={props.onAccountClick}
                    >
                        {props.user.username}
                    </button>
                )}
                <span className="header-zoom" id="headerZoomGroup">
                    <button id="hdrZoomOutBtn" className="toc-toggle" title="Zoom out (or Ctrl+scroll)" onClick={() => props.setZoom(props.zoom - ZOOM_STEP)}>
                        −
                    </button>
                    <button id="hdrZoomLevelBtn" className="toc-toggle" title="Click to reset zoom to 100%" onClick={() => props.setZoom(1)}>
                        <svg className="zoom-mag" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
                        {Math.round(props.zoom * 100)}%
                    </button>
                    <button id="hdrZoomInBtn" className="toc-toggle" title="Zoom in (or Ctrl+scroll)" onClick={() => props.setZoom(props.zoom + ZOOM_STEP)}>
                        +
                    </button>
                    <button
                        id="hdrZoomFitBtn"
                        className={`toc-toggle${pdfView.fixed && pdfView.state.fit ? ' active' : ''}`}
                        title={
                            pdfView.fixed
                                ? 'Fit width — scale the page so it always fills the viewer; zooming by hand switches this off'
                                : 'Fit content to the viewer width'
                        }
                        onClick={reader.headerFit}
                    >
                        <svg className="hdr-btn-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M3 12h18" />
                            <path d="m7 8-4 4 4 4" />
                            <path d="m17 8 4 4-4 4" />
                        </svg>
                        {pdfView.fixed ? 'Fit W' : 'Fit'}
                    </button>
                    <button
                        id="hdrFitHeightBtn"
                        className={`toc-toggle${pdfView.state.fitH ? ' active' : ''}`}
                        title="Fit height — scale so a whole page is on screen at once"
                        hidden={!pdfView.fixed}
                        onClick={() => pdfView.toggleFit('fitH')}
                    >
                        <svg className="hdr-btn-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M12 3v18" />
                            <path d="m8 7 4-4 4 4" />
                            <path d="m8 17 4 4 4-4" />
                        </svg>
                        Fit H
                    </button>
                    <button
                        id="hdrVCenterBtn"
                        className={`toc-toggle${pdfView.state.vcenter ? ' active' : ''}`}
                        title="Centre the page vertically in the pane (off: the page sits at the top)"
                        aria-label="Centre the page vertically"
                        hidden={!pdfView.fixed}
                        onClick={() => pdfView.setState('vcenter', !pdfView.state.vcenter)}
                    >
                        {ICONS.vcenter}
                    </button>
                </span>

                {/* Phone-remote relay light (localhost only; hidden until the relay is known to be installed) */}
                <RemoteStatusButton />
                <button id="tocToggle" className={`toc-toggle${props.tocOpen ? ' active' : ''}`} onClick={props.toggleToc}>
                    {/* the rail's table-of-contents icon */}
                    <svg className="hdr-btn-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <line x1="9" y1="6" x2="20" y2="6" />
                        <line x1="9" y1="12" x2="20" y2="12" />
                        <line x1="9" y1="18" x2="20" y2="18" />
                        <line x1="4" y1="6" x2="4.01" y2="6" />
                        <line x1="4" y1="12" x2="4.01" y2="12" />
                        <line x1="4" y1="18" x2="4.01" y2="18" />
                    </svg>
                    TOC
                </button>
                <button className="toc-toggle" title="Jump to page" onClick={() => setPageInputOpen((v) => !v)}>
                    {/* running figure: "jump to" */}
                    <svg className="hdr-btn-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="14" cy="4" r="1.8" />
                        <path d="m9 21 3-6 2.5 2V22" />
                        <path d="M6 12.5 9 9l4 1 2.5 3.5H19" />
                        <path d="m13 10-1.5 5" />
                    </svg>
                    Page
                </button>
                <input
                    className={`jump-page-input${pageInputOpen ? '' : ' hidden'}`}
                    type="number"
                    min={1}
                    placeholder="Page #"
                    title="Enter a page number and press Enter"
                    value={pageValue}
                    autoFocus={pageInputOpen}
                    onChange={(e) => setPageValue(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            const n = parseInt(pageValue, 10);
                            if (Number.isFinite(n)) {
                                void reader.goToPage(n);
                                setPageInputOpen(false);
                            }
                        } else if (e.key === 'Escape') setPageInputOpen(false);
                    }}
                />
                <button
                    className={`toc-toggle${props.mobileMode ? ' active' : ''}`}
                    title="Mobile mode — compact layout for phones"
                    onClick={() => props.setMobileMode(!props.mobileMode)}
                >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="5" y="2" width="14" height="20" rx="2" />
                        <path d="M12 18h.01" />
                    </svg>
                </button>
                <button
                    className="toc-toggle"
                    title="Reading mode — hide everything but the text (Esc to leave)"
                    onClick={() => props.setReadingMode(true)}
                >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                        <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                        <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                        <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
                    </svg>
                </button>
                <button
                    className={`toc-toggle header-tools-btn${props.toolsOpen ? ' active' : ''}`}
                    title="Show / hide tools"
                    onClick={() => props.setToolsOpen(!props.toolsOpen)}
                >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="6 9 12 15 18 9" />
                    </svg>
                </button>
                {/* Far right, centred over the right rail: sign in (local / no account) or out — the same action as the rail's account button */}
                <button
                    id="headerLoginBtn"
                    className={`header-login${props.user && !props.user.local ? ' signed-in' : ''}`}
                    title={props.user && !props.user.local ? `Signed in as ${props.user.username} — click to log out` : 'Log in to your account'}
                    aria-label={props.user && !props.user.local ? 'Log out' : 'Log in'}
                    onClick={props.onAccountClick}
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="8" r="4" />
                        <path d="M4 21a8 8 0 0 1 16 0" />
                    </svg>
                </button>
            </div>

            <div className={`header-tools-overlay${props.toolsOpen ? '' : ' hidden'}`}>
                <div className="tools-title">Reader tools</div>
                <div className="tools-row">
                    <span className="tools-row-label">Read</span>
                    <button className={`toc-toggle${panel === 'search' ? ' active' : ''}`} title="Search book" onClick={() => togglePanel('search')}>
                        {ICONS.search} Search
                    </button>
                    <button className={`toc-toggle${panel === 'bookmarks' ? ' active' : ''}`} title="Bookmarks" onClick={() => togglePanel('bookmarks')}>
                        {ICONS.bookmark} Bookmarks
                    </button>
                    <button className={`toc-toggle${panel === 'remember' ? ' active' : ''}`} title="Things to Remember" onClick={() => togglePanel('remember')}>
                        {ICONS.remember} Remember
                    </button>
                    <button className={`toc-toggle${panel === 'notes' ? ' active' : ''}`} title="Notes" onClick={() => togglePanel('notes')}>
                        {ICONS.note} Notes
                    </button>
                </div>
                {/* continued — split so no row runs too long */}
                <div className="tools-row">
                    <span className="tools-row-label" aria-hidden="true" />
                    <button
                        className={`toc-toggle${panel === 'trash' ? ' active' : ''}`}
                        title="Deleted — restore something you removed, or delete it for good"
                        onClick={() => togglePanel('trash')}
                    >
                        {ICONS.trash} Deleted
                    </button>
                    <button className="toc-toggle" title="Keyboard shortcuts (?)" onClick={props.onOpenShortcuts}>
                        {ICONS.keyboard} Shortcuts
                    </button>
                    {props.mobileMode && zoomButtons}
                </div>

                <div className="tools-row">
                    <span className="tools-row-label">Tools</span>
                    <button className={`toc-toggle${panel === 'nouns' ? ' active' : ''}`} title="Proper nouns (people, places)" onClick={() => togglePanel('nouns')}>
                        {ICONS.people}
                    </button>
                    <button
                        id="termsToggle"
                        className={`toc-toggle${panel === 'terms' ? ' active' : ''}`}
                        title="Key terms — top capitalized words, acronyms and phrases in this book"
                        onClick={() => togglePanel('terms')}
                    >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M4 7V5h16v2" />
                            <path d="M9 20h6" />
                            <path d="M12 5v15" />
                        </svg>
                    </button>
                    <button className={`toc-toggle${panel === 'images' ? ' active' : ''}`} title="Show images" onClick={() => togglePanel('images')}>
                        {ICONS.image}
                    </button>
                    <button
                        id="photoreadToggle"
                        className={`toc-toggle${panel === 'photoread' ? ' active' : ''}`}
                        title="Photoreading sessions — step guide, highlights and notes"
                        onClick={() => togglePanel('photoread')}
                    >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z" />
                            <polyline points="14 2 14 7 19 7" />
                            <polyline points="9 11 12 14 9 17" />
                            <polyline points="13 11 16 14 13 17" />
                        </svg>
                    </button>
                    <button
                        className={`toc-toggle${panel === 'sectionNotes' ? ' active' : ''}`}
                        title="Section notes"
                        onClick={() => togglePanel('sectionNotes')}
                    >
                        {ICONS.sectionNote}
                    </button>
                    <button id="webSearchToggle" className={`toc-toggle${panel === 'webSearch' ? ' active' : ''}`} title="Search the web (DuckDuckGo)" onClick={() => togglePanel('webSearch')}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="10" />
                            <line x1="2" y1="12" x2="22" y2="12" />
                            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                        </svg>
                    </button>
                    <button className="toc-toggle" title="Generate offline MP3 audio" onClick={props.onOpenGenerateAudio}>
                        {ICONS.audio}
                    </button>
                    <button id="shareBtn" className="toc-toggle" title="Share this book — zip, GitHub Pages or your own server" onClick={props.onOpenShare}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="18" cy="5" r="3" />
                            <circle cx="6" cy="12" r="3" />
                            <circle cx="18" cy="19" r="3" />
                            <line x1="8.6" y1="13.5" x2="15.4" y2="17.5" />
                            <line x1="15.4" y1="6.5" x2="8.6" y2="10.5" />
                        </svg>
                    </button>
                </div>
                {/* continued — split so no row runs too long */}
                <div className="tools-row">
                    <span className="tools-row-label" aria-hidden="true" />
                    {isLocalhost() && (
                        <button
                            id="companionBtn"
                            className={`toc-toggle${props.companionHasScript ? ' has-script' : ''}`}
                            title="Book companion — run a local script for this book (e.g. launch a notebook or companion site)"
                            onClick={props.onOpenCompanion}
                        >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                                <polygon points="5 3 19 12 5 21 5 3" />
                            </svg>
                            Companion
                        </button>
                    )}
                    {isLocalhost() && props.onReimport && (
                        <button
                            id="reimportBtn"
                            className="toc-toggle"
                            title="Re-import this book — run the sentence processor over its chapters again (picks up splitter fixes); notes, bookmarks and your place are carried across"
                            onClick={props.onReimport}
                        >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 12a9 9 0 1 1-2.6-6.4" />
                                <polyline points="21 3 21 9 15 9" />
                            </svg>
                            Re-import
                        </button>
                    )}
                </div>

                {/* Second tools row: the AI and learning tools */}
                <div className="tools-row">
                    <span className="tools-row-label" aria-hidden="true" />
                    <button className={`toc-toggle${panel === 'summary' ? ' active' : ''}`} id="summaryToggle" title="AI summary of this section" onClick={() => togglePanel('summary')}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 3l1.9 4.6L18.5 9.5 13.9 11.4 12 16l-1.9-4.6L5.5 9.5l4.6-1.9z" />
                            <path d="M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
                        </svg>
                        Summary
                    </button>
                    <button
                        className={`toc-toggle${panel === 'reports' ? ' active' : ''}`}
                        id="reportsToggle"
                        title="Chapter reports — summarise every section, every few paragraphs, or outline the chapter"
                        onClick={() => togglePanel('reports')}
                    >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M8 3.5h8a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z" />
                            <line x1="9.5" y1="8" x2="14.5" y2="8" />
                            <line x1="9.5" y1="11.5" x2="14.5" y2="11.5" />
                            <line x1="9.5" y1="15" x2="12.5" y2="15" />
                        </svg>
                        Reports
                    </button>
                </div>
                {/* continued — split so no row runs too long */}
                <div className="tools-row">
                    <span className="tools-row-label" aria-hidden="true" />
                    {props.onToggleLearn && (
                        <button className={`toc-toggle${props.learnOpen ? ' active' : ''}`} id="learnToggle" title="Learning tools — code samples and definitions pulled out of the text" onClick={props.onToggleLearn}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M22 10 12 5 2 10l10 5z" />
                                <path d="M6 12v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5" />
                            </svg>
                            Learn
                        </button>
                    )}
                    <button className={`toc-toggle${panel === 'code' ? ' active' : ''}`} id="codeToggle" title="Code snippets in this book" onClick={() => togglePanel('code')}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="16 18 22 12 16 6" />
                            <polyline points="8 6 2 12 8 18" />
                        </svg>
                        Code snippets
                    </button>
                    <button
                        className={`toc-toggle${props.debugRowOpen ? ' active' : ''}`}
                        title="Rarely used tools"
                        onClick={() => props.setDebugRowOpen(!props.debugRowOpen)}
                    >
                        ⋯
                    </button>
                </div>

                <div className="tools-row">
                    <span className="tools-row-label">Skim</span>
                    <button
                        className={`toc-toggle${props.titlesOnly === 'fade' ? ' active' : ''}`}
                        title="Fade text — dim everything but the section's headings to 20%; click a heading to read from there (Esc to leave)"
                        aria-pressed={props.titlesOnly === 'fade'}
                        onClick={() => props.setTitlesOnly(props.titlesOnly === 'fade' ? 'off' : 'fade')}
                    >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M4 5h10" />
                            <path d="M4 10h12" strokeOpacity="0.35" />
                            <path d="M4 14h12" />
                            <path d="M4 19h12" strokeOpacity="0.35" />
                        </svg>
                        Fade text
                    </button>
                    <button
                        className={`toc-toggle${props.titlesOnly === 'hide' ? ' active' : ''}`}
                        title="Titles only — hide the text and skim the section's headings; click a heading to read from there (Esc to leave)"
                        aria-pressed={props.titlesOnly === 'hide'}
                        onClick={() => props.setTitlesOnly(props.titlesOnly === 'hide' ? 'off' : 'hide')}
                    >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M4 5h10" />
                            <path d="M4 10h5" strokeOpacity="0.35" />
                            <path d="M4 14h12" />
                            <path d="M4 19h5" strokeOpacity="0.35" />
                        </svg>
                        Titles only
                    </button>
                </div>

                <div className="tools-row">
                    <span className="tools-row-label">Discover</span>
                    <button
                        className={`toc-toggle${discover === 'author' ? ' active' : ''}`}
                        title="About the author — their other books, website and how to reach them"
                        onClick={() => setDiscover(discover === 'author' ? null : 'author')}
                    >
                        {ICONS.author}
                    </button>
                    <button
                        className={`toc-toggle${discover === 'similar' ? ' active' : ''}`}
                        title="Similar books — find this book and ones like it on Amazon and Google"
                        onClick={() => setDiscover(discover === 'similar' ? null : 'similar')}
                    >
                        {ICONS.similar}
                    </button>
                    <button
                        className={`toc-toggle${discover === 'reviews' ? ' active' : ''}`}
                        title="Reviews & more — Amazon, Goodreads, YouTube and articles about this story"
                        onClick={() => setDiscover(discover === 'reviews' ? null : 'reviews')}
                    >
                        {ICONS.star}
                    </button>
                </div>

                <div className="tools-row">
                    <span className="tools-row-label">Display</span>
                    {!props.mobileMode && zoomButtons}
                    <label className="tools-slider" title="Content opacity — fade the page text">
                        <span className="tools-slider-label">Opacity</span>
                        <input
                            type="range"
                            className="opacity-slider"
                            min={20}
                            max={100}
                            value={props.opacity}
                            onChange={(e) => props.setOpacity(parseInt(e.target.value, 10))}
                            onDoubleClick={() => props.setOpacity(100)}
                        />
                        <span className="tools-slider-value">{props.opacity}%</span>
                    </label>
                    {/* Same switch as the PDF row's "2 pages": reflowed text runs in two
                        columns, a page book shows spreads. */}
                    {!pdfView.fixed && (
                        <label
                            className="toc-toggle pdf-view-toggle"
                            title="Two columns — the text runs down two columns, a screen at a time, on a wide enough pane"
                        >
                            <input type="checkbox" id="readerTwoCol" checked={pdfView.state.twoUp} onChange={(e) => pdfView.setState('twoUp', e.target.checked)} />
                            2 columns
                        </label>
                    )}
                </div>

                {/* Fixed-layout PDF rows (pdf2htmlEX imports only) */}
                <div className="tools-row" id="pdfViewGroup" hidden={!pdfView.fixed}>
                    <span className="tools-row-label">PDF view</span>
                    <label
                        className="toc-toggle pdf-view-toggle"
                        title="Fit to width — scale the page so it always fills the viewer; zooming by hand switches this off"
                    >
                        <input type="checkbox" id="pdfFitWidth" checked={pdfView.state.fit} onChange={(e) => pdfView.setFit(e.target.checked)} />
                        Fit width
                    </label>
                    <label
                        className="toc-toggle pdf-view-toggle"
                        title="Fit to height — scale so a whole page is on screen at once; zooming by hand switches this off"
                    >
                        <input type="checkbox" id="pdfFitHeight" checked={pdfView.state.fitH} onChange={(e) => pdfView.setFitHeight(e.target.checked)} />
                        Fit height
                    </label>
                    <label className="toc-toggle pdf-view-toggle" title="Side by side — two pages across, like an open book">
                        <input type="checkbox" id="pdfTwoUp" checked={pdfView.state.twoUp} onChange={(e) => pdfView.setState('twoUp', e.target.checked)} />
                        2 pages
                    </label>
                    <label
                        className="toc-toggle pdf-view-toggle"
                        title="One page at a time — show a single page (or spread) and turn pages instead of scrolling through the section"
                    >
                        <input type="checkbox" id="pdfPaged" checked={pdfView.state.paged} onChange={(e) => pdfView.setState('paged', e.target.checked)} />
                        Single page
                    </label>
                    <label
                        className="toc-toggle pdf-view-toggle"
                        title="Centre vertically — when the page is shorter than the pane, centre it instead of leaving it at the top"
                    >
                        <input type="checkbox" id="pdfVCenter" checked={pdfView.state.vcenter} onChange={(e) => pdfView.setState('vcenter', e.target.checked)} />
                        Centre vertically
                    </label>
                </div>
                <div className="tools-row" id="pdfBgGroup" hidden={!pdfView.fixed}>
                    <span className="tools-row-label">PDF background</span>
                    <label
                        className="toc-toggle pdf-view-toggle"
                        title="No background — hide the page images and show the text layer, so text drawn into the background can be read and selected"
                    >
                        <input type="checkbox" id="pdfHideBg" checked={pdfView.state.hideBg} onChange={(e) => pdfView.setState('hideBg', e.target.checked)} />
                        No background
                    </label>
                </div>

                <div className={`tools-row tools-row-debug${props.debugRowOpen ? '' : ' hidden'}`}>
                    <span className="tools-row-label">Debug</span>
                    {isLocalhost() && book && (
                        <>
                            <button className="toc-toggle" title="Open book folder" onClick={() => void API.openFolder(book.id)}>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                                </svg>
                            </button>
                            {book.type === 'pdf' && book.originalFilename && (
                                <a
                                    className="toc-toggle"
                                    title="View original pdf2htmlEX output"
                                    target="_blank"
                                    rel="noreferrer"
                                    href={lib(
                                        `/library/${encodeURIComponent(book.id)}/pages/${encodeURIComponent(
                                            book.originalFilename.replace(/\.pdf$/i, '.html'),
                                        )}`,
                                    )}
                                >
                                    Raw
                                </a>
                            )}
                        </>
                    )}
                    <button
                        className={`toc-toggle${display.highlightAttributions ? ' active' : ''}`}
                        title={
                            display.highlightAttributions && reader.attributionCount === 0
                                ? 'No citations/attributions found in this chapter'
                                : 'Highlight citations / attributions'
                        }
                        onClick={() => setDisplay('highlightAttributions', !display.highlightAttributions)}
                    >
                        {ICONS.citations}
                    </button>
                    <button
                        className={`toc-toggle${display.showSpeakers ? ' active' : ''}`}
                        title="Show who is speaking on each sentence"
                        onClick={() => setDisplay('showSpeakers', !display.showSpeakers)}
                    >
                        {ICONS.speakers}
                    </button>
                    <button
                        className={`toc-toggle${display.debugHighlightCode ? ' active' : ''}`}
                        title="Debug — highlight code snippets"
                        onClick={() => setDisplay('debugHighlightCode', !display.debugHighlightCode)}
                    >
                        {ICONS.bug}
                    </button>
                    <button
                        className={`toc-toggle${display.debugSentenceColors ? ' active' : ''}`}
                        title="Show sentence boundaries"
                        onClick={() => setDisplay('debugSentenceColors', !display.debugSentenceColors)}
                    >
                        ▦
                    </button>
                    <button
                        className={`toc-toggle${display.keepBookStyles ? ' active' : ''}`}
                        title="Keep the <style> block embedded in converted chapters instead of letting the app stylesheet own presentation"
                        onClick={() => setDisplay('keepBookStyles', !display.keepBookStyles)}
                    >
                        Book CSS
                    </button>
                </div>
                {/* continued — the counts on their own line, so the row stays narrow */}
                <div className={`tools-row${props.debugRowOpen ? '' : ' hidden'}`}>
                    <span className="tools-row-label" aria-hidden="true" />
                    <CodeDebugStats reader={reader} />
                </div>

                <div className="tools-row">
                    <span className="tools-row-label">Multivoice</span>
                    <Link
                        className="toc-toggle"
                        title="Multivoice — character voices, genders and avatars"
                        to={`/multivoice?id=${encodeURIComponent(book?.id ?? '')}`}
                    >
                        🎭 Multivoice
                    </Link>
                    <button
                        className="toc-toggle"
                        title="Preview the speaker card deck with random avatars — each click adds one card (1 → 4), then clears"
                        onClick={props.onPreviewDeck}
                    >
                        🃏 Deck preview
                    </button>
                </div>

                <div className="tools-row">
                    <span className="tools-row-label">Dialogue</span>
                    <button
                        className={`toc-toggle${panel === 'quotes' ? ' active' : ''}`}
                        title="Quotes in this section — who says what, with per-quote voice overrides"
                        onClick={() => togglePanel('quotes')}
                    >
                        {ICONS.quote}
                    </button>
                    <button
                        className={`toc-toggle${discover === 'characters' ? ' active' : ''}`}
                        title="Characters in this book — add an avatar for each person"
                        onClick={() => setDiscover(discover === 'characters' ? null : 'characters')}
                    >
                        {ICONS.characters}
                    </button>
                    <button
                        className={`toc-toggle${display.quoteAvatars ? ' active' : ''}`}
                        title="Show each speaker's avatar next to their quoted dialogue"
                        onClick={() => setDisplay('quoteAvatars', !display.quoteAvatars)}
                    >
                        {ICONS.quoteAvatars}
                    </button>
                    <button
                        className={`toc-toggle${props.speakingAvatarMode !== 'off' ? ' active' : ''}`}
                        data-mode={props.speakingAvatarMode}
                        title={SPEAKING_TITLES[props.speakingAvatarMode]}
                        onClick={props.cycleSpeakingAvatar}
                    >
                        {ICONS.speaking}
                    </button>
                </div>
            </div>
        </header>
    );
}
