import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { API } from '../lib/api';
import { ArrangeApi, FilesApi, WishesApi, type IndexedFile, type Wish } from '../lib/apiPages';
import {
    DEFAULT_LAYOUT_NAME,
    DRAG_MIME,
    MIN_H,
    MIN_W,
    SHELF_SHOW_MAX,
    TINTS,
    applyBoardFilters,
    boardCountText,
    boardScrollKey,
    boardSize,
    cardSearchText,
    clampAlpha,
    cleanLayoutName,
    cleanWish,
    dropItems,
    filterShelf,
    isShelfSort,
    itemKey,
    listOrder,
    makeGroup,
    newGroupSpot,
    normalizeLayout,
    placedCount,
    rangeKeys,
    shelfDateLine,
    tidy,
    wishId,
    type ArrangeGroup,
    type ArrangeItem,
    type DragPayload,
    type ShelfEntry,
    type ShelfSort,
} from '../lib/arrange';
import { lib, setPageTitle } from '../lib/config';
import { store } from '../lib/storage';
import type { BookSummary } from '../lib/types';
import { usePageClass } from '../hooks/usePageClass';
import TopNav from '../components/common/TopNav';
import CoverImg from '../components/common/CoverImg';
import { confirmDialog, promptDialog } from '../lib/dialog';
import { appToast } from '../lib/toast';

/**
 * Arrange (/arrange): the library on the left, a free board on the right.
 * Groups are boxes you place anywhere on the board; books are cards inside a
 * group, each with a line on why it sits there. Everything is saved per user
 * (named layouts under /api/me/arrange) a moment after it changes.
 *
 * The layout rules live in src/lib/arrange.ts; this file is the DOM.
 */

const UNPLACED_KEY = 'arrange-unplaced-only';
const FILES_KEY = 'arrange-files';
const WISHES_KEY = 'arrange-wishes';
const SORT_KEY = 'arrange-sort';
const CARD_TAGS_KEY = 'arrange-card-tags';
const LIST_KEY = 'arrange-list-mode';
const SCROLL_KEY = 'arrange-scroll';

const readerUrl = (b: BookSummary) => `/reader/${b.slug || encodeURIComponent(b.id)}`;
// Open a file: the import landing page starts (or joins) the import and
// moves itself to the reader when the book is readable.
const fileOpenUrl = (p: string) => '/import-wait?path=' + encodeURIComponent(p);

function readDrag(e: React.DragEvent): DragPayload | null {
    try {
        return JSON.parse(e.dataTransfer.getData(DRAG_MIME)) as DragPayload;
    } catch {
        return null;
    }
}
const hasPayload = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes(DRAG_MIME);

type ScrollStore = Record<string, number | [number, number]>;
const scrollStore = (): ScrollStore => store.getJSON<ScrollStore>(SCROLL_KEY, {});
const scrollSave = (patch: ScrollStore) => store.setJSON(SCROLL_KEY, { ...scrollStore(), ...patch });

interface ResolvedCard {
    title: string;
    cover: string | null | undefined;
    tags: string[];
    isFile: boolean;
    isWish: boolean;
}

// --- a card on the board ------------------------------------------------------

interface CardProps {
    it: ArrangeItem;
    index: number;
    groupId: string;
    resolved: ResolvedCard;
    hidden: boolean;
    onNote: (index: number, note: string) => void;
    onRemove: (index: number) => void;
    onOpen: (it: ArrangeItem) => void;
}

const Card = memo(function Card({ it, index, groupId, resolved, hidden, onNote, onRemove, onOpen }: CardProps) {
    const { title, cover, tags, isFile, isWish } = resolved;
    return (
        <div
            className={`card${it.note ? ' has-note' : ''}${isFile ? ' is-file' : ''}${isWish ? ' is-wish' : ''}${hidden ? ' filtered-out' : ''}`}
            draggable
            data-index={index}
            data-search={cardSearchText(title, tags, it.note || '')}
            title={isFile ? `${it.path}\nFile — double-click imports and opens it` : isWish ? `${title}\nOn the wishlist — not in the library yet. Double-click to edit it.` : title}
            onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest('.card-note')) return;
                onOpen(it);
            }}
            onDragStart={(e) => {
                if (e.target !== e.currentTarget) return;
                e.currentTarget.classList.add('dragging');
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData(DRAG_MIME, JSON.stringify({ kind: 'card', groupId, index } satisfies DragPayload));
                e.stopPropagation();
            }}
            onDragEnd={(e) => e.currentTarget.classList.remove('dragging')}
        >
            <div className="card-top">
                {cover ? <CoverImg url={cover} px={34} className="card-cover" draggable={false} /> : <div className="card-cover-blank" />}
                <div className="card-title">{title}</div>
            </div>
            {isWish && <span className="card-wish">to buy</span>}
            {tags.length > 0 && (
                <div className="card-tags">
                    {tags.map((t) => (
                        <span className="card-tag" key={t} title={`Tag: ${t}`}>
                            {t}
                        </span>
                    ))}
                </div>
            )}
            <button type="button" className="card-x" title="Take this card off the board" onClick={() => onRemove(index)}>
                ×
            </button>
            <textarea
                className="card-note"
                rows={1}
                placeholder="Why here?"
                value={it.note || ''}
                onChange={(e) => onNote(index, e.target.value)}
                // Typing in the note must not start a drag of the card
                onMouseDown={(e) => e.stopPropagation()}
                onDragStart={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                }}
            />
        </div>
    );
});

// --- a group box ----------------------------------------------------------------

interface GroupBoxProps {
    g: ArrangeGroup;
    hidden: boolean;
    hiddenCards: Set<string>;
    listMode: boolean;
    focusTitle: boolean;
    resolve: (it: ArrangeItem) => ResolvedCard;
    zTop: React.MutableRefObject<number>;
    onPatch: (id: string, patch: Partial<ArrangeGroup>, opts?: { pin?: boolean }) => void;
    onItems: (id: string, items: ArrangeItem[]) => void;
    onDrop: (id: string, data: DragPayload | null, at: number) => void;
    onDelete: (id: string) => void;
    onTint: (id: string, anchor: HTMLElement) => void;
    onOpen: (it: ArrangeItem) => void;
}

const GroupBox = memo(function GroupBox({ g, hidden, hiddenCards, listMode, focusTitle, resolve, zTop, onPatch, onItems, onDrop, onDelete, onTint, onOpen }: GroupBoxProps) {
    const el = useRef<HTMLElement>(null);
    const titleRef = useRef<HTMLInputElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (focusTitle) titleRef.current?.focus();
    }, [focusTitle]);

    const alpha = clampAlpha(g.alpha);
    const tintCls = g.tint && (TINTS as readonly string[]).includes(g.tint) ? ' tint-' + g.tint : '';

    // Moving and resizing happen on the element during the gesture; the
    // layout is committed (and saved) once on release.
    const startMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('button, input') || listMode) return;
        e.preventDefault();
        const handle = e.currentTarget;
        const box = el.current!;
        const startX = e.clientX;
        const startY = e.clientY;
        const ox = g.x;
        const oy = g.y;
        let nx = ox;
        let ny = oy;
        box.classList.add('moving');
        handle.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
            nx = Math.max(0, Math.round(ox + ev.clientX - startX));
            ny = Math.max(0, Math.round(oy + ev.clientY - startY));
            box.style.left = nx + 'px';
            box.style.top = ny + 'px';
        };
        const up = () => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', up);
            box.classList.remove('moving');
            if (nx !== ox || ny !== oy) onPatch(g.id, { x: nx, y: ny });
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
    };
    const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const handle = e.currentTarget;
        const box = el.current!;
        const startX = e.clientX;
        const startY = e.clientY;
        const ow = g.w;
        const oh = g.h;
        let nw = ow;
        let nh = oh;
        handle.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
            nw = Math.max(MIN_W, Math.round(ow + ev.clientX - startX));
            nh = Math.max(MIN_H, Math.round(oh + ev.clientY - startY));
            box.style.width = nw + 'px';
            box.style.height = nh + 'px';
        };
        const up = () => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', up);
            if (nw !== ow || nh !== oh) onPatch(g.id, { w: nw, h: nh });
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
    };

    const clearInsert = () => {
        for (const c of bodyRef.current?.querySelectorAll('.insert-before') || []) c.classList.remove('insert-before');
    };

    return (
        <section
            ref={el}
            className={`group${tintCls}${hidden ? ' filtered-out' : ''}`}
            data-id={g.id}
            style={{ left: g.x, top: g.y, width: g.w, height: g.h, ['--g-alpha' as string]: Math.round(alpha * 100) + '%' }}
            // Last touched comes to the front. A z-index, not a re-append:
            // moving the node in the DOM mid-press swallows the click on
            // the header's buttons.
            onPointerDown={() => {
                if (el.current) el.current.style.zIndex = String(++zTop.current);
            }}
            onDragOver={(e) => {
                if (!hasPayload(e)) return;
                e.preventDefault();
                e.stopPropagation();
                el.current?.classList.add('drop-over');
                clearInsert();
                const over = (e.target as HTMLElement).closest('.card');
                if (over) over.classList.add('insert-before');
            }}
            onDragLeave={(e) => {
                if (el.current?.contains(e.relatedTarget as Node)) return;
                el.current?.classList.remove('drop-over');
                clearInsert();
            }}
            onDrop={(e) => {
                if (!hasPayload(e)) return;
                e.preventDefault();
                e.stopPropagation();
                el.current?.classList.remove('drop-over');
                clearInsert();
                const over = (e.target as HTMLElement).closest('.card') as HTMLElement | null;
                const at = over ? +(over.dataset.index || 0) : g.items.length;
                onDrop(g.id, readDrag(e), at);
            }}
        >
            <div className="group-head" onPointerDown={startMove}>
                <input
                    ref={titleRef}
                    className="group-title"
                    value={g.title}
                    placeholder="Group name"
                    spellCheck={false}
                    // A group being named stays visible even if the name no longer matches the filter
                    onChange={(e) => onPatch(g.id, { title: e.target.value }, { pin: true })}
                    // The header drags the group; the title input must stay typeable.
                    onPointerDown={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    }}
                />
                <span className="group-count">{g.items.length || ''}</span>
                <button type="button" className="group-btn tint" title="Background colour and opacity" onClick={(e) => onTint(g.id, e.currentTarget)}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" />
                    </svg>
                </button>
                <button type="button" className="group-btn del" title="Remove this group (the books stay in the library)" onClick={() => onDelete(g.id)}>
                    ×
                </button>
            </div>
            <textarea
                className="group-desc"
                rows={1}
                placeholder="What this group is for…"
                value={g.desc || ''}
                onChange={(e) => onPatch(g.id, { desc: e.target.value }, { pin: true })}
            />
            <div className="group-body" ref={bodyRef}>
                {g.items.map((it, i) => (
                    <Card
                        key={itemKey(it)}
                        it={it}
                        index={i}
                        groupId={g.id}
                        resolved={resolve(it)}
                        hidden={hiddenCards.has(`${g.id}|${itemKey(it)}`)}
                        onNote={(index, note) => onItems(g.id, g.items.map((x, j) => (j === index ? { ...x, note } : x)))}
                        onRemove={(index) => onItems(g.id, g.items.filter((_, j) => j !== index))}
                        onOpen={onOpen}
                    />
                ))}
            </div>
            <div className="group-resize" title="Resize" onPointerDown={startResize} />
        </section>
    );
});

// --- the page -------------------------------------------------------------------

export default function ArrangePage() {
    usePageClass('arrange');
    const navigate = useNavigate();
    const [params] = useSearchParams();

    const [books, setBooks] = useState<BookSummary[]>([]);
    const [files, setFiles] = useState<IndexedFile[]>([]);
    const [filesLoaded, setFilesLoaded] = useState(false);
    const [filesLoading, setFilesLoading] = useState(false);
    const [wishes, setWishes] = useState<Wish[]>([]);
    const wishesRef = useRef<Wish[]>([]);
    const [wishFormOpen, setWishFormOpen] = useState(false);
    const [wishTitle, setWishTitle] = useState('');
    const [wishAuthor, setWishAuthor] = useState('');
    const wishTitleRef = useRef<HTMLInputElement>(null);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [groups, setGroupsState] = useState<ArrangeGroup[]>([]);
    const groupsRef = useRef<ArrangeGroup[]>([]);
    const [layoutName, setLayoutName] = useState('');
    const layoutNameRef = useRef('');
    const [layoutNames, setLayoutNames] = useState<string[]>([]);
    const [status, setStatus] = useState<{ text: string; cls: string }>({ text: '', cls: '' });
    const [focusGroup, setFocusGroup] = useState<string | null>(null);

    // Shelf options (remembered per browser)
    const [filterText, setFilterText] = useState('');
    const [unplaced, setUnplaced] = useState(() => store.get(UNPLACED_KEY) === '1');
    const [filesChk, setFilesChk] = useState(() => store.get(FILES_KEY) === '1');
    const [wishesChk, setWishesChk] = useState(() => store.get(WISHES_KEY) !== '0');
    const [sort, setSort] = useState<ShelfSort>(() => {
        const v = store.get(SORT_KEY);
        return isShelfSort(v) ? v : 'title';
    });
    const [selected, setSelected] = useState<Set<string>>(() => new Set());
    const selectAnchor = useRef<string | null>(null);

    // Second toolbar row
    const [groupFilter, setGroupFilter] = useState('');
    const [cardFilter, setCardFilter] = useState('');
    const [cardTags, setCardTags] = useState(() => store.get(CARD_TAGS_KEY) !== '0');
    const [listMode, setListMode] = useState(() => store.get(LIST_KEY) === '1');
    const [pinned, setPinned] = useState<Set<string>>(() => new Set());

    const [tintTarget, setTintTarget] = useState<{ groupId: string; anchor: HTMLElement } | null>(null);
    const tintPopRef = useRef<HTMLDivElement>(null);

    const shelfListRef = useRef<HTMLDivElement>(null);
    const boardWrapRef = useRef<HTMLDivElement>(null);
    const boardRef = useRef<HTMLDivElement>(null);
    const zTop = useRef(1);
    const scrollReady = useRef(false); // no saving until the first restore — "Loading…" would save 0
    const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const dragBadge = useRef<HTMLDivElement | null>(null);

    const byId = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
    const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files]);
    const byWish = useMemo(() => new Map(wishes.map((w) => [w.id, w])), [wishes]);

    // ---- Persistence ----
    const save = useCallback(async () => {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = null;
        const name = layoutNameRef.current;
        const body = { groups: groupsRef.current };
        try {
            await ArrangeApi.put(name, body);
            setLayoutNames((names) => (names.includes(name) ? names : [...names, name]));
            if (name === layoutNameRef.current) setStatus({ text: 'Saved', cls: 'saved' });
        } catch (err) {
            if (name === layoutNameRef.current) setStatus({ text: `Not saved: ${(err as Error).message}`, cls: 'error' });
        }
    }, []);
    const scheduleSave = useCallback(() => {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        setStatus({ text: 'Unsaved…', cls: 'saving' });
        saveTimer.current = setTimeout(save, 600);
    }, [save]);
    const flushSave = useCallback(async () => {
        if (saveTimer.current) await save();
    }, [save]);
    useEffect(() => {
        const onUnload = () => {
            if (saveTimer.current) {
                clearTimeout(saveTimer.current);
                // A keepalive fetch survives the page going away.
                fetch(lib(`/api/me/arrange/${encodeURIComponent(layoutNameRef.current)}`), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ groups: groupsRef.current }),
                    keepalive: true,
                }).catch(() => undefined);
            }
        };
        window.addEventListener('beforeunload', onUnload);
        return () => window.removeEventListener('beforeunload', onUnload);
    }, []);

    /** Replace the groups, remember them for the saver, and save in a moment. */
    const commit = useCallback(
        (next: ArrangeGroup[] | ((cur: ArrangeGroup[]) => ArrangeGroup[])) => {
            const n = typeof next === 'function' ? next(groupsRef.current) : next;
            groupsRef.current = n;
            setGroupsState(n);
            scheduleSave();
        },
        [scheduleSave],
    );
    const pinDrop = useCallback((g: ArrangeGroup | string, it: ArrangeItem | null) => {
        const gid = typeof g === 'string' ? g : g.id;
        setPinned((p) => {
            const n = new Set(p);
            n.add(gid);
            if (it) n.add(`${gid}|${itemKey(it)}`);
            return n;
        });
    }, []);

    // ---- Scroll positions, remembered per browser ----
    const restoreShelfScroll = useCallback(() => {
        const y = scrollStore().shelf;
        if (typeof y === 'number' && shelfListRef.current) shelfListRef.current.scrollTop = y;
    }, []);
    const restoreBoardScroll = useCallback(() => {
        const p = scrollStore()[boardScrollKey(layoutNameRef.current, listMode)];
        if (Array.isArray(p) && boardWrapRef.current) {
            boardWrapRef.current.scrollLeft = p[0] || 0;
            boardWrapRef.current.scrollTop = p[1] || 0;
        }
    }, [listMode]);

    // ---- Files from the browse index ----
    const loadFiles = useCallback(async () => {
        if (filesLoaded || filesLoading) return;
        setFilesLoading(true);
        try {
            const data = await FilesApi.all();
            setFiles((data.files || []).filter((f) => !f.imported));
            setFilesLoaded(true);
        } catch (err) {
            setStatus({ text: `Files not loaded: ${(err as Error).message}`, cls: 'error' });
        }
        setFilesLoading(false);
    }, [filesLoaded, filesLoading]);
    // The list just grew; a saved position may now be reachable
    useEffect(() => {
        if (filesLoaded) {
            restoreShelfScroll();
            restoreBoardScroll();
        }
    }, [filesLoaded, restoreShelfScroll, restoreBoardScroll]);

    // ---- Layouts ----
    const syncUrl = (name: string) => {
        const u = new URL(location.href);
        u.searchParams.set('layout', name);
        history.replaceState(null, '', u);
    };
    const [loadedTick, setLoadedTick] = useState(0);
    const openLayout = useCallback(
        async (name: string) => {
            await flushSave(); // flush the old board before leaving it
            layoutNameRef.current = name;
            setLayoutName(name);
            setPinned(new Set());
            let next: ArrangeGroup[] = [];
            try {
                const saved = await ArrangeApi.get(name);
                if (saved) next = normalizeLayout(saved).groups;
                setStatus({ text: next.length ? 'Saved' : '', cls: 'saved' });
            } catch (err) {
                setStatus({ text: `Could not load: ${(err as Error).message}`, cls: 'error' });
            }
            groupsRef.current = next;
            setGroupsState(next);
            syncUrl(name);
            setLoadedTick((t) => t + 1);
        },
        [flushSave],
    );
    useEffect(() => {
        if (layoutName) setPageTitle(`${layoutName} · Arrange`);
    }, [layoutName]);
    // After a layout (or list mode) lands, put the board back where it was
    useEffect(() => {
        restoreBoardScroll();
    }, [loadedTick, listMode, restoreBoardScroll]);
    // File cards on the board need the file list for their covers
    useEffect(() => {
        if (loadedTick && (filesChk || groups.some((g) => g.items.some((it) => it.path)))) loadFiles();
    }, [loadedTick, filesChk, groups, loadFiles]);

    const askName = async (question: string, initial?: string): Promise<string | null> => {
        const raw = await promptDialog(question, initial || '');
        if (raw == null) return null;
        return cleanLayoutName(raw) || null;
    };
    const newLayout = async () => {
        const name = await askName('Name for the new layout:');
        if (!name) return;
        if (layoutNames.includes(name)) return openLayout(name);
        await openLayout(name);
        // An empty layout is still worth listing, so it comes back next visit
        scheduleSave();
    };
    const renameLayout = async () => {
        const name = await askName('Rename this layout:', layoutName);
        if (!name || name === layoutName) return;
        await flushSave();
        try {
            await ArrangeApi.rename(layoutName, name);
            setLayoutNames((names) => {
                const n = names.filter((x) => x !== layoutName);
                return n.includes(name) ? n : [...n, name];
            });
            layoutNameRef.current = name;
            setLayoutName(name);
            syncUrl(name);
        } catch (err) {
            appToast(`Could not rename: ${(err as Error).message}`);
        }
    };
    const deleteLayout = async () => {
        const n = groups.length;
        if (!await confirmDialog(`Delete the layout "${layoutName}"${n ? ` and its ${n} group${n > 1 ? 's' : ''}` : ''}? The books stay in the library.`)) return;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = null;
        try {
            await ArrangeApi.delete(layoutName);
        } catch (err) {
            appToast(`Could not delete: ${(err as Error).message}`);
            return;
        }
        const rest = layoutNames.filter((x) => x !== layoutName);
        setLayoutNames(rest);
        openLayout(rest[0] || DEFAULT_LAYOUT_NAME);
    };

    // ---- Boot ----
    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const [library, list, wish] = await Promise.all([
                    API.getLibrary(),
                    ArrangeApi.list().catch(() => ({ layouts: [] })),
                    WishesApi.get().catch(() => ({ wishes: [] as Wish[] })),
                ]);
                if (!alive) return;
                wishesRef.current = wish.wishes || [];
                setWishes(wishesRef.current);
                library.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
                setBooks(library);
                const names = (list.layouts || []).map((l) => l.name);
                setLayoutNames(names);
                // ?layout=<name> wins; else the first layout; else a fresh "Default"
                const wanted = cleanLayoutName(params.get('layout'));
                await openLayout(wanted || names[0] || DEFAULT_LAYOUT_NAME);
                restoreShelfScroll();
                scrollReady.current = true;
            } catch (err) {
                setLoadError((err as Error).message);
            }
        })();
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Scroll memory: each pane saves only its own value
    useEffect(() => {
        const shelf = shelfListRef.current;
        const wrap = boardWrapRef.current;
        let st: ReturnType<typeof setTimeout> | null = null;
        let bt: ReturnType<typeof setTimeout> | null = null;
        const onShelf = () => {
            if (!scrollReady.current) return;
            if (st) clearTimeout(st);
            st = setTimeout(() => scrollSave({ shelf: shelf!.scrollTop }), 200);
        };
        const onBoard = () => {
            if (!scrollReady.current) return;
            if (bt) clearTimeout(bt);
            bt = setTimeout(() => scrollSave({ [boardScrollKey(layoutNameRef.current, listMode)]: [wrap!.scrollLeft, wrap!.scrollTop] }), 200);
        };
        shelf?.addEventListener('scroll', onShelf, { passive: true });
        wrap?.addEventListener('scroll', onBoard, { passive: true });
        return () => {
            shelf?.removeEventListener('scroll', onShelf);
            wrap?.removeEventListener('scroll', onBoard);
        };
    }, [listMode, loadError]);

    // ---- Wishlist: books to buy, saved per user, placeable like any book ----
    const saveWishes = useCallback(async (next: Wish[]) => {
        wishesRef.current = next;
        setWishes(next);
        try {
            await WishesApi.put(next);
        } catch (err) {
            setStatus({ text: `Wishlist not saved: ${(err as Error).message}`, cls: 'error' });
        }
    }, []);
    const addWish = () => {
        const w = cleanWish(wishTitle, wishAuthor);
        if (!w) return wishTitleRef.current?.focus();
        saveWishes([...wishesRef.current, { id: wishId(), ...w, addedAt: new Date().toISOString() }]);
        setWishTitle('');
        setWishAuthor('');
        // Make sure the new one shows up on the shelf
        if (!wishesChk) {
            setWishesChk(true);
            store.set(WISHES_KEY, '1');
        }
        wishTitleRef.current?.focus();
    };
    const editWish = useCallback(
        async (id: string) => {
            const cur = wishesRef.current.find((w) => w.id === id);
            if (!cur) return;
            const title = await promptDialog('Title of the book you want:', cur.title);
            if (title == null) return;
            const author = await promptDialog('Author (optional):', cur.author);
            if (author == null) return;
            const w = cleanWish(title, author);
            if (!w) return;
            saveWishes(wishesRef.current.map((x) => (x.id === id ? { ...x, ...w } : x)));
        },
        [saveWishes],
    );
    const removeWish = async (id: string) => {
        const cur = wishesRef.current.find((w) => w.id === id);
        if (!cur) return;
        const n = placedCount(groupsRef.current, id);
        if (!await confirmDialog(`Take "${cur.title}" off the wishlist${n ? ` and its ${n} card${n > 1 ? 's' : ''} off this board` : ''}?`)) return;
        saveWishes(wishesRef.current.filter((w) => w.id !== id));
        if (n) commit((gs) => gs.map((g) => (g.items.some((it) => it.wishId === id) ? { ...g, items: g.items.filter((it) => it.wishId !== id) } : g)));
        setSelected((s) => {
            if (!s.has(id)) return s;
            const next = new Set(s);
            next.delete(id);
            return next;
        });
    };

    // ---- Shelf ----
    const entries = useMemo<ShelfEntry[]>(() => {
        const out: ShelfEntry[] = books.map((b) => ({
            kind: 'book',
            key: b.id,
            title: b.title,
            author: b.author || '',
            dateAdded: b.dateAdded,
            lastOpened: b.lastOpened,
            coverUrl: b.coverUrl,
            tags: b.tags || [],
        }));
        if (filesChk) {
            for (const f of files) {
                out.push({
                    kind: 'file',
                    key: f.path,
                    title: f.title || f.name,
                    author: f.rootName ? `${f.rootName}${f.rel ? '/' + f.rel : ''}` : '',
                    dateAdded: f.created || f.modified,
                    lastOpened: null,
                    coverUrl: f.coverUrl,
                    tags: f.tags || [],
                });
            }
        }
        if (wishesChk) {
            for (const w of wishes) {
                out.push({ kind: 'wish', key: w.id, title: w.title, author: w.author, dateAdded: w.addedAt, lastOpened: null, coverUrl: null, tags: [] });
            }
        }
        return out;
    }, [books, files, filesChk, wishes, wishesChk]);
    const rows = useMemo(() => filterShelf(entries, filterText, unplaced, groups, sort), [entries, filterText, unplaced, groups, sort]);
    const shownRows = rows.slice(0, SHELF_SHOW_MAX);

    const clearSelection = useCallback(() => setSelected((s) => (s.size ? new Set() : s)), []);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input, textarea')) clearSelection();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [clearSelection]);

    const onShelfClick = (e: React.MouseEvent) => {
        const row = (e.target as HTMLElement).closest('.book') as HTMLElement | null;
        if (!row) return clearSelection();
        const key = row.dataset.id!;
        if ((e.target as HTMLElement).closest('.book-del')) return removeWish(key);
        setSelected((prev) => {
            const next = new Set(prev);
            if (e.shiftKey && selectAnchor.current !== null) {
                const keys = shownRows.map((r) => r.key);
                const span = rangeKeys(keys, selectAnchor.current, key);
                if (span.length) {
                    if (!(e.ctrlKey || e.metaKey)) next.clear();
                    for (const k of span) next.add(k);
                }
            } else if (e.ctrlKey || e.metaKey) {
                if (next.has(key)) next.delete(key);
                else next.add(key);
                selectAnchor.current = key;
            } else {
                // A plain click on the only selected row clears; otherwise it selects just that row
                const only = next.size === 1 && next.has(key);
                next.clear();
                if (!only) next.add(key);
                selectAnchor.current = key;
            }
            return next;
        });
    };
    const rowPayload = (key: string, kind: string): DragPayload =>
        kind === 'file'
            ? { kind: 'file', path: key, name: byPath.get(key)?.name || key.split('/').pop() }
            : kind === 'wish'
              ? { kind: 'wish', wishId: key }
              : { kind: 'book', bookId: key };
    const onShelfDragStart = (e: React.DragEvent) => {
        const row = (e.target as HTMLElement).closest('.book') as HTMLElement | null;
        if (!row) return;
        e.dataTransfer.effectAllowed = 'copy';
        // Dragging a selected row carries the whole selection (in list order)
        const rowsEl =
            selected.has(row.dataset.id!) && selected.size > 1
                ? ([...shelfListRef.current!.querySelectorAll('.book.selected')] as HTMLElement[])
                : [row];
        for (const r of rowsEl) r.classList.add('dragging');
        const payload: DragPayload =
            rowsEl.length > 1 ? { kind: 'multi', items: rowsEl.map((r) => rowPayload(r.dataset.id!, r.dataset.kind!)) } : rowPayload(row.dataset.id!, row.dataset.kind!);
        e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
        if (rowsEl.length > 1) {
            const badge = document.createElement('div');
            badge.className = 'drag-badge arrange-drag-badge';
            badge.textContent = `${rowsEl.length} books`;
            document.body.appendChild(badge);
            dragBadge.current = badge;
            e.dataTransfer.setDragImage(badge, 20, 16);
        }
    };
    const onShelfDragEnd = () => {
        for (const r of shelfListRef.current?.querySelectorAll('.book.dragging') || []) r.classList.remove('dragging');
        dragBadge.current?.remove();
        dragBadge.current = null;
    };
    const openItem = useCallback(
        (it: ArrangeItem) => {
            // A wish has nothing to read yet; opening it edits it
            if (it.wishId) return editWish(it.wishId);
            if (!it.bookId) {
                window.open(fileOpenUrl(it.path!), '_blank');
                return;
            }
            const b = byId.get(it.bookId);
            if (b) navigate(readerUrl(b));
        },
        [byId, navigate, editWish],
    );
    const onShelfDblClick = (e: React.MouseEvent) => {
        const row = (e.target as HTMLElement).closest('.book') as HTMLElement | null;
        if (!row || (e.target as HTMLElement).closest('.book-del')) return;
        const id = row.dataset.id!;
        const kind = row.dataset.kind;
        openItem(kind === 'file' ? { path: id, note: '' } : kind === 'wish' ? { wishId: id, note: '' } : { bookId: id, note: '' });
    };

    // ---- Board ----
    const resolve = useCallback(
        (it: ArrangeItem): ResolvedCard => {
            if (it.wishId) {
                const w = byWish.get(it.wishId);
                return {
                    isFile: false,
                    isWish: true,
                    title: w ? (w.author ? `${w.title} — ${w.author}` : w.title) : '(no longer on the wishlist)',
                    cover: null,
                    tags: [],
                };
            }
            const isFile = !it.bookId;
            const b = isFile ? null : byId.get(it.bookId!);
            const f = isFile ? byPath.get(it.path!) : null;
            return {
                isFile,
                isWish: false,
                title: isFile ? f?.title || it.name || it.path!.split('/').pop() || '' : b ? b.title : '(book no longer in the library)',
                cover: isFile ? f?.coverUrl : b?.coverUrl,
                tags: (isFile ? f?.tags : b?.tags) || [],
            };
        },
        [byId, byPath, byWish],
    );
    const searchOf = useCallback(
        (it: ArrangeItem) => {
            const r = resolve(it);
            return cardSearchText(r.title, r.tags, it.note || '');
        },
        [resolve],
    );
    const filt = useMemo(() => applyBoardFilters(groups, groupFilter, cardFilter, pinned, searchOf), [groups, groupFilter, cardFilter, pinned, searchOf]);
    const filtersActive = !!(groupFilter.trim() || cardFilter.trim());
    const size = boardSize(groups);
    const ordered = listMode ? listOrder(groups) : groups;

    const patchGroup = useCallback(
        (id: string, patch: Partial<ArrangeGroup>, opts?: { pin?: boolean }) => {
            commit((cur) => cur.map((g) => (g.id === id ? { ...g, ...patch } : g)));
            if (opts?.pin) pinDrop(id, null);
        },
        [commit, pinDrop],
    );
    const setItems = useCallback((id: string, items: ArrangeItem[]) => commit((cur) => cur.map((g) => (g.id === id ? { ...g, items } : g))), [commit]);
    const addGroup = useCallback(
        (opts: { x: number; y: number; items?: ArrangeItem[] }) => {
            const g = makeGroup(opts);
            commit((cur) => [...cur, g]);
            pinDrop(g, null);
            for (const it of g.items) pinDrop(g, it);
            setFocusGroup(g.id);
            return g;
        },
        [commit, pinDrop],
    );
    const dropOnGroup = useCallback(
        (id: string, data: DragPayload | null, at: number) => {
            const r = dropItems(groupsRef.current, data, { groupId: id, at });
            if (!r.items.length) return;
            commit(r.groups);
            for (const it of r.items) pinDrop(id, it);
            if (data?.kind === 'multi') clearSelection();
        },
        [commit, pinDrop, clearSelection],
    );
    const deleteGroup = useCallback(
        async (id: string) => {
            const g = groupsRef.current.find((x) => x.id === id);
            if (!g) return;
            if (g.items.length && !await confirmDialog(`Remove "${g.title || 'this group'}" and its ${g.items.length} card${g.items.length > 1 ? 's' : ''} from the board?`)) return;
            setTintTarget((t) => (t && t.groupId === id ? null : t));
            commit((cur) => cur.filter((x) => x.id !== id));
        },
        [commit],
    );
    const onTint = useCallback((id: string, anchor: HTMLElement) => {
        setTintTarget((t) => (t && t.groupId === id ? null : { groupId: id, anchor }));
    }, []);

    // Empty board: a drop makes a new group where the pointer is
    const onBoardDrop = (e: React.DragEvent) => {
        if (!hasPayload(e)) return;
        e.preventDefault();
        boardRef.current?.classList.remove('drop-hint');
        const data = readDrag(e);
        const r = dropItems(groupsRef.current, data, null);
        if (!r.items.length) return;
        if (data?.kind === 'multi') clearSelection();
        const rect = boardRef.current!.getBoundingClientRect();
        groupsRef.current = r.groups;
        setGroupsState(r.groups);
        // In list mode the pointer says nothing about board position:
        // the new group goes below the lowest one
        const spot = listMode
            ? newGroupSpot(r.groups, true, { left: 0, top: 0 })
            : { x: Math.max(0, e.clientX - rect.left - 40), y: Math.max(0, e.clientY - rect.top - 16) };
        addGroup({ ...spot, items: r.items });
    };
    const spotForNew = () =>
        newGroupSpot(groupsRef.current, listMode, { left: boardWrapRef.current?.scrollLeft || 0, top: boardWrapRef.current?.scrollTop || 0 });
    const onBoardDblClick = (e: React.MouseEvent) => {
        const t = e.target as HTMLElement;
        if (t !== boardRef.current && t.id !== 'boardEmpty') return;
        if (listMode) return addGroup(spotForNew());
        const rect = boardRef.current!.getBoundingClientRect();
        addGroup({ x: Math.max(0, e.clientX - rect.left - 20), y: Math.max(0, e.clientY - rect.top - 12) });
    };
    const onTidy = () => commit(tidy(groupsRef.current, boardWrapRef.current?.clientWidth || 600));

    // ---- Tint popover ----
    const tintGroup = tintTarget ? groups.find((g) => g.id === tintTarget.groupId) : null;
    useLayoutEffect(() => {
        const pop = tintPopRef.current;
        if (!pop || !tintTarget) return;
        // Below the button, kept inside the window
        const r = tintTarget.anchor.getBoundingClientRect();
        const w = pop.offsetWidth;
        const h = pop.offsetHeight;
        pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
        pop.style.top = (r.bottom + 6 + h > window.innerHeight ? r.top - h - 6 : r.bottom + 6) + 'px';
    }, [tintTarget]);
    useEffect(() => {
        if (!tintTarget) return;
        // A press anywhere else closes the popover
        const onDown = (e: PointerEvent) => {
            const t = e.target as HTMLElement;
            if (tintPopRef.current?.contains(t) || t.closest('.group-btn.tint')) return;
            setTintTarget(null);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setTintTarget(null);
        };
        document.addEventListener('pointerdown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('pointerdown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [tintTarget]);

    useEffect(() => {
        document.body.classList.toggle('hide-card-tags', !cardTags);
        return () => document.body.classList.remove('hide-card-tags');
    }, [cardTags]);

    const pickerNames = useMemo(() => {
        const names = [...layoutNames].sort((a, b) => a.localeCompare(b));
        return layoutName && !names.includes(layoutName) ? [...names, layoutName] : names;
    }, [layoutNames, layoutName]);

    const dateLine = (b: ShelfEntry) => shelfDateLine(b, sort);

    return (
        <>
            <TopNav />
            <div className="page">
                <aside className="shelf">
                    <div className="shelf-head">
                        <h1>Arrange books</h1>
                        <div className="hint">
                            Drag a book onto the board. Drop it in a group, or on empty space to start a new group there. Shift-click or Ctrl-click to
                            select several and drag them together.
                        </div>
                        <input type="search" id="filterInput" placeholder="Filter books…" autoComplete="off" value={filterText} onChange={(e) => setFilterText(e.target.value)} />
                        {wishFormOpen && (
                            <form
                                className="wish-form"
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    addWish();
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Escape') setWishFormOpen(false);
                                }}
                            >
                                <input
                                    ref={wishTitleRef}
                                    id="wishTitle"
                                    placeholder="Title of a book to buy"
                                    autoComplete="off"
                                    autoFocus
                                    value={wishTitle}
                                    onChange={(e) => setWishTitle(e.target.value)}
                                />
                                <input id="wishAuthor" placeholder="Author (optional)" autoComplete="off" value={wishAuthor} onChange={(e) => setWishAuthor(e.target.value)} />
                                <div className="wish-form-btns">
                                    <button type="submit" disabled={!wishTitle.trim()}>
                                        Add to wishlist
                                    </button>
                                    <button type="button" onClick={() => setWishFormOpen(false)}>
                                        Done
                                    </button>
                                </div>
                            </form>
                        )}
                        <div className="shelf-opts">
                            <label title="Show only books not yet on the board">
                                <input
                                    type="checkbox"
                                    id="unplacedChk"
                                    checked={unplaced}
                                    onChange={(e) => {
                                        setUnplaced(e.target.checked);
                                        store.set(UNPLACED_KEY, e.target.checked ? '1' : '0');
                                    }}
                                />{' '}
                                Unplaced only
                            </label>
                            <label title="Also list the files in the indexed folders (the Files page) that are not in the library yet">
                                <input
                                    type="checkbox"
                                    id="filesChk"
                                    checked={filesChk}
                                    onChange={(e) => {
                                        setFilesChk(e.target.checked);
                                        store.set(FILES_KEY, e.target.checked ? '1' : '0');
                                        if (e.target.checked) loadFiles();
                                    }}
                                />{' '}
                                Files
                            </label>
                            <label title="List the books on your wishlist — ones not in the library yet">
                                <input
                                    type="checkbox"
                                    id="wishesChk"
                                    checked={wishesChk}
                                    onChange={(e) => {
                                        setWishesChk(e.target.checked);
                                        store.set(WISHES_KEY, e.target.checked ? '1' : '0');
                                    }}
                                />{' '}
                                Wishlist
                            </label>
                            <button
                                type="button"
                                id="addWishBtn"
                                className={wishFormOpen ? 'active' : ''}
                                title="Add a book you don't have yet — to track books to buy"
                                onClick={() => setWishFormOpen((o) => !o)}
                            >
                                + Wish
                            </button>
                            <select
                                id="sortSel"
                                title="Order of the list"
                                value={sort}
                                onChange={(e) => {
                                    const v = e.target.value as ShelfSort;
                                    setSort(v);
                                    store.set(SORT_KEY, v);
                                }}
                            >
                                <option value="title">Title A–Z</option>
                                <option value="added">Newest added</option>
                                <option value="added-old">Oldest added</option>
                                <option value="opened">Last opened</option>
                                <option value="author">Author A–Z</option>
                            </select>
                        </div>
                    </div>
                    <div
                        className="shelf-list"
                        id="shelfList"
                        ref={shelfListRef}
                        onClick={onShelfClick}
                        // Shift-click must not start a text selection in the list
                        onMouseDown={(e) => {
                            if (e.shiftKey && (e.target as HTMLElement).closest('.book')) e.preventDefault();
                        }}
                        onDragStart={onShelfDragStart}
                        onDragEnd={onShelfDragEnd}
                        onDoubleClick={onShelfDblClick}
                    >
                        {loadError ? (
                            <div className="shelf-empty">Could not load: {loadError}</div>
                        ) : !loadedTick ? (
                            <div className="shelf-empty">Loading…</div>
                        ) : (
                            <>
                                {filesLoading && <div className="shelf-loading">Loading the indexed files…</div>}
                                {rows.length > SHELF_SHOW_MAX && (
                                    <div className="shelf-loading">
                                        Showing {SHELF_SHOW_MAX} of {rows.length} — type in the filter box to narrow the list.
                                    </div>
                                )}
                                {!rows.length && <div className="shelf-empty">{entries.length ? 'Nothing matches.' : 'The library is empty.'}</div>}
                                {shownRows.map((b, i) => {
                                    const n = placedCount(groups, b.key);
                                    const isFile = b.kind === 'file';
                                    const isWish = b.kind === 'wish';
                                    const dl = dateLine(b);
                                    return (
                                        <div
                                            key={b.key}
                                            className={`book${isFile ? ' is-file' : ''}${isWish ? ' is-wish' : ''}${selected.has(b.key) ? ' selected' : ''}`}
                                            draggable
                                            data-kind={b.kind}
                                            data-id={b.key}
                                            title={isFile ? b.key : isWish ? `${b.title}\nOn the wishlist — double-click to edit` : b.title}
                                        >
                                            <span className="book-num">{i + 1}</span>
                                            {b.coverUrl ? <CoverImg url={b.coverUrl} px={28} className="book-cover" draggable={false} /> : <div className="book-cover-blank" />}
                                            <div className="book-info">
                                                <div className="book-title">{b.title}</div>
                                                {b.author && <div className="book-author">{b.author}</div>}
                                                {dl && <div className="book-date">{dl}</div>}
                                                {b.tags.length > 0 && (
                                                    <div className="book-tags">
                                                        {b.tags.map((t) => (
                                                            <span className="book-tag" key={t} title={`Tag: ${t}`}>
                                                                {t}
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                            {isFile && (
                                                <span className="book-kind" title="A file in an indexed folder — not imported yet. Double-click imports and opens it.">
                                                    file
                                                </span>
                                            )}
                                            {isWish && (
                                                <span className="book-kind wish" title="On your wishlist — not in the library yet">
                                                    to buy
                                                </span>
                                            )}
                                            {n > 0 && (
                                                <span className="book-placed" title={`On the board in ${n} group${n > 1 ? 's' : ''}`}>
                                                    {n}
                                                </span>
                                            )}
                                            {isWish && (
                                                <button type="button" className="book-del" title="Take this off the wishlist">
                                                    ×
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </>
                        )}
                    </div>
                </aside>
                <div className="work">
                    <div className="bar">
                        <select
                            id="layoutSel"
                            title="Which layout is on the board — the name is in the page URL, so a layout can be bookmarked"
                            value={layoutName}
                            onChange={(e) => openLayout(e.target.value)}
                        >
                            {pickerNames.map((n) => (
                                <option key={n} value={n}>
                                    {n}
                                </option>
                            ))}
                        </select>
                        <button type="button" id="newLayoutBtn" title="Start a new, empty layout" onClick={newLayout}>
                            + Layout
                        </button>
                        <button type="button" id="renameLayoutBtn" title="Rename this layout" onClick={renameLayout}>
                            Rename
                        </button>
                        <button type="button" id="deleteLayoutBtn" title="Delete this layout" onClick={deleteLayout}>
                            Delete
                        </button>
                        <span className="bar-sep" />
                        <button
                            type="button"
                            id="newGroupBtn"
                            title="Add an empty group — at the top-left of the view, or below the last group in list mode. Double-clicking empty board space does the same where you click."
                            onClick={() => addGroup(spotForNew())}
                        >
                            + Group
                        </button>
                        <button type="button" id="tidyBtn" title="Line the groups up in rows, left to right" disabled={listMode} onClick={onTidy}>
                            Tidy
                        </button>
                        <span className="hint">Drag a group by its title bar · resize at the corner · double-click a card to read</span>
                        <span className={`status${status.cls ? ' ' + status.cls : ''}`} id="status">
                            {status.text}
                        </span>
                    </div>
                    {/* Second row: ways of looking at the board that change nothing in it */}
                    <div className="bar bar2">
                        <input
                            type="search"
                            id="groupFilter"
                            className={groupFilter.trim() ? 'active' : ''}
                            placeholder="Filter groups by name…"
                            autoComplete="off"
                            title="Show only the groups whose name or description contains this"
                            value={groupFilter}
                            onChange={(e) => {
                                setGroupFilter(e.target.value);
                                setPinned(new Set());
                            }}
                        />
                        <input
                            type="search"
                            id="cardFilter"
                            className={cardFilter.trim() ? 'active' : ''}
                            placeholder="Filter books on the board…"
                            autoComplete="off"
                            title="Show only the cards whose title, tags or note contain this; groups left empty are hidden too"
                            value={cardFilter}
                            onChange={(e) => {
                                setCardFilter(e.target.value);
                                setPinned(new Set());
                            }}
                        />
                        <label className="chk" title="Show each card's tags under its title">
                            <input
                                type="checkbox"
                                id="cardTagsChk"
                                checked={cardTags}
                                onChange={(e) => {
                                    setCardTags(e.target.checked);
                                    store.set(CARD_TAGS_KEY, e.target.checked ? '1' : '0');
                                }}
                            />{' '}
                            Tags on cards
                        </label>
                        <button
                            type="button"
                            id="listBtn"
                            className={listMode ? 'active' : ''}
                            title={
                                listMode
                                    ? 'Back to the board — the groups return to where they were placed'
                                    : "Show every group in one list, top to bottom in reading order — the layout's positions are not changed"
                            }
                            onClick={() => {
                                const next = !listMode;
                                setListMode(next);
                                store.set(LIST_KEY, next ? '1' : '0');
                            }}
                        >
                            {listMode ? 'Board' : 'List'}
                        </button>
                        <span className="hint" id="boardCount">
                            {boardCountText(filt, groups.length, filtersActive)}
                        </span>
                    </div>
                    <div className="board-wrap" id="boardWrap" ref={boardWrapRef}>
                        <div
                            className={`board${listMode ? ' list' : ''}`}
                            id="board"
                            ref={boardRef}
                            style={{ width: size.w, height: size.h }}
                            onDragOver={(e) => {
                                if (!hasPayload(e)) return;
                                e.preventDefault();
                                boardRef.current?.classList.add('drop-hint');
                            }}
                            onDragLeave={(e) => {
                                if (!boardRef.current?.contains(e.relatedTarget as Node)) boardRef.current?.classList.remove('drop-hint');
                            }}
                            onDrop={onBoardDrop}
                            onDoubleClick={onBoardDblClick}
                        >
                            <div className="board-empty" id="boardEmpty" style={{ display: groups.length ? 'none' : undefined }}>
                                Nothing here yet. Press <b>+ Group</b> or double-click this space for an empty group, or drag a book from the left to
                                start a group holding it — then write a line on each card about why the book sits there.
                            </div>
                            {ordered.map((g) => (
                                <GroupBox
                                    key={g.id}
                                    g={g}
                                    hidden={filt.hiddenGroups.has(g.id)}
                                    hiddenCards={filt.hiddenCards}
                                    listMode={listMode}
                                    focusTitle={focusGroup === g.id}
                                    resolve={resolve}
                                    zTop={zTop}
                                    onPatch={patchGroup}
                                    onItems={setItems}
                                    onDrop={dropOnGroup}
                                    onDelete={deleteGroup}
                                    onTint={onTint}
                                    onOpen={openItem}
                                />
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            {/* Colour + opacity popover; one for the page, moved beside whichever group's colour button opened it */}
            <div className={`tint-pop${tintGroup ? '' : ' hidden'}`} id="tintPop" ref={tintPopRef} role="dialog" aria-label="Group colour and opacity">
                <div className="tint-pop-row" id="tintSwatches">
                    <span>Colour</span>
                    {(
                        [
                            ['', 'var(--bg-panel)', 'Plain'],
                            ['panel2', 'var(--bg-panel-2)', 'Quiet'],
                            ['ac', 'var(--ac-tint)', 'Blue'],
                            ['ok', 'var(--ok-tint)', 'Green'],
                            ['warn', 'var(--warn-tint)', 'Amber'],
                            ['bad', 'var(--bad-tint)', 'Red'],
                        ] as [string, string, string][]
                    ).map(([tint, sw, label]) => (
                        <button
                            key={tint}
                            type="button"
                            className={`tint-swatch${(tintGroup?.tint || '') === tint ? ' on' : ''}`}
                            data-tint={tint}
                            style={{ ['--sw' as string]: sw }}
                            title={label}
                            onClick={() => tintGroup && patchGroup(tintGroup.id, { tint })}
                        />
                    ))}
                </div>
                <div className="tint-pop-row">
                    <span>Opacity</span>
                    <input
                        type="range"
                        id="tintAlpha"
                        min={10}
                        max={100}
                        step={5}
                        value={Math.round(clampAlpha(tintGroup?.alpha) * 100)}
                        title="How solid the group's background is"
                        onChange={(e) => tintGroup && patchGroup(tintGroup.id, { alpha: +e.target.value / 100 })}
                    />
                    <span className="tint-pop-val" id="tintAlphaVal">
                        {Math.round(clampAlpha(tintGroup?.alpha) * 100)}%
                    </span>
                </div>
            </div>
        </>
    );
}
