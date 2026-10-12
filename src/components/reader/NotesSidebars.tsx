import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../../lib/api';
import { lib } from '../../lib/config';
import { store } from '../../lib/storage';
import type { BookImage, Bookmark, Note, RememberItem } from '../../lib/types';

export function formatStamp(isoString: string) {
    const date = new Date(isoString);
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function BookmarksSidebar({
    open,
    bookmarks,
    onRemove,
    onNavigate,
}: {
    open: boolean;
    bookmarks: Bookmark[];
    onRemove: (id: string) => void;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
}) {
    const sorted = [...bookmarks].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    return (
        <aside className={`bookmarks-sidebar${open ? '' : ' hidden'}`}>
            <div className="sidebar-header">
                <span>Bookmarks</span>
                <span className="sidebar-count">({bookmarks.length})</span>
            </div>
            <div className="bookmarks-list">
                {sorted.map((bm) => (
                    <div key={bm.id} className="bookmark-item" onClick={() => onNavigate(bm.chapterIndex, bm.sentenceIndex)}>
                        <div className="bookmark-header">
                            <span className="bookmark-chapter">{bm.chapterTitle}</span>
                            <button
                                className="bookmark-delete"
                                title="Remove bookmark"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onRemove(bm.id);
                                }}
                            >
                                ×
                            </button>
                        </div>
                        <div className="bookmark-text">{bm.text}</div>
                        <div className="bookmark-date">{formatStamp(bm.createdAt)}</div>
                    </div>
                ))}
            </div>
            {bookmarks.length === 0 && (
                <p className="toc-empty">No bookmarks yet. Ctrl+click a sentence, Shift+drag across several, or right-click / long-press, to add one.</p>
            )}
        </aside>
    );
}

type PanelKind = 'note' | 'bookmark' | 'remember';
type PanelEntry = { kind: 'note'; entry: Note } | { kind: 'bookmark'; entry: Bookmark } | { kind: 'remember'; entry: RememberItem };

const KIND_LABEL: Record<PanelKind, string> = { note: 'Note', bookmark: 'Bookmark', remember: 'Remember' };

/**
 * The Notes panel. By default it lists only the entries whose sentence is on
 * screen and follows the text as it scrolls ("Only notes on screen"); and it
 * can merge bookmarks and Things to Remember into the same list, each
 * labelled with its kind ("Show bookmarks & things to remember"). Both are
 * view preferences, so they live in this browser rather than the account.
 */
export function NotesSidebar({
    open,
    notes,
    bookmarks,
    remember,
    chapterIndex,
    loadingChapter,
    contentViewerRef,
    contentAreaRef,
    onRemoveNote,
    onRemoveBookmark,
    onRemoveRemember,
    onNavigate,
    onFindPicture,
}: {
    open: boolean;
    notes: Note[];
    bookmarks: Bookmark[];
    remember: RememberItem[];
    chapterIndex: number;
    /** Flips when a chapter is (re)built, so the anchors are watched afresh. */
    loadingChapter: boolean;
    contentViewerRef: React.RefObject<HTMLElement | null>;
    contentAreaRef: React.RefObject<HTMLElement | null>;
    onRemoveNote: (id: string) => void;
    onRemoveBookmark: (id: string) => void;
    onRemoveRemember: (id: string) => void;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
    onFindPicture: (note: Note, subject: string) => void;
}) {
    const [visibleOnly, setVisibleOnlyState] = useState(() => store.get('notes-visible-only') !== '0');
    const [showAll, setShowAllState] = useState(() => store.get('notes-show-all') === '1');
    const setVisibleOnly = (v: boolean) => {
        setVisibleOnlyState(v);
        store.set('notes-visible-only', v ? '1' : '0');
    };
    const setShowAll = (v: boolean) => {
        setShowAllState(v);
        store.set('notes-show-all', v ? '1' : '0');
    };
    // The Ctrl+K settings search sets this one from outside; follow it.
    useEffect(() => {
        const onSetting = (e: Event) => {
            const d = (e as CustomEvent<{ key: string; value: unknown }>).detail;
            if (d?.key === 'notes-show-all') setShowAllState(d.value === true || d.value === '1' || d.value === 'true');
        };
        document.addEventListener('bkr:setting', onSetting);
        return () => document.removeEventListener('bkr:setting', onSetting);
    }, []);

    // What is in view, kept up to date by an IntersectionObserver over the
    // anchors of listed entries. PDF books are a run of .page-container
    // elements and there the unit is the page, not the scroll viewport: a note
    // written near the top of page 24 still belongs to page 24 once you have
    // scrolled to its foot. So for those books the observer watches page
    // containers; entryPages says which page each listed entry sits on.
    const visibleSentences = useRef(new Set<number>());
    const visiblePages = useRef(new Set<Element>());
    const entryPages = useRef(new Map<string, Element>());
    const [, setTick] = useState(0);
    const redraw = useCallback(() => setTick((t) => t + 1), []);

    /** Its own notes, and — when asked — bookmarks and Things to Remember alongside them. */
    const all = useMemo<PanelEntry[]>(() => {
        const out: PanelEntry[] = notes.map((entry) => ({ kind: 'note', entry }));
        if (!showAll) return out;
        return out.concat(bookmarks.map((entry) => ({ kind: 'bookmark', entry }))).concat(remember.map((entry) => ({ kind: 'remember', entry })));
    }, [notes, bookmarks, remember, showAll]);

    // Watch what each listed entry is tied to. Only this chapter's entries —
    // a handful of elements — and only while the panel is open in on-screen
    // mode; the observer is torn down otherwise so a closed panel costs nothing.
    useEffect(() => {
        visibleSentences.current.clear();
        visiblePages.current.clear();
        entryPages.current.clear();
        if (!open || !visibleOnly || loadingChapter) return;
        if (!('IntersectionObserver' in window)) return;
        const viewer = contentViewerRef.current;
        if (!viewer) return;
        const anchorFor = (idx: number | null | undefined) =>
            Number.isInteger(idx) ? viewer.querySelector(`[data-sentence="${CSS.escape(String(idx))}"]`) : null;

        const observer = new IntersectionObserver(
            (records) => {
                let changed = false;
                for (const r of records) {
                    // A page container and a sentence span are told apart by the
                    // class, since the two kinds share one observer.
                    if (r.target.classList.contains('page-container')) {
                        const had = visiblePages.current.has(r.target);
                        if (r.isIntersecting && !had) {
                            visiblePages.current.add(r.target);
                            changed = true;
                        } else if (!r.isIntersecting && had) {
                            visiblePages.current.delete(r.target);
                            changed = true;
                        }
                        continue;
                    }
                    const idx = parseInt((r.target as HTMLElement).dataset.sentence ?? '', 10);
                    if (!Number.isFinite(idx)) continue;
                    const had = visibleSentences.current.has(idx);
                    if (r.isIntersecting && !had) {
                        visibleSentences.current.add(idx);
                        changed = true;
                    } else if (!r.isIntersecting && had) {
                        visibleSentences.current.delete(idx);
                        changed = true;
                    }
                }
                if (changed) redraw();
            },
            // The scrolling reader pane is the viewport that counts.
            { root: contentAreaRef.current || null },
        );

        const seenSentences = new Set<number>();
        const seenPages = new Set<Element>();
        for (const { entry } of all) {
            if (entry.chapterIndex !== chapterIndex) continue;
            // A range is watched at both ends; either end in view counts.
            for (const idx of [entry.sentenceIndex, entry.sentenceEndIndex]) {
                if (!Number.isInteger(idx)) continue;
                const el = anchorFor(idx);
                if (!el) continue;
                const page = el.closest('.page-container');
                if (page) {
                    if (!entryPages.current.has(entry.id)) entryPages.current.set(entry.id, page);
                    if (seenPages.has(page)) continue;
                    seenPages.add(page);
                    observer.observe(page);
                } else {
                    if (seenSentences.has(idx as number)) continue;
                    seenSentences.add(idx as number);
                    observer.observe(el);
                }
            }
        }
        redraw();
        return () => observer.disconnect();
    }, [open, visibleOnly, loadingChapter, chapterIndex, all, contentViewerRef, contentAreaRef, redraw]);

    /**
     * Is this entry tied to something on screen? Entries without a sentence
     * (an AI answer with no line to sit beside) count as visible whenever
     * their chapter is the one open.
     */
    const onScreen = (entry: PanelEntry['entry']) => {
        if (entry.chapterIndex !== chapterIndex) return false;
        const page = entryPages.current.get(entry.id);
        if (page) return visiblePages.current.has(page);
        const a = entry.sentenceIndex;
        const b = entry.sentenceEndIndex;
        if (!Number.isInteger(a) && !Number.isInteger(b)) return true;
        return (Number.isInteger(a) && visibleSentences.current.has(a as number)) || (Number.isInteger(b) && visibleSentences.current.has(b as number));
    };

    const entries = visibleOnly ? all.filter((e) => onScreen(e.entry)) : [...all];
    if (visibleOnly) {
        // In the order they sit in the text, since that is what the list is tracking.
        entries.sort((a, b) => (a.entry.sentenceIndex ?? -1) - (b.entry.sentenceIndex ?? -1));
    } else {
        entries.sort((a, b) => +new Date(b.entry.createdAt) - +new Date(a.entry.createdAt));
    }

    // In on-screen mode the list is a subset, so the count says both numbers —
    // a bare "(2)" over an empty list reads as a bug rather than as a filter.
    const countText = visibleOnly ? `(${entries.length} of ${all.length})` : `(${all.length})`;
    const countTitle = visibleOnly && all.length ? `${entries.length} of ${all.length} on screen — untick "Only notes on screen" to list them all` : '';
    const unit = entryPages.current.size ? 'page' : 'screen';
    const emptyText =
        visibleOnly && all.length > 0
            ? `No notes on this ${unit}. Turn to a noted ${unit}, or untick "Only notes on screen".`
            : 'No notes yet. Right-click or long-press a sentence to add one.';

    return (
        <aside className={`notes-sidebar${open ? '' : ' hidden'}`}>
            <div className="sidebar-header">
                <span>Notes</span>
                <span className="sidebar-count" title={countTitle}>
                    {countText}
                </span>
            </div>
            <label
                className="notes-showall"
                title="List only the notes on the page in view (on a book with no pages, the notes whose sentence is on screen); untick to list every note in the book"
            >
                <input type="checkbox" checked={visibleOnly} onChange={(e) => setVisibleOnly(e.target.checked)} />
                <span>Only notes on screen</span>
            </label>
            <label className="notes-showall" title="Show bookmarks and Things to Remember here too, each labelled">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                <span>Show bookmarks &amp; things to remember</span>
            </label>
            <div className="notes-list">
                {entries.map((row) => (
                    <NotesPanelItem
                        key={`${row.kind}-${row.entry.id}`}
                        row={row}
                        showBadge={showAll}
                        onRemove={row.kind === 'note' ? onRemoveNote : row.kind === 'bookmark' ? onRemoveBookmark : onRemoveRemember}
                        onNavigate={onNavigate}
                        onFindPicture={onFindPicture}
                    />
                ))}
            </div>
            {entries.length === 0 && <p className="toc-empty">{emptyText}</p>}
        </aside>
    );
}

/** One row of the Notes panel, whichever of the three kinds it is. */
function NotesPanelItem({
    row,
    showBadge,
    onRemove,
    onNavigate,
    onFindPicture,
}: {
    row: PanelEntry;
    showBadge: boolean;
    onRemove: (id: string) => void;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
    onFindPicture: (note: Note, subject: string) => void;
}) {
    const { kind, entry } = row;
    // The three differ only in which field carries the words; everything
    // else about the row is the same.
    const body = (kind === 'note' ? entry.note : kind === 'remember' ? entry.text : '') || '';
    const quote = (kind === 'remember' ? (entry.context !== entry.text ? entry.context : '') : entry.text) || '';
    // A turn of an AI conversation says which side spoke; a picture note
    // always says it is one, and shows the picture.
    const ai = kind === 'note' && entry.source === 'ai';
    const picture = kind === 'note' && entry.media === 'picture';
    const label = ai ? (entry.role === 'assistant' ? 'AI' : 'You asked') : picture ? 'Picture' : KIND_LABEL[kind];
    const badgeKind = ai ? 'ai' : picture ? 'picture' : kind;
    const cls = `note-item note-item-${kind}${ai ? ' note-item-ai' : ''}${picture ? ' note-item-picture' : ''}`;
    const q = quote.trim();
    const b = body.trim();

    return (
        <div className={cls} onClick={() => onNavigate(entry.chapterIndex, entry.sentenceIndex ?? 0)}>
            <div className="note-header">
                <span className="note-chapter">
                    {(showBadge || ai || picture) && <span className={`note-kind-badge note-kind-${badgeKind}`}>{label}</span>}
                    {entry.chapterTitle || ''}
                </span>
                <button
                    className="note-delete"
                    title="Remove"
                    onClick={(e) => {
                        e.stopPropagation();
                        onRemove(entry.id);
                    }}
                >
                    ×
                </button>
            </div>
            {b && <div className="note-content">{b}</div>}
            {picture &&
                // The picture itself, or — until one is chosen — the invitation to
                // go and find it. Either way the button reopens the search.
                (entry.image ? (
                    <>
                        <img className="note-image" src={entry.image} alt={b} loading="lazy" />
                        <button
                            className="note-picture-find"
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation(); // searching, not jumping to the line
                                onFindPicture(entry, entry.note || '');
                            }}
                        >
                            Change the picture…
                        </button>
                    </>
                ) : (
                    <button
                        className="note-picture-find note-picture-find-empty"
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onFindPicture(entry, entry.note || '');
                        }}
                    >
                        Find a picture…
                    </button>
                ))}
            {q && (
                <div className="note-quote">
                    &ldquo;{q.substring(0, 100)}
                    {q.length > 100 ? '…' : ''}&rdquo;
                </div>
            )}
            <div className="note-date">{formatStamp(entry.createdAt)}</div>
        </div>
    );
}

/** One free-form autosaving note per section, plus a list of every section that has one. */
export function SectionNotesSidebar({
    open,
    notes,
    chapterIndex,
    getChapterTitle,
    onChange,
    onNavigate,
}: {
    open: boolean;
    notes: Record<string, { text: string; updatedAt: string }>;
    chapterIndex: number;
    getChapterTitle: (idx: number) => string;
    onChange: (chapterIndex: number, text: string) => void;
    onNavigate: (chapterIndex: number) => void;
}) {
    const [draft, setDraft] = useState('');
    const [status, setStatus] = useState('');

    // Switching section discards nothing: the debounce below has already
    // committed, and the draft is re-seeded from what's stored.
    useEffect(() => {
        setDraft(notes[String(chapterIndex)]?.text || '');
        setStatus('');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chapterIndex]);

    useEffect(() => {
        if (!open) return;
        const stored = notes[String(chapterIndex)]?.text || '';
        if (draft === stored) return;
        setStatus('Saving…');
        const t = setTimeout(() => {
            onChange(chapterIndex, draft);
            setStatus('Saved');
        }, 600);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draft, open]);

    const entries = Object.entries(notes)
        .map(([idx, note]) => ({ index: parseInt(idx, 10), ...note }))
        .sort((a, b) => a.index - b.index);

    return (
        <aside className={`section-notes-sidebar${open ? '' : ' hidden'}`}>
            <div className="sidebar-header">
                <span>Section Notes</span>
                <span className="sidebar-count">({entries.length})</span>
            </div>
            <div className="section-note-editor">
                <div className="section-note-title">{getChapterTitle(chapterIndex)}</div>
                <textarea
                    className="section-note-textarea"
                    placeholder="Write a note for this section…"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => onChange(chapterIndex, draft)}
                />
                <div className="section-note-status">{status}</div>
            </div>
            <div className="sidebar-subheader">All section notes</div>
            <div className="section-notes-list">
                {entries.map((entry) => (
                    <div
                        key={entry.index}
                        className={`section-note-item${entry.index === chapterIndex ? ' active' : ''}`}
                        onClick={() => entry.index !== chapterIndex && onNavigate(entry.index)}
                    >
                        <div className="section-note-item-title">{getChapterTitle(entry.index)}</div>
                        <div className="section-note-item-excerpt">
                            {entry.text.length > 140 ? entry.text.substring(0, 140) + '…' : entry.text}
                        </div>
                    </div>
                ))}
            </div>
            {entries.length === 0 && <p className="toc-empty">No section notes yet. Notes save automatically as you type.</p>}
        </aside>
    );
}

/** Thumbnail grid of every image in the book; click to jump to its location. */
export function ImagesSidebar({
    open,
    bookId,
    onNavigate,
}: {
    open: boolean;
    bookId: string;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
}) {
    const [images, setImages] = useState<BookImage[] | null>(null);

    useEffect(() => {
        if (!open || images) return;
        void API.getImages(bookId).then(setImages);
    }, [open, images, bookId]);

    // Image src in the payload is relative to the book folder; EPUB chapters
    // come from OEBPS/Text/, so ../Images/ means OEBPS/Images/.
    const resolve = (src: string) => {
        const base = `${lib('/library')}/${encodeURIComponent(bookId)}`;
        if (src.startsWith('../')) return `${base}/OEBPS/${src.replace(/^\.\.\//, '')}`;
        if (/^(Images|images|Fonts|Styles)\//.test(src)) return `${base}/OEBPS/${src}`;
        if (!src.startsWith('/') && !src.startsWith('http')) return `${base}/${src}`;
        return src;
    };

    return (
        <aside className={`images-sidebar${open ? '' : ' hidden'}`}>
            <div className="images-header">
                <span>Images</span>
                <span className="images-count">{images ? `(${images.length})` : ''}</span>
            </div>
            <div className="images-list">
                {(images || []).map((img, i) => (
                    <div
                        key={`${img.src}-${i}`}
                        className="image-item"
                        onClick={() => img.chapterIndex >= 0 && onNavigate(img.chapterIndex, img.sentenceIndex)}
                    >
                        <img
                            src={resolve(img.src)}
                            alt={img.alt || ''}
                            loading="lazy"
                            onError={(e) => ((e.currentTarget.parentElement as HTMLElement).style.display = 'none')}
                        />
                        <div className="image-item-info">{img.chapterTitle}</div>
                    </div>
                ))}
            </div>
            {images && images.length === 0 && <p className="toc-empty">No images in this book</p>}
        </aside>
    );
}
