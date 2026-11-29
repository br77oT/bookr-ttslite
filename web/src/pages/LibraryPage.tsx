import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { API } from '../lib/api';
import { APP_NAME, setPageTitle } from '../lib/config';
import { store } from '../lib/storage';
import type { AuthUser, BookSummary } from '../lib/types';
import BookCard from '../components/common/BookCard';
import CollDock from '../components/collections/CollDock';
import CollDrawer from '../components/collections/CollDrawer';
import CollPanel from '../components/collections/CollPanel';
import CollPill from '../components/collections/CollPill';
import CollSelect from '../components/collections/CollSelect';
import { useCollections } from '../hooks/useCollections';
import { emptyMessage, sortByLastOpened } from '../lib/collections';
import { Icon } from '../lib/icons';
import {
    CollectionPills,
    FillCovers,
    HoverPreview,
    LiteBooks,
    ShelfCalmHover,
    ShelfHighlights,
    ShelfNoLabels,
    ShelfPlain,
    ShelfView as ShelfViewPref,
    SpineArt,
    SpineBlend,
    SpineGaps,
    SpineLean,
    SpineOutline,
    SpineShadow,
    usePref,
} from '../lib/prefs';
import type { BottomShelfChange } from '../lib/linkClicks';
import ThemeToggle from '../components/common/ThemeToggle';
import TopNav from '../components/common/TopNav';
import ShelfView from '../components/library/ShelfView';
import ViewMenu, { ViewMenuGroup, ViewMenuItem } from '../components/common/ViewMenu';
import { confirmDialog, promptDialog } from '../lib/dialog';
import { appToast } from '../lib/toast';

const TYPE_FILTERS = ['all', 'pdf', 'epub', 'mobi', 'txt', 'rtf', 'html', 'md'];
const VARIANT_LABELS: Record<string, string> = { pdf2htmlex: 'Fixed', pdftohtml: 'Reflow' };

type CardBook = BookSummary & { _variants?: { converter?: string | null; id: string; slug?: string }[] };

/**
 * Collapse PDF conversion variants (books sharing a variantGroup) into one
 * card, so a reflowed sibling isn't a second book. The representative is the
 * fixed-layout version when present; it carries a `_variants` list for chips.
 */
function collapseVariants(books: BookSummary[]): CardBook[] {
    const groups = new Map<string, CardBook>();
    const out: CardBook[] = [];
    for (const b of books) {
        if (!b.variantGroup) {
            out.push(b);
            continue;
        }
        let rep = groups.get(b.variantGroup);
        if (!rep) {
            rep = { ...b, _variants: [] };
            groups.set(b.variantGroup, rep);
            out.push(rep);
        }
        rep._variants!.push({ converter: b.converter, id: b.id, slug: b.slug });
        if (b.converter === 'pdf2htmlex') {
            const variants = rep._variants;
            Object.assign(rep, b, { _variants: variants });
        }
    }
    return out;
}

export default function LibraryPage() {
    const [allBooks, setAllBooks] = useState<BookSummary[]>([]);
    const [vocabTags, setVocabTags] = useState<string[]>([]);
    const [user, setUser] = useState<AuthUser | null>(null);
    const [searchParams, setSearchParams] = useSearchParams();

    // A ?tag= / ?type= in the URL wins over the remembered filter, so links
    // like /library?tag=python open straight into that view.
    const typeFilter = searchParams.get('type') || 'all';
    const tagFilter = searchParams.get('tag') ?? store.get('library-tag-filter') ?? 'all';

    // Free-text filter over title and author. Session-only on purpose: a
    // remembered query silently hiding most of the library would look like
    // lost books.
    const [query, setQuery] = useState('');
    const [selectMode, setSelectMode] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [bulkTag, setBulkTag] = useState('');
    const liteOn = usePref(LiteBooks);
    const shelfPref = usePref(ShelfViewPref);
    // Shelf view is a different way to look at the same filtered set, so the
    // filters, tags and counts above keep working as they do in grid view.
    // Bulk selection stays a grid job — you cannot tick a spine.
    const shelfOn = shelfPref && !selectMode;

    // Ctrl+Shift+click on any book link pins it to the reader's bottom shelf
    // (toast + card state come from linkClicks); keep the in-memory list in step.
    useEffect(() => {
        const onChange = (e: Event) => {
            const d = (e as CustomEvent<BottomShelfChange>).detail;
            if (!d) return;
            setAllBooks((books) => books.map((b) => (b.id === d.bookId ? { ...b, bottomShelfAt: d.bottomShelfAt } : b)));
        };
        document.addEventListener('bottom-shelf-change', onChange);
        return () => document.removeEventListener('bottom-shelf-change', onChange);
    }, []);

    // Collections: the dock, drawer and side panel (components/collections)
    // share one store; `?collection=` filters the grid to one of them.
    const coll = useCollections();
    const pillsOn = usePref(CollectionPills);
    const [bulkColl, setBulkColl] = useState('');
    const [cartColl, setCartColl] = useState('');
    // The bulk select defaults to the collection the grid is filtered to
    const bulkCollId = parseInt(bulkColl || (coll.current ? String(coll.current) : ''), 10) || 0;

    // Books dragged into the cart. Unlike the selection this survives filter
    // changes and reloads, so books can be gathered from several views first.
    const narrow = () => window.matchMedia('(max-width: 900px)').matches;
    const [cart, setCart] = useState<string[]>(() => store.getJSON<string[]>('library-tag-cart', []));
    const [cartOpen, setCartOpen] = useState(() => store.get('library-cart-open') !== 'false' && !narrow());
    const [cartTag, setCartTag] = useState('');
    const [cartStatus, setCartStatus] = useState('');
    const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

    const load = useCallback(async () => {
        try {
            const [books, tags] = await Promise.all([API.getLibrary(), API.getTags().catch(() => [])]);
            setAllBooks(books);
            setVocabTags(tags);
        } catch (err) {
            console.error('Failed to load library:', err);
        }
    }, []);

    useEffect(() => {
        setPageTitle('Library');
        void load();
        void API.getAuthUser().then(setUser);
    }, [load]);

    useEffect(() => {
        store.setJSON('library-tag-cart', cart);
    }, [cart]);

    // This page's dock/panel state lives under the 'library-coll-*' keys; a
    // file imported from a collection drawer becomes a library book.
    useEffect(() => {
        document.body.dataset.collStore = 'library';
        const onImported = () => void load();
        document.addEventListener('collections:book-imported', onImported);
        return () => {
            delete document.body.dataset.collStore;
            document.removeEventListener('collections:book-imported', onImported);
        };
    }, [load]);

    function setFilters(next: { type?: string; tag?: string }) {
        const p = new URLSearchParams(searchParams);
        const type = next.type ?? typeFilter;
        const tag = next.tag ?? tagFilter;
        if (type === 'all') p.delete('type');
        else p.set('type', type);
        if (tag === 'all') p.delete('tag');
        else p.set('tag', tag);
        if (next.tag !== undefined) store.set('library-tag-filter', next.tag);
        setSearchParams(p, { replace: true });
    }

    // Every tag the user can filter or pick from: those in use on books, plus
    // standalone ones they created, with counts. Case-insensitive keying,
    // first-seen spelling shown, alphabetical.
    const knownTags = useMemo(() => {
        const byKey = new Map<string, { tag: string; count: number }>();
        const touch = (t: string) => {
            const key = t.toLowerCase();
            if (!byKey.has(key)) byKey.set(key, { tag: t, count: 0 });
            return byKey.get(key)!;
        };
        for (const b of allBooks) for (const t of b.tags || []) touch(t).count++;
        for (const t of vocabTags) touch(t);
        return [...byKey.values()].sort((a, b) => a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' }));
    }, [allBooks, vocabTags]);

    const visible = useMemo(() => {
        const matchesTag = (book: BookSummary) => {
            if (tagFilter === 'all') return true;
            const tags = book.tags || [];
            if (tagFilter === 'untagged') return tags.length === 0;
            return tags.some((t) => t.toLowerCase() === tagFilter.toLowerCase());
        };
        const members = coll.memberIds;
        const inCollection = (b: CardBook) => !members || members.has(b.id) || (b._variants || []).some((v) => members.has(v.id));
        let books = collapseVariants(allBooks).filter(inCollection);
        // Inside a collection, most recently opened first — the point of a
        // collection is to jump back into what you were reading
        if (members) books = sortByLastOpened(books);
        const q = query.trim().toLowerCase();
        const matchesQuery = (b: BookSummary) => !q || (b.title || '').toLowerCase().includes(q) || (b.author || '').toLowerCase().includes(q);
        return books
            .filter((b) => typeFilter === 'all' || b.type === typeFilter)
            .filter(matchesTag)
            .filter(matchesQuery);
    }, [allBooks, typeFilter, tagFilter, coll.memberIds, query]);

    function flashCart(msg: string) {
        setCartStatus(msg);
        clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => setCartStatus(''), 2500);
    }

    function addToCart(ids: string[]) {
        const known = new Set(cart);
        const added = ids.filter((id) => id && !known.has(id));
        if (!added.length) {
            flashCart('Already in the cart');
            return;
        }
        setCart([...cart, ...added]);
        // Popping the panel open on a phone would cover what you're browsing;
        // the count badge in the docked header is feedback enough there.
        if (!narrow()) applyCartOpen(true);
        flashCart(`Added ${added.length} book${added.length === 1 ? '' : 's'}`);
    }

    function applyCartOpen(open: boolean) {
        setCartOpen(open);
        store.set('library-cart-open', open);
    }

    async function applyTagsTo(ids: string[], mode: 'add' | 'remove', tag: string) {
        if (!tag || !ids.length) return null;
        try {
            const result = await API.bulkTags(ids, mode === 'add' ? { add: [tag] } : { remove: [tag] });
            setAllBooks((books) => books.map((b) => (result.tags[b.id] ? { ...b, tags: result.tags[b.id] } : b)));
            return result;
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
            return null;
        }
    }

    async function createTag() {
        const name = await promptDialog('New tag name:');
        if (name === null) return;
        const tag = name.trim();
        if (!tag) return;
        try {
            const result = await API.createTag(tag);
            setVocabTags(result.tags);
            setFilters({ tag: result.tag });
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    }

    async function deleteTag(tag: string, count: number) {
        const msg = count
            ? `Delete the tag "${tag}" and remove it from ${count} book${count === 1 ? '' : 's'}?`
            : `Delete the tag "${tag}"?`;
        if (!await confirmDialog(msg)) return;
        try {
            await API.deleteTag(tag);
            const key = tag.toLowerCase();
            setVocabTags((v) => v.filter((t) => t.toLowerCase() !== key));
            setAllBooks((books) => books.map((b) => ({ ...b, tags: (b.tags || []).filter((t) => t.toLowerCase() !== key) })));
            if (tagFilter.toLowerCase() === key) setFilters({ tag: 'all' });
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    }

    // Share every selected book at one level; books someone else owns are
    // skipped by the server and reported.
    async function bulkShare(v: string) {
        if (!v || !selected.size) return;
        const level = v === 'null' ? null : (v as 'connections' | 'public');
        try {
            const result = await API.bulkShare([...selected], level);
            setAllBooks((books) => books.map((b) => (selected.has(b.id) && b.canEdit !== false ? { ...b, share: level } : b)));
            const skipped = (result as { skipped?: number }).skipped;
            if (skipped) appToast(`${skipped} book${skipped === 1 ? '' : 's'} skipped: only the owner can share a book.`);
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    }

    const cartBooks = cart.map((id) => allBooks.find((b) => b.id === id)).filter(Boolean) as BookSummary[];
    const tagSuggestions = knownTags.map((t) => t.tag);
    const cartApi = {
        has: (id: string) => cart.includes(id),
        toggle: (id: string) => {
            if (cart.includes(id)) {
                setCart(cart.filter((x) => x !== id));
                flashCart('Removed from cart');
            } else {
                addToCart([id]);
            }
        },
    };

    return (
        <div className="container has-tag-cart">
            <TopNav />
            <header className="header" style={{ position: 'relative' }}>
                <Link to="/" className="back-link">
                    ← <span className="app-name">{APP_NAME}</span>
                </Link>
                <h1>
                    <span className="app-name">{APP_NAME}</span> - Your Library
                </h1>
                <div
                    className="library-header-actions"
                    style={{ position: 'absolute', top: '0.2rem', right: 0, display: 'flex', gap: 12, alignItems: 'center' }}
                >
                    <a
                        href="/store?store=1"
                        title="Open the publisher store"
                        style={{
                            fontSize: '0.85rem',
                            fontWeight: 600,
                            color: 'var(--brand-700)',
                            textDecoration: 'none',
                            border: '1px solid var(--brand-700)',
                            padding: '4px 12px',
                            borderRadius: 20,
                        }}
                    >
                        <Icon name="store" size={15} /> Store
                    </a>
                    {user && <span style={{ fontSize: '0.85rem', color: 'var(--tx-faint)' }}>{user.username}</span>}
                    <a
                        href="#"
                        style={{ fontSize: '0.85rem' }}
                        onClick={async (e) => {
                            e.preventDefault();
                            if (!user?.local) await API.logout();
                            location.href = '/login';
                        }}
                    >
                        {user?.local ? 'Sign in' : 'Log out'}
                    </a>
                    <ThemeToggle className="theme-toggle-inline" />
                </div>
            </header>

            <div className="filter-bar">
                {TYPE_FILTERS.map((t) => (
                    <button
                        key={t}
                        className={`filter-btn${typeFilter === t ? ' active' : ''}`}
                        onClick={() => setFilters({ type: t })}
                    >
                        {t === 'all' ? 'All' : t.toUpperCase()}
                    </button>
                ))}
                <input
                    type="search"
                    id="bookFilterInput"
                    className="book-filter-input"
                    placeholder="Filter by title or author…"
                    autoComplete="off"
                    aria-label="Filter books by title or author"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                />
            </div>

            <div className="filter-bar tag-bar">
                <button
                    className={`filter-btn tag-filter-btn${tagFilter === 'all' ? ' active' : ''}`}
                    onClick={() => setFilters({ tag: 'all' })}
                >
                    <Icon name="tag" size={14} /> All tags
                </button>
                {knownTags.map((t) => {
                    const active = tagFilter.toLowerCase() === t.tag.toLowerCase();
                    return (
                        <button
                            key={t.tag}
                            className={`filter-btn tag-filter-btn${active ? ' active' : ''}`}
                            onClick={() => setFilters({ tag: active ? 'all' : t.tag })}
                        >
                            {t.tag} ({t.count})
                            <span
                                className="tag-delete"
                                title={`Delete tag "${t.tag}"`}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    void deleteTag(t.tag, t.count);
                                }}
                            >
                                ×
                            </span>
                        </button>
                    );
                })}
                {/* A tag from the URL that nothing carries still gets a button, so
                    the active filter is always visible and can be switched off */}
                {tagFilter !== 'all' && tagFilter !== 'untagged' && !knownTags.some((t) => t.tag.toLowerCase() === tagFilter.toLowerCase()) && (
                    <button className="filter-btn tag-filter-btn active" onClick={() => setFilters({ tag: 'all' })}>
                        {tagFilter} (0)
                    </button>
                )}
                {allBooks.some((b) => !(b.tags || []).length) && (
                    <button
                        className={`filter-btn tag-filter-btn${tagFilter === 'untagged' ? ' active' : ''}`}
                        onClick={() => setFilters({ tag: tagFilter === 'untagged' ? 'all' : 'untagged' })}
                    >
                        Untagged ({allBooks.filter((b) => !(b.tags || []).length).length})
                    </button>
                )}
            </div>

            <div className="library-actions">
                <button className="link-btn" onClick={createTag}>
                    ＋ New tag
                </button>
                <button
                    className={`link-btn${selectMode ? ' active' : ''}`}
                    onClick={() => {
                        setSelectMode(!selectMode);
                        setSelected(new Set());
                    }}
                >
                    <Icon name="checkbox" size={15} /> {selectMode ? 'Selecting…' : 'Select books'}
                </button>
                <button
                    className={`link-btn${coll.panelOpen ? ' active' : ''}`}
                    id="collectionsBtn"
                    title="Collections: group books by topic, drag books in, set tasks and due dates"
                    onClick={() => coll.actions.setPanelOpen(!coll.panelOpen)}
                >
                    <Icon name="folder" size={15} /> Collections
                </button>
                <button
                    className={`link-btn${liteOn ? ' active' : ''}`}
                    id="liteBtn"
                    title="Lite view: no card borders or gaps"
                    onClick={() => LiteBooks.toggle()}
                >
                    <svg className="ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="3" width="8" height="8" />
                        <rect x="13" y="3" width="8" height="8" />
                        <rect x="3" y="13" width="8" height="8" />
                        <rect x="13" y="13" width="8" height="8" />
                    </svg>{' '}
                    Lite view
                </button>
                <ViewMenu>
                    <ViewMenuItem pref={FillCovers} id="fillBtn" label="Fill covers" hint="Crop each cover to fill its tile" />
                    <ViewMenuItem
                        pref={CollectionPills}
                        id="collPillsBtn"
                        label="Collection pills"
                        hint="“+ collection” on every card"
                        title="A “+ collection” pill on every card — add the book to a collection, or make a new one, without dragging"
                    />
                    <ViewMenuItem pref={HoverPreview} id="previewBtn" label="Hover preview" hint="Rest on a book to see it large" />
                    <ViewMenuGroup
                        pref={SpineArt}
                        id="spineArtGroup"
                        heading="Spine art"
                        badge="shelf view"
                        options={[
                            { value: 'cloth', label: 'Cloth colour', hint: 'The generated spine colour' },
                            { value: 'cover', label: 'Cover, clipped', hint: "The cover's left edge, cropped to the spine" },
                            { value: 'strip', label: 'First 3%, stretched', hint: 'The cover’s first 3% blown up across the spine' },
                            { value: 'tile', label: 'First 3%, tiled', hint: 'That same sliver repeated along the spine' },
                        ]}
                    />
                    <div className="view-menu-group" id="spineStyleGroup">
                        <div className="view-menu-heading">
                            Spine style <span>shelf view</span>
                        </div>
                        <ViewMenuItem pref={SpineOutline} id="spineOutlineBtn" label="Outlined titles" hint="An outline around the title on some spines" />
                        <ViewMenuItem pref={SpineShadow} id="spineShadowBtn" label="Label shadow" hint="Drop shadow behind the lettering on cover art" />
                        <ViewMenuItem pref={SpineLean} id="spineLeanBtn" label="Let some books lean" hint="A few books stand at a slant" />
                        <ViewMenuItem pref={SpineGaps} id="spineGapsBtn" label="Uneven gaps" hint="A little shelf between some books" />
                        <ViewMenuItem
                            pref={ShelfCalmHover}
                            id="calmHoverBtn"
                            label="Calm hover"
                            hint="Fade the shelf around the book instead of lifting it"
                            title="Fade the shelf around the book under the pointer instead of lifting it"
                        />
                        <ViewMenuItem
                            pref={ShelfPlain}
                            id="plainShelfBtn"
                            label="Plain shelf"
                            hint="Spines only: colours and a sans-serif face"
                            title="Spines only: coloured backgrounds, one sans-serif face — no cover art, face-front books or piles"
                        />
                        <ViewMenuItem pref={ShelfNoLabels} id="noLabelsBtn" label="Hide labels" hint="No title or author on spines and face-front books" />
                    </div>
                    <div className="view-menu-group" id="shelfRowsGroup">
                        <div className="view-menu-heading">
                            Top shelves <span>shelf view</span>
                        </div>
                        <ViewMenuItem
                            pref={ShelfHighlights}
                            id="shelfHighlightsBtn"
                            label="Pinned & recent on top"
                            hint="First shelf pinned, second newest added"
                            title="First shelf your pinned books, second the most recently added — the whole library follows below"
                        />
                    </div>
                    <ViewMenuGroup
                        pref={SpineBlend}
                        id="spineBlendGroup"
                        heading="Lettering blend"
                        badge="shelf view"
                        options={[
                            { value: 'none', label: 'Normal', hint: 'The ink colour as generated' },
                            { value: 'multiply', label: 'Multiply', hint: 'Type darkens whatever it sits on' },
                            { value: 'screen', label: 'Screen', hint: 'Type lightens whatever it sits on' },
                            { value: 'overlay', label: 'Overlay', hint: 'Contrast against the spine, keeping its colour' },
                            { value: 'difference', label: 'Difference', hint: 'Type inverts the spine beneath it' },
                            { value: 'luminosity', label: 'Luminosity', hint: "Type takes the spine's own hue" },
                        ]}
                    />
                </ViewMenu>
                <button
                    className={`link-btn${shelfPref ? ' active' : ''}`}
                    id="shelfBtn"
                    title="Shelf view: your books as spines on a shelf"
                    onClick={() => ShelfViewPref.toggle()}
                >
                    <svg className="ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 4v13M8 4v13M12.5 4.5l3.5-.6 2 12.8-3.5.6z" />
                        <path d="M2 20h20" />
                    </svg>{' '}
                    Shelf view
                </button>
            </div>

            {selectMode && (
                <div className="bulk-bar">
                    <span className="bulk-count">
                        <span>{selected.size}</span> selected
                    </span>
                    <button className="link-btn" onClick={() => setSelected(new Set(visible.map((b) => b.id)))}>
                        Select all shown
                    </button>
                    <button className="link-btn" onClick={() => setSelected(new Set())}>
                        Clear
                    </button>
                    <input
                        type="text"
                        className="bulk-tag-input"
                        placeholder="Tag name…"
                        list="bulkTagList"
                        autoComplete="off"
                        value={bulkTag}
                        onChange={(e) => setBulkTag(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                void applyTagsTo([...selected], 'add', bulkTag.trim()).then(() => setBulkTag(''));
                            }
                        }}
                    />
                    <datalist id="bulkTagList">
                        {knownTags.map((t) => (
                            <option key={t.tag} value={t.tag} />
                        ))}
                    </datalist>
                    <button
                        className="bulk-btn add"
                        disabled={!selected.size}
                        onClick={() => void applyTagsTo([...selected], 'add', bulkTag.trim()).then(() => setBulkTag(''))}
                    >
                        Add to selected
                    </button>
                    <button
                        className="bulk-btn remove"
                        disabled={!selected.size}
                        onClick={() => void applyTagsTo([...selected], 'remove', bulkTag.trim()).then(() => setBulkTag(''))}
                    >
                        Remove from selected
                    </button>
                    <span className="bulk-sep" />
                    <CollSelect id="bulkCollection" value={bulkCollId ? String(bulkCollId) : ''} onChange={setBulkColl} />
                    <button
                        className="bulk-btn add"
                        id="bulkCollAdd"
                        title="Add the selected books to this collection"
                        onClick={() => {
                            if (!bulkCollId) return appToast('Pick a collection first');
                            if (selected.size) void coll.actions.addBooks(bulkCollId, [...selected]);
                        }}
                    >
                        Add to collection
                    </button>
                    <button
                        className="bulk-btn remove"
                        id="bulkCollRemove"
                        title="Remove the selected books from this collection"
                        onClick={() => {
                            if (!bulkCollId) return appToast('Pick a collection first');
                            if (selected.size) void coll.actions.removeBooks(bulkCollId, [...selected]);
                        }}
                    >
                        Remove
                    </button>
                    <select
                        id="bulkShare"
                        className="coll-select"
                        aria-label="Share selected books"
                        title="Share the selected books"
                        value=""
                        onChange={(e) => void bulkShare(e.target.value)}
                    >
                        <option value="">Share…</option>
                        <option value="null">Only me</option>
                        <option value="connections">My connections</option>
                        <option value="public">Public page</option>
                    </select>
                    <button className="link-btn" onClick={() => addToCart([...selected])}>
                        Send to cart →
                    </button>
                    <button className="link-btn" onClick={() => setSelectMode(false)}>
                        Done
                    </button>
                </div>
            )}

            <div className="library-cols">
            <div className="library-main">
            <p className="book-count">
                <span>{visible.length}</span> books
            </p>

            <div id="booksGrid" className={`books-grid${selectMode ? ' select-mode' : ''}${shelfOn ? ' hidden' : ''}`}>
                {visible.map((book) => (
                    <BookCard
                        key={book.id}
                        book={book}
                        draggable
                        onDragStart={(e, id) => {
                            const ids = selectMode && selected.has(id) && selected.size > 1 ? [...selected] : [id];
                            e.dataTransfer.setData('text/plain', JSON.stringify(ids));
                            e.dataTransfer.effectAllowed = 'copy';
                            document.body.classList.add('dragging-book');
                        }}
                        onDragEnd={() => document.body.classList.remove('dragging-book')}
                        tagSuggestions={tagSuggestions}
                        cart={cartApi}
                        selectMode={selectMode}
                        selected={selected.has(book.id)}
                        onToggleSelect={(id) => {
                            const next = new Set(selected);
                            if (next.has(id)) next.delete(id);
                            else next.add(id);
                            setSelected(next);
                        }}
                        onTagClick={(tag) => setFilters({ tag })}
                        onDelete={(id) => {
                            setAllBooks((books) => books.filter((b) => b.id !== id));
                            setCart((c) => c.filter((x) => x !== id));
                        }}
                        onTagsChange={() => void load()}
                        onPinChange={() =>
                            // Mirror the server's order: pinned first (newest pin on
                            // top), then newest added.
                            setAllBooks((books) =>
                                [...books].sort(
                                    (a, b) =>
                                        (b.pinnedAt ? 1 : 0) - (a.pinnedAt ? 1 : 0) ||
                                        +new Date(b.pinnedAt || 0) - +new Date(a.pinnedAt || 0) ||
                                        +new Date(b.dateAdded || 0) - +new Date(a.dateAdded || 0),
                                ),
                            )
                        }
                        extraActions={
                            book._variants && book._variants.length > 1 ? (
                                <span className="book-variant-chips">
                                    {book._variants.map((v) => (
                                        <Link
                                            key={v.id}
                                            className="book-variant-chip"
                                            to={`/reader/${v.slug || encodeURIComponent(v.id)}`}
                                            title={`Open the ${VARIANT_LABELS[v.converter || ''] || 'other'} version`}
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            {VARIANT_LABELS[v.converter || ''] || v.converter || '?'}
                                        </Link>
                                    ))}
                                </span>
                            ) : null
                        }
                        infoExtra={
                            pillsOn ? (
                                // Inside the card link like the tag chips; the pill and
                                // chips stop their own clicks so the reader never opens
                                <div className="book-coll">
                                    <CollPill bookId={book.id} name={book.title} onOpen={(id) => coll.actions.openDetail(id)} />
                                </div>
                            ) : null
                        }
                    />
                ))}
            </div>
            {shelfOn && <ShelfView books={visible} />}
            {visible.length === 0 && (
                <p id="noBooks" className="empty-message">
                    {emptyMessage({ filtered: typeFilter !== 'all' || tagFilter !== 'all' || !!query.trim(), collection: !!coll.current })}
                </p>
            )}
            </div>
            {/* Second column: collections side by side with the library, toggled by the Collections button. */}
            <CollPanel books={allBooks} />
            </div>

            <CollDrawer books={allBooks} />

            {/* Right rail: collections (drop targets + create form) above the tag cart */}
            <aside className="coll-rail" id="sideRail">
            <CollDock books={allBooks} />

            <aside
                className={`tag-cart${cartOpen ? '' : ' collapsed'}${cart.length ? ' has-items' : ''}`}
                onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                    e.currentTarget.classList.add('drag-over');
                }}
                onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.classList.remove('drag-over');
                }}
                onDrop={(e) => {
                    e.preventDefault();
                    e.currentTarget.classList.remove('drag-over');
                    document.body.classList.remove('dragging-book');
                    try {
                        const ids = JSON.parse(e.dataTransfer.getData('text/plain'));
                        addToCart(Array.isArray(ids) ? ids : []);
                    } catch {
                        /* not our payload */
                    }
                }}
            >
                <div className="tag-cart-header" title="Click to collapse or expand" onClick={() => applyCartOpen(!cartOpen)}>
                    <span className="tag-cart-title">
                        <Icon name="cart" size={15} /> Tag cart
                    </span>
                    <span className="tag-cart-count">{cart.length}</span>
                    <span className="tag-cart-chevron">{cartOpen ? '▾' : '▸'}</span>
                </div>
                <div className="tag-cart-body">
                    <div className="tag-cart-list">
                        {cartBooks.length ? (
                            cartBooks.map((b) => (
                                <div key={b.id} className="cart-item" title={b.title}>
                                    <span className="cart-item-title">{b.title}</span>
                                    <button
                                        className="cart-item-remove"
                                        title="Remove from cart"
                                        onClick={() => setCart(cart.filter((id) => id !== b.id))}
                                    >
                                        ×
                                    </button>
                                </div>
                            ))
                        ) : (
                            <div className="cart-empty">Drag books here from the library, then tag them all at once.</div>
                        )}
                    </div>
                    <input
                        type="text"
                        className="bulk-tag-input"
                        placeholder="Tag name…"
                        list="bulkTagList"
                        autoComplete="off"
                        value={cartTag}
                        onChange={(e) => setCartTag(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                void applyCartCmd('add');
                            }
                        }}
                    />
                    <div className="tag-cart-actions">
                        <button className="bulk-btn add" disabled={!cart.length} onClick={() => void applyCartCmd('add')}>
                            Add tag to all
                        </button>
                        <button className="bulk-btn remove" disabled={!cart.length} onClick={() => void applyCartCmd('remove')}>
                            Remove tag
                        </button>
                    </div>
                    <div className="tag-cart-coll">
                        <CollSelect id="cartCollection" value={cartColl} onChange={setCartColl} />
                        <button
                            className="bulk-btn add"
                            id="cartCollAdd"
                            title="Add every book in the cart to this collection"
                            onClick={() => {
                                const id = parseInt(cartColl, 10);
                                if (!id) return appToast('Pick a collection first');
                                if (cart.length) void coll.actions.addBooks(id, [...cart]);
                            }}
                        >
                            Add to collection
                        </button>
                    </div>
                    <div className="tag-cart-footer">
                        <button className="link-btn" onClick={() => setCart([])}>
                            Empty cart
                        </button>
                        <span className="tag-cart-status">{cartStatus}</span>
                    </div>
                </div>
            </aside>
            </aside>
        </div>
    );

    // Tag every book in the cart in one request. The cart is kept afterwards so
    // several tags can be applied to the same pile.
    async function applyCartCmd(mode: 'add' | 'remove') {
        const tag = cartTag.trim();
        if (!tag || !cart.length) return;
        const result = await applyTagsTo([...cart], mode, tag);
        if (!result) return;
        setCartTag('');
        const verb = mode === 'add' ? 'Tagged' : 'Untagged';
        flashCart(
            result.changed
                ? `${verb} ${result.changed} book${result.changed === 1 ? '' : 's'}`
                : `No change — "${tag}" ${mode === 'add' ? 'was already on them' : 'was not on them'}`,
        );
    }
}
