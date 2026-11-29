// The Files page (/browse): open a book straight from the hard drive — it is
// imported into the library the first time, then reopened from there. Port
// of pojo's browse.html.
//
//   ?path=…    the folder shown (else the last-visited one, else the root)
//   ?q=…       a search over every indexed folder
//   ?embed=1   framed inside the reader's Files flyout: no page chrome, no
//              history entries, a ready book opens in the hosting reader
//   ?narrow=1  (with embed) one column two tiles wide, in the Books flyout

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import CollDock from '../components/collections/CollDock';
import CollDrawer from '../components/collections/CollDrawer';
import TopNav from '../components/common/TopNav';
import FileMenu, { type FileMenuState } from '../components/browse/FileMenu';
import { BrowseIcon, Spinner } from '../components/browse/icons';
import IndexSidebar from '../components/browse/IndexSidebar';
import Listing, { type BadgeState } from '../components/browse/Listing';
import TagCart from '../components/browse/TagCart';
import { useCollections } from '../hooks/useCollections';
import { ImportJobs } from '../hooks/useImportJobs';
import { usePageClass } from '../hooks/usePageClass';
import { API } from '../lib/api';
import { BrowseApi } from '../lib/apiPages';
import {
    addToCart as mergeCart,
    breadcrumbParts,
    BrowseKeys,
    folderTags,
    importingLabel,
    isDropboxRoot,
    isSortBy,
    mergeVocab,
    nextSort,
    parseCart,
    UNTAGGED,
    validTagFilter,
    visibleEntries,
    type CartItem,
    type FsFile,
    type FsFileHit,
    type FsIndexRoot,
    type FsListing,
    type FsSearch,
    type SortBy,
    type SortDir,
    type ViewMode,
} from '../lib/browse';
import { isLocalhost, setPageTitle } from '../lib/config';
import { IS_MAC_PLATFORM, isBackgroundClick, isBottomShelfClick, openBackgroundTab, setBottomShelf } from '../lib/linkClicks';
import { store } from '../lib/storage';
import { appToast } from '../lib/toast';
import type { BookSummary } from '../lib/types';
import { confirmDialog } from '../lib/dialog';

/** Plain Ctrl+click (Cmd on a Mac) opens the book in a new window; Ctrl+Alt+click is the background-tab variant. */
const wantsNewWindow = (e: MouseEvent | null | undefined) => !!(e && !e.altKey && (IS_MAC_PLATFORM ? e.metaKey : e.ctrlKey));

/** Per-file import bookkeeping that is not rendered: the job id, the tab opened at click time. */
interface Pending {
    jobId?: string | null;
    tab?: Window | null;
    bg?: boolean;
    /** The job has exposed a readable book; progress no longer touches the badge. */
    booked?: boolean;
}

export default function BrowsePage() {
    usePageClass('browse');
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const EMBED = params.has('embed');
    const NARROW = params.has('narrow');
    const local = isLocalhost();

    // The original set these on <html> from a head script, before topnav.js
    // and the stylesheet's html.embed / html.narrow rules ran. TopNav reads
    // the class at render, so it goes on before the first paint.
    // Likewise the collections store key: useCollections() reads its prefs
    // under <body data-coll-store> on its first effect.
    if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('embed', EMBED);
        document.documentElement.classList.toggle('narrow', NARROW);
        document.body.dataset.collStore = 'browse';
    }
    useEffect(
        () => () => {
            document.documentElement.classList.remove('embed', 'narrow');
            delete document.body.dataset.collStore;
        },
        [],
    );
    useEffect(() => {
        setPageTitle('Browse Files');
    }, []);

    // ---- state -------------------------------------------------------------
    const [current, setCurrent] = useState<FsListing | null>(null);
    const [search, setSearch] = useState<FsSearch | null>(null);
    const [placeholder, setPlaceholder] = useState<string | null>('Loading…');
    const [query, setQuery] = useState(() => (params.get('q') || '').trim());
    const [error, setError] = useState<string | null>(null);
    const [roots, setRoots] = useState<FsIndexRoot[]>([]);
    /** The breadcrumb's path box while it is open (null = showing the crumbs). */
    const [pathEdit, setPathEdit] = useState<string | null>(null);
    const [sort, setSort] = useState<{ sortBy: SortBy; sortDir: SortDir }>(() => {
        const by = store.get(BrowseKeys.sortBy);
        const dir = parseInt(store.get(BrowseKeys.sortDir) || '', 10);
        return { sortBy: isSortBy(by) ? by : 'name', sortDir: dir === -1 ? -1 : 1 };
    });
    const [tagFilter, setTagFilter] = useState(() => store.get(BrowseKeys.tagFilter) || '');
    const [view, setView] = useState<ViewMode>(() => (NARROW ? 'grid' : store.get(BrowseKeys.view) === 'grid' ? 'grid' : 'list'));
    const [dirsOnly, setDirsOnly] = useState(() => store.get(BrowseKeys.dirsOnly) === '1');
    const [noDirs, setNoDirs] = useState(() => store.get(BrowseKeys.noDirs) === '1' && store.get(BrowseKeys.dirsOnly) !== '1');
    const [collPills, setCollPills] = useState(() => store.get(BrowseKeys.collPills) === '1');
    const [cart, setCart] = useState<CartItem[]>(() => parseCart(store.getJSON<unknown>(BrowseKeys.cart, [])));
    const [cartOpen, setCartOpen] = useState(() => store.get(BrowseKeys.cartOpen) === 'true');
    const [railOpen, setRailOpen] = useState(() => !NARROW && store.get(BrowseKeys.railOpen) !== 'false');
    const [cartFlash, setCartFlash] = useState('');
    const [badges, setBadges] = useState<Record<string, BadgeState>>({});
    const [menu, setMenu] = useState<FileMenuState | null>(null);
    const [scanning, setScanning] = useState(false);
    const [openingFolder, setOpeningFolder] = useState(false);
    const [libraryBooks, setLibraryBooks] = useState<BookSummary[]>([]);
    const coll = useCollections();

    const filterRef = useRef<HTMLInputElement>(null);
    const currentRef = useRef(current);
    currentRef.current = current;
    const searchRef = useRef(search);
    searchRef.current = search;
    const queryRef = useRef(query);
    queryRef.current = query;
    const pending = useRef(new Map<string, Pending>());
    const searchSeq = useRef(0);
    const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const narrowScrollReady = useRef(false);

    useEffect(() => store.setJSON(BrowseKeys.cart, cart), [cart]);

    // ---- helpers over both listings ----------------------------------------
    /** Patch one file wherever it is shown (folder listing and search results alike). */
    const patchFile = useCallback((path: string, patch: Partial<FsFile> | ((f: FsFile) => Partial<FsFile>)) => {
        const apply = <T extends FsFile>(arr: T[]): T[] => arr.map((f) => (f.path === path ? { ...f, ...(typeof patch === 'function' ? patch(f) : patch) } : f));
        setCurrent((c) => (c ? { ...c, files: apply(c.files) } : c));
        setSearch((s) => (s ? { ...s, files: apply(s.files) } : s));
    }, []);
    const dropFile = useCallback((path: string) => {
        setCurrent((c) => (c ? { ...c, files: c.files.filter((f) => f.path !== path) } : c));
        setSearch((s) => (s ? { ...s, files: s.files.filter((f) => f.path !== path) } : s));
    }, []);
    /** Fold just-created tags into the autocomplete vocabulary. */
    const addVocab = useCallback((extra: string[]) => {
        setCurrent((c) => (c ? { ...c, vocab: mergeVocab(c.vocab, extra) } : c));
    }, []);

    // ---- search --------------------------------------------------------------
    const runSearch = useCallback(async () => {
        const q = queryRef.current.trim();
        if (!q || !currentRef.current) return;
        const seq = ++searchSeq.current;
        try {
            const data = await BrowseApi.search(q);
            if (seq !== searchSeq.current || queryRef.current.trim() !== q) return; // stale
            setSearch(data);
        } catch (err) {
            setError(`Search failed: ${(err as Error).message}`);
        }
    }, []);
    const rerunSearch = useCallback(() => {
        if (queryRef.current.trim()) void runSearch();
    }, [runSearch]);

    // The query lives in the URL (?q=…) so a bookmarked or returned-to page
    // comes back with the same search applied. Not when framed.
    function onQueryInput(v: string) {
        setQuery(v);
        queryRef.current = v;
        if (searchTimer.current) clearTimeout(searchTimer.current);
        searchSeq.current++; // ignore any in-flight response
        const q = v.trim();
        if (!EMBED && currentRef.current) {
            const p = new URLSearchParams(params);
            if (q) p.set('q', q);
            else p.delete('q');
            setParams(p, { replace: true });
        }
        if (!q) {
            setSearch(null);
            return;
        }
        searchTimer.current = setTimeout(() => void runSearch(), 300);
    }

    // ---- loading a folder --------------------------------------------------
    const restoreNarrowScroll = useCallback(
        (path: string) => {
            if (!NARROW) return;
            try {
                const saved = store.getJSON<{ path: string; y: number } | null>(BrowseKeys.narrowScroll, null);
                if (saved && saved.path === path) window.scrollTo(0, saved.y || 0);
            } catch {
                /* nothing saved */
            }
            narrowScrollReady.current = true;
        },
        [NARROW],
    );

    const loadSeq = useRef(0);
    const loadDir = useCallback(
        async (dirPath: string | null, q = ''): Promise<FsListing | null> => {
            const seq = ++loadSeq.current;
            setError(null);
            // A big folder can take seconds to list, so the last listing of
            // this folder is shown at once and swapped for the fresh one.
            const saved = dirPath ? store.getJSON<{ path: string; data: FsListing } | null>(BrowseKeys.listingCache, null) : null;
            const cached = saved && saved.path === dirPath && saved.data?.path === dirPath ? saved.data : null;
            /** Drop a tag filter this folder's files no longer carry. */
            const keepTagFilter = (data: FsListing) =>
                setTagFilter((tf) => {
                    const next = validTagFilter(tf, folderTags(data.files));
                    if (next !== tf) store.set(BrowseKeys.tagFilter, next);
                    return next;
                });
            const show = (data: FsListing) => {
                setCurrent(data);
                setPlaceholder(null);
                // Folder clicks clear the search; initial load / Back-Forward restore the one in the URL.
                setQuery(q);
                queryRef.current = q;
                setSearch(null);
                searchSeq.current++;
                keepTagFilter(data);
                if (q) searchTimer.current = setTimeout(() => void runSearch(), 0);
                restoreNarrowScroll(data.path);
            };
            if (cached) show(cached);
            else {
                narrowScrollReady.current = false; // the "Loading…" placeholder scrolls to 0
                setPlaceholder('Loading…');
            }
            try {
                const data = await BrowseApi.list(dirPath);
                if (seq !== loadSeq.current) return null; // another folder was asked for meanwhile
                store.set(BrowseKeys.lastDir, data.path);
                store.setJSON(BrowseKeys.listingCache, { path: data.path, data });
                // Refreshing a cached listing keeps the search typed in the meantime
                if (cached) {
                    setCurrent(data);
                    keepTagFilter(data);
                    rerunSearch();
                } else show(data);
                return data;
            } catch (err) {
                if (seq !== loadSeq.current) return null;
                // A remembered folder may have been deleted — fall back to the root
                if (dirPath) {
                    store.remove(BrowseKeys.lastDir);
                    return loadDir(null, q);
                }
                setPlaceholder(`Could not read folder: ${(err as Error).message}`);
                return null;
            }
        },
        [runSearch, rerunSearch, restoreNarrowScroll],
    );

    // Where the listing comes from. Framed: state only, no history entries
    // (they would land in the reader's Back stack). Otherwise the URL is the
    // source of truth: folder clicks push ?path=, Back/Forward re-run this.
    const pathParam = params.get('path');
    const qParam = (params.get('q') || '').trim();
    const embedStarted = useRef(false);
    useEffect(() => {
        if (EMBED) {
            if (!embedStarted.current) {
                embedStarted.current = true;
                void loadDir(pathParam || store.get(BrowseKeys.lastDir), qParam);
            }
            return;
        }
        // The URL already says what is shown (our own typing replaced ?q=,
        // or the load below wrote the folder back) — not a navigation.
        if (currentRef.current && pathParam === currentRef.current.path && qParam === queryRef.current.trim()) return;
        void loadDir(pathParam || store.get(BrowseKeys.lastDir), qParam).then((data) => {
            // The entry records the folder actually shown (the remembered one
            // on first load, the root after a fallback), so Back returns here.
            if (!data || data.path === pathParam) return;
            const p = new URLSearchParams();
            p.set('path', data.path);
            if (qParam) p.set('q', qParam);
            setParams(p, { replace: true });
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [EMBED, pathParam, qParam]);

    /** Navigate to a folder (null = the root): a history entry, except when framed. */
    const openDir = useCallback(
        (path: string | null, e?: MouseEvent | null) => {
            if (e && isBackgroundClick(e)) return openBackgroundTab('/browse?path=' + encodeURIComponent(path || ''));
            if (EMBED) {
                void loadDir(path);
                return;
            }
            if (path) {
                navigate({ pathname: '/browse', search: `?path=${encodeURIComponent(path)}` });
                return;
            }
            // No path means the root, which only the server knows: load it, then record it.
            void loadDir(null).then((data) => data && navigate({ pathname: '/browse', search: `?path=${encodeURIComponent(data.path)}` }));
        },
        [EMBED, loadDir, navigate],
    );

    // ---- indexed folders ---------------------------------------------------
    const loadIndexes = useCallback(async (given?: FsIndexRoot[]) => {
        if (given) {
            setRoots(given);
            return;
        }
        try {
            const data = await BrowseApi.indexes();
            setRoots(data.roots);
        } catch {
            /* sidebar just stays as-is */
        }
    }, []);
    useEffect(() => {
        void loadIndexes();
    }, [loadIndexes]);
    const onRootsChanged = useCallback(
        async (given?: FsIndexRoot[]) => {
            await loadIndexes(given);
            rerunSearch();
        },
        [loadIndexes, rerunSearch],
    );

    // ---- collections (shared store; the dock, pills and drawer) -----------
    // The library list gives the dock its counts and the details column its
    // covers; a file imported from the drawer makes the badge stale, so the
    // folder reloads.
    useEffect(() => {
        API.getLibrary()
            .then((books) => setLibraryBooks(Array.isArray(books) ? books : []))
            .catch(() => {});
        const onImported = () => {
            if (currentRef.current) void loadDir(currentRef.current.path, queryRef.current);
        };
        document.addEventListener('collections:book-imported', onImported);
        return () => document.removeEventListener('collections:book-imported', onImported);
    }, [loadDir]);

    const setRail = useCallback(
        (open: boolean) => {
            if (NARROW) open = false; // no room for the column two tiles wide
            setRailOpen(open);
            if (!NARROW) store.set(BrowseKeys.railOpen, String(open));
        },
        [NARROW],
    );
    const openCollection = useCallback(
        (id: number) => {
            setRail(true);
            coll.actions.openDetail(id);
        },
        [setRail, coll.actions],
    );
    // On this page a dock row opens the collection's details (the folder
    // listing is never filtered); the dock's own click would filter instead,
    // so it is intercepted before it runs.
    function onDockClickCapture(e: MouseEvent) {
        const el = e.target as HTMLElement;
        if (el.closest('.coll-row-page, [data-edit], button, input, textarea, select, form')) return;
        const row = el.closest<HTMLElement>('.coll-row');
        if (!row || !row.dataset.id) return;
        if (isBackgroundClick(e)) return;
        e.stopPropagation();
        e.preventDefault();
        openCollection(parseInt(row.dataset.id, 10));
    }

    // ---- the tag cart --------------------------------------------------------
    function setCartOpenAndSave(open: boolean) {
        setCartOpen(open);
        if (open) setRail(true);
        store.set(BrowseKeys.cartOpen, String(open));
    }
    function addToCart(items: CartItem[]) {
        const r = mergeCart(cart, items);
        if (r.added) {
            setCart(r.cart);
            setCartOpenAndSave(true);
            setCartFlash(`Added ${r.added}`);
        } else setCartFlash('Already in cart');
    }

    // ---- embed messaging with the reader ------------------------------------
    useEffect(() => {
        if (!EMBED) return;
        // Esc inside the frame never reaches the reader's document, so relay
        // it; the reader closes the flyout. The reader asks for the search box
        // each time the flyout reopens; its Reload button re-reads the folder
        // without losing the scroll position.
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') window.parent.postMessage({ type: 'browse-flyout-close' }, location.origin);
        };
        const onMessage = async (e: MessageEvent) => {
            if (e.origin !== location.origin || !e.data) return;
            if (e.data.type === 'browse-focus') {
                filterRef.current?.focus();
                filterRef.current?.select();
            } else if (e.data.type === 'browse-reload') {
                const y = window.scrollY;
                await loadDir(currentRef.current ? currentRef.current.path : null, queryRef.current.trim());
                window.scrollTo(0, y);
                window.parent.postMessage({ type: 'browse-reloaded' }, location.origin);
            } else if (e.data.type === 'browse-shown' && NARROW && narrowScrollReady.current && currentRef.current) {
                restoreNarrowScroll(currentRef.current.path);
            }
        };
        document.addEventListener('keydown', onKey);
        window.addEventListener('message', onMessage);
        if (matchMedia('(pointer: fine)').matches) filterRef.current?.focus();
        return () => {
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('message', onMessage);
        };
    }, [EMBED, NARROW, loadDir, restoreNarrowScroll]);

    // Narrow: the scroll position of a folder is remembered, so the column
    // comes back where it was left when a book pick reloads the reader.
    useEffect(() => {
        if (!NARROW) return;
        const onScroll = () => {
            if (!narrowScrollReady.current || !currentRef.current || !window.innerHeight) return;
            // Closed, the flyout lets this frame grow and the page snaps to 0
            try {
                if (window.frameElement?.closest('.library-flyout.hidden')) return;
            } catch {
                /* not framed */
            }
            store.setJSON(BrowseKeys.narrowScroll, { path: currentRef.current.path, y: window.scrollY });
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => window.removeEventListener('scroll', onScroll);
    }, [NARROW]);

    // The context menu closes on any click, Esc or losing the window.
    useEffect(() => {
        if (!menu) return;
        const close = () => setMenu(null);
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close();
        };
        document.addEventListener('click', close);
        document.addEventListener('keydown', onKey);
        window.addEventListener('blur', close);
        return () => {
            document.removeEventListener('click', close);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('blur', close);
        };
    }, [menu]);

    // ---- controls ------------------------------------------------------------
    function changeSort(by: SortBy) {
        const next = nextSort(sort, by);
        setSort(next);
        store.set(BrowseKeys.sortBy, next.sortBy);
        store.set(BrowseKeys.sortDir, String(next.sortDir));
    }
    function changeTagFilter(v: string) {
        setTagFilter(v);
        store.set(BrowseKeys.tagFilter, v);
    }
    function toggleView() {
        const v: ViewMode = view === 'list' ? 'grid' : 'list';
        setView(v);
        if (!NARROW) store.set(BrowseKeys.view, v);
    }
    // "Folders only" / "Hide folders" are mutually exclusive filters
    function setDirFilter(only: boolean, none: boolean) {
        setDirsOnly(only);
        setNoDirs(none);
        store.set(BrowseKeys.dirsOnly, only ? '1' : '0');
        store.set(BrowseKeys.noDirs, none ? '1' : '0');
    }
    function toggleCollPills(on: boolean) {
        setCollPills(on);
        store.set(BrowseKeys.collPills, on ? '1' : '0');
    }

    async function openFolder() {
        if (!current || !current.path) return;
        setOpeningFolder(true);
        try {
            await BrowseApi.openFolder(current.path);
        } catch (err) {
            setError(`Could not open folder: ${(err as Error).message}`);
        } finally {
            setOpeningFolder(false);
        }
    }

    // Extract cover thumbnails for un-imported books in the current folder;
    // while searching, also the indexed Dropbox/peer roots — search results
    // are the only place their files appear.
    async function scanCovers() {
        if (!current || scanning) return;
        const targets = search ? [current.path, ...roots.filter((r) => r.dropbox || r.remote).map((r) => r.path)] : [current.path];
        setScanning(true);
        setError(null);
        let totalScanned = 0;
        let totalSkipped = 0;
        const errors: string[] = [];
        for (const target of targets) {
            try {
                const data = await BrowseApi.scanCovers(target);
                totalScanned += data.scanned;
                totalSkipped += data.skipped;
                // Covers are keyed by (pseudo-)path, so they apply to the folder listing and search results alike.
                const apply = <T extends FsFile>(arr: T[]): T[] => arr.map((f) => (data.covers[f.path] ? { ...f, coverUrl: data.covers[f.path] } : f));
                setCurrent((c) => (c ? { ...c, files: apply(c.files) } : c));
                setSearch((s) => (s ? { ...s, files: apply(s.files) } : s));
            } catch (err) {
                errors.push(`Cover scan failed for ${target}: ${(err as Error).message}`);
            }
        }
        const notes = errors.slice();
        if (totalSkipped) notes.push(`Scanned ${totalScanned} new covers; ${totalSkipped} more remain — run the scan again to continue.`);
        if (notes.length) setError(notes.join(' '));
        setScanning(false);
    }

    // ---- per-file actions ----------------------------------------------------
    async function saveTags(f: FsFileHit, tags: string[]) {
        const prev = f.tags || [];
        patchFile(f.path, { tags }); // optimistic
        try {
            const data = await BrowseApi.setTags(f.path, tags);
            patchFile(f.path, { tags: data.tags });
            addVocab(data.tags);
        } catch (err) {
            patchFile(f.path, { tags: prev }); // roll back
            setError(`Could not save tags for ${f.name}: ${(err as Error).message}`);
        }
    }

    async function trashFile(f: FsFile) {
        if (!await confirmDialog(`Move "${f.name}" to _trash?`, { okLabel: 'Move to trash' })) return;
        try {
            const data = await BrowseApi.trash(f.path);
            dropFile(f.path);
            setError(`Moved to ${data.trashDir}`);
        } catch (err) {
            setError(`Could not delete ${f.name}: ${(err as Error).message}`);
        }
    }

    async function downloadFile(f: FsFile) {
        try {
            const data = await BrowseApi.downloadOne(f.path);
            setError(`Copied to ${data.dest}`);
        } catch (err) {
            setError(`Could not download ${f.name}: ${(err as Error).message}`);
        }
    }

    function pinFile(f: FsFile) {
        if (f.imported) void setBottomShelf(f.imported.id, true, f.imported.title || f.name);
    }

    /** Where a ready book goes: the reader hosting the frame when embedded, else this tab. */
    const goReader = (dest: string) => {
        (EMBED ? window.top || window : window).location.href = dest;
    };
    const setBadge = (path: string, b: BadgeState | null) =>
        setBadges((m) => {
            const n = { ...m };
            if (b) n[path] = b;
            else delete n[path];
            return n;
        });

    // Imports run async (202 + job id) so several can be clicked in a row;
    // the floating jobs panel shows each one's step. When the job exposes a
    // readable book the reader opens, even while the conversion's tail is
    // still running.
    function trackImportJob(f: FsFileHit, jobId: string) {
        const st = pending.current.get(f.path) || {};
        st.jobId = jobId;
        pending.current.set(f.path, st);
        const done = (text = 'In library') => setBadge(f.path, { kind: 'imported', text });
        ImportJobs.track(jobId, {
            onUpdate: (job) => {
                if (st.booked) return;
                setBadge(f.path, { kind: 'importing', text: importingLabel(job) });
            },
            onBook: (job) => {
                st.booked = true;
                const book = job.book!;
                patchFile(f.path, { imported: { id: book.id, title: book.title, coverUrl: book.coverUrl } });
                if (st.bg) {
                    // Opened in a background tab (/import-wait) — that tab follows the job and moves itself to the reader.
                    st.bg = false;
                    done();
                    return;
                }
                const dest = `/reader/${encodeURIComponent(book.id)}`;
                if (EMBED) {
                    goReader(dest);
                    return;
                }
                // The tab opened at click time — send it to the reader the moment the book is readable.
                if (st.tab && !st.tab.closed) {
                    st.tab.location.href = dest;
                    st.tab = null;
                    done();
                    return;
                }
                done('Ready — click to open');
            },
            onDone: (job) => {
                pending.current.delete(f.path);
                if (job.book) patchFile(f.path, (cur) => ({ imported: cur.imported || { id: job.book!.id, title: job.book!.title, coverUrl: job.book!.coverUrl } }));
                void coll.reload();
                done();
            },
            onFail: (job) => {
                pending.current.delete(f.path);
                // A fast-opened book survives a failed tail — keep it usable
                if (job.book) {
                    patchFile(f.path, { imported: { id: job.book.id, title: job.book.title, coverUrl: job.book.coverUrl } });
                    setBadge(f.path, null);
                    return;
                }
                if (st.tab && !st.tab.closed) {
                    st.tab.document.body.innerHTML = '<div style="color:#b00">Import failed: </div>';
                    st.tab.document.querySelector('div')?.append(job.error || job.status || 'unknown error');
                }
                st.tab = null;
                st.bg = false;
                setBadge(f.path, { kind: 'error', text: 'Import failed' });
                setError(`Could not import ${f.name}: ${job.error || job.status}`);
            },
        });
    }

    // Placeholder tab shown while an import runs; null if the browser blocked
    // it (the fallbacks then use window.open at redirect time).
    function openImportTab(name: string): Window | null {
        if (EMBED) return null; // the reader page itself is the destination
        const tab = window.open('', '_blank');
        if (!tab) return null;
        tab.document.title = 'Importing…';
        tab.document.body.style.cssText = 'font:1rem system-ui,sans-serif;color:#333;display:grid;place-items:center;height:100vh;margin:0';
        tab.document.body.innerHTML = '<div>Importing <b></b>…</div>';
        const b = tab.document.querySelector('b');
        if (b) b.textContent = name;
        return tab;
    }

    // Open a file: already-imported books go straight to the reader, anything
    // else is imported first (dedup happens server-side too).
    async function openFile(f: FsFileHit, e: MouseEvent) {
        // Ctrl+Shift+click pins the book to the reader's bottom shelf instead of opening it.
        if (isBottomShelfClick(e)) {
            if (f.imported) void setBottomShelf(f.imported.id, true, f.imported.title || f.name);
            else appToast('Import the book first — then Ctrl+Shift+click pins it to the bottom shelf');
            return;
        }
        const background = isBackgroundClick(e);
        if (f.imported) {
            const dest = `/reader/${encodeURIComponent(f.imported.id)}`;
            if (background) openBackgroundTab(dest);
            else if (wantsNewWindow(e)) window.open(dest, '_blank', 'noopener');
            else goReader(dest);
            return;
        }
        if (pending.current.get(f.path)?.jobId) return; // this file is already on its way

        // Open the tab NOW, synchronously inside the click, so the popup
        // blocker allows it; it is redirected to the reader once the import
        // exposes a readable book. A background tab cannot be redirected from
        // here, so it loads /import-wait, which follows the same job itself.
        const st: Pending = { bg: background, tab: null };
        if (background) openBackgroundTab('/import-wait?path=' + encodeURIComponent(f.path));
        else st.tab = openImportTab(f.name);
        pending.current.set(f.path, st);
        setBadge(f.path, { kind: 'importing', text: 'Importing…' });

        try {
            const { status, data } = await BrowseApi.import(f.path);
            if (status === 409 && data.jobId) {
                // Already importing (e.g. clicked again after navigating) — just follow the existing job.
                trackImportJob(f, data.jobId);
                return;
            }
            if (status >= 400) throw new Error(data.error || `HTTP ${status}`);
            if (data.book) {
                // alreadyImported: the server answered synchronously
                const book = data.book;
                patchFile(f.path, { imported: { id: book.id, title: book.title, coverUrl: book.coverUrl } });
                setBadge(f.path, null);
                void coll.reload();
                const dest = `/reader/${encodeURIComponent(book.id)}`;
                if (st.bg) {
                    /* the background tab opens it itself */
                } else if (EMBED) goReader(dest);
                else if (st.tab && !st.tab.closed) st.tab.location.href = dest;
                else window.open(dest, '_blank');
                pending.current.delete(f.path);
                return;
            }
            if (data.jobId) trackImportJob(f, data.jobId);
        } catch (err) {
            if (st.tab && !st.tab.closed) st.tab.close();
            pending.current.delete(f.path);
            setBadge(f.path, { kind: 'error', text: 'Import failed' });
            setError(`Could not import ${f.name}: ${(err as Error).message}`);
        }
    }

    function onTagsBulk(tags: Record<string, string[]>, tag: string) {
        const apply = <T extends FsFile>(arr: T[]): T[] => arr.map((f) => (tags[f.path] ? { ...f, tags: tags[f.path] } : f));
        setCurrent((c) => (c ? { ...c, files: apply(c.files) } : c));
        setSearch((s) => (s ? { ...s, files: apply(s.files) } : s));
        addVocab([tag]);
    }

    // ---- derived -------------------------------------------------------------
    const searching = !!search;
    const { dirs, files } = useMemo(
        () => visibleEntries(current, search, { filter: query, sortBy: sort.sortBy, sortDir: sort.sortDir, tagFilter, dirsOnly, noDirs }),
        [current, search, query, sort, tagFilter, dirsOnly, noDirs],
    );
    const tagOptions = useMemo(() => folderTags(current?.files || []), [current]);
    const isDbx = !!current && isDropboxRoot(current.root);
    const crumbs = current ? breadcrumbParts(current.root, current.path) : [];
    const arrow = sort.sortDir === 1 ? ' ↑' : ' ↓';
    const sortBtn = (by: SortBy, label: string, id: string, title: string) => (
        <button type="button" id={id} className={sort.sortBy === by ? 'active' : undefined} title={title} onClick={() => changeSort(by)}>
            {label}
            {sort.sortBy === by ? arrow : ''}
        </button>
    );

    // Typing before the first folder listing lands shows nothing yet.
    const listPlaceholder = placeholder ?? (!current && !search ? 'Loading…' : null);

    return (
        <>
            {!EMBED && <TopNav />}
            <div className={`layout${railOpen ? ' rail-open' : ''}`}>
                <IndexSidebar
                    roots={roots}
                    currentPath={current?.path || null}
                    currentRoot={current?.root || null}
                    onRootsChanged={onRootsChanged}
                    onOpenDir={(p) => openDir(p)}
                    onError={setError}
                />
                <div className="container">
                    <h1>Browse Files</h1>
                    <p className="subtitle">Open a book straight from your hard drive — it's imported into the library the first time, then reopened from there.</p>

                    <div
                        className="breadcrumb"
                        id="breadcrumb"
                        title={pathEdit === null ? 'Click a blank spot to type or paste a folder path' : undefined}
                        onClick={(e) => {
                            if (e.target === e.currentTarget && pathEdit === null && current) setPathEdit(current.path);
                        }}
                    >
                        {pathEdit !== null ? (
                            <input
                                type="text"
                                id="pathInput"
                                className="crumb-path-input"
                                autoFocus
                                spellCheck={false}
                                placeholder="Paste a folder path and press Enter"
                                value={pathEdit}
                                onFocus={(e) => e.target.select()}
                                onChange={(e) => setPathEdit(e.target.value)}
                                onBlur={() => setPathEdit(null)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                        // Cancel the edit only — not the Files flyout around it.
                                        e.nativeEvent.stopPropagation();
                                        setPathEdit(null);
                                    } else if (e.key === 'Enter') {
                                        const p = cleanPastedPath(pathEdit);
                                        setPathEdit(null);
                                        if (p && p !== current?.path) openDir(p);
                                    }
                                }}
                            />
                        ) : current && (
                            <>
                                {isDbx ? (
                                    <>
                                        <Crumb label="Home" icon="home" onClick={(e) => openDir(null, e)} />
                                        <span className="crumb-sep">/</span>
                                        <Crumb
                                            label={current.root.split('/').pop() || current.root}
                                            icon="cloud"
                                            current={crumbs.length === 0}
                                            onClick={(e) => openDir(current.root, e)}
                                        />
                                    </>
                                ) : (
                                    <Crumb label="Home" icon="home" current={crumbs.length === 0} onClick={(e) => openDir(current.root, e)} />
                                )}
                                {crumbs.map((c, i) => (
                                    <span key={c.path} style={{ display: 'contents' }}>
                                        <span className="crumb-sep">/</span>
                                        <Crumb label={c.label} current={i === crumbs.length - 1} onClick={(e) => openDir(c.path, e)} />
                                    </span>
                                ))}
                                <button type="button" id="pathEditBtn" className="crumb-path-btn" title="Type or paste a folder path" onClick={() => setPathEdit(current.path)}>
                                    Path…
                                </button>
                            </>
                        )}
                    </div>

                    <div className="toolbar">
                        <input ref={filterRef} type="text" id="filterInput" placeholder="Search indexed folders…" value={query} onChange={(e) => onQueryInput(e.target.value)} />
                        {sortBtn('name', 'Name', 'sortNameBtn', 'Sort by name (click again to reverse)')}
                        {sortBtn('size', 'Size', 'sortSizeBtn', 'Sort by size (click again to reverse)')}
                        {sortBtn('date', 'Date', 'sortDateBtn', 'Sort by date created (click again to reverse)')}
                        {sortBtn('tag', 'Tags', 'sortTagBtn', 'Sort by tag (click again to reverse)')}
                        <select id="tagFilter" title="Show only files with a given tag" className={tagFilter ? 'active' : undefined} value={tagFilter} onChange={(e) => changeTagFilter(e.target.value)}>
                            <option value="">All tags</option>
                            <option value={UNTAGGED}>Untagged</option>
                            {tagOptions.map((t) => (
                                <option key={t} value={t}>
                                    {t}
                                </option>
                            ))}
                        </select>
                        <label className={`chk${dirsOnly ? ' active' : ''}`} title="Show folders only — hide all files">
                            <input type="checkbox" id="dirsOnlyChk" checked={dirsOnly} onChange={(e) => setDirFilter(e.target.checked, false)} /> Folders only
                        </label>
                        <label className={`chk${noDirs ? ' active' : ''}`} title="Hide folders — show files only">
                            <input type="checkbox" id="noDirsChk" checked={noDirs} onChange={(e) => setDirFilter(false, e.target.checked)} /> Hide folders
                        </label>
                        <label
                            className={`chk${collPills ? ' active' : ''}`}
                            title="Show a “+ collection” pill on every file — add the book to a collection, or make a new one, without dragging"
                        >
                            <input type="checkbox" id="collPillsChk" checked={collPills} onChange={(e) => toggleCollPills(e.target.checked)} /> Collection pills
                        </label>
                        <button type="button" id="viewBtn" className={view === 'grid' ? 'active' : undefined} title="Switch between list and large-image view" onClick={toggleView}>
                            <BrowseIcon name={view === 'grid' ? 'list' : 'grid'} />
                            <span>{view === 'grid' ? 'List' : 'Large'}</span>
                        </button>
                        <button
                            type="button"
                            id="scanBtn"
                            disabled={scanning}
                            title="Extract cover thumbnails for books that aren't in the library yet — this folder and its subfolders, or, while searching, the indexed Dropbox/peer roots"
                            onClick={() => void scanCovers()}
                        >
                            {scanning ? (
                                <>
                                    <Spinner />
                                    Scanning…
                                </>
                            ) : (
                                <>
                                    <BrowseIcon name="image" />
                                    <span>Scan covers</span>
                                </>
                            )}
                        </button>
                        {/* Walks the OS file manager — only on localhost, and meaningless in the cloud */}
                        {local && current && !isDbx && (
                            <button type="button" id="openFolderBtn" title="Open this folder in your computer's file manager" disabled={openingFolder} onClick={() => void openFolder()}>
                                <BrowseIcon name="openFolder" />
                                <span>Open folder</span>
                            </button>
                        )}
                        <button type="button" id="railBtn" className={railOpen ? 'active' : undefined} title="Show or hide the Collections and Tag cart column" onClick={() => setRail(!railOpen)}>
                            Collections
                        </button>
                    </div>

                    <div className="error-banner" id="errorBanner" style={{ display: error ? 'block' : 'none' }}>
                        {error}
                    </div>

                    <Listing
                        dirs={dirs}
                        files={files}
                        searching={searching}
                        search={search}
                        parent={current?.parent || null}
                        filter={query}
                        dirsOnly={dirsOnly}
                        noDirs={noDirs}
                        view={view}
                        collPills={collPills}
                        badges={badges}
                        placeholder={listPlaceholder}
                        onOpenDir={(p, e) => openDir(p, e)}
                        onOpenFile={(f, e) => void openFile(f, e)}
                        onFileMenu={(f, e) => {
                            e.preventDefault();
                            setMenu({ x: e.clientX, y: e.clientY, file: f });
                        }}
                        onSaveTags={saveTags}
                        onTrash={(f) => void trashFile(f)}
                        onOpenCollection={openCollection}
                    />

                    <datalist id="tagVocab">
                        {(current?.vocab || []).map((t) => (
                            <option key={t} value={t} />
                        ))}
                    </datalist>

                    <div className="nav-links">
                        <a href="/">Home</a>
                        <a href="/library">Library</a>
                        <a href="/upload">Upload</a>
                    </div>
                </div>

                {/* Third column, toggled by the toolbar button: collections (drop
                    targets + list + create form) stacked above the tag cart. */}
                <aside className={`coll-rail${railOpen ? '' : ' hidden'}`} id="sideRail">
                    <div onClickCapture={onDockClickCapture} style={{ display: 'contents' }}>
                        <CollDock books={libraryBooks} />
                    </div>
                    <TagCart
                        cart={cart}
                        open={cartOpen}
                        onToggle={() => setCartOpenAndSave(!cartOpen)}
                        onChange={setCart}
                        onDrop={(it) => addToCart([{ path: it.path!, name: it.name || it.path!.split('/').pop() || '' }])}
                        onTagsChanged={onTagsBulk}
                        onError={setError}
                        flash={cartFlash}
                        setFlash={setCartFlash}
                    />
                </aside>

                {/* Fourth column: one collection's details (CollDrawer renders
                    its own .coll-drawer root, or nothing). The library shows
                    this as a modal drawer; here `.layout > .coll-drawer` makes
                    it a plain column. */}
                <CollDrawer books={libraryBooks} filterLabel={false} />
            </div>

            {menu && (
                <FileMenu
                    menu={menu}
                    onClose={() => setMenu(null)}
                    onAddToCart={(f) => addToCart([{ path: f.path, name: f.name }])}
                    onPin={pinFile}
                    onDownload={(f) => void downloadFile(f)}
                    onTrash={(f) => void trashFile(f)}
                />
            )}
        </>
    );
}

/** A path as pasted from a file manager or shell: no surrounding quotes, no trailing slash. */
function cleanPastedPath(raw: string): string {
    let p = raw.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    if (p.startsWith('file://')) p = decodeURIComponent(p.slice(7));
    return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

function Crumb({ label, icon, current, onClick }: { label: string; icon?: 'home' | 'cloud'; current?: boolean; onClick: (e: MouseEvent) => void }) {
    if (current) {
        return (
            <span className="crumb-current">
                {icon && <BrowseIcon name={icon} />}
                {label}
            </span>
        );
    }
    return (
        <a
            href="#"
            onClick={(e) => {
                e.preventDefault();
                onClick(e);
            }}
        >
            {icon && <BrowseIcon name={icon} />}
            {label}
        </a>
    );
}
