/**
 * Arrange notes — the board that covers the reading pane while the mode is
 * on. Across the top, every chapter as a chip with its note count; down the
 * right, the picked chapter's notes as a column of cards; the rest is a free
 * canvas. A card dragged (or double-clicked) from the column becomes a copy
 * on the canvas that can be moved, resized, joined to other cards with a
 * labelled line, drawn over, and kept company by pictures dropped, pasted
 * or fetched by address.
 *
 * The arithmetic is in lib/notesBoard.ts and the saving in useNotesBoard;
 * this file is the DOM.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../../lib/api';
import { promptDialog } from '../../lib/dialog';
import { noteColor, type NoteCategory } from '../../lib/noteCategories';
import {
    CARD_MIN_H,
    CARD_MIN_W,
    NB_DRAG_MIME,
    PEN_COLORS,
    PEN_WIDTHS,
    addImageItem,
    addLink,
    addNoteItem,
    addStroke,
    boardSize,
    chapterCounts,
    chapterTitleOf,
    clearStrokes,
    defaultChapter,
    eraseAt,
    extendStroke,
    imageSrc,
    isLocalImage,
    linkPath,
    nextSpot,
    notesOfChapter,
    orphanItemIds,
    patchItem,
    placedNoteIds,
    readBoardDrop,
    removeItem,
    removeLink,
    setLinkLabel,
    strokePath,
    type BoardItem,
    type BoardTool,
    type Rect,
} from '../../lib/notesBoard';
import type { Chapter, Note } from '../../lib/types';
import { useNoteCategories } from '../../hooks/useNoteCategories';
import { useNotesBoard } from '../../hooks/useNotesBoard';
import { isTypingTarget } from '../../hooks/useLetterShortcuts';

interface Props {
    bookId: string;
    bookTitle: string;
    chapters: Chapter[];
    notes: Note[];
    /** The chapter chip picked (from the address on load). */
    chapter: number | null;
    onChapter: (idx: number) => void;
    onClose: () => void;
    /** Go to the line a note was written on: leaves the mode and jumps. */
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
    toast: (message: string) => void;
}

type Size = { w: number; h: number };
type Selected = { kind: 'item' | 'link'; id: string } | null;

const svg = (paths: React.ReactNode, size = 16) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {paths}
    </svg>
);

const ICON = {
    select: svg(<path d="M5 3l14 8.5-6.5 1.5L10 20z" />),
    connect: svg(
        <>
            <circle cx="6" cy="18" r="2.5" />
            <circle cx="18" cy="6" r="2.5" />
            <path d="M7.8 16.2 16.2 7.8" />
        </>,
    ),
    draw: svg(
        <>
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
        </>,
    ),
    erase: svg(
        <>
            <path d="m3 16 7-7 7 7-4 4H7z" />
            <path d="m10 9 5-5 7 7-5 5" />
            <path d="M5 20h16" />
        </>,
    ),
    picture: svg(
        <>
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <circle cx="8.5" cy="9.5" r="1.6" />
            <path d="m4 18 5-5 4 3.5 3-2.5 4 4" />
        </>,
    ),
    upload: svg(
        <>
            <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
            <path d="M12 3v13" />
            <path d="m7.5 7.5 4.5-4.5 4.5 4.5" />
        </>,
    ),
    close: svg(
        <>
            <path d="m6 6 12 12" />
            <path d="m18 6-12 12" />
        </>,
    ),
    jump: svg(
        <>
            <path d="M14 4h6v6" />
            <path d="M20 4 10.5 13.5" />
            <path d="M18 14.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V8a1.5 1.5 0 0 1 1.5-1.5H10" />
        </>,
        14,
    ),
    clear: svg(
        <>
            <path d="M4 6.5h16" />
            <path d="M9.5 6.5V4h5v2.5" />
            <path d="M6.5 6.5 7.5 20a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-13.5" />
        </>,
    ),
};

const TOOLS: { id: BoardTool; label: string; title: string }[] = [
    { id: 'select', label: 'Move', title: 'Move — drag cards about, click a line to pick it (V)' },
    { id: 'connect', label: 'Connect', title: 'Connect — click one card, then another, to join them with a line (C)' },
    { id: 'draw', label: 'Draw', title: 'Draw — freehand over the board (D)' },
    { id: 'erase', label: 'Erase', title: 'Erase — click or drag over a stroke to take it off (E)' },
];

/** A data: URL of a dropped or pasted file, for the server to keep. */
const fileToDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
    });

/**
 * One ResizeObserver for every card on the canvas: a card is as tall as its
 * text, and the lines between cards need to know where its edges are.
 */
function useItemSizes() {
    const [sizes, setSizes] = useState<Map<string, Size>>(() => new Map());
    const ids = useRef(new WeakMap<Element, string>());
    const ro = useRef<ResizeObserver | null>(null);
    if (!ro.current && typeof ResizeObserver !== 'undefined') {
        ro.current = new ResizeObserver((entries) => {
            setSizes((prev) => {
                const next = new Map(prev);
                let changed = false;
                for (const e of entries) {
                    const id = ids.current.get(e.target);
                    if (!id) continue;
                    const el = e.target as HTMLElement;
                    const s = { w: el.offsetWidth, h: el.offsetHeight };
                    const old = next.get(id);
                    if (!old || old.w !== s.w || old.h !== s.h) {
                        next.set(id, s);
                        changed = true;
                    }
                }
                return changed ? next : prev;
            });
        });
    }
    const observe = useCallback((id: string, el: HTMLElement | null) => {
        if (!el || !ro.current) return;
        ids.current.set(el, id);
        ro.current.observe(el);
    }, []);
    useEffect(() => () => ro.current?.disconnect(), []);
    return { sizes, observe };
}

// --- one note, as a card (column and canvas share it) ------------------------

function NoteBody({ note, chapters, categories, full }: { note: Note; chapters: Chapter[]; categories: NoteCategory[]; full: boolean }) {
    const ai = note.source === 'ai';
    const picture = note.media === 'picture';
    const badge = ai ? (note.role === 'assistant' ? 'AI' : 'You asked') : picture ? 'Picture' : note.minor ? 'Minor' : '';
    const body = (note.note || '').trim();
    const quote = (note.text || '').trim();
    const q = quote === body ? '' : quote;
    const color = !ai ? noteColor(note, categories) : null;
    return (
        <div className={`nb-note${color ? ' note-tinted' : ''}`} style={color ? ({ '--note-tag': color } as React.CSSProperties) : undefined}>
            <div className="nb-note-head">
                {badge && <span className={`note-kind-badge note-kind-${ai ? 'ai' : picture ? 'picture' : 'minor'}`}>{badge}</span>}
                <span className="nb-note-chapter">{note.chapterTitle || chapterTitleOf(chapters, note.chapterIndex)}</span>
            </div>
            {body && <div className="nb-note-text">{full ? body : body.length > 220 ? body.slice(0, 220) + '…' : body}</div>}
            {picture && note.image && <img className="nb-note-image" src={note.image} alt={body} loading="lazy" draggable={false} />}
            {q && (
                <div className="nb-note-quote">
                    &ldquo;{full || q.length <= 140 ? q : q.slice(0, 140) + '…'}&rdquo;
                </div>
            )}
        </div>
    );
}

// --- a card on the canvas ---------------------------------------------------------

interface CanvasItemProps {
    it: BoardItem;
    note: Note | null;
    chapters: Chapter[];
    categories: NoteCategory[];
    selected: boolean;
    linking: boolean;
    tool: BoardTool;
    observe: (id: string, el: HTMLElement | null) => void;
    onMove: (id: string, x: number, y: number, done: boolean) => void;
    onResize: (id: string, w: number, h: number | null, done: boolean) => void;
    onSelect: (id: string) => void;
    onConnectClick: (id: string) => void;
    onRemove: (id: string) => void;
    onJump: (note: Note) => void;
}

const CanvasItem = memo(function CanvasItem({ it, note, chapters, categories, selected, linking, tool, observe, onMove, onResize, onSelect, onConnectClick, onRemove, onJump }: CanvasItemProps) {
    const ref = useRef<HTMLDivElement>(null);
    const setRef = useCallback(
        (el: HTMLDivElement | null) => {
            (ref as React.MutableRefObject<HTMLDivElement | null>).current = el;
            observe(it.id, el);
        },
        [it.id, observe],
    );

    const startMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('button, a, textarea, input, .nb-resize')) return;
        if (tool === 'connect') {
            onConnectClick(it.id);
            return;
        }
        if (tool !== 'select') return;
        e.preventDefault();
        onSelect(it.id);
        const el = ref.current!;
        const startX = e.clientX;
        const startY = e.clientY;
        const ox = it.x;
        const oy = it.y;
        let nx = ox;
        let ny = oy;
        let moved = false;
        el.classList.add('moving');
        el.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
            nx = Math.max(0, Math.round(ox + ev.clientX - startX));
            ny = Math.max(0, Math.round(oy + ev.clientY - startY));
            if (!moved && Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < 3) return;
            moved = true;
            onMove(it.id, nx, ny, false);
        };
        const up = () => {
            el.removeEventListener('pointermove', move);
            el.removeEventListener('pointerup', up);
            el.removeEventListener('pointercancel', up);
            el.classList.remove('moving');
            if (moved) onMove(it.id, nx, ny, true);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
    };

    const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const handle = e.currentTarget;
        const el = ref.current!;
        const startX = e.clientX;
        const startY = e.clientY;
        const ow = el.offsetWidth;
        const oh = el.offsetHeight;
        let nw = ow;
        let nh: number | null = it.h;
        handle.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
            nw = Math.max(CARD_MIN_W, Math.round(ow + ev.clientX - startX));
            // Pictures keep their shape: width only. Cards take a height once it is pulled.
            nh = it.kind === 'image' ? null : Math.max(CARD_MIN_H, Math.round(oh + ev.clientY - startY));
            onResize(it.id, nw, nh, false);
        };
        const up = () => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', up);
            onResize(it.id, nw, nh, true);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
    };

    const orphan = it.kind === 'note' && !note;
    const cls = `nb-item nb-item-${it.kind}${selected ? ' selected' : ''}${linking ? ' linking' : ''}${orphan ? ' orphan' : ''}`;
    return (
        <div
            ref={setRef}
            className={cls}
            data-id={it.id}
            style={{ left: it.x, top: it.y, width: it.w, height: it.h ?? undefined }}
            onPointerDown={startMove}
            onDoubleClick={() => {
                if (note && tool === 'select') onJump(note);
            }}
            title={tool === 'connect' ? 'Click to start or finish a line here' : undefined}
        >
            {it.kind === 'note' ? (
                note ? (
                    <NoteBody note={note} chapters={chapters} categories={categories} full />
                ) : (
                    <div className="nb-note nb-note-gone">This note was deleted. Restore it from Deleted to bring the card back, or take the card off.</div>
                )
            ) : (
                <img className="nb-image" src={it.src} alt={it.caption || ''} draggable={false} />
            )}
            <div className="nb-item-tools">
                {note && (
                    <button type="button" className="nb-item-btn" title="Go to the line this note was written on" aria-label="Go to the line" onClick={() => onJump(note)}>
                        {ICON.jump}
                    </button>
                )}
                <button type="button" className="nb-item-btn nb-item-x" title="Take this card off the board (the note itself stays)" aria-label="Take off the board" onClick={() => onRemove(it.id)}>
                    ×
                </button>
            </div>
            <div className="nb-resize" title="Resize" onPointerDown={startResize} />
        </div>
    );
});

// --- the column card ---------------------------------------------------------------------

const ColumnCard = memo(function ColumnCard({
    note,
    n,
    placed,
    chapters,
    categories,
    onAdd,
    onLocate,
}: {
    note: Note;
    n: number;
    placed: boolean;
    chapters: Chapter[];
    categories: NoteCategory[];
    onAdd: (noteId: string) => void;
    onLocate: (noteId: string) => void;
}) {
    return (
        <li
            className={`nb-card${placed ? ' placed' : ''}`}
            draggable
            title={placed ? 'Already on the board — click to find it' : 'Drag onto the board, or double-click to add it'}
            onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'copy';
                e.dataTransfer.setData(NB_DRAG_MIME, JSON.stringify({ noteId: note.id }));
                e.currentTarget.classList.add('dragging');
            }}
            onDragEnd={(e) => e.currentTarget.classList.remove('dragging')}
            onDoubleClick={() => onAdd(note.id)}
            onClick={() => {
                if (placed) onLocate(note.id);
            }}
        >
            <span className="nb-card-n">{n}</span>
            <NoteBody note={note} chapters={chapters} categories={categories} full={false} />
            {placed ? (
                <span className="nb-card-placed">on the board</span>
            ) : (
                <button type="button" className="nb-card-add" title="Put a copy on the board" onClick={() => onAdd(note.id)}>
                    + Add
                </button>
            )}
        </li>
    );
});

// --- the view ------------------------------------------------------------------------------

export default function NotesBoardView({ bookId, bookTitle, chapters, notes, chapter, onChapter, onClose, onNavigate, toast }: Props) {
    const { board, update, status } = useNotesBoard(bookId);
    const { categories } = useNoteCategories();
    const { sizes, observe } = useItemSizes();
    const [tool, setToolState] = useState<BoardTool>('select');
    const [penColor, setPenColor] = useState<string>(PEN_COLORS[0]);
    const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[1]);
    const [selected, setSelected] = useState<Selected>(null);
    const [linkFrom, setLinkFrom] = useState<string | null>(null);
    const [mouse, setMouse] = useState<[number, number] | null>(null);
    const [live, setLive] = useState<[number, number][] | null>(null);
    const [busy, setBusy] = useState(false);
    const scroller = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLDivElement>(null);
    const fileInput = useRef<HTMLInputElement>(null);
    const erasing = useRef(false);

    const setTool = useCallback((t: BoardTool) => {
        setToolState(t);
        setLinkFrom(null);
        setLive(null);
    }, []);

    const counts = useMemo(() => chapterCounts(chapters, notes), [chapters, notes]);
    const shownChapter = useMemo(() => defaultChapter(counts, chapter), [counts, chapter]);
    // The address only ever names a chapter that exists; the fallback is not written back.
    const columnNotes = useMemo(() => notesOfChapter(notes, shownChapter), [notes, shownChapter]);
    const noteById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
    const placed = useMemo(() => placedNoteIds(board), [board]);
    const orphans = useMemo(() => orphanItemIds(board, notes), [board, notes]);
    const size = useMemo(() => boardSize(board, sizes), [board, sizes]);

    const rectOf = useCallback(
        (it: BoardItem): Rect => {
            const s = sizes.get(it.id);
            return { x: it.x, y: it.y, w: s?.w ?? it.w, h: s?.h ?? it.h ?? 120 };
        },
        [sizes],
    );
    const itemById = useMemo(() => new Map(board.items.map((it) => [it.id, it])), [board.items]);

    // Canvas coordinates of a pointer event (the canvas rect already accounts for the scroll).
    const canvasPoint = (e: { clientX: number; clientY: number }): [number, number] => {
        const r = canvas.current?.getBoundingClientRect();
        return r ? [e.clientX - r.left, e.clientY - r.top] : [0, 0];
    };

    const scrollTo = useCallback((itemId: string) => {
        requestAnimationFrame(() => {
            const el = canvas.current?.querySelector<HTMLElement>(`.nb-item[data-id="${CSS.escape(itemId)}"]`);
            el?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
        });
    }, []);

    // --- placing ---------------------------------------------------------------

    const addNote = useCallback(
        (noteId: string, at?: { x: number; y: number }) => {
            let placedId = '';
            let added = false;
            update((b) => {
                const r = addNoteItem(b, noteId, at ?? nextSpot(b, sizes));
                placedId = r.item.id;
                added = r.added;
                return r.board;
            });
            if (placedId) {
                setSelected({ kind: 'item', id: placedId });
                if (!at || !added) scrollTo(placedId);
            }
            if (!added) toast('That note is already on the board');
        },
        [update, sizes, scrollTo, toast],
    );

    const locate = useCallback(
        (noteId: string) => {
            const it = board.items.find((i) => i.kind === 'note' && i.noteId === noteId);
            if (!it) return;
            setSelected({ kind: 'item', id: it.id });
            scrollTo(it.id);
        },
        [board.items, scrollTo],
    );

    const addImage = useCallback(
        async (src: string, at?: { x: number; y: number }) => {
            let path = src;
            if (!isLocalImage(src)) {
                setBusy(true);
                try {
                    if (src.startsWith('data:')) path = (await API.saveNoteImageData(src)).image;
                    else path = (await API.saveNoteImage(src)).image;
                } catch (err) {
                    toast((err as Error).message || 'Could not save that picture');
                    setBusy(false);
                    return;
                }
                setBusy(false);
            }
            let id = '';
            update((b) => {
                const r = addImageItem(b, path, at ?? nextSpot(b, sizes));
                id = r.item.id;
                return r.board;
            });
            setSelected({ kind: 'item', id });
            if (!at) scrollTo(id);
        },
        [update, sizes, scrollTo, toast],
    );

    const addFiles = useCallback(
        async (files: Iterable<File>, at?: { x: number; y: number }) => {
            let i = 0;
            for (const f of files) {
                if (!f.type.startsWith('image/')) continue;
                if (f.size > 5 * 1024 * 1024) {
                    toast(`${f.name}: pictures up to 5 MB`);
                    continue;
                }
                try {
                    await addImage(await fileToDataUrl(f), at ? { x: at.x + i * 24, y: at.y + i * 24 } : undefined);
                } catch {
                    toast(`Could not read ${f.name}`);
                }
                i++;
            }
        },
        [addImage, toast],
    );

    const pictureByAddress = useCallback(async () => {
        const raw = await promptDialog('Address of the picture', '', { title: 'Add a picture', okLabel: 'Add', placeholder: 'https://…' });
        if (raw === null) return;
        const src = imageSrc(raw, location.origin);
        if (!src) {
            toast('That needs to be an https address of a picture');
            return;
        }
        void addImage(src);
    }, [addImage, toast]);

    // --- moving, resizing, removing ------------------------------------------------

    const onMove = useCallback((id: string, x: number, y: number, done: boolean) => update((b) => patchItem(b, id, { x, y }), { persist: done }), [update]);
    const onResize = useCallback((id: string, w: number, h: number | null, done: boolean) => update((b) => patchItem(b, id, { w, h }), { persist: done }), [update]);
    const remove = useCallback(
        (id: string) => {
            update((b) => removeItem(b, id));
            setSelected((s) => (s?.id === id ? null : s));
            setLinkFrom((f) => (f === id ? null : f));
        },
        [update],
    );
    const onSelectItem = useCallback((id: string) => setSelected({ kind: 'item', id }), []);

    const connectClick = useCallback(
        (id: string) => {
            if (!linkFrom) {
                setLinkFrom(id);
                return;
            }
            if (linkFrom === id) {
                setLinkFrom(null);
                return;
            }
            let made: string | null = null;
            update((b) => {
                const r = addLink(b, linkFrom, id);
                made = r.link?.id ?? null;
                return r.board;
            });
            setLinkFrom(null);
            if (made) setSelected({ kind: 'link', id: made });
        },
        [linkFrom, update],
    );

    const labelLink = useCallback(
        async (id: string) => {
            const cur = board.links.find((l) => l.id === id)?.label ?? '';
            const v = await promptDialog('A word or two on the line', cur, { title: 'Label the line', okLabel: 'Save', placeholder: 'leads to, contradicts, example of…' });
            if (v === null) return;
            update((b) => setLinkLabel(b, id, v));
        },
        [board.links, update],
    );

    const jump = useCallback((note: Note) => onNavigate(note.chapterIndex, note.sentenceIndex ?? 0), [onNavigate]);

    // --- drawing ------------------------------------------------------------------------

    const inkDown = (e: React.PointerEvent<SVGSVGElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const p = canvasPoint(e);
        if (tool === 'draw') {
            e.currentTarget.setPointerCapture(e.pointerId);
            setLive([p]);
        } else if (tool === 'erase') {
            erasing.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            update((b) => eraseAt(b, p));
        }
    };
    const inkMove = (e: React.PointerEvent<SVGSVGElement>) => {
        const p = canvasPoint(e);
        if (tool === 'draw' && live) setLive((pts) => (pts ? extendStroke(pts, p) : pts));
        else if (tool === 'erase' && erasing.current) update((b) => eraseAt(b, p));
    };
    const inkUp = () => {
        if (tool === 'draw' && live) {
            const pts = live;
            setLive(null);
            update((b) => addStroke(b, penColor, penWidth, pts));
        }
        erasing.current = false;
    };

    // --- drops and pastes ------------------------------------------------------------------

    const wantsDrop = (e: React.DragEvent) => {
        const t = Array.from(e.dataTransfer.types);
        return t.includes(NB_DRAG_MIME) || t.includes('Files') || t.includes('text/html') || t.includes('text/uri-list') || t.includes('text/plain');
    };
    const onDrop = (e: React.DragEvent) => {
        if (!wantsDrop(e)) return;
        e.preventDefault();
        canvas.current?.classList.remove('drop-over');
        const at = canvasPoint(e);
        const spot = { x: Math.max(0, at[0] - 20), y: Math.max(0, at[1] - 12) };
        if (e.dataTransfer.files.length) {
            void addFiles(Array.from(e.dataTransfer.files), spot);
            return;
        }
        const d = readBoardDrop(Array.from(e.dataTransfer.types), (t) => e.dataTransfer.getData(t), location.origin);
        if (!d) return;
        if (d.kind === 'note') addNote(d.noteId, spot);
        else void addImage(d.src, spot);
    };

    useEffect(() => {
        const onPaste = (e: ClipboardEvent) => {
            if (isTypingTarget(e.target)) return;
            const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
            if (files.length) {
                e.preventDefault();
                void addFiles(files);
                return;
            }
            const text = e.clipboardData?.getData('text/plain')?.trim() ?? '';
            const src = text && /^https:\/\//i.test(text) ? imageSrc(text) : null;
            if (src && /\.(png|jpe?g|webp|gif|avif)(\?|#|$)/i.test(src)) {
                e.preventDefault();
                void addImage(src);
            }
        };
        document.addEventListener('paste', onPaste);
        return () => document.removeEventListener('paste', onPaste);
    }, [addFiles, addImage]);

    // --- keys ------------------------------------------------------------------------------

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (isTypingTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === 'Escape') {
                e.stopPropagation();
                if (linkFrom) return setLinkFrom(null);
                if (tool !== 'select') return setTool('select');
                return onClose();
            }
            if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
                e.preventDefault();
                if (selected.kind === 'item') remove(selected.id);
                else update((b) => removeLink(b, selected.id));
                setSelected(null);
                return;
            }
            const k = e.key.toLowerCase();
            if (k === 'v') setTool('select');
            else if (k === 'c') setTool('connect');
            else if (k === 'd') setTool('draw');
            else if (k === 'e') setTool('erase');
        };
        // Capture: ahead of the reader's own Escape, which would close panels under the board
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [linkFrom, tool, selected, onClose, remove, update, setTool]);

    // The picked chip stays in view on a long book.
    useEffect(() => {
        document.querySelector<HTMLElement>('.nb-chip.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }, [shownChapter]);

    // --- render -------------------------------------------------------------------------------

    const rubber = linkFrom && mouse ? rectOf(itemById.get(linkFrom)!) : null;
    const statusText = busy ? 'Saving picture…' : status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : status === 'offline' ? 'Kept here — the server is away' : '';
    const totalNotes = notes.length;
    const noteCards = board.items.filter((i) => i.kind === 'note').length;

    return (
        <div className={`notes-board tool-${tool}`} aria-label="Arrange notes">
            <header className="nb-head">
                <div className="nb-title">
                    <strong>Arrange notes</strong>
                    <span className="nb-sub" title={bookTitle}>
                        {bookTitle}
                    </span>
                </div>
                <div className="nb-tools" role="toolbar" aria-label="Board tools">
                    {TOOLS.map((t) => (
                        <button key={t.id} type="button" className={`nb-tool${tool === t.id ? ' active' : ''}`} title={t.title} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>
                            {ICON[t.id]}
                            <span>{t.label}</span>
                        </button>
                    ))}
                    {tool === 'draw' && (
                        <span className="nb-pen" aria-label="Pen">
                            {PEN_COLORS.map((c) => (
                                <button key={c} type="button" className={`nb-swatch${penColor === c ? ' on' : ''}`} style={{ background: c }} title={c} aria-label={`Pen colour ${c}`} onClick={() => setPenColor(c)} />
                            ))}
                            {PEN_WIDTHS.map((w) => (
                                <button key={w} type="button" className={`nb-width${penWidth === w ? ' on' : ''}`} title={`${w}px`} aria-label={`Pen width ${w}`} onClick={() => setPenWidth(w)}>
                                    <i style={{ width: w + 2, height: w + 2 }} />
                                </button>
                            ))}
                        </span>
                    )}
                    <span className="nb-tools-gap" />
                    <button type="button" className="nb-tool" title="Add a picture by its address (https)" onClick={() => void pictureByAddress()}>
                        {ICON.picture}
                        <span>Picture…</span>
                    </button>
                    <button type="button" className="nb-tool" title="Add a picture from a file (or drop one on the board, or paste one)" onClick={() => fileInput.current?.click()}>
                        {ICON.upload}
                        <span>Upload</span>
                    </button>
                    <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => {
                        void addFiles(Array.from(e.target.files ?? []));
                        e.target.value = '';
                    }} />
                    {board.strokes.length > 0 && (
                        <button type="button" className="nb-tool" title="Take every stroke off the board" onClick={() => update(clearStrokes)}>
                            {ICON.clear}
                            <span>Clear drawing</span>
                        </button>
                    )}
                    <span className="nb-status" aria-live="polite">
                        {statusText}
                    </span>
                </div>
                <button type="button" className="nb-tool nb-close" title="Back to the book (Esc)" aria-label="Close the board" onClick={onClose}>
                    {ICON.close}
                </button>
            </header>

            <div className="nb-chapters" role="tablist" aria-label="Chapters">
                {counts.map((c) => (
                    <button
                        key={c.index}
                        type="button"
                        role="tab"
                        aria-selected={c.index === shownChapter}
                        className={`nb-chip${c.index === shownChapter ? ' active' : ''}${c.count === 0 ? ' empty' : ''}`}
                        title={`${c.title} — ${c.count} note${c.count === 1 ? '' : 's'}`}
                        onClick={() => onChapter(c.index)}
                    >
                        <span className="nb-chip-n">{c.index + 1}</span>
                        <span className="nb-chip-t">{c.title}</span>
                        <span className="nb-chip-c">{c.count}</span>
                    </button>
                ))}
                {counts.length === 0 && <span className="nb-chapters-empty">No chapters yet</span>}
            </div>

            <div className="nb-body">
                <div
                    ref={scroller}
                    className="nb-scroller"
                    onDragOver={(e) => {
                        if (!wantsDrop(e)) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'copy';
                        canvas.current?.classList.add('drop-over');
                    }}
                    onDragLeave={(e) => {
                        if (scroller.current?.contains(e.relatedTarget as Node)) return;
                        canvas.current?.classList.remove('drop-over');
                    }}
                    onDrop={onDrop}
                >
                    <div
                        ref={canvas}
                        className="nb-canvas"
                        style={{ width: size.w, height: size.h }}
                        onPointerDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            setSelected(null);
                            if (tool === 'connect') setLinkFrom(null);
                        }}
                        onPointerMove={(e) => {
                            if (linkFrom) setMouse(canvasPoint(e));
                        }}
                    >
                        <svg className="nb-layer nb-links" width={size.w} height={size.h} aria-hidden="true">
                            {board.links.map((l) => {
                                const a = itemById.get(l.from);
                                const b = itemById.get(l.to);
                                if (!a || !b) return null;
                                const { d } = linkPath(rectOf(a), rectOf(b));
                                const on = selected?.kind === 'link' && selected.id === l.id;
                                return (
                                    <g key={l.id} className={`nb-link${on ? ' selected' : ''}`}>
                                        <path className="nb-link-hit" d={d} onClick={() => setSelected({ kind: 'link', id: l.id })} onDoubleClick={() => void labelLink(l.id)} />
                                        <path className="nb-link-line" d={d} />
                                    </g>
                                );
                            })}
                            {rubber && mouse && (
                                <line className="nb-rubber" x1={rubber.x + rubber.w / 2} y1={rubber.y + rubber.h / 2} x2={mouse[0]} y2={mouse[1]} />
                            )}
                        </svg>

                        {board.items.map((it) => (
                            <CanvasItem
                                key={it.id}
                                it={it}
                                note={it.kind === 'note' ? (noteById.get(it.noteId) ?? null) : null}
                                chapters={chapters}
                                categories={categories}
                                selected={selected?.kind === 'item' && selected.id === it.id}
                                linking={linkFrom === it.id}
                                tool={tool}
                                observe={observe}
                                onMove={onMove}
                                onResize={onResize}
                                onSelect={onSelectItem}
                                onConnectClick={connectClick}
                                onRemove={remove}
                                onJump={jump}
                            />
                        ))}

                        {board.links.map((l) => {
                            const a = itemById.get(l.from);
                            const b = itemById.get(l.to);
                            if (!a || !b) return null;
                            const { mid } = linkPath(rectOf(a), rectOf(b));
                            const on = selected?.kind === 'link' && selected.id === l.id;
                            return (
                                <button
                                    key={l.id}
                                    type="button"
                                    className={`nb-link-label${l.label ? '' : ' blank'}${on ? ' selected' : ''}`}
                                    style={{ left: mid[0], top: mid[1] }}
                                    title={l.label ? 'Click to pick the line, double-click to change its label' : 'Double-click to label this line'}
                                    onClick={() => setSelected({ kind: 'link', id: l.id })}
                                    onDoubleClick={() => void labelLink(l.id)}
                                >
                                    {l.label || '·'}
                                </button>
                            );
                        })}

                        <svg
                            className={`nb-layer nb-ink${tool === 'draw' || tool === 'erase' ? ' armed' : ''}`}
                            width={size.w}
                            height={size.h}
                            onPointerDown={inkDown}
                            onPointerMove={inkMove}
                            onPointerUp={inkUp}
                            onPointerCancel={inkUp}
                        >
                            {board.strokes.map((s) => (
                                <path key={s.id} d={strokePath(s.points)} stroke={s.color} strokeWidth={s.width} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                            ))}
                            {live && <path d={strokePath(live)} stroke={penColor} strokeWidth={penWidth} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
                        </svg>

                        {board.items.length === 0 && board.strokes.length === 0 && (
                            <div className="nb-empty">
                                {totalNotes === 0 ? (
                                    <>
                                        <p>This book has no notes yet.</p>
                                        <p>Close the board, right-click a sentence and write one; it will show up in its chapter's column here.</p>
                                    </>
                                ) : (
                                    <>
                                        <p>Pick a chapter above, then drag a note from the column onto this board (or double-click it).</p>
                                        <p>
                                            <b>Connect</b> joins two cards with a line you can label. <b>Draw</b> writes over the board. Drop, paste or fetch pictures to sit beside the notes. Everything is saved to your account as you go.
                                        </p>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                <aside className="nb-column" aria-label="Notes in this chapter">
                    <div className="nb-column-head">
                        <div className="nb-column-title">
                            <span className="nb-column-n">{shownChapter + 1}</span>
                            <span>{chapterTitleOf(chapters, shownChapter)}</span>
                        </div>
                        <div className="nb-column-hint">
                            {columnNotes.length} note{columnNotes.length === 1 ? '' : 's'} · {noteCards} of {totalNotes} on the board
                        </div>
                    </div>
                    {columnNotes.length === 0 ? (
                        <p className="nb-column-empty">No notes in this chapter. The chips above show which chapters have some.</p>
                    ) : (
                        <ol className="nb-cards">
                            {columnNotes.map((n, i) => (
                                <ColumnCard key={n.id} note={n} n={i + 1} placed={placed.has(n.id)} chapters={chapters} categories={categories} onAdd={addNote} onLocate={locate} />
                            ))}
                        </ol>
                    )}
                    {orphans.size > 0 && (
                        <p className="nb-column-note">
                            {orphans.size} card{orphans.size === 1 ? '' : 's'} on the board point{orphans.size === 1 ? 's' : ''} at a deleted note.
                        </p>
                    )}
                </aside>
            </div>
        </div>
    );
}
