// Shelf view: the library as book spines standing on shelves. The React half
// of public/js/shelf.js — the arrangement, packing and persistence live in
// src/lib/shelf.ts; this file draws the rows and wires the custom-mode editing.
//
// Mounted by the library page in place of the grid (`#shelfView`, a sibling
// of `#booksGrid`) whenever the ShelfView preference is on and select mode is
// off. The same filtered list the grid would show goes in; nothing here
// filters.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBookRef } from '../../lib/bookRegistry';
import { coverAt, coverSrcset, coverThumb } from '../../lib/covers';
import { ShelfHighlights, ShelfPlain, SpineArt, SpineGaps, SpineLean, usePref } from '../../lib/prefs';
import {
    autoEntries,
    bookHref,
    bookToken,
    bookTooltip,
    customEntries,
    fitSpineTitle,
    flatHeight,
    flatJitter,
    flatWidth,
    frontWidth,
    getMode,
    getSort,
    hiddenBooks,
    hideToken,
    imageToken,
    insertToken,
    leanPad,
    learnAspect,
    listMeta,
    loadAspects,
    loadCustom,
    moveTokens,
    newestFirst,
    pack,
    pileWidth,
    pinnedFirst,
    rowTilt,
    saveCustom,
    setMode as storeMode,
    setSort as storeSort,
    showBook,
    sortBooks,
    SORTS,
    SORT_KEYS,
    spaceToken,
    splitTitle,
    STRIP_ZOOM,
    tileCount,
    trimSpineHtml,
    varietize,
    type CustomShelf,
    type Item,
    type LayoutOpts,
    type ShelfMode,
    type SortKey,
} from '../../lib/shelf';
import { displayTitle } from '../../lib/titles';
import type { BookSummary } from '../../lib/types';
import { promptDialog } from '../../lib/dialog';

const DRAG_TYPE = 'text/shelf-tokens';

type CSSVars = React.CSSProperties & Record<`--${string}`, string | number>;

// ----------------------------------------------------------------- editing
interface EditApi {
    hide(token: string, kind: 'book' | 'insert'): void;
    move(dragged: string[], beforeToken: string | null): void;
}

function readDragged(e: React.DragEvent): string[] | null {
    try {
        const d = JSON.parse(e.dataTransfer.getData(DRAG_TYPE));
        return Array.isArray(d) && d.length ? d : null;
    } catch {
        return null;
    }
}

/** draggable + drop-target handlers for one item in custom mode. */
function dragProps(tokens: string[], edit: EditApi) {
    return {
        draggable: true,
        onDragStart: (e: React.DragEvent) => {
            e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(tokens));
            e.dataTransfer.effectAllowed = 'move';
            e.currentTarget.classList.add('dragging');
        },
        onDragEnd: (e: React.DragEvent) => e.currentTarget.classList.remove('dragging'),
        onDragOver: (e: React.DragEvent) => {
            if (e.dataTransfer.types.includes(DRAG_TYPE)) {
                e.preventDefault();
                e.currentTarget.classList.add('drop-target');
            }
        },
        onDragLeave: (e: React.DragEvent) => e.currentTarget.classList.remove('drop-target'),
        onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.classList.remove('drop-target');
            const dragged = readDragged(e);
            if (dragged) edit.move(dragged, tokens[0]);
        },
    };
}

function HideButton({ token, kind, edit }: { token: string; kind: 'book' | 'insert'; edit: EditApi }) {
    return (
        <button
            className="shelf-hide-btn"
            type="button"
            title={kind === 'book' ? 'Hide this book from the shelf' : 'Remove'}
            onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                edit.hide(token, kind);
            }}
        >
            ×
        </button>
    );
}

// ----------------------------------------------------------------- spine art
// The spine's ground. 'cloth' leaves the generated colour showing; the rest
// draw the book's own cover, either whole or as that first 3% strip.
function spineArt(book: BookSummary, mode: string, aspects: LayoutOpts['aspects']) {
    if (mode === 'cloth' || !book.coverUrl) return { cls: '', style: {} as React.CSSProperties, tiles: 0 };
    const url = `url("${book.coverUrl}")`;
    // 'strip' and 'tile' blow up the first 3% of the cover, so they need the
    // full-size source — a thumb would be 30x too few pixels. 'cover' draws
    // the whole cover across a spine the width of a finger, which is exactly
    // where a browser downscale turns to speckle, so that one asks for the
    // cover at the size it lands at.
    if (mode === 'cover') {
        return { cls: ' cover-bg', style: { backgroundImage: `url("${coverAt(book.coverUrl, frontWidth(book, aspects))}")` }, tiles: 0 };
    }
    if (mode === 'strip') {
        return { cls: ' cover-bg strip-bg', style: { backgroundImage: url, backgroundSize: STRIP_ZOOM }, tiles: 0 };
    }
    // tile: the same strip repeated along the spine. A background can only
    // repeat a whole image, so each repeat is its own element.
    return { cls: ' cover-bg strip-bg', style: {}, tiles: tileCount(book.spine) };
}

// ----------------------------------------------------------------- items
function Spine({
    book,
    token,
    first,
    last,
    edit,
    o,
    plain,
    art,
}: {
    book: BookSummary;
    token: string;
    first: boolean;
    last: boolean;
    edit: EditApi | null;
    o: LayoutOpts;
    plain: boolean;
    art: string;
}) {
    const ref = useBookRef<HTMLAnchorElement>(book);
    const spine = book.spine || {};
    // A leaning book pivots on its foot; the room it swings into goes on the
    // side it leans towards, so the shelf still adds up.
    const tilt = o.lean ? rowTilt(spine, first, last) : 0;
    const pad = leanPad(spine, tilt);
    const paint = spineArt(book, plain ? 'cloth' : art, o.aspects);
    // Type treatment varies per book so a shelf doesn't read as one
    // publisher's series — all of it stored, so it never shifts. Plain mode
    // levels it: one sans-serif face, no outlines, no lean.
    const style: CSSVars = {
        '--spine-color': spine.color || '#4A4A4A',
        '--spine-ink': spine.ink || '#F0F0F0',
        '--spine-band': spine.band || '#333',
        '--spine-font': plain ? "'Plus Jakarta Sans', system-ui, sans-serif" : spine.font || 'inherit',
        '--spine-scale': spine.scale || 1,
        '--spine-weight': plain ? 650 : spine.weight || 650,
        '--spine-outline': spine.outlineColor || spine.band || '#333',
        width: (spine.width || 44) + 'px',
        height: (spine.heightPct || 94) + '%',
        ...paint.style,
    };
    if (tilt) {
        style['--spine-tilt'] = tilt + 'deg';
        if (tilt < 0) style.marginLeft = pad + 'px';
        else style.marginRight = pad + 'px';
    }
    if (o.gaps && spine.gap) style.marginLeft = spine.gap + (tilt < 0 ? pad : 0) + 'px';
    const cls =
        'book-spine' +
        (spine.caps && !plain ? ' caps' : '') +
        (spine.twoLine ? ' two-line' : '') +
        (spine.outline && !plain ? ' outlined' : '') +
        (tilt ? ' tilted' : '') +
        paint.cls;
    const tileStyle: React.CSSProperties = { backgroundImage: `url("${book.coverUrl}")`, backgroundSize: STRIP_ZOOM };
    return (
        <Link
            ref={ref}
            className={cls}
            to={bookHref(book)}
            data-book-id={book.id}
            data-token={token}
            title={bookTooltip(book)}
            style={style}
            {...(edit ? dragProps([token], edit) : {})}
        >
            {paint.tiles > 0 && (
                <span className="spine-tiles">
                    {Array.from({ length: paint.tiles }, (_, i) => (
                        <span key={i} className="spine-tile" style={tileStyle} />
                    ))}
                </span>
            )}
            {/* The lettering lives in its own box, which is what gets turned on
                its side — see .spine-text. Server-built from escaped fields
                (utils/spine.js), not user markup. */}
            <span className="spine-text" dangerouslySetInnerHTML={{ __html: trimSpineHtml(spine.html) }} />
            {edit && <HideButton token={token} kind="book" edit={edit} />}
        </Link>
    );
}

// A face-front book: the cover as the whole face, with a caption plate
// (title, and the author when there is room) along its foot.
function Front({
    book,
    token,
    edit,
    o,
    onAspect,
}: {
    book: BookSummary;
    token: string;
    edit: EditApi | null;
    o: LayoutOpts;
    onAspect: (book: BookSummary, img: HTMLImageElement) => void;
}) {
    const ref = useBookRef<HTMLAnchorElement>(book);
    const w = frontWidth(book, o.aspects);
    const [fellBack, setFellBack] = useState(false);
    const full = book.coverUrl || '';
    return (
        <Link
            ref={ref}
            className="book-front"
            to={bookHref(book)}
            data-book-id={book.id}
            data-token={token}
            title={bookTooltip(book)}
            style={{ width: w + 'px' }}
            {...(edit ? dragProps([token], edit) : {})}
        >
            {/* The pre-resampled thumbs avoid browser-downscaling moiré; fall
                back to the full cover for books whose thumbs haven't been made. */}
            <img
                src={fellBack ? full : coverThumb(book, 360) || full}
                srcSet={fellBack ? undefined : coverSrcset(book)}
                sizes={fellBack ? undefined : `${w}px`}
                alt=""
                loading="lazy"
                onLoad={(e) => onAspect(book, e.currentTarget)}
                onError={() => setFellBack(true)}
            />
            <span className="book-front-label">
                <span className="book-front-title">{splitTitle(book.title || '')[0]}</span>
                {book.author ? <span className="book-front-author">{book.author}</span> : null}
            </span>
            {edit && <HideButton token={token} kind="book" edit={edit} />}
        </Link>
    );
}

// One book lying flat in a pile: a horizontal slab in the spine's colours.
function Flat({ book, token, edit }: { book: BookSummary; token: string; edit: EditApi | null }) {
    const ref = useBookRef<HTMLAnchorElement>(book);
    const spine = book.spine || {};
    return (
        <Link
            ref={ref}
            className="book-flat"
            to={bookHref(book)}
            data-book-id={book.id}
            data-token={token}
            title={bookTooltip(book)}
            style={{
                background: spine.color || '#4A4A4A',
                color: spine.ink || '#F0F0F0',
                width: flatWidth(book) + 'px',
                height: flatHeight(book) + 'px',
                marginLeft: flatJitter(book) + 'px',
            }}
        >
            <span className="book-flat-title">{splitTitle(book.title || '')[0]}</span>
            {edit && <HideButton token={token} kind="book" edit={edit} />}
        </Link>
    );
}

function ShelfItem({
    item,
    first,
    last,
    edit,
    o,
    plain,
    art,
    onAspect,
}: {
    item: Item;
    first: boolean;
    last: boolean;
    edit: EditApi | null;
    o: LayoutOpts;
    plain: boolean;
    art: string;
    onAspect: (book: BookSummary, img: HTMLImageElement) => void;
}) {
    switch (item.kind) {
        case 'spine':
            return <Spine book={item.book} token={item.token} first={first} last={last} edit={edit} o={o} plain={plain} art={art} />;
        case 'front':
            return <Front book={item.book} token={item.token} edit={edit} o={o} onAspect={onAspect} />;
        case 'pile':
            // Bottom of the pile first in the DOM, so column-reverse stacks upward.
            // Piles get a hide button per flat book; the pile drags as one.
            return (
                <div className="book-pile" style={{ width: pileWidth(item) + 'px' }} {...(edit ? dragProps(item.tokens, edit) : {})}>
                    {item.entries.map((e) => (
                        <Flat key={e.token} book={e.book} token={e.token} edit={edit} />
                    ))}
                </div>
            );
        case 'space':
            return (
                <div className="shelf-space" style={{ width: item.width + 'px' }} {...(edit ? dragProps([item.token], edit) : {})}>
                    {edit && <HideButton token={item.token} kind="insert" edit={edit} />}
                </div>
            );
        case 'image':
            return <Decor item={item} edit={edit} />;
    }
    return null;
}

function Decor({ item, edit }: { item: Extract<Item, { kind: 'image' }>; edit: EditApi | null }) {
    const [broken, setBroken] = useState(false);
    return (
        <div className={`shelf-decor${broken ? ' broken' : ''}`} style={{ width: '120px' }} {...(edit ? dragProps([item.token], edit) : {})}>
            <img src={item.url} alt="" loading="lazy" onError={() => setBroken(true)} />
            {edit && <HideButton token={item.token} kind="insert" edit={edit} />}
        </div>
    );
}

// One shelf: the rank of books and the board under them, with an optional
// caption above for the featured rows.
function Shelf({
    row,
    label,
    edit,
    o,
    plain,
    art,
    onAspect,
}: {
    row: Item[];
    label: string | null;
    edit: EditApi | null;
    o: LayoutOpts;
    plain: boolean;
    art: string;
    onAspect: (book: BookSummary, img: HTMLImageElement) => void;
}) {
    return (
        <div className={label ? 'shelf shelf-feature' : 'shelf'}>
            {label && <div className="shelf-feature-label">{label}</div>}
            <div className="shelf-books">
                {row.map((item, i) => (
                    <ShelfItem
                        key={item.token}
                        item={item}
                        first={i === 0}
                        last={i === row.length - 1}
                        edit={edit}
                        o={o}
                        plain={plain}
                        art={art}
                        onAspect={onAspect}
                    />
                ))}
            </div>
            <div className="shelf-board" />
        </div>
    );
}

// The text list: one row per book — title (subtitle set smaller) with the
// author under it, and a little metadata on the right — in the sort
// dropdown's order.
function ListRow({ book }: { book: BookSummary }) {
    const ref = useBookRef<HTMLAnchorElement>(book);
    const [head, sub] = splitTitle(book.title || book.id);
    return (
        <Link ref={ref} className="shelf-list-row" to={bookHref(book)} data-book-id={book.id}>
            <span className="shelf-list-main">
                <span className="shelf-list-title">
                    {head}
                    {sub ? <span className="shelf-list-subtitle">{sub}</span> : null}
                </span>
                {book.author ? <span className="shelf-list-author">{book.author}</span> : null}
            </span>
            <span className="shelf-list-meta">{listMeta(book)}</span>
        </Link>
    );
}

// ----------------------------------------------------------------- the view
export default function ShelfView({ books }: { books: BookSummary[] }) {
    const host = useRef<HTMLDivElement>(null);
    const [mode, setModeState] = useState<ShelfMode>(getMode);
    const [sort, setSortState] = useState<SortKey>(getSort);
    const [custom, setCustomState] = useState<CustomShelf>(loadCustom);
    const [hiddenOpen, setHiddenOpen] = useState(false);
    const [width, setWidth] = useState(900);
    // Bumped when a newly measured cover aspect changes a width, so the rows
    // pack again (once per batch of loads).
    const [aspectGen, setAspectGen] = useState(0);

    const art = usePref(SpineArt);
    const lean = usePref(SpineLean);
    const gaps = usePref(SpineGaps);
    const plain = usePref(ShelfPlain);
    const highlights = usePref(ShelfHighlights);

    const setMode = (m: ShelfMode) => {
        storeMode(m);
        setModeState(m);
    };
    const setSort = (s: SortKey) => {
        storeSort(s);
        setSortState(s);
    };
    const setCustom = (c: CustomShelf) => {
        saveCustom(c);
        setCustomState(c);
    };

    const editing = mode === 'custom';

    // Re-pack to the host's width, and again whenever the window resizes.
    useLayoutEffect(() => {
        const el = host.current;
        if (!el) return;
        const measure = () => setWidth(el.clientWidth || el.offsetWidth || 900);
        measure();
        let timer: ReturnType<typeof setTimeout> | null = null;
        const onResize = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(measure, 150);
        };
        window.addEventListener('resize', onResize);
        return () => {
            window.removeEventListener('resize', onResize);
            if (timer) clearTimeout(timer);
        };
    }, []);

    const repackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const onAspect = useCallback((book: BookSummary, img: HTMLImageElement) => {
        if (!learnAspect(book.id, img.naturalWidth, img.naturalHeight)) return;
        if (repackTimer.current) clearTimeout(repackTimer.current);
        repackTimer.current = setTimeout(() => setAspectGen((n) => n + 1), 200);
    }, []);
    useEffect(
        () => () => {
            if (repackTimer.current) clearTimeout(repackTimer.current);
        },
        [],
    );

    const o = useMemo<LayoutOpts>(
        () => ({ aspects: loadAspects(), lean, gaps }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [lean, gaps, aspectGen],
    );

    const edit = useMemo<EditApi | null>(
        () =>
            editing
                ? {
                      hide: (token, kind) => setCustom(hideToken(books, custom, token, kind)),
                      move: (dragged, before) => {
                          const next = moveTokens(books, custom, dragged, before);
                          if (next !== custom) setCustom(next);
                      },
                  }
                : null,
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [editing, books, custom],
    );

    const rows = useMemo(() => {
        if (mode === 'list') return [];
        const entries = editing ? customEntries(books, custom, false) : autoEntries(books, sort);
        return pack(varietize(entries, o.aspects), width, o);
    }, [books, mode, editing, custom, sort, width, o]);

    const featured = useMemo(() => {
        if (editing || mode === 'list' || !highlights) return [];
        // As much of each list as stands on a single shelf, in the order given
        // rather than the sort dropdown's. An empty list draws nothing — no
        // pinned books means no empty pinned shelf.
        const one = (label: string, list: BookSummary[]) => {
            if (!list.length) return null;
            const items = varietize(
                list.map((b) => ({ kind: 'book' as const, book: b, token: bookToken(b) })),
                o.aspects,
            );
            const row = pack(items, width, o)[0] || [];
            return row.length ? { label, row } : null;
        };
        return [one('Pinned', pinnedFirst(books)), one('Recently added', newestFirst(books))].filter(
            (x): x is { label: string; row: Item[] } => !!x,
        );
    }, [books, editing, mode, highlights, width, o]);

    const hidden = hiddenBooks(books, custom);

    // Step long titles down (or wrap them) once the spines are in the DOM.
    useLayoutEffect(() => {
        const el = host.current;
        if (!el) return;
        for (const a of el.querySelectorAll<HTMLElement>('.book-spine')) {
            const t = a.querySelector<HTMLElement>('.spine-title');
            if (!t) continue;
            fitSpineTitle({
                scale: parseFloat(a.style.getPropertyValue('--spine-scale')) || 1,
                twoLine: a.classList.contains('two-line'),
                clientWidth: a.clientWidth,
                fontSize: parseFloat(getComputedStyle(t).fontSize) || 14,
                overflowsHeight: () => t.scrollHeight > t.clientHeight + 1,
                overflowsWidth: () => t.scrollWidth > t.clientWidth + 1,
                wrap: () => a.classList.add('wrap-title'),
                setScale: (s) => a.style.setProperty('--spine-scale', String(s)),
            });
        }
    });

    const empty = !books.length && !editing;

    return (
        <div
            id="shelfView"
            ref={host}
            className={`shelf-view${editing ? ' editing' : ''}`}
            // A drop on open shelf (or below the rows) sends the item to the end
            onDragOver={editing ? (e) => void (e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()) : undefined}
            onDrop={
                editing
                    ? (e) => {
                          e.preventDefault();
                          const dragged = readDragged(e);
                          if (dragged) edit?.move(dragged, null);
                      }
                    : undefined
            }
        >
            {!empty && (
                <>
                    <div className="shelf-toolbar">
                        <div className="shelf-mode-btns">
                            <button type="button" className={`shelf-mode-btn${mode === 'auto' ? ' active' : ''}`} onClick={() => setMode('auto')}>
                                Shelf
                            </button>
                            <button type="button" className={`shelf-mode-btn${mode === 'custom' ? ' active' : ''}`} onClick={() => setMode('custom')}>
                                Custom shelf
                            </button>
                            <button type="button" className={`shelf-mode-btn${mode === 'list' ? ' active' : ''}`} onClick={() => setMode('list')}>
                                List
                            </button>
                        </div>
                        {!editing ? (
                            <label className="shelf-sort-label">
                                Sort:{' '}
                                <select className="shelf-sort-select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                                    {SORT_KEYS.map((k) => (
                                        <option key={k} value={k}>
                                            {SORTS[k].label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        ) : (
                            <>
                                <button type="button" className="shelf-tool-btn" onClick={() => setCustom(insertToken(books, custom, spaceToken(64)))}>
                                    ＋ Space
                                </button>
                                <button
                                    type="button"
                                    className="shelf-tool-btn"
                                    onClick={async () => {
                                        const url = await promptDialog('Image URL for the shelf (a plant, bookend, photo…):');
                                        if (url && url.trim()) setCustom(insertToken(books, custom, imageToken(url)));
                                    }}
                                >
                                    ＋ Picture
                                </button>
                                <button type="button" className="shelf-tool-btn" disabled={!hidden.length} onClick={() => setHiddenOpen((v) => !v)}>
                                    Hidden ({hidden.length})
                                </button>
                                <span className="shelf-hint">Drag to rearrange · × hides a book</span>
                            </>
                        )}
                    </div>
                    {editing && (
                        <div className={`shelf-hidden-panel${hiddenOpen ? '' : ' hidden'}`}>
                            {hidden.map((b) => (
                                <div key={b.id} className="shelf-hidden-row">
                                    <span title={displayTitle(b.title || '')}>{splitTitle(b.title || b.id)[0]}</span>
                                    <button type="button" className="shelf-tool-btn" onClick={() => setCustom(showBook(custom, b.id))}>
                                        Show
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                    {mode === 'list' ? (
                        <div className="shelf-list">
                            {sortBooks(books, sort).map((b) => (
                                <ListRow key={b.id} book={b} />
                            ))}
                        </div>
                    ) : (
                        <>
                            {featured.map((f) => (
                                <Shelf key={f.label} row={f.row} label={f.label} edit={null} o={o} plain={plain} art={art} onAspect={onAspect} />
                            ))}
                            {rows.map((row, i) => (
                                <Shelf key={i} row={row} label={null} edit={edit} o={o} plain={plain} art={art} onAspect={onAspect} />
                            ))}
                        </>
                    )}
                </>
            )}
        </div>
    );
}
