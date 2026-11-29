import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { API } from '../lib/api';
import { isLocalhost, lib, setPageTitle } from '../lib/config';
import { store } from '../lib/storage';
import type { SentenceElement } from '../lib/decorations';
import type { AuthUser, Book, BookSummary, Note, ProperNoun } from '../lib/types';

import { useReader } from '../hooks/useReader';
import { ZOOM_STEP, screenScrollTarget } from '../hooks/usePdfView';
import { useToc, useTocNavigation } from '../hooks/useToc';
import { useVoices } from '../hooks/useVoices';
import { useNotes, useSectionNotes } from '../hooks/useNotes';
import { useNotesIntegrations } from '../hooks/useNotesIntegrations';
import { useTerms } from '../hooks/useTerms';
import { usePicture, type PictureController } from '../hooks/usePicture';
import { useWebSearch, type WebSearchController } from '../hooks/useWebSearch';
import { useStructure } from '../hooks/useStructure';
import { useNoRead } from '../hooks/useNoRead';
import { useSentenceActions, type NoteDraft } from '../hooks/useSentenceActions';
import { useSentenceMarks } from '../hooks/useSentenceMarks';
import { useMargin } from '../hooks/useMargin';
import { useBookmarkGutter } from '../hooks/useBookmarkGutter';
import { useListenTracker } from '../hooks/useListenTracker';
import { useSleepTimer } from '../hooks/useSleepTimer';
import { useChromeToggles, useTransportHeightVar } from '../hooks/useChromeToggles';
import { useBookFavicon } from '../hooks/useCovers';
import { useImmersive } from '../hooks/useImmersive';
import { useWideTables } from '../hooks/useWideTables';
import { useLastClick } from '../hooks/useLastClick';
import { useFullscreenReadingMode } from '../hooks/useReadingMode';
import { CornerButtons } from '../components/reader/ChromeToggles';
import MuteNotice from '../components/reader/MuteNotice';

import ReaderRail, { type RailPanel } from '../components/reader/ReaderRail';
import ReaderHeader, { type DiscoverPanel, type SidePanel } from '../components/reader/ReaderHeader';
import type { TitlesMode } from '../components/reader/ReaderHeader';
import TocSidebar from '../components/reader/TocSidebar';
import ProgressBars from '../components/reader/ProgressBars';
import PlaybackBar, { PLAYBACK_SPEEDS } from '../components/reader/PlaybackBar';
import TransportBar from '../components/reader/TransportBar';
import SearchSidebar from '../components/reader/SearchSidebar';
import NounsSidebar from '../components/reader/NounsSidebar';
import TermsSidebar from '../components/reader/TermsSidebar';
import PictureSidebar from '../components/reader/PictureSidebar';
import WebSearchSidebar from '../components/reader/WebSearchSidebar';
import StructureSidebar, { StructureRailButton } from '../components/reader/StructureSidebar';
import SecondViewPanel, { SecondViewRailButton } from '../components/reader/SecondViewPanel';
import AnalysisSidebar, { AnalysisRailButton } from '../components/reader/AnalysisSidebar';
import QuotesSidebar from '../components/reader/QuotesSidebar';
import { BookmarksSidebar, ImagesSidebar, NotesSidebar, SectionNotesSidebar } from '../components/reader/NotesSidebars';
import RememberSidebar from '../components/reader/RememberSidebar';
import NoReadSidebar, { NoReadRailButton } from '../components/reader/NoReadSidebar';
import PhotoreadSidebar from '../components/reader/PhotoreadSidebar';
import PhotoreadBar from '../components/reader/PhotoreadBar';
import { usePhotoread } from '../hooks/usePhotoread';
import { usePhotoreadMode } from '../hooks/usePhotoreadMode';
import TrashSidebar from '../components/reader/TrashSidebar';
import { CharactersFlyout, LibraryFlyout, SettingsFlyout, StatsFlyout, useFlyoutAnchor, useLearnRailClear, useLibraryBooks, usePersistedFlag } from '../components/reader/Flyouts';
import ShelfFlyout from '../components/reader/flyouts/ShelfFlyout';
import BottomShelfFlyout from '../components/reader/flyouts/BottomShelfFlyout';
import CollectionsFlyout from '../components/reader/flyouts/CollectionsFlyout';
import BrowseFlyout, { BROWSE_REOPEN_KEY } from '../components/reader/flyouts/BrowseFlyout';
import BooksFlyout, { BOOKS_REOPEN_KEY, booksKeepOpen } from '../components/reader/flyouts/BooksFlyout';
import ChaptersFlyout from '../components/reader/flyouts/ChaptersFlyout';
import ToreadFlyout from '../components/reader/flyouts/ToreadFlyout';
import ReadingLogFlyout from '../components/reader/flyouts/ReadingLogFlyout';
import NoteCategoriesFlyout from '../components/reader/flyouts/NoteCategoriesFlyout';
import { NoteTagPopover } from '../components/reader/NoteTagPicker';
import { OPEN_NOTE_CATEGORIES_EVENT } from '../lib/noteCategories';
import ExtraModesFlyout from '../components/reader/flyouts/ExtraModesFlyout';
import { PHOTOREAD_TOGGLE_EVENT, usePhotoreadActive } from '../components/reader/ReaderRail';
import { useToread } from '../hooks/useToread';
import { useCollectionChoice } from '../hooks/useCollectionChoice';
import DiscoverFlyout, { type DiscoverKey } from '../components/reader/DiscoverFlyout';
import { CompanionModal, ErrorModal, GenerateAudioModal, NoteModal, ShortcutsModal } from '../components/reader/Modals';
import ShareModal from '../components/reader/ShareModal';
import BookInfoSidebar, { BookInfoRailButton } from '../components/reader/BookInfoSidebar';
import ProcessingChip from '../components/reader/ProcessingChip';
import { useRemoteBridge } from '../hooks/useRemoteBridge';
import { onCodeCopy } from '../lib/codeCopy';
import SentenceContextMenu, { type ContextMenuState } from '../components/reader/SentenceContextMenu';
import SpeakingAvatar, { useSpeakingAvatar } from '../components/reader/SpeakingAvatar';
import CodeSidebar from '../components/reader/CodeSidebar';
import GlancePane from '../components/reader/GlancePane';
import LearnFlyout from '../components/reader/LearnFlyout';
import { GLANCE_RAIL_ICON, LearnRailButton } from '../components/reader/LearnRail';
import NotesBoardView from '../components/reader/NotesBoardView';
import { useArrangeNotes } from '../hooks/useArrangeNotes';
import MarginColumn, { MarginRailButton } from '../components/reader/MarginColumn';
import BookmarkGutter from '../components/reader/BookmarkGutter';
import { useCodeFormat } from '../hooks/useCodeFormat';
import { useSlideshow } from '../hooks/useSlideshow';
import SlideBar from '../components/reader/SlideBar';
import SlideFoot from '../components/reader/SlideFoot';
import SlideMedia from '../components/reader/SlideMedia';
import { useGlance } from '../hooks/useGlance';
import { useLearn } from '../hooks/useLearn';
import DropImportOverlay from '../components/reader/DropImportOverlay';
import SummarySidebar from '../components/reader/SummarySidebar';
import ReportsSidebar from '../components/reader/ReportsSidebar';
import AskSidebar, { AskRailButton } from '../components/reader/AskSidebar';
import AskPanel, { ReportProblemModal } from '../components/reader/AskPanel';
import ReaderFoot from '../components/reader/ReaderFoot';
import { useSummaries } from '../hooks/useSummaries';
import { useReports } from '../hooks/useReports';
import { useAsk } from '../hooks/useAsk';
import { useLetterShortcuts } from '../hooks/useLetterShortcuts';
import { useSettingsSearch } from '../hooks/useSettingsSearch';
import SettingsSearchModal from '../components/reader/SettingsSearchModal';
import { registerLiveSettings } from '../lib/settingsRegistry';
import { confirmDialog } from '../lib/dialog';

/** px of extra scroll past a section edge before an auto-advance commits. */
const OVERSCROLL_THRESHOLD = 150;
/** A gap this long between wheel events ends a momentum stream. */
const WHEEL_QUIET_MS = 200;
/** The longest a section change swallows the wheel for, however it keeps coming. */
const WHEEL_SWALLOW_MAX_MS = 1500;
const OVERSCROLL_IDLE_RESET_MS = 700;

const isTyping = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    const tag = (el?.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!el?.isContentEditable;
};

/**
 * The rail toggles for the letter shortcuts (ll = books, ee = files, h = shelf…):
 * a module-level handle onto the mounted page, so the key handler can live
 * outside the component. No-op while no reader page is mounted.
 */
let railToggleHandle: ((panel: Exclude<RailPanel, null>) => void) | null = null;
export function toggleReaderRail(panel: Exclude<RailPanel, null>) {
    railToggleHandle?.(panel);
}

export default function ReaderPage() {
    const params = useParams();
    const [searchParams] = useSearchParams();
    // Supports /reader/:slug (the canonical form) and the legacy /reader?id=…
    const bookId = decodeURIComponent(params.slug ?? searchParams.get('id') ?? '');

    const reader = useReader(bookId);
    const voices = useVoices();
    const { player } = reader;

    const [user, setUser] = useState<AuthUser | null>(null);
    useEffect(() => {
        void API.getAuthUser().then(setUser);
    }, []);

    const getChapterTitle = useCallback((idx: number) => reader.chapters[idx]?.title || `Chapter ${idx + 1}`, [reader.chapters]);

    // showToast is defined further down (it needs the toast state); the ref
    // lets the notes hooks toast without reordering this component.
    const toastRef = useRef<(message: string) => void>(() => {});
    const toastViaRef = useCallback((message: string) => toastRef.current(message), []);
    // The Do-not-read list opens its own panel from the context menu; setPanel
    // is defined further down, so it goes through a ref like the toast.
    const showNoReadRef = useRef<() => void>(() => {});
    const showNoRead = useCallback(() => showNoReadRef.current(), []);
    const noRead = useNoRead({
        bookId,
        reader,
        getChapterTitle,
        toast: toastViaRef,
        show: showNoRead,
    });
    // The web-search and picture panels need the panel state (declared further
    // down), so the notes family reaches them through refs, like the toast.
    const webSearchRef = useRef<WebSearchController | null>(null);
    const pictureRef = useRef<PictureController | null>(null);
    const webSearchProxy = useMemo(() => ({ searchFor: (q: string) => webSearchRef.current?.searchFor(q) }), []);
    const pictureProxy = useMemo(() => ({ openFor: (note: Note, subject: string) => pictureRef.current?.openFor(note, subject) }), []);
    const integrations = useNotesIntegrations({
        noRead,
        showNoRead,
        webSearch: webSearchProxy,
        picture: pictureProxy,
    });
    const notes = useNotes(bookId, getChapterTitle, {
        chapterIndex: reader.currentChapterIndex,
        toast: toastViaRef,
        onFindPicture: integrations.onFindPicture,
    });
    const sectionNotes = useSectionNotes(bookId);
    const listen = useListenTracker(bookId, reader.playerRef);
    const [, forceRender] = useState(0);
    const sleep = useSleepTimer(
        reader.playerRef,
        () => forceRender((n) => n + 1),
        reader.playChime,
    );
    const library = useLibraryBooks();
    // The rail dots: to-read entries and the chosen collection (?collection=)
    const toreadStore = useToread();
    const collectionChoice = useCollectionChoice();
    const photoreadActive = usePhotoreadActive();

    // Code tools: listings rebuilt from tagged paragraphs (before Glance, which
    // indexes the <pre> blocks it builds), the Beside column, the Learn flyout.
    useCodeFormat(reader.contentViewerRef);
    const revealEl = useCallback(
        (el: Element) => {
            // One-page PDF mode: the block may be on a page that isn't showing.
            (reader as { pdfView?: { reveal?: (el: Element) => unknown } }).pdfView?.reveal?.(el);
        },
        [reader],
    );
    const glance = useGlance({
        contentAreaRef: reader.contentAreaRef,
        viewerRef: reader.contentViewerRef,
        isPlaying: reader.isPlaying,
        currentSentence: player?.sentences[reader.current]?.index ?? null,
        chapterKey: reader.currentChapterIndex,
        onReveal: (el) => {
            revealEl(el);
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        },
    });
    const learn = useLearn({
        bookId,
        book: reader.book,
        chapters: reader.chapters,
        currentChapter: reader.currentChapterIndex,
        viewerRef: reader.contentViewerRef,
        onNavigate: async (chapterIndex) => {
            if (chapterIndex === reader.currentChapterIndex) return;
            reader.recordJump();
            await reader.loadChapter(chapterIndex);
        },
        reveal: revealEl,
    });

    const speed = player ? (player.serverSpeed || 1) * (player.playbackSpeed || 1) : 1;

    const toc = useToc(reader.toc, reader.chapters, reader.currentChapterIndex, reader.contentViewerRef, reader.contentAreaRef, reader.loadingChapter, speed, bookId);
    // Slide-show mode: one TOC section on screen at a time. Built on the same
    // spy targets the TOC uses, so it can't disagree with the contents list.
    // Nothing that reflows text can work on a fixed-layout book (fixedLayout
    // is absent on books imported before per-page mode — for those,
    // pageImageMode, or the page view detecting one, is the signal).
    const slideshow = useSlideshow({
        bookId,
        contentAreaRef: reader.contentAreaRef,
        contentViewerRef: reader.contentViewerRef,
        sentenceElementsRef: reader.sentenceElementsRef,
        playerRef: reader.playerRef,
        sentenceGateRef: reader.sentenceGateRef,
        revealElementRef: reader.revealElementRef,
        spyTargets: toc.spyTargets,
        spyPausedRef: toc.spyPausedRef,
        visibleEntries: toc.visibleEntries,
        numberOf: toc.numberOf,
        setActiveId: toc.setActiveId,
        chapters: reader.chapters,
        currentChapterIndex: reader.currentChapterIndex,
        loadingChapter: reader.loadingChapter,
        loadChapter: reader.loadChapter,
        recordJump: reader.recordJump,
        available: !(reader.book?.pageImageMode || (reader.book as { fixedLayout?: boolean } | null)?.fixedLayout || reader.pdfView.fixed),
    });
    const tocNav = useTocNavigation(toc, reader, bookId);

    // --- chrome state --------------------------------------------------------
    const isMobileLayout = () => document.body.classList.contains('mobile-mode') || window.matchMedia('(max-width: 768px)').matches;

    const [tocOpen, setTocOpen] = useState(() => !isMobileLayout());
    // ?panel=readingLog reopens the Reading log on load (see the sync below)
    const [railPanel, setRailPanel] = useState<RailPanel>(() => (new URLSearchParams(location.search).get('panel') === 'readingLog' ? 'readingLog' : null));
    // Only the Minor notes column is remembered open: it is a companion to
    // reading rather than a tool you reach for, so it comes back on reload.
    const [panel, setPanelState] = useState<SidePanel>(() => (store.get('minor-notes-open') === '1' ? 'minorNotes' : null));
    const [discover, setDiscover] = useState<DiscoverPanel>(null);
    // Default closed everywhere: land on the text, reveal tools when asked.
    const [toolsOpen, setToolsOpen] = usePersistedFlag('headerToolsOpen', false);
    const [optionsOpen, setOptionsOpen] = usePersistedFlag('playbackOptionsOpen', false);
    const [debugRowOpen, setDebugRowOpen] = usePersistedFlag('headerDebugRowOpen', false);

    const [opacity, setOpacityState] = useState(() => {
        const v = store.getNum('contentOpacity', 100);
        return v >= 20 && v <= 100 ? v : 100;
    });
    const [readingMode, setReadingMode] = useState(false);
    // Skim by titles: the section's headings with the text between them
    // hidden ('hide') or faded to 20% ('fade'). Not remembered — it is a
    // gesture, not a way to read, and a book opened into it would look empty.
    const [titlesOnly, setTitlesOnly] = useState<TitlesMode>('off');
    const [mobileMode, setMobileModeState] = useState(() => {
        const saved = store.get('mobileMode');
        const looksLikePhone = window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 900;
        return saved !== null ? saved === '1' : looksLikePhone;
    });

    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const [generateAudioOpen, setGenerateAudioOpen] = useState(false);
    const [shareOpen, setShareOpen] = useState(false);
    // The header companion button gets a dot when a script exists for this book.
    const [companionHasScript, setCompanionHasScript] = useState(false);
    const [companionFor, setCompanionFor] = useState<BookSummary | Book | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
    const [toast, setToast] = useState('');
    const [bookmarkFlash, setBookmarkFlash] = useState(false);
    const [jumpTopVisible, setJumpTopVisible] = useState(false);

    const flyoutStyle = useFlyoutAnchor([toolsOpen, optionsOpen, mobileMode]);
    // The full-width flyouts (shelf, files, chapters, bottom shelf) stop at the learning rail
    const learnClear = useLearnRailClear([learn.open, learn.docked, mobileMode]);
    const wideStyle = useMemo(() => ({ ...flyoutStyle, ...learnClear }), [flyoutStyle, learnClear]);

    const hud = useSpeakingAvatar(bookId, reader.speakingSpeaker, reader.isPlaying, !!player?.multivoiceEnabled);

    // --- title & body classes ------------------------------------------------
    useEffect(() => {
        setPageTitle(reader.book ? reader.book.title : 'Reader'); // "<book> - Bkr2"
    }, [reader.book]);

    useEffect(() => {
        document.body.classList.add('reader-body');
        return () => document.body.classList.remove('reader-body');
    }, []);

    useEffect(() => {
        document.body.classList.toggle('reading-mode', readingMode);
    }, [readingMode]);

    useEffect(() => {
        document.body.classList.toggle('titles-only', titlesOnly === 'hide');
        document.body.classList.toggle('titles-fade', titlesOnly === 'fade');
        return () => document.body.classList.remove('titles-only', 'titles-fade');
    }, [titlesOnly]);

    // Skimming the titles, a click on one is "take me there": the text comes
    // back with that heading at the top of the pane.
    useEffect(() => {
        const viewer = reader.contentViewerRef.current;
        if (titlesOnly === 'off' || !viewer) return;
        const onClick = (e: MouseEvent) => {
            const heading = (e.target as HTMLElement).closest('h1, h2, h3, h4, h5, h6');
            if (!heading || !viewer.contains(heading)) return;
            e.preventDefault();
            setTitlesOnly('off');
            requestAnimationFrame(() => heading.scrollIntoView({ block: 'start' }));
        };
        viewer.addEventListener('click', onClick);
        return () => viewer.removeEventListener('click', onClick);
    }, [titlesOnly, reader.contentViewerRef]);

    useEffect(() => {
        document.body.classList.toggle('mobile-mode', mobileMode);
        // In mobile mode the TOC is a full overlay that buries the book: a
        // mobile-mode page always starts with the TOC shut, and entering the
        // mode closes it. (The progress bars default off on phones too — the
        // band is re-evaluated in useChromeToggles when the layout flips.)
        if (mobileMode) setTocOpen(false);
    }, [mobileMode]);

    const setMobileMode = (v: boolean) => {
        setMobileModeState(v);
        store.set('mobileMode', v ? '1' : '0');
    };

    // --- zoom & opacity ------------------------------------------------------
    // Content zoom is owned by the reader's pdfView (usePdfView): a manual
    // zoom persists and ends fit-to-width; a fit is precise and never saved.
    const { zoom, setZoom } = reader;

    const setOpacity = (o: number) => {
        setOpacityState(o);
        store.set('contentOpacity', o);
    };

    // --- panel exclusivity ---------------------------------------------------
    // Only one right-hand panel at a time; the nouns panel shares the left side
    // with the TOC, so opening it closes the TOC.
    const setPanel = useCallback((p: SidePanel) => {
        setPanelState(p);
        store.set('minor-notes-open', p === 'minorNotes' ? '1' : '0');
        if (p === 'nouns') setTocOpen(false);
    }, []);
    // A panel's header × (PanelClose) asks for whichever panel is open to close
    useEffect(() => {
        const close = () => setPanel(null);
        document.addEventListener('reader-close-panel', close);
        return () => document.removeEventListener('reader-close-panel', close);
    }, [setPanel]);
    showNoReadRef.current = () => setPanel('noRead');

    // The AI family — section summaries, chapter reports and the Ask
    // conversation — all run through the same AI server (lib/aiStatus.ts).
    const summaries = useSummaries({ bookId, chapterIndex: reader.currentChapterIndex, getChapterTitle });
    const reports = useReports({ bookId, chapterIndex: reader.currentChapterIndex, getChapterTitle, visible: panel === 'reports' });
    // Where the reader is, for the model and for a problem report: the
    // sentence the voice is on. Empty before playback has started, which is
    // fine — the section alone is still enough context.
    const currentSentenceEl = useCallback(() => reader.contentViewerRef.current?.querySelector<HTMLElement>('[data-sentence].current') ?? null, [reader.contentViewerRef]);
    const getExcerpt = useCallback(() => (currentSentenceEl()?.textContent || '').trim().slice(0, 600), [currentSentenceEl]);
    const getSentenceIndex = useCallback(() => {
        const i = parseInt(currentSentenceEl()?.dataset.sentence ?? '', 10);
        return Number.isInteger(i) ? i : null;
    }, [currentSentenceEl]);
    const getBookTitle = useCallback(() => (reader.book?.title || '').trim(), [reader.book]);
    const ask = useAsk({ bookId, chapterIndex: reader.currentChapterIndex, getChapterTitle, getBookTitle, getExcerpt, getSentenceIndex, notes });
    const [reportProblemOpen, setReportProblemOpen] = useState(false);

    // Key terms, web search, picture search and the structure list: the
    // panels that share the right side with the notes family.
    const terms = useTerms({ bookId, viewerRef: reader.contentViewerRef, loadingChapter: reader.loadingChapter, reveal: revealEl });
    const showWebSearch = useCallback(() => setPanel('webSearch'), [setPanel]);
    const webSearch = useWebSearch({ open: panel === 'webSearch', show: showWebSearch });
    webSearchRef.current = webSearch;
    const bookRef = useRef(reader.book);
    bookRef.current = reader.book;
    const picture = usePicture({
        getBookTitle: useCallback(() => bookRef.current?.title ?? '', []),
        onPicked: useCallback((id: string, picked: { image: string; source: string; title: string }) => void notes.setNoteImage(id, picked), [notes]),
        show: useCallback(() => setPanel('picture'), [setPanel]),
        hide: useCallback(() => setPanelState((p) => (p === 'picture' ? null : p)), []),
    });
    pictureRef.current = picture;
    const structure = useStructure({
        bookId,
        open: panel === 'structure',
        // Page books address pages, EPUB/MOBI address spine sections, which is
        // why the unit comes back with the jump. goToPage records the jump itself.
        onNavigate: useCallback(
            (at: number, unit: 'page' | 'section') => {
                if (unit === 'page') void reader.goToPage(at);
                else {
                    reader.recordJump();
                    void reader.loadChapter(at);
                }
            },
            [reader],
        ),
    });
    /** Header ↗: the book through the reader's own search panel rather than a new tab. */
    const bookSearch = useCallback(() => {
        const b = bookRef.current;
        const query = b ? [b.title, b.author].filter(Boolean).join(' ').trim() : '';
        if (query) webSearch.searchFor(query);
    }, [webSearch]);

    const toggleRail = useCallback((which: Exclude<RailPanel, null>) => {
        if (which === 'toc') {
            setTocOpen((v) => !v);
            return;
        }
        setRailPanel((prev) => (prev === which ? null : which));
    }, []);
    // The letter shortcuts' handle (toggleReaderRail) onto this instance
    useEffect(() => {
        railToggleHandle = (p) => {
            if (p !== 'toc') void library.ensure();
            toggleRail(p);
        };
        return () => {
            railToggleHandle = null;
        };
    });

    // Ctrl/Cmd+O ("open a book") opens the shelf with its search box focused
    // (the shelf itself refocuses when already open); Ctrl/Cmd+Shift+O the
    // Files flyout. Taken over from the browser's dialogs; work inside inputs.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
            if (e.key !== 'o' && e.key !== 'O') return;
            e.preventDefault();
            const want: RailPanel = e.shiftKey ? 'browse' : 'board';
            void library.ensure();
            setRailPanel((prev) => (prev === want ? prev : want));
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Books flyout "keep open": a full page load with it open (a pick in the
    // framed Files column) leaves a same-tab flag; reopen it. Within the SPA
    // the flyout simply stays mounted across books — unless keep-open is off,
    // when a pick closes it. The Files flyout always comes back after a pick.
    useEffect(() => {
        let reopenBooks = false;
        let reopenFiles = false;
        try {
            reopenBooks = sessionStorage.getItem(BOOKS_REOPEN_KEY) === '1';
            reopenFiles = sessionStorage.getItem(BROWSE_REOPEN_KEY) === '1';
            sessionStorage.removeItem(BOOKS_REOPEN_KEY);
            sessionStorage.removeItem(BROWSE_REOPEN_KEY);
        } catch {
            /* private mode */
        }
        if (reopenFiles) setRailPanel('browse');
        else if (reopenBooks && booksKeepOpen()) setRailPanel('books');
    }, []);
    const prevBookRef = useRef(bookId);
    useEffect(() => {
        if (prevBookRef.current === bookId) return;
        prevBookRef.current = bookId;
        if (!booksKeepOpen()) setRailPanel((p) => (p === 'books' ? null : p));
    }, [bookId]);

    // The Reading log's open state lives in the address (?panel=readingLog),
    // so a reload or a shared link comes back with it open.
    useEffect(() => {
        if (railPanel === 'readingLog') void library.ensure();
        const url = new URL(location.href);
        const want = railPanel === 'readingLog' ? 'readingLog' : null;
        if (url.searchParams.get('panel') === want) return;
        if (want) url.searchParams.set('panel', want);
        else url.searchParams.delete('panel');
        history.replaceState(history.state, '', url);
        // bookId: switching books navigates to a new address without the param
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [railPanel, bookId]);

    // "Edit categories…" in a note's category picker
    useEffect(() => {
        const open = () => setRailPanel('noteCategories');
        document.addEventListener(OPEN_NOTE_CATEGORIES_EVENT, open);
        return () => document.removeEventListener(OPEN_NOTE_CATEGORIES_EVENT, open);
    }, []);

    // Close flyouts on outside click / Escape.
    useEffect(() => {
        if (!railPanel && !discover) return;
        const onDown = (e: MouseEvent) => {
            const t = e.target as HTMLElement;
            if (t.closest('.library-flyout, .extra-modes-flyout, .characters-flyout, .discover-flyout, .side-rail, .header-tools-overlay, .listen-clock, .note-tag-popover')) return;
            if (railPanel === 'settings' && store.get('settings-lock') === '1') return; // pinned open
            // Docked, the Books flyout stays open alongside the page (the rail button or Esc closes it)
            if (railPanel === 'books' && document.body.classList.contains('books-docked')) return;
            setRailPanel(null);
            setDiscover(null);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (railPanel === 'settings' && store.get('settings-lock') === '1') return; // pinned open
                setRailPanel(null);
                setDiscover(null);
            }
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [railPanel, discover]);

    // On a phone the tools menu and play options float as dialogs over the
    // viewer; only one opens at a time and a shared scrim dims the reader.
    const scrimVisible = isMobileLayout() && (toolsOpen || optionsOpen);
    const openTools = (v: boolean) => {
        if (v && isMobileLayout()) setOptionsOpen(false);
        setToolsOpen(v);
    };
    const openOptions = (v: boolean) => {
        if (v && isMobileLayout()) setToolsOpen(false);
        setOptionsOpen(v);
    };

    // --- content interactions ------------------------------------------------

    const showToast = useCallback((message: string) => {
        setToast(message);
        setTimeout(() => setToast((t) => (t === message ? '' : t)), 2000);
    }, []);
    toastRef.current = showToast;

    // The chrome flags (rail / header / bottom / progress / transport info /
    // second play button / covers), the transport bar's live height, the
    // book favicon, the fullscreen half of reading mode, wide-table scroll
    // boxes, the last-double-click rule and the cleared screen while playing.
    useChromeToggles(mobileMode, reader.updatePageFloat);
    useTransportHeightVar();
    useBookFavicon(reader.book?.coverUrl);
    useFullscreenReadingMode(readingMode, setReadingMode);
    useWideTables(reader.contentViewerRef, reader.currentChapterIndex, reader.loadingChapter);
    const lastClick = useLastClick({ bookId, viewerRef: reader.contentViewerRef, chapterIndex: reader.currentChapterIndex, loadingChapter: reader.loadingChapter });
    const setLastClick = lastClick.set;
    useImmersive({ playerRef: reader.playerRef, isPlaying: reader.isPlaying, tocOpen, setTocOpen, updatePageFloat: reader.updatePageFloat, showToast });

    /**
     * One-tap capture while listening. By the time you decide something was
     * worth keeping the reader has usually moved on, so this saves the sentence
     * before the current one as well. It never touches the player — playback
     * carries on through the whole thing.
     */
    const quickBookmark = useCallback(() => {
        if (!player) return;
        const sentences = player.sentences;
        const cur = sentences[player.currentIndex];
        if (!cur) return;
        const previous = player.currentIndex > 0 ? sentences[player.currentIndex - 1] : null;

        // Bookmarks are keyed by the DOM data-sentence value, which is not the
        // same number as the player's array position.
        const startIndex = (previous || cur).index;
        const endIndex = cur.index;

        // A second B on the same line takes the bookmark off again, so the one
        // key both marks and unmarks. Any bookmark whose span covers either end
        // of what this press would save counts as "the same line" — playback
        // may have moved on a sentence between the two presses.
        const existing = notes.bookmarkCovering(reader.currentChapterIndex, startIndex, endIndex);
        if (existing) {
            notes.removeBookmark(existing.id);
            showToast('Bookmark removed');
            return;
        }

        const text = [previous?.text, cur.text].filter(Boolean).join(' ').trim();
        if (
            !notes.addBookmark({
                chapterIndex: reader.currentChapterIndex,
                sentenceIndex: startIndex,
                sentenceEndIndex: endIndex,
                text: text.substring(0, 200) + (text.length > 200 ? '...' : ''),
                createdAt: new Date().toISOString(),
            })
        ) {
            showToast('Already bookmarked');
            return;
        }
        setBookmarkFlash(false);
        requestAnimationFrame(() => setBookmarkFlash(true));
        setTimeout(() => setBookmarkFlash(false), 900);
        showToast('Bookmark added');
    }, [player, notes, reader.currentChapterIndex, showToast]);

    // window.BookrRemote for the phone remote, plus the bookr:state events it
    // listens for (useReader's player callbacks report through remoteNotifyRef).
    useRemoteBridge({ bookId, reader, addNoteForSentence: notes.addNoteForSentence, quickBookmark });

    // Copying out of a reader-assembled code listing gives one line per line,
    // not the blank-line-between-paragraphs text the browser would produce.
    useEffect(() => {
        const viewer = reader.contentViewerRef.current;
        if (!viewer) return;
        viewer.addEventListener('copy', onCodeCopy);
        return () => viewer.removeEventListener('copy', onCodeCopy);
    }, [reader.contentViewerRef]);

    // Tools ▸ Re-import: run the sentence processor over this book again
    // (server-side, localhost only), then come back to the same line.
    // Sentence numbers change, so the page reloads rather than patching the
    // chapter in place — notes, TOC counts and progress all follow.
    const reimportBusy = useRef(false);
    const reimport = useCallback(async () => {
        if (reimportBusy.current) return;
        if (!await confirmDialog('Re-import this book?\n\nThe sentence processor runs over every chapter again. Notes, bookmarks and your place are carried across by matching their text.')) return;
        reimportBusy.current = true;
        showToast('Re-importing…');
        const chapterIndex = reader.currentChapterIndex;
        try {
            const data = await API.reimportBook(bookId, { chapterIndex, sentenceIndex: player?.getCurrentIndex() || 0 });
            const pos = (data.position as { chapterIndex: number; sentenceIndex: number } | undefined) || { chapterIndex, sentenceIndex: 0 };
            const changed = Number(data.chaptersChanged) || 0;
            showToast(`Re-imported: ${data.before} → ${data.after} sentences, ${changed} chapter${changed === 1 ? '' : 's'} changed`);
            setTimeout(() => {
                location.hash = `ch=${pos.chapterIndex}&s=${pos.sentenceIndex}`;
                location.reload();
            }, 900);
        } catch (err) {
            showToast(`Re-import failed: ${(err as Error).message}`);
            reimportBusy.current = false;
        }
    }, [bookId, player, reader.currentChapterIndex, showToast]);

    // Mark bookmarked sentences in the current chapter with an in-text indicator.
    useEffect(() => {
        const els = reader.sentenceElementsRef.current;
        els.forEach((el) => el.classList.remove('bookmarked', 'bookmark-start'));
        for (const bm of notes.getBookmarksForChapter(reader.currentChapterIndex)) {
            const start = bm.sentenceIndex;
            const end = bm.sentenceEndIndex ?? bm.sentenceIndex;
            let isFirst = true;
            // Elements are sorted by data-sentence, so the first match is the start.
            for (const el of els) {
                const ds = parseInt(el.dataset.sentence ?? '');
                if (ds >= start && ds <= end) {
                    el.classList.add('bookmarked');
                    if (isFirst) {
                        el.classList.add('bookmark-start');
                        isFirst = false;
                    }
                }
            }
        }
    }, [notes.bookmarks, reader.currentChapterIndex, reader.loadingChapter, reader.sentenceElementsRef]);

    // The selection-aware context-menu actions and the bb / rr chords; the
    // in-text marks and the pointer gestures that make them (Ctrl+click,
    // Shift+drag, a click on a mark bar opens the note dialog).
    // The margin: those same notes, beside the lines they were written
    // about, with the blank space between them as somewhere to write more.
    const margin = useMargin({ reader, notes, reports: reports.margin });
    const sentenceActions = useSentenceActions({
        bookId,
        reader,
        notes,
        integrations,
        showToast,
        openNoteModal: setNoteDraft,
        quickBookmark,
        margin,
    });
    const { captureSelection, handleContextAction } = sentenceActions;
    useSentenceMarks({
        reader,
        notes,
        onAnnotate: sentenceActions.noteOnSentence,
    });
    // Bookmarks drawn as flags in the margin instead of bars in the text —
    // the alternative mode behind Settings → "Bookmarks in the margin". A
    // flag is the bar moved into the margin, so clicking it does what
    // clicking the bar does: a note about the sentence.
    const gutter = useBookmarkGutter({ reader, notes, onAnnotate: sentenceActions.noteOnSentence, showToast });

    // Delegated content-viewer listeners. Delegated rather than per-element so
    // they survive the decoration passes that rebuild sentence markup.
    useEffect(() => {
        const viewer = reader.contentViewerRef.current;
        if (!viewer) return;

        let longPressTimer: ReturnType<typeof setTimeout> | null = null;
        const cancelLongPress = () => {
            if (longPressTimer) clearTimeout(longPressTimer);
            longPressTimer = null;
        };

        const openMenu = (sentence: SentenceElement, x: number, y: number) => {
            cancelLongPress();
            captureSelection(sentence);
            setContextMenu({ x, y });
        };

        const onDblClick = (e: MouseEvent) => {
            const target = e.target as HTMLElement;

            // Double-clicking a page marker opens the source PDF at that page.
            // pdf2htmlEX stores the physical page as a *hex* data-page-no on the
            // inner .pf element, which is exactly what #page=N expects.
            const marker = target.closest('.page-marker');
            if (marker) {
                const container = marker.closest('.page-container');
                const book = reader.book;
                if (!container || !book || book.type !== 'pdf' || !book.originalFilename) return;
                let physicalPage: number | null = null;
                const pf = container.querySelector('.pf[data-page-no]');
                if (pf) {
                    const parsed = parseInt(pf.getAttribute('data-page-no') ?? '', 16);
                    if (!isNaN(parsed)) physicalPage = parsed;
                }
                if (physicalPage === null) {
                    const dp = parseInt(container.getAttribute('data-page') ?? '', 10);
                    if (!isNaN(dp)) physicalPage = dp;
                }
                if (physicalPage === null) return;
                e.preventDefault();
                window.getSelection()?.removeAllRanges();
                window.open(lib(`/library/${encodeURIComponent(book.id)}/${encodeURIComponent(book.originalFilename)}#page=${physicalPage}`), '_blank');
                return;
            }

            const el = target.closest('[data-sentence]') as SentenceElement | null;
            if (!el) return;
            // The book's one "last clicked" spot: a rule above this sentence, kept on the account.
            const ds = parseInt(el.dataset.sentence ?? '');
            if (!isNaN(ds)) setLastClick(reader.currentChapterIndex, ds);
            if (reader.movePlayPositionTo(el)) e.preventDefault();
        };

        const onContextMenu = (e: MouseEvent) => {
            const el = (e.target as HTMLElement).closest('[data-sentence]') as SentenceElement | null;
            if (!el) return;
            e.preventDefault();
            openMenu(el, e.clientX, e.clientY);
        };

        const onMouseDown = (e: MouseEvent) => {
            // Shift+drag paints a run of sentences into a bookmark (useSentenceMarks)
            if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) return;
            const el = (e.target as HTMLElement).closest('[data-sentence]') as SentenceElement | null;
            if (el && e.button === 0) longPressTimer = setTimeout(() => openMenu(el, e.clientX, e.clientY), 700);
        };
        const onTouchStart = (e: TouchEvent) => {
            const el = (e.target as HTMLElement).closest('[data-sentence]') as SentenceElement | null;
            const touch = e.touches[0];
            if (el && touch) longPressTimer = setTimeout(() => openMenu(el, touch.clientX, touch.clientY), 700);
        };

        viewer.addEventListener('dblclick', onDblClick);
        viewer.addEventListener('contextmenu', onContextMenu);
        viewer.addEventListener('mousedown', onMouseDown);
        viewer.addEventListener('mouseup', cancelLongPress);
        viewer.addEventListener('mouseleave', cancelLongPress);
        viewer.addEventListener('touchstart', onTouchStart, { passive: true });
        viewer.addEventListener('touchend', cancelLongPress);
        viewer.addEventListener('touchmove', cancelLongPress);

        return () => {
            cancelLongPress();
            viewer.removeEventListener('dblclick', onDblClick);
            viewer.removeEventListener('contextmenu', onContextMenu);
            viewer.removeEventListener('mousedown', onMouseDown);
            viewer.removeEventListener('mouseup', cancelLongPress);
            viewer.removeEventListener('mouseleave', cancelLongPress);
            viewer.removeEventListener('touchstart', onTouchStart);
            viewer.removeEventListener('touchend', cancelLongPress);
            viewer.removeEventListener('touchmove', cancelLongPress);
        };
    }, [captureSelection, reader, setLastClick]);

    // --- scroll & wheel ------------------------------------------------------

    useEffect(() => {
        const area = reader.contentAreaRef.current;
        if (!area) return;
        let ticking = false;
        const onScroll = () => {
            if (ticking) return;
            ticking = true;
            requestAnimationFrame(() => {
                ticking = false;
                toc.updateSpy();
                reader.updatePageFloat();
                setJumpTopVisible(area.scrollTop >= area.clientHeight);
            });
        };
        area.addEventListener('scroll', onScroll, { passive: true });
        return () => area.removeEventListener('scroll', onScroll);
    }, [reader, toc]);

    // Ctrl+scroll zooms the content instead of the whole page.
    useEffect(() => {
        const area = reader.contentAreaRef.current;
        if (!area) return;
        const onWheel = (e: WheelEvent) => {
            if (!e.ctrlKey) return;
            e.preventDefault();
            setZoom(zoom + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
        };
        area.addEventListener('wheel', onWheel, { passive: false });
        return () => area.removeEventListener('wheel', onWheel);
    }, [reader, setZoom, zoom]);

    /**
     * Auto advance/retreat: the reader must first reach the very edge of a
     * section, then keep scrolling *past* it. Extra wheel travel accumulates
     * once already pinned at the boundary and only jumps past a threshold — so
     * reaching the end of a section is not enough on its own. Skipped during
     * playback, where the player owns chapter transitions.
     */
    // Momentum guard: after a section change, wheel events keep arriving
    // (trackpad inertia, a free-spinning wheel) until the reader lets go.
    const wheelSwallow = useRef({ since: -Infinity, last: 0 });
    useEffect(() => {
        const area = reader.contentAreaRef.current;
        if (!area) return;
        let overscroll = 0;
        let resetTimer: ReturnType<typeof setTimeout> | undefined;

        const onWheel = (e: WheelEvent) => {
            if (e.ctrlKey) return; // Ctrl+scroll is content zoom, not navigation
            // One-page PDF mode always turns pages on overscroll — it is the
            // only way past the page with a wheel, whatever "Auto-scroll
            // sections" says.
            const paged = reader.pdfView.isPaged();
            // The wheel's leftover momentum from the push that changed section
            // would otherwise scroll the new one straight away from its edge:
            // swallow the stream until it pauses (or for WHEEL_SWALLOW_MAX_MS).
            const now = performance.now();
            const sw = wheelSwallow.current;
            if (reader.autoAdvancePending.current && now - sw.since > WHEEL_SWALLOW_MAX_MS) sw.since = now;
            const streaming = now - sw.last < WHEEL_QUIET_MS && now - sw.since < WHEEL_SWALLOW_MAX_MS;
            sw.last = now;
            if (reader.autoAdvancePending.current || streaming) {
                e.preventDefault();
                return;
            }
            if (!reader.autoAdvance && !paged) return;
            if (reader.isPlaying || !reader.chapters.length) return;

            // Normalize to pixels: Firefox mouse wheels report lines, some
            // devices report pages.
            let dy = e.deltaY;
            if (e.deltaMode === 1) dy *= 40;
            else if (e.deltaMode === 2) dy *= area.clientHeight;

            // The 8px tolerance absorbs fractional rounding at browser/OS zoom
            // levels, where scrollTop can max out a few pixels short.
            const { atBottom, atTop } = reader.pdfView.contentEdges();

            // In slide-show mode the unit of travel is the section, not the
            // chapter: overscroll steps one slide, and step() itself carries
            // on into the neighbouring chapter at the edges.
            const slides = slideshow.isEnabled();

            if (dy > 0 && atBottom && (slides || paged || reader.currentChapterIndex < reader.chapters.length - 1)) {
                overscroll += dy;
                if (overscroll >= OVERSCROLL_THRESHOLD) {
                    overscroll = 0;
                    if (slides) slideshow.step(1);
                    else if (paged) reader.pdfView.step(1);
                    else reader.autoJumpToChapter(reader.currentChapterIndex + 1, false);
                }
            } else if (dy < 0 && atTop && (slides || paged || reader.currentChapterIndex > 0)) {
                overscroll += dy;
                if (overscroll <= -OVERSCROLL_THRESHOLD) {
                    overscroll = 0;
                    if (slides) slideshow.step(-1);
                    else if (paged) reader.pdfView.step(-1, true);
                    else reader.autoJumpToChapter(reader.currentChapterIndex - 1, true);
                }
            } else {
                overscroll = 0;
            }

            // A long pause forgets a partial push, but the window is generous
            // enough that slow notch-by-notch ticks still add up.
            clearTimeout(resetTimer);
            resetTimer = setTimeout(() => {
                overscroll = 0;
            }, OVERSCROLL_IDLE_RESET_MS);
        };
        area.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            area.removeEventListener('wheel', onWheel);
            clearTimeout(resetTimer);
        };
    }, [reader, slideshow.isEnabled, slideshow.step]);

    // --- settings search (Ctrl+K) --------------------------------------------
    // The registry's rows are remote controls for the owners below; hand them
    // over every render so the dialog always reads and writes the live ones.
    const settingsSearch = useSettingsSearch();
    useEffect(() =>
        registerLiveSettings({
            player,
            reader,
            voices,
            sleep,
            listen,
            noRead: { skipping: noRead.skipping, setSkipping: noRead.setSkipping },
            slideshow,
            opacity: { value: opacity, set: setOpacity },
        }),
    );

    // --- letter shortcuts (f h u; aa dd cc ee gg ll nn ss tt) ------------------
    // Every entry goes through the same function the button or checkbox goes
    // through, which is what keeps a shortcut from drifting from the control
    // it stands for. Off switch: Play options ▸ Scrolling ▸ "Letter keys".
    useLetterShortcuts({
        followScroll: () => reader.setFollowScroll(!reader.followScroll),
        shelf: () => toggleReaderRail('board'),
        playOptions: () => openOptions(!optionsOpen),
        back5: () => reader.jumpSentences(-5),
        forward5: () => reader.jumpSentences(5),
        settings: () => toggleReaderRail('settings'),
        browse: () => toggleReaderRail('browse'),
        glance: glance.toggle,
        books: () => toggleReaderRail('books'),
        notes: () => setPanel(panel === 'notes' ? null : 'notes'),
        // Open the search panel with the cursor in its box; already open, just
        // take the cursor back to the box.
        search: () => {
            setPanel('search');
            requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.search-sidebar .search-input')?.focus());
        },
        toc: () => setTocOpen((v) => !v),
    });

    // --- keyboard ------------------------------------------------------------

    const [speedFlash, setSpeedFlash] = useState<string | null>(null);
    const speedFlashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!player) return;

            if (e.key === 'Escape') {
                if (shortcutsOpen) return setShortcutsOpen(false);
                if (titlesOnly !== 'off') return setTitlesOnly('off');
                if (readingMode) return setReadingMode(false);
                if (panel) return setPanel(null);
            }

            if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                if (isTyping(e.target)) return;
                e.preventDefault();
                setShortcutsOpen((v) => !v);
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
                e.preventDefault();
                setPanel('search');
                return;
            }

            if (isTyping(e.target)) return;

            // Slide-show navigation. Alt+arrows step sections without
            // disturbing the plain arrows (which move the play position), and
            // 1 is the Continue button under the thumb — a single key,
            // reachable from a presenter remote that sends digits. 2 and 3
            // are "say that again": drop back five or ten sentences. 7 goes
            // back to the top of the section in front of you.
            if (slideshow.isEnabled() && !e.ctrlKey && !e.metaKey) {
                if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
                    e.preventDefault();
                    slideshow.step(e.key === 'ArrowRight' ? 1 : -1);
                    return;
                }
                if (!e.altKey && e.key === '1') {
                    e.preventDefault();
                    slideshow.advance();
                    return;
                }
                if (!e.altKey && (e.key === '2' || e.key === '3')) {
                    e.preventDefault();
                    reader.replaySentences(e.key === '2' ? 5 : 10);
                    return;
                }
                if (!e.altKey && e.key === '7') {
                    e.preventDefault();
                    reader.contentAreaRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    return;
                }
            }

            // Ctrl+PgDn / Ctrl+PgUp page the reading column by one screen,
            // keeping a couple of lines of overlap. Instant on purpose — a
            // smooth animation between screens is what makes paging feel slow.
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'PageDown' || e.key === 'PageUp')) {
                const area = reader.contentAreaRef.current;
                if (area) {
                    e.preventDefault();
                    const dir = e.key === 'PageDown' ? 1 : -1;
                    area.scrollTop = screenScrollTarget(area.scrollTop, area.scrollHeight, area.clientHeight, dir);
                    return;
                }
            }

            // Alt+PgDn / Alt+PgUp turn to the neighbouring PDF page and read
            // it — paging and playback in one key. Works in every PDF view
            // mode, not only Single page.
            if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'PageDown' || e.key === 'PageUp')) {
                e.preventDefault();
                reader.pageJumpAndPlay(e.key === 'PageDown' ? 1 : -1);
                return;
            }

            if ((e.key === ' ' || e.code === 'Space') && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault(); // stop the default page-scroll
                player.togglePlay();
                return;
            }

            // bb / rr save whatever is selected; with nothing selected a lone B
            // bookmarks where playback has reached and a lone R rewinds 5 sentences.
            if ((e.key === 'b' || e.key === 'B' || e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                sentenceActions.onSaveKey(e.key.toLowerCase() as 'b' | 'r');
                return;
            }

            // xx silences a line (the selection, or the one playing). Always
            // the doubled key: a stray x must not put a sentence on the list.
            if ((e.key === 'x' || e.key === 'X') && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                sentenceActions.onNoReadKey();
                return;
            }

            if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                player.toggleMuted();
                forceRender((n) => n + 1);
                return;
            }

            // + / - step the local playback speed through the same options as
            // the Playback dropdown (= counts as +, so no Shift needed).
            if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '+' || e.key === '=' || e.key === '-')) {
                e.preventDefault();
                const dir = e.key === '-' ? -1 : 1;
                const idx = PLAYBACK_SPEEDS.indexOf(player.playbackSpeed) + dir;
                if (idx >= 0 && idx < PLAYBACK_SPEEDS.length) {
                    player.setPlaybackSpeed(PLAYBACK_SPEEDS[idx]);
                    forceRender((n) => n + 1);
                }
                setSpeedFlash(`${player.playbackSpeed}x`);
                clearTimeout(speedFlashTimer.current);
                speedFlashTimer.current = setTimeout(() => setSpeedFlash(null), 900);
                return;
            }

            // Arrow navigation: ←/→ jump 5, Shift+←/→ move one (single steps
            // cross chapter boundaries, like the transport buttons). Ctrl+arrow
            // does the same as a bare arrow, for when a modifier is easier to reach.
            if (reader.keyboardNav && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && !e.metaKey) {
                e.preventDefault();
                const back = e.key === 'ArrowLeft';
                if (e.shiftKey) (back ? reader.prevSentence : reader.nextSentence)();
                else reader.jumpSentences(back ? -5 : 5);
                return;
            }

            // One-page PDF mode: PgDn/↓ at the foot of the page turns to the
            // next, PgUp/↑ at the head turns back; step() carries on into the
            // neighbouring section at the ends, as the section advance below
            // does. The page's own edge counts, not just the scroll edge — on
            // a section's last page the section-end card sits below the page
            // and would otherwise block PgDn until it had been scrolled past.
            if (!e.ctrlKey && !e.metaKey && !e.altKey && !reader.autoAdvancePending.current && reader.pdfView.isPaged()) {
                const { atBottom, atTop } = reader.pdfView.contentEdges();
                if ((e.key === 'PageDown' || e.key === 'ArrowDown') && (atBottom || reader.pdfView.pageEdgeInView(1))) {
                    if (reader.pdfView.step(1)) e.preventDefault();
                    return;
                }
                if ((e.key === 'PageUp' || e.key === 'ArrowUp') && (atTop || reader.pdfView.pageEdgeInView(-1))) {
                    if (reader.pdfView.step(-1, true)) e.preventDefault();
                    return;
                }
            }

            // Keyboard section advance, for readers who scroll by keyboard.
            const area = reader.contentAreaRef.current;
            if (area && reader.autoAdvance && !reader.autoAdvancePending.current && !reader.isPlaying && reader.chapters.length && !e.ctrlKey && !e.metaKey && !e.altKey) {
                const { atBottom, atTop } = reader.pdfView.contentEdges();
                if ((e.key === 'PageDown' || e.key === 'ArrowDown') && atBottom && reader.currentChapterIndex < reader.chapters.length - 1) {
                    e.preventDefault();
                    reader.autoJumpToChapter(reader.currentChapterIndex + 1, false);
                } else if ((e.key === 'PageUp' || e.key === 'ArrowUp') && atTop && reader.currentChapterIndex > 0) {
                    e.preventDefault();
                    reader.autoJumpToChapter(reader.currentChapterIndex - 1, true);
                }
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [player, sentenceActions, reader, panel, readingMode, titlesOnly, setPanel, shortcutsOpen, slideshow.isEnabled, slideshow.step, slideshow.advance]);

    // --- URL setting overrides for shared links ------------------------------
    // ?speed, ?serverSpeed, ?volume, ?mute, ?sleep win over saved settings for
    // this page load. (Position — ?chapter/?sentenceIndex — is handled in useReader.)
    const appliedOverrides = useRef(false);
    useEffect(() => {
        if (!player || appliedOverrides.current) return;
        appliedOverrides.current = true;
        const qs = new URLSearchParams(location.search);

        const s = parseFloat(qs.get('speed') ?? '');
        if (Number.isFinite(s) && s > 0) player.setPlaybackSpeed(s);

        const ss = parseFloat(qs.get('serverSpeed') ?? '');
        if (Number.isFinite(ss) && ss > 0) player.setServerSpeed(ss);

        if (qs.has('volume')) {
            let vol = parseFloat(qs.get('volume') ?? '');
            if (Number.isFinite(vol)) {
                if (vol > 1) vol = vol / 100; // accept 0–100 or 0–1
                player.setVolume('master', Math.min(1, Math.max(0, vol)));
            }
        }
        if (qs.has('mute')) {
            const v = (qs.get('mute') || '').toLowerCase();
            player.setMuted(v === '' || v === '1' || v === 'true' || v === 'yes' || v === 'on');
        }
        const sleepMins = parseInt(qs.get('sleep') ?? '', 10);
        if (Number.isFinite(sleepMins) && sleepMins > 0) sleep.start(sleepMins);
        forceRender((n) => n + 1);
    }, [player, sleep]);

    // Auto-run this book's companion script once, if the user opted in.
    useEffect(() => {
        if (!isLocalhost() || !bookId) return;
        void API.getCompanion(bookId)
            .then((c) => {
                setCompanionHasScript(!!c.script?.trim());
                if (c.autorun && c.script?.trim()) void API.runCompanion(bookId).catch(() => undefined);
            })
            .catch(() => undefined);
    }, [bookId]);

    // --- helpers -------------------------------------------------------------

    const navigateTo = useCallback(
        (chapterIndex: number, sentenceIndex: number) => {
            reader.recordJump();
            const els = reader.sentenceElementsRef.current;
            if (chapterIndex === reader.currentChapterIndex) {
                // Same chapter: the sentence index is a data-sentence id, which
                // is not the player's array position.
                const el = els.find((e) => parseInt(e.dataset.sentence ?? '') === sentenceIndex) ?? null;
                if (el && reader.movePlayPositionTo(el)) {
                    reader.highlightSentence(reader.playerRef.current?.getCurrentIndex() ?? 0, true);
                    return;
                }
            }
            void reader.loadChapter(chapterIndex, sentenceIndex);
            if (window.innerWidth < 768) setPanel(null);
        },
        [reader, setPanel],
    );

    // Photoreading: the skim mode (timed page-turns, scrubbers; gates the
    // saved position while on) and the wizard sessions whose step decides
    // whether the pages fly. The step is read through a ref at the moment the
    // mode opens, so the two hooks need no order between them.
    const prStepRef = useRef<string | null>(null);
    const prMode = usePhotoreadMode({ reader, getStep: () => prStepRef.current });
    const photoread = usePhotoread({
        bookId,
        reader,
        notes,
        selection: sentenceActions,
        getChapterTitle,
        toast: showToast,
        onNavigate: navigateTo,
        // Only the PhotoRead step wants pages flying past; the other four are
        // for reading the guide, surveying, or writing.
        onStepChange: (step) => {
            if (!prMode.activeRef.current) return;
            prMode.run(step === 'photoread');
        },
        panelOpen: panel === 'photoread',
        showPanel: () => setPanel('photoread'),
        hidePanel: () => setPanelState((p) => (p === 'photoread' ? null : p)),
    });
    prStepRef.current = photoread.step;

    // Arrange notes: the book's notes on a board over the reading pane
    // (chapter chips, a column of cards, lines and drawing). The mode and
    // the chapter shown are mirrored into the address.
    const arrangeNotes = useArrangeNotes({ bookId, ready: !!reader.book && !reader.loadingChapter });

    const findNounInChapter = useCallback(
        (noun: ProperNoun) => {
            const viewer = reader.contentViewerRef.current;
            if (!viewer) return;
            viewer.querySelectorAll('.noun-highlight').forEach((el) => el.classList.remove('noun-highlight'));
            for (const sentIdx of noun.sentences ?? []) {
                viewer.querySelector(`[data-sentence="${sentIdx}"]`)?.classList.add('noun-highlight');
            }
            if (noun.sentences?.length) navigateTo(reader.currentChapterIndex, noun.sentences[0]);
        },
        [navigateTo, reader],
    );

    const accountClick = useCallback(async () => {
        if (user?.local) {
            location.href = '/login';
            return;
        }
        if (!await confirmDialog('Log out?')) return;
        await API.logout();
        location.href = '/login';
    }, [user]);

    const chapterCurrent = reader.total > 0 ? reader.current + 1 : 0;
    const chapterStart = reader.chapters[reader.currentChapterIndex]?.startSentence || 0;
    const bookCurrent = reader.total > 0 ? chapterStart + reader.current + 1 : chapterStart;

    const discoverKey = useMemo<DiscoverKey | null>(() => (discover === 'author' || discover === 'similar' || discover === 'reviews' ? discover : null), [discover]);

    if (reader.fatalError) {
        return <ErrorModal message={reader.fatalError} kind="fatal" onClose={() => {}} onStarted={async () => false} />;
    }

    return (
        <div className="reader-layout">
            <DropImportOverlay />
            {/* Dims the viewer behind a mobile dialog; tap to dismiss. */}
            <div
                id="mobileScrim"
                className={`mobile-scrim${scrimVisible ? '' : ' hidden'}`}
                aria-hidden="true"
                onClick={() => {
                    setToolsOpen(false);
                    setOptionsOpen(false);
                }}
            />

            <ReaderRail
                open={railPanel}
                tocOpen={tocOpen}
                boardHasItems={library.hasBoardItems}
                bottomShelfHasItems={library.hasBottomShelfItems}
                toreadHasItems={!!toreadStore.items?.length}
                hasCollection={!!collectionChoice.collectionId}
                user={user}
                onToggle={(p) => {
                    if (p !== 'toc') void library.ensure();
                    toggleRail(p);
                }}
                onAccountClick={accountClick}
                slideshow={{ enabled: slideshow.view.enabled, available: slideshow.view.available, title: slideshow.railTitle, onToggle: slideshow.toggle }}
            />

            {railPanel === 'library' && <LibraryFlyout books={library.books} loading={library.loading} currentBookId={bookId} style={flyoutStyle} onBoard={library.setBoard} />}
            {railPanel === 'board' && (
                <ShelfFlyout books={library.books} loading={library.loading} currentBookId={bookId} style={wideStyle} onBoard={library.setBoard} onBoardNote={library.setBoardNote} onOpenCompanion={setCompanionFor} />
            )}
            {railPanel === 'bottomShelf' && <BottomShelfFlyout books={library.books} loading={library.loading} currentBookId={bookId} style={wideStyle} />}
            {railPanel === 'collections' && <CollectionsFlyout books={library.books} currentBookId={bookId} style={flyoutStyle} />}
            {railPanel === 'chapters' && (
                <ChaptersFlyout
                    currentBookId={bookId}
                    style={wideStyle}
                    onJump={(c) => {
                        setRailPanel(null);
                        reader.recordJump();
                        if (c.page) void reader.goToPage(c.page);
                        else void reader.loadChapter(c.chapterIndex ?? c.index ?? 0, c.sentenceIndex || 0);
                    }}
                />
            )}
            {railPanel === 'toread' && (
                <ToreadFlyout
                    bookId={bookId}
                    chapters={reader.chapters}
                    style={flyoutStyle}
                    linkFor={tocNav.linkFor}
                    goHref={(href) => tocNav.goHref(href)}
                    onLoadChapter={(idx) => {
                        reader.recordJump();
                        void reader.loadChapter(idx);
                    }}
                    toast={showToast}
                    onClose={() => setRailPanel(null)}
                />
            )}
            {railPanel === 'extra' && (
                <ExtraModesFlyout
                    boardHasItems={library.hasBoardItems}
                    bottomShelfHasItems={library.hasBottomShelfItems}
                    photoreadActive={photoreadActive}
                    onPick={(which) => {
                        void library.ensure();
                        setRailPanel(which);
                    }}
                    onPhotoread={() => {
                        setRailPanel(null);
                        document.dispatchEvent(new CustomEvent(PHOTOREAD_TOGGLE_EVENT));
                    }}
                />
            )}
            {/* Always mounted: their framed Files pages keep their folder across closings */}
            <BrowseFlyout open={railPanel === 'browse'} style={wideStyle} onClose={() => setRailPanel((p) => (p === 'browse' ? null : p))} />
            <BooksFlyout
                open={railPanel === 'books'}
                style={flyoutStyle}
                books={library.books}
                refreshBooks={library.refresh}
                currentBookId={bookId}
                onClose={() => setRailPanel((p) => (p === 'books' ? null : p))}
            />
            {railPanel === 'readingLog' && <ReadingLogFlyout books={library.books} currentBookId={bookId} style={flyoutStyle} />}
            {railPanel === 'noteCategories' && <NoteCategoriesFlyout notes={notes.notes} onNavigate={navigateTo} style={flyoutStyle} />}
            <NoteTagPopover noteById={notes.noteById} setNoteTag={notes.setNoteTag} />
            {railPanel === 'stats' && <StatsFlyout loadChart={listen.loadChart} style={flyoutStyle} />}
            {railPanel === 'settings' && <SettingsFlyout style={flyoutStyle} />}
            {discoverKey && (
                <DiscoverFlyout
                    which={discoverKey}
                    book={reader.book}
                    style={flyoutStyle}
                    onBookUpdate={() => {
                        /* saved values are folded into the book record by the editor */
                    }}
                />
            )}
            {discover === 'characters' && <CharactersFlyout bookId={bookId} bookTitle={reader.book?.title ?? ''} style={flyoutStyle} onAvatarsChanged={hud.refreshAvatars} />}

            <div className="reader-column">
                <ReaderHeader
                    reader={reader}
                    user={user}
                    onAccountClick={accountClick}
                    toolsOpen={toolsOpen}
                    setToolsOpen={openTools}
                    debugRowOpen={debugRowOpen}
                    setDebugRowOpen={setDebugRowOpen}
                    tocOpen={tocOpen}
                    toggleToc={() => setTocOpen((v) => !v)}
                    panel={panel}
                    setPanel={setPanel}
                    learnOpen={learn.open}
                    onToggleLearn={learn.toggle}
                    discover={discover}
                    setDiscover={setDiscover}
                    zoom={zoom}
                    setZoom={setZoom}
                    opacity={opacity}
                    setOpacity={setOpacity}
                    readingMode={readingMode}
                    setReadingMode={setReadingMode}
                    titlesOnly={titlesOnly}
                    setTitlesOnly={setTitlesOnly}
                    mobileMode={mobileMode}
                    setMobileMode={setMobileMode}
                    onOpenShortcuts={() => setShortcutsOpen(true)}
                    onOpenGenerateAudio={() => setGenerateAudioOpen(true)}
                    onOpenCompanion={() => reader.book && setCompanionFor(reader.book)}
                    onOpenBookInfo={() => setPanel(panel === 'bookInfo' ? null : 'bookInfo')}
                    onOpenShare={() => setShareOpen(true)}
                    onReimport={reimport}
                    companionHasScript={companionHasScript}
                    onBookSearch={bookSearch}
                    onPreviewDeck={hud.previewDeck}
                    speakingAvatarMode={hud.mode}
                    cycleSpeakingAvatar={hud.cycle}
                />

                <div className="reader-main">
                    <NounsSidebar open={panel === 'nouns'} bookId={bookId} nouns={reader.nouns} chapterIndex={reader.currentChapterIndex} onNavigate={navigateTo} onFindInChapter={findNounInChapter} />

                    <TocSidebar
                        open={tocOpen}
                        onClose={() => setTocOpen(false)}
                        bookId={bookId}
                        book={reader.book}
                        chapters={reader.chapters}
                        entries={toc.entries}
                        activeId={toc.activeId}
                        ancestors={toc.ancestors}
                        proxyId={toc.proxyId}
                        isVisible={toc.isVisible}
                        isCollapsed={toc.isCollapsed}
                        toggleCollapse={toc.toggleCollapse}
                        durationFor={toc.durationFor}
                        numberOf={toc.numberOf}
                        numbers={toc.numbers}
                        toggleNumbers={toc.toggleNumbers}
                        ghost={toc.ghost}
                        toggleGhost={toc.toggleGhost}
                        nowrap={toc.nowrap}
                        toggleNowrap={toc.toggleNowrap}
                        highlightScrollTick={toc.highlightScrollTick}
                        depth={toc.depth}
                        setDepth={toc.setDepth}
                        onSelect={tocNav.go}
                        linkFor={tocNav.linkFor}
                        onToast={showToast}
                        summarisedChapters={summaries.summarisedIndexes}
                        reportedChapters={reports.reportedIndexes}
                    />

                    <div className="content-wrap">
                        {/* Translucent corner buttons: rail + header away (top-left), app lifted 100px (bottom-left) */}
                        <CornerButtons />
                        <main ref={reader.contentAreaRef as React.RefObject<HTMLElement>} className="content-area">
                            {/* Slide-show bar and foot: only rendered in slide mode. */}
                            <SlideBar slideshow={slideshow} />
                            {/* The chapter's HTML is injected imperatively by
                                useReader — React must not own these children. */}
                            {/* style.zoom is set imperatively by usePdfView
                                (a fit is a zoom), so it is not a prop here. */}
                            <div ref={reader.contentViewerRef} className="content-viewer" style={{ opacity: opacity / 100 }} />
                            {/* The sticky foot: the slide band (slide mode only)
                                and the ask / report row (both modes). */}
                            <ReaderFoot onOpenAsk={ask.openAsk} onReport={() => setReportProblemOpen(true)}>
                                <SlideFoot slideshow={slideshow} />
                            </ReaderFoot>
                        </main>
                        {/* Over the pane rather than in place of it: the reading
                            column keeps its scroll position for the way back. */}
                        {arrangeNotes.active && (
                            <NotesBoardView
                                bookId={bookId}
                                bookTitle={reader.book?.title ?? ''}
                                chapters={reader.chapters}
                                notes={notes.notes}
                                chapter={arrangeNotes.chapter}
                                onChapter={arrangeNotes.setChapter}
                                onClose={() => arrangeNotes.setMode(false)}
                                onNavigate={(ch, s) => {
                                    arrangeNotes.setMode(false);
                                    navigateTo(ch, s);
                                }}
                                toast={showToast}
                            />
                        )}

                        {/* Illustrations for the current slide, beside the text;
                            empty and hidden outside slide mode. */}
                        <SlideMedia slideshow={slideshow} />

                        <BookmarkGutter gutter={gutter} />
                        <MarginColumn margin={margin} />

                        <GlancePane glance={glance} />

                        {reader.pageBadge && (
                            <div id="pageFloat" className="page-float" title="Page currently in view">
                                {reader.pageBadge}
                            </div>
                        )}

                        {/* Page turns for the one-page PDF mode; hidden otherwise */}
                        <button
                            type="button"
                            id="pdfPrevPage"
                            className={`pdf-page-nav pdf-page-nav-prev${reader.pdfView.paged ? '' : ' hidden'}`}
                            title="Previous page (PgUp at the top of the page)"
                            aria-label="Previous page"
                            disabled={reader.pdfView.nav.prevDisabled}
                            onClick={() => reader.pdfView.step(-1)}
                        >
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="15 18 9 12 15 6" />
                            </svg>
                        </button>
                        <button
                            type="button"
                            id="pdfNextPage"
                            className={`pdf-page-nav pdf-page-nav-next${reader.pdfView.paged ? '' : ' hidden'}`}
                            title="Next page (PgDn at the bottom of the page)"
                            aria-label="Next page"
                            disabled={reader.pdfView.nav.nextDisabled}
                            onClick={() => reader.pdfView.step(1)}
                        >
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="9 18 15 12 9 6" />
                            </svg>
                        </button>

                        <SpeakingAvatar hud={hud} />

                        {speedFlash && <div className="speed-flash show">{speedFlash}</div>}

                    </div>

                    <ImagesSidebar open={panel === 'images'} bookId={bookId} onNavigate={navigateTo} />
                    <CodeSidebar
                        open={panel === 'code'}
                        bookId={bookId}
                        chapters={reader.chapters}
                        chapterIndex={reader.currentChapterIndex}
                        viewerRef={reader.contentViewerRef}
                        onNavigate={navigateTo}
                    />
                    <SearchSidebar open={panel === 'search'} bookId={bookId} chapters={reader.chapters} onNavigate={navigateTo} />
                    <BookmarksSidebar open={panel === 'bookmarks'} bookmarks={notes.bookmarks} onRemove={notes.removeBookmark} onNavigate={navigateTo} />
                    <RememberSidebar open={panel === 'remember'} remember={notes.remember} onRemove={notes.removeRemember} onNavigate={navigateTo} />
                    <NoReadSidebar open={panel === 'noRead'} noRead={noRead} getChapterTitle={getChapterTitle} onNavigate={navigateTo} onClose={() => setPanel(null)} />
                    <PhotoreadSidebar open={panel === 'photoread'} photoread={photoread} onClose={() => setPanel(null)} />
                    <TermsSidebar open={panel === 'terms'} terms={terms} />
                    <StructureSidebar open={panel === 'structure'} structure={structure} onClose={() => setPanel(null)} />
                    <SecondViewPanel
                        open={panel === 'secondView'}
                        bookId={bookId}
                        book={reader.book}
                        chapters={reader.chapters}
                        mainChapter={reader.currentChapterIndex}
                    />
                    <AnalysisSidebar open={panel === 'analysis'} book={reader.book} onNavigate={navigateTo} />
                    <WebSearchSidebar open={panel === 'webSearch'} webSearch={webSearch} />
                    <PictureSidebar open={panel === 'picture'} picture={picture} />
                    <NotesSidebar
                        open={panel === 'notes'}
                        notes={notes.notes}
                        bookmarks={notes.bookmarks}
                        remember={notes.remember}
                        chapterIndex={reader.currentChapterIndex}
                        loadingChapter={reader.loadingChapter}
                        contentViewerRef={reader.contentViewerRef}
                        contentAreaRef={reader.contentAreaRef}
                        onRemoveNote={notes.removeNote}
                        onRemoveBookmark={notes.removeBookmark}
                        onRemoveRemember={notes.removeRemember}
                        onNavigate={navigateTo}
                        onFindPicture={integrations.onFindPicture}
                        onToggleReaction={notes.toggleNoteReaction}
                    />
                    {/* Running commentary, kept out of the Notes panel. Its box
                        writes against the sentence being read, so a comment
                        costs no more than typing it. */}
                    <NotesSidebar
                        minor
                        open={panel === 'minorNotes'}
                        notes={notes.notes}
                        bookmarks={notes.bookmarks}
                        remember={notes.remember}
                        chapterIndex={reader.currentChapterIndex}
                        loadingChapter={reader.loadingChapter}
                        contentViewerRef={reader.contentViewerRef}
                        contentAreaRef={reader.contentAreaRef}
                        onRemoveNote={notes.removeNote}
                        onRemoveBookmark={notes.removeBookmark}
                        onRemoveRemember={notes.removeRemember}
                        onNavigate={navigateTo}
                        onFindPicture={integrations.onFindPicture}
                        onToggleReaction={notes.toggleNoteReaction}
                        onQuickNote={(text, target) => {
                            // The line level with the click, or — from the box at the top — the line being read.
                            const el = target ?? currentSentenceEl();
                            if (!el) {
                                showToast('Click a sentence or start reading first — the comment is filed against the current line');
                                return false;
                            }
                            return !!notes.addNoteForSentence(el, text, { minor: true });
                        }}
                    />
                    <TrashSidebar open={panel === 'trash'} trash={notes.trash} onRestore={notes.restoreFromTrash} onPurge={notes.purgeFromTrash} onEmpty={notes.emptyTrash} />
                    <SectionNotesSidebar
                        open={panel === 'sectionNotes'}
                        notes={sectionNotes.notes}
                        chapterIndex={reader.currentChapterIndex}
                        getChapterTitle={getChapterTitle}
                        onChange={sectionNotes.setNote}
                        onNavigate={(idx) => {
                            reader.recordJump();
                            void reader.loadChapter(idx);
                        }}
                    />
                    <QuotesSidebar
                        open={panel === 'quotes'}
                        bookId={bookId}
                        chapterIndex={reader.currentChapterIndex}
                        player={player}
                        voices={voices}
                        onNavigate={(sentenceIndex) => {
                            const idx = player?.sentences.findIndex((s) => s.index === sentenceIndex) ?? -1;
                            if (idx < 0) return;
                            player?.goTo(idx);
                            reader.savePosition(reader.currentChapterIndex, idx);
                        }}
                    />
                    {/* The book's own record, tags, rating and a whole-book note;
                        a rename or new cover is folded into reader.book so the
                        header, TOC and document title follow. */}
                    <BookInfoSidebar open={panel === 'bookInfo'} bookId={bookId} onBookChanged={reader.setBookPatch} />
                    <SummarySidebar
                        open={panel === 'summary'}
                        summaries={summaries}
                        chapterIndex={reader.currentChapterIndex}
                        getChapterTitle={getChapterTitle}
                        onNavigate={(idx) => {
                            reader.recordJump();
                            void reader.loadChapter(idx);
                        }}
                    />
                    <ReportsSidebar open={panel === 'reports'} reports={reports} chapterIndex={reader.currentChapterIndex} getChapterTitle={getChapterTitle} onNavigate={navigateTo} />
                    <AskSidebar
                        open={panel === 'ask'}
                        ask={ask}
                        onNavigate={(chapterIndex, sentenceIndex) => {
                            // A turn asked before playback started has no
                            // sentence; it goes to the top of its section.
                            if (sentenceIndex !== null && Number.isInteger(sentenceIndex)) {
                                navigateTo(chapterIndex, sentenceIndex);
                            } else if (chapterIndex !== reader.currentChapterIndex) {
                                reader.recordJump();
                                void reader.loadChapter(chapterIndex);
                            } else {
                                reader.contentAreaRef.current?.scrollTo({ top: 0 });
                            }
                        }}
                    />
                </div>
            </div>

            {/* Learning tools: a direct child of .reader-layout so body.learn-docked
                can make it the grid's third column. */}
            <LearnFlyout
                learn={learn}
                currentChapter={reader.currentChapterIndex}
                contentAreaRef={reader.contentAreaRef}
                viewerRef={reader.contentViewerRef}
                railLeading={
                    <>
                        <MarginRailButton margin={margin} />
                        <AskRailButton ask={ask} active={panel === 'ask'} onClick={() => setPanel(panel === 'ask' ? null : 'ask')} />
                        <LearnRailButton
                            id="railGlanceBtn"
                            active={glance.enabled}
                            title="Beside — hold the code listing or figure you just read past in a column beside the text, until the next one takes the place (gg)"
                            ariaLabel="Beside — code and figures in view"
                            label="Beside"
                            onClick={glance.toggle}
                        >
                            {GLANCE_RAIL_ICON}
                        </LearnRailButton>
                    </>
                }
                railExtras={
                    <>
                        <SecondViewRailButton active={panel === 'secondView'} onClick={() => setPanel(panel === 'secondView' ? null : 'secondView')} />
                        <StructureRailButton active={panel === 'structure'} onClick={() => setPanel(panel === 'structure' ? null : 'structure')} />
                        <AnalysisRailButton active={panel === 'analysis'} onClick={() => setPanel(panel === 'analysis' ? null : 'analysis')} />
                        <NoReadRailButton active={panel === 'noRead'} onClick={() => setPanel(panel === 'noRead' ? null : 'noRead')} />
                        <BookInfoRailButton active={panel === 'bookInfo'} onClick={() => setPanel(panel === 'bookInfo' ? null : 'bookInfo')} />
                        <LearnRailButton
                            id="railMinorNotesBtn"
                            active={panel === 'minorNotes'}
                            title="Minor notes — running commentary to keep up with the material, in a column beside the text like Notes"
                            ariaLabel="Minor notes"
                            label="Minor"
                            onClick={() => setPanel(panel === 'minorNotes' ? null : 'minorNotes')}
                        >
                            {/* The margin notes' icon in a warm tone: the same kind of column, the lesser tier. */}
                            <svg className="rail-icon-minor" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="3" y="3" width="18" height="18" rx="2" />
                                <line x1="15" y1="3" x2="15" y2="21" />
                                <line x1="6" y1="8" x2="12" y2="8" />
                                <line x1="6" y1="12" x2="12" y2="12" />
                                <line x1="6" y1="16" x2="10" y2="16" />
                            </svg>
                        </LearnRailButton>
                        <LearnRailButton
                            id="railArrangeNotesBtn"
                            active={arrangeNotes.active}
                            title="Arrange notes — lay this book's notes out on a board: pick a chapter, drag its notes on as cards, join them with lines, draw, add pictures (Esc to leave)"
                            ariaLabel="Arrange notes"
                            label="Arrange"
                            badge={notes.notes.length || null}
                            onClick={arrangeNotes.toggle}
                        >
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="3" y="4" width="7" height="6" rx="1" />
                                <rect x="14" y="14" width="7" height="6" rx="1" />
                                <rect x="14" y="3" width="7" height="6" rx="1" />
                                <path d="M10 7h4" />
                                <path d="M6.5 10v4.5a2 2 0 0 0 2 2H14" />
                            </svg>
                        </LearnRailButton>
                    </>
                }
            />

            <div className="reader-bottom">
                <ProgressBars
                    chapterCurrent={chapterCurrent}
                    chapterTotal={reader.total}
                    bookCurrent={bookCurrent}
                    bookTotal={reader.totalBookSentences}
                    totalWords={reader.book?.totalWords ?? 0}
                    livePage={reader.totalBookPages > 0 ? reader.currentPageForIndex(reader.current) : null}
                    totalBookPages={reader.totalBookPages}
                    chapterPages={reader.chapters[reader.currentChapterIndex] ?? null}
                    effectiveSpeed={speed}
                    unspoken={reader.total > 0 ? reader.unspokenAfter(reader.current) : 0}
                    smooth={reader.smoothProgress}
                    onSeekChapter={(i) => {
                        player?.goTo(i);
                        reader.savePosition(reader.currentChapterIndex, i);
                    }}
                    onSeekBook={reader.seekBook}
                />

                <PlaybackBar open={optionsOpen} onClose={() => openOptions(false)} reader={reader} voices={voices} sleep={sleep} hideTimer={listen.hidden} setHideTimer={listen.setHidden} />

                <TransportBar
                    reader={reader}
                    onQuickBookmark={quickBookmark}
                    bookmarkFlash={bookmarkFlash}
                    optionsOpen={optionsOpen}
                    onToggleOptions={() => openOptions(!optionsOpen)}
                    listen={listen}
                    sleep={sleep}
                    onOpenStats={() => setRailPanel((p) => (p === 'stats' ? null : 'stats'))}
                    effectiveSpeed={speed}
                    jumpTopVisible={jumpTopVisible}
                />
            </div>

            {/* Look-ahead proper-noun bar: names coming up in this paragraph. */}
            {reader.display.lookaheadNouns && (
                <div className="lookahead-bar" aria-live="polite">
                    <span className="lookahead-label">Coming up</span>
                    <div className="lookahead-list">
                        {reader.lookahead.length ? (
                            reader.lookahead.map((p) => (
                                <span key={p} className="lookahead-chip">
                                    {p}
                                </span>
                            ))
                        ) : (
                            <span className="lookahead-empty">No names in this paragraph</span>
                        )}
                    </div>
                </div>
            )}

            <PhotoreadBar mode={prMode} photoread={photoread} />

            {/* Standing reminder that all audio is silenced; tap to unmute. */}
            <MuteNotice reader={reader} />

            {readingMode && (
                <button className="reading-exit" title="Leave reading mode (Esc)" onClick={() => setReadingMode(false)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                </button>
            )}

            {sleep.popupOpen && (
                <button type="button" className="sleep-popup" title="Tap to keep listening" onClick={sleep.keepListening}>
                    <span className="sleep-popup-icon">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
                        </svg>
                    </span>
                    <span className="sleep-popup-text">
                        <strong>Sleep timer ended</strong>
                        <span>{sleep.minutes ? `Tap to keep listening (resets the ${sleep.minutes}-min timer)` : 'Tap to keep listening'}</span>
                    </span>
                </button>
            )}

            {contextMenu && (
                <SentenceContextMenu
                    at={contextMenu}
                    noReadState={sentenceActions.noReadStateForMenu()}
                    onAction={handleContextAction}
                    onClose={() => {
                        setContextMenu(null);
                        setTimeout(() => document.querySelectorAll('.sentence-selected').forEach((el) => el.classList.remove('sentence-selected')), 200);
                    }}
                />
            )}

            {noteDraft && (
                <NoteModal
                    text={noteDraft.text}
                    minor={noteDraft.minor}
                    onClose={() => setNoteDraft(null)}
                    onSave={(note, minor) => {
                        notes.addNote({
                            chapterIndex: reader.currentChapterIndex,
                            sentenceIndex: noteDraft.sentenceIndex,
                            sentenceEndIndex: noteDraft.sentenceEndIndex,
                            text: noteDraft.text,
                            ...(noteDraft.context ? { context: noteDraft.context } : {}),
                            note,
                            ...(minor ? { minor: true } : {}),
                            createdAt: new Date().toISOString(),
                        });
                        setNoteDraft(null);
                        showToast(minor ? 'Minor note saved' : 'Note saved');
                    }}
                />
            )}

            {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
            <SettingsSearchModal open={settingsSearch.open} onClose={settingsSearch.close} />

            {/* The foot bar's dialogs: the question box expanded, and the thumbs-down. */}
            <AskPanel ask={ask} />
            <ReportProblemModal
                open={reportProblemOpen}
                onClose={() => setReportProblemOpen(false)}
                bookId={bookId}
                getBookTitle={getBookTitle}
                getChapterIndex={() => reader.currentChapterIndex}
                getChapterTitle={() => reader.chapters[reader.currentChapterIndex]?.title || ''}
                getExcerpt={getExcerpt}
            />

            {generateAudioOpen && (
                <GenerateAudioModal
                    bookId={bookId}
                    voices={voices}
                    defaultVoice={player?.defaultVoice ?? null}
                    onClose={() => setGenerateAudioOpen(false)}
                    onCompleted={() => {
                        // Switch the reader into MP3 mode using the fresh audio.
                        if (reader.book) reader.book.hasAudio = true;
                        reader.setUseMp3Audio(true);
                    }}
                />
            )}

            {shareOpen && <ShareModal bookId={bookId} bookTitle={reader.book?.title} onClose={() => setShareOpen(false)} />}

            {/* A fast-opened import still finishing its tail: a chip until it is done. */}
            <ProcessingChip book={reader.book} />

            {companionFor && (
                <CompanionModal
                    book={companionFor}
                    onClose={() => setCompanionFor(null)}
                    onSaved={(has) => {
                        if (companionFor.id === bookId) setCompanionHasScript(has);
                        void library.ensure();
                    }}
                />
            )}

            {reader.serverError && (
                <ErrorModal
                    message={reader.serverError}
                    kind="tts"
                    onClose={() => reader.setServerError(null)}
                    onStarted={async () => {
                        // Poll the health check until the server answers. The
                        // Kokoro container needs ~15 s to load its model, so allow 45.
                        const deadline = Date.now() + 45000;
                        while (Date.now() < deadline) {
                            if (!player) return false;
                            player.ttsServerAvailable = null;
                            if (await player.checkTTSServer()) {
                                void player.play();
                                return true;
                            }
                            await new Promise((r) => setTimeout(r, 1000));
                        }
                        return false;
                    }}
                />
            )}

            {toast && <div className="notes-toast show">{toast}</div>}
        </div>
    );
}
