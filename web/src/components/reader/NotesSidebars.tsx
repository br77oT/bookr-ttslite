import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { API } from '../../lib/api';
import { lib } from '../../lib/config';
import { REACTIONS } from '../../lib/notesRecord';
import { noteColor, type NoteCategory } from '../../lib/noteCategories';
import { useNoteCategories } from '../../hooks/useNoteCategories';
import { NoteTagButton } from './NoteTagPicker';
import { NOTES_UNDERLINE_KEY } from '../../hooks/useSentenceMarks';
import { store } from '../../lib/storage';
import type { BookImage, Bookmark, Note, RememberItem } from '../../lib/types';
import type { SentenceElement } from '../../lib/decorations';
import { firstLine } from '../../hooks/useMargin';
import PanelClose from './PanelClose';
import { PANEL_ICON } from './panelIcons';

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
                <PanelClose />
                <span>{PANEL_ICON.bookmarks} Bookmarks</span>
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

/** The Notes column's "Hide minor notes" switch; '1' hides them. */
export const NOTES_HIDE_MINOR_KEY = 'notes-hide-minor';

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
    minor = false,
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
    onToggleReaction,
    onQuickNote,
}: {
    /**
     * The Minor notes panel: only the notes flagged `minor` (running commentary),
     * which the main panel leaves out. Bookmarks and Things to Remember are
     * never minor, so the merge switch is not offered.
     */
    minor?: boolean;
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
    onToggleReaction: (id: string, emoji: string) => void;
    /**
     * The panel's own composers: save this text as a note on `target` — the
     * sentence level with a click in the column — or, from the box at the top,
     * on the sentence being read. False when there is no such sentence.
     */
    onQuickNote?: (text: string, target?: SentenceElement) => boolean;
}) {
    const [visibleOnly, setVisibleOnlyState] = useState(() => store.get('notes-visible-only') !== '0');
    const [showAll, setShowAllState] = useState(() => store.get('notes-show-all') === '1');
    const [hideMinor, setHideMinorState] = useState(() => store.get(NOTES_HIDE_MINOR_KEY) === '1');
    const setHideMinor = (v: boolean) => {
        setHideMinorState(v);
        store.set(NOTES_HIDE_MINOR_KEY, v ? '1' : '0');
        document.dispatchEvent(new CustomEvent('bkr:setting', { detail: { key: NOTES_HIDE_MINOR_KEY, value: v } }));
    };
    const [underline, setUnderlineState] = useState(() => store.get(NOTES_UNDERLINE_KEY) !== '0');
    const setUnderline = (v: boolean) => {
        setUnderlineState(v);
        store.set(NOTES_UNDERLINE_KEY, v ? '1' : '0');
        document.dispatchEvent(new CustomEvent('bkr:setting', { detail: { key: NOTES_UNDERLINE_KEY, value: v } }));
    };
    const { categories } = useNoteCategories();
    // '' every note, '-' those with no category, else one category's id.
    const [catFilter, setCatFilterState] = useState(() => store.get('notes-category-filter') || '');
    const setCatFilter = (v: string) => {
        setCatFilterState(v);
        store.set('notes-category-filter', v);
    };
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
            if (d?.key === NOTES_UNDERLINE_KEY) setUnderlineState(d.value === true || d.value === '1' || d.value === 'true');
            if (d?.key === NOTES_HIDE_MINOR_KEY) setHideMinorState(d.value === true || d.value === '1' || d.value === 'true');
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
        const known = new Set(categories.map((c) => c.id));
        const filed = (n: Note) => (catFilter === '-' ? !n.category || !known.has(n.category) : n.category === catFilter);
        // The Minor column lists only the minor notes; the Notes column lists
        // everything, or just the notes that matter once minor ones are hidden.
        const own = notes.filter((n) => (minor ? !!n.minor : !n.minor || !hideMinor));
        const out: PanelEntry[] = own.filter((n) => !catFilter || filed(n)).map((entry) => ({ kind: 'note', entry }));
        // Bookmarks and Things to Remember have no category, so a category filter leaves them out.
        if (minor || !showAll || catFilter) return out;
        return out.concat(bookmarks.map((entry) => ({ kind: 'bookmark', entry }))).concat(remember.map((entry) => ({ kind: 'remember', entry })));
    }, [notes, bookmarks, remember, showAll, catFilter, categories, minor, hideMinor]);

    // The Minor panel's composer. Ctrl+Enter saves (plain Enter too, since a
    // comment is a line, not an essay; Shift+Enter breaks the line).
    const [quick, setQuick] = useState('');
    const quickRef = useRef<HTMLTextAreaElement>(null);
    const saveQuick = () => {
        const text = quick.trim();
        if (!text || !onQuickNote) return;
        if (onQuickNote(text)) setQuick('');
        quickRef.current?.focus();
    };

    // Like the margin: a click on empty space in the column opens a composer
    // level with the click, for the sentence that sits at that height in the
    // text. The panel and the reading pane share the main row, so a clientY is
    // the same line in both.
    const asideRef = useRef<HTMLElement>(null);
    const [compose, setCompose] = useState<{ el: SentenceElement; quote: string; top: number } | null>(null);
    const [composeText, setComposeText] = useState('');
    const composeRef = useRef<HTMLTextAreaElement>(null);
    const closeCompose = useCallback(() => {
        setCompose((c) => {
            c?.el.classList.remove('sentence-selected');
            return null;
        });
        setComposeText('');
    }, []);
    useEffect(() => {
        if (compose) composeRef.current?.focus();
    }, [compose]);
    // A chapter change or the panel closing takes the composer with it.
    useEffect(() => {
        if (!open || loadingChapter) closeCompose();
    }, [open, loadingChapter, closeCompose]);
    const sentenceAtY = (y: number): SentenceElement | null => {
        const viewer = contentViewerRef.current;
        const pane = contentAreaRef.current?.getBoundingClientRect();
        if (!viewer || !pane || y < pane.top || y > pane.bottom) return null;
        let best: SentenceElement | null = null;
        let bestDist = Infinity;
        for (const el of viewer.querySelectorAll<SentenceElement>('[data-sentence]')) {
            const r = el.getBoundingClientRect();
            if (!r.height) continue;
            if (r.bottom < pane.top || r.top > pane.bottom) continue; // off screen
            if (y >= r.top && y <= r.bottom) return el;
            const d = y < r.top ? r.top - y : y - r.bottom;
            if (d < bestDist) {
                bestDist = d;
                best = el;
            }
        }
        return bestDist <= 40 ? best : null;
    };
    const composeAt = (e: React.MouseEvent) => {
        if (!minor || !onQuickNote || e.target !== e.currentTarget) return;
        const el = sentenceAtY(e.clientY);
        if (!el) return;
        const aside = asideRef.current?.getBoundingClientRect();
        if (!aside) return;
        compose?.el.classList.remove('sentence-selected');
        el.classList.add('sentence-selected');
        const quote = (el.textContent ?? '').trim();
        setComposeText('');
        setCompose({ el, quote: quote.length > 120 ? quote.slice(0, 120) + '…' : quote, top: Math.max(0, e.clientY - aside.top - 12) });
    };
    const saveCompose = () => {
        const text = composeText.trim();
        if (!compose || !text || !onQuickNote) return;
        if (onQuickNote(text, compose.el)) closeCompose();
    };

    // Pegged rows: each sits at the height of its sentence's first line, in
    // text order, pushed down just enough not to overlap the row above. Laid
    // out straight onto the elements (no state) on every scroll frame.
    const listRef = useRef<HTMLDivElement>(null);
    const rowRefs = useRef(new Map<string, HTMLDivElement>());
    // The arrows: a fixed SVG over the page, one path per placed row, from the
    // row's left edge across the gutter to the end of the sentence's first line.
    const leadersRef = useRef<SVGSVGElement>(null);
    const layoutPegged = useCallback(() => {
        const list = listRef.current;
        const viewer = contentViewerRef.current;
        const pane = contentAreaRef.current?.getBoundingClientRect();
        const svg = leadersRef.current;
        if (!list || !viewer || !pane) return;
        const listTop = list.getBoundingClientRect().top;
        const rows = [...rowRefs.current.values()].filter((r) => r.isConnected).sort((a, b) => Number(a.dataset.anchor) - Number(b.dataset.anchor));
        const paths: SVGPathElement[] = [];
        let floor = 0;
        for (const row of rows) {
            const idx = row.dataset.anchor ?? '';
            const el = idx ? viewer.querySelector(`[data-sentence="${CSS.escape(idx)}"]`) : null;
            const r = el?.getBoundingClientRect();
            if (!r || !r.height || r.bottom < pane.top || r.top > pane.bottom) {
                row.classList.add('hidden');
                continue;
            }
            row.classList.remove('hidden');
            const top = Math.max(r.top - listTop, floor);
            row.style.top = `${top}px`;
            floor = top + row.offsetHeight + 4;

            const line = firstLine(el, 'right');
            if (!svg || !line) continue;
            const cy = line.top + line.height / 2;
            if (cy < pane.top || cy > pane.bottom) continue;
            const rowBox = row.getBoundingClientRect();
            const x1 = rowBox.left - 1;
            const y1 = rowBox.top + 12;
            const x2 = Math.min(line.right + 6, pane.right - 2);
            const xm = pane.right - 10; // the vertical leg runs in the pane's right padding
            const rd = (n: number) => Math.round(n * 2) / 2;
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('class', `notes-leader${row.matches(':hover') ? ' hot' : ''}`);
            path.dataset.for = row.dataset.id ?? '';
            path.setAttribute('d', x2 >= xm - 4 ? `M${rd(x1)} ${rd(y1)} L${rd(x2)} ${rd(cy)}` : `M${rd(x1)} ${rd(y1)} H${rd(xm)} V${rd(cy)} H${rd(x2)}`);
            paths.push(path);
        }
        if (svg) {
            svg.querySelectorAll('.notes-leader').forEach((p) => p.remove());
            svg.append(...paths);
        }
    }, [contentViewerRef, contentAreaRef]);
    // Hovering a row lights its arrow and marks its line, as the margin does.
    const hotRow = (id: string, anchor: string, on: boolean) => {
        leadersRef.current?.querySelector(`.notes-leader[data-for="${CSS.escape(id)}"]`)?.classList.toggle('hot', on);
        if (anchor) contentViewerRef.current?.querySelector(`[data-sentence="${CSS.escape(anchor)}"]`)?.classList.toggle('margin-anchor', on);
    };
    useLayoutEffect(() => {
        if (!open || !pegged || loadingChapter) return;
        layoutPegged();
        const pane = contentAreaRef.current;
        let raf = 0;
        const schedule = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(layoutPegged);
        };
        pane?.addEventListener('scroll', schedule, { passive: true });
        window.addEventListener('resize', schedule);
        return () => {
            cancelAnimationFrame(raf);
            pane?.removeEventListener('scroll', schedule);
            window.removeEventListener('resize', schedule);
            leadersRef.current?.querySelectorAll('.notes-leader').forEach((p) => p.remove());
        };
    });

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

    // The Minor column pegs each row level with its sentence, like the margin
    // does, so "on screen" there means every note of this section — the
    // layout pass hides the ones whose line is scrolled away.
    const pegged = minor && visibleOnly;
    const entries = pegged ? all.filter((e) => e.entry.chapterIndex === chapterIndex) : visibleOnly ? all.filter((e) => onScreen(e.entry)) : [...all];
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
    const what = minor ? 'minor notes' : 'notes';
    const emptyText =
        visibleOnly && all.length > 0
            ? `No ${what} on this ${unit}. Turn to a noted ${unit}, or untick "Only notes on screen".`
            : catFilter && notes.some((n) => !!n.minor === minor)
              ? `No ${what} in this category.`
              : minor
                ? pegged && notes.some((n) => n.minor)
                    ? 'No minor notes in this section. Click here level with a line to add one.'
                    : 'No minor notes yet. Click here level with a line to comment on it, or type in the box above.'
                : 'No notes yet. Right-click or long-press a sentence to add one.';

    return (
        <aside ref={asideRef} className={`notes-sidebar${minor ? ' notes-sidebar-minor' : ''}${open ? '' : ' hidden'}`}>
            <div className="sidebar-header">
                <PanelClose />
                <span>{PANEL_ICON.notes} {minor ? 'Minor notes' : 'Notes'}</span>
                <span className="sidebar-count" title={countTitle}>
                    {countText}
                </span>
            </div>
            {minor && onQuickNote && (
                <div className="notes-quick" title="A comment on the line being read — saved as a minor note against that sentence">
                    <textarea
                        ref={quickRef}
                        className="notes-quick-input"
                        rows={2}
                        placeholder="Comment on the current line… (Enter saves)"
                        value={quick}
                        onChange={(e) => setQuick(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                saveQuick();
                            }
                        }}
                    />
                    <button type="button" className="notes-quick-save" disabled={!quick.trim()} onClick={saveQuick} title="Save as a minor note (Enter)">
                        Save
                    </button>
                </div>
            )}
            <label
                className="notes-showall"
                title={
                    minor
                        ? 'Each note sits level with its line and moves with the text; untick to list every minor note in the book'
                        : 'List only the notes on the page in view (on a book with no pages, the notes whose sentence is on screen); untick to list every note in the book'
                }
            >
                <input type="checkbox" checked={visibleOnly} onChange={(e) => setVisibleOnly(e.target.checked)} />
                <span>{minor ? 'Level with the text' : 'Only notes on screen'}</span>
            </label>
            {!minor && (
                <label className="notes-showall" title="Show bookmarks and Things to Remember here too, each labelled">
                    <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                    <span>Show bookmarks &amp; things to remember</span>
                </label>
            )}
            {!minor && (
                <label className="notes-showall" title="Leave the minor notes — running commentary — to their own column; untick to list them here too, badged Minor">
                    <input type="checkbox" checked={hideMinor} onChange={(e) => setHideMinor(e.target.checked)} />
                    <span>Hide minor notes</span>
                </label>
            )}
            <label className="notes-showall" title="Underline the text each note was written about, in the note's colour">
                <input type="checkbox" checked={underline} onChange={(e) => setUnderline(e.target.checked)} />
                <span>Underline noted sentences</span>
            </label>
            <label className="notes-showall notes-cat-filter" title="List only the notes filed under one category">
                <span>Category</span>
                <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                    <option value="">All notes</option>
                    {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                            {c.name || 'Untitled'}
                        </option>
                    ))}
                    <option value="-">No category</option>
                </select>
            </label>
            <div
                ref={listRef}
                className={`notes-list${minor && onQuickNote ? ' notes-list-composable' : ''}${pegged ? ' notes-pegged' : ''}`}
                onClick={composeAt}
                title={minor && onQuickNote ? 'Click level with a line to comment on it' : undefined}
            >
                {entries.map((row) => {
                    const item = (
                        <NotesPanelItem
                            key={`${row.kind}-${row.entry.id}`}
                            row={row}
                            showBadge={showAll && !minor}
                            inMinorColumn={minor}
                            categories={categories}
                            onRemove={row.kind === 'note' ? onRemoveNote : row.kind === 'bookmark' ? onRemoveBookmark : onRemoveRemember}
                            onNavigate={onNavigate}
                            onFindPicture={onFindPicture}
                            onToggleReaction={onToggleReaction}
                        />
                    );
                    if (!pegged) return item;
                    return (
                        <div
                            key={`${row.kind}-${row.entry.id}`}
                            className="notes-pegged-row hidden"
                            data-anchor={row.entry.sentenceIndex ?? ''}
                            data-id={row.entry.id}
                            onMouseEnter={() => hotRow(row.entry.id, String(row.entry.sentenceIndex ?? ''), true)}
                            onMouseLeave={() => hotRow(row.entry.id, String(row.entry.sentenceIndex ?? ''), false)}
                            ref={(el) => {
                                if (el) rowRefs.current.set(row.entry.id, el);
                                else rowRefs.current.delete(row.entry.id);
                            }}
                        >
                            {item}
                        </div>
                    );
                })}
            </div>
            {entries.length === 0 && (
                <p className="toc-empty" onClick={composeAt}>
                    {emptyText}
                </p>
            )}
            {pegged && (
                <svg ref={leadersRef} className="notes-leaders" aria-hidden="true">
                    <defs>
                        <marker id="minorLeaderHead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                            <path d="M0 0 L10 5 L0 10 z" />
                        </marker>
                    </defs>
                </svg>
            )}
            {compose && (
                <div className="notes-compose" style={{ top: compose.top }} onClick={(e) => e.stopPropagation()}>
                    <div className="note-quote">&ldquo;{compose.quote}&rdquo;</div>
                    <textarea
                        ref={composeRef}
                        className="notes-compose-text"
                        rows={2}
                        placeholder="Minor note…"
                        value={composeText}
                        onChange={(e) => setComposeText(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                saveCompose();
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                closeCompose();
                            }
                        }}
                        onBlur={() => {
                            // Nothing typed and focus gone: the card was a misclick.
                            if (!composeText.trim()) closeCompose();
                        }}
                    />
                    <div className="notes-compose-hint">Enter to save · Esc to discard</div>
                </div>
            )}
        </aside>
    );
}

/** One row of the Notes panel, whichever of the three kinds it is. */
function NotesPanelItem({
    row,
    showBadge,
    inMinorColumn = false,
    categories,
    onRemove,
    onNavigate,
    onFindPicture,
    onToggleReaction,
}: {
    row: PanelEntry;
    showBadge: boolean;
    /** Rendered in the Minor column, where every row is minor. */
    inMinorColumn?: boolean;
    categories: NoteCategory[];
    onRemove: (id: string) => void;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
    onFindPicture: (note: Note, subject: string) => void;
    onToggleReaction: (id: string, emoji: string) => void;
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
    // A minor note listed among the notes that matter says so (its own column needs no badge).
    const minorBadge = kind === 'note' && !!entry.minor && !inMinorColumn;
    const label = ai ? (entry.role === 'assistant' ? 'AI' : 'You asked') : picture ? 'Picture' : minorBadge ? 'Minor' : KIND_LABEL[kind];
    const badgeKind = ai ? 'ai' : picture ? 'picture' : minorBadge ? 'minor' : kind;
    const cls = `note-item note-item-${kind}${ai ? ' note-item-ai' : ''}${picture ? ' note-item-picture' : ''}`;
    const b = body.trim();
    // A whole sentence remembered is its own quote; once is enough.
    const q = quote.trim() === b ? '' : quote.trim();
    const tagged = kind === 'note' && !ai;
    const color = tagged ? noteColor(entry, categories) : null;

    return (
        <div
            className={`${cls}${color ? ' note-tinted' : ''}`}
            style={color ? ({ '--note-tag': color } as React.CSSProperties) : undefined}
            onClick={() => onNavigate(entry.chapterIndex, entry.sentenceIndex ?? 0)}
        >
            <div className="note-header">
                <span className="note-chapter">
                    {(showBadge || ai || picture || minorBadge) && <span className={`note-kind-badge note-kind-${badgeKind}`}>{label}</span>}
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
            {tagged && <ReactionRow reactions={entry.reactions} onToggle={(emoji) => onToggleReaction(entry.id, emoji)} lead={<NoteTagButton note={entry} categories={categories} />} />}
        </div>
    );
}

/**
 * The bottom row of a note: the reactions it has, each a chip that clicks
 * off, and a "+" that unfolds the rest of the set to pick from. Meant for an
 * editor or reviewer marking a pass over the notes without typing. `lead`
 * goes first — the note's category button.
 */
export function ReactionRow({ reactions, onToggle, lead }: { reactions: string[] | undefined; onToggle: (emoji: string) => void; lead?: React.ReactNode }) {
    const [picking, setPicking] = useState(false);
    const have = reactions || [];
    const rest = REACTIONS.filter((r) => !have.includes(r));
    return (
        <div className={`note-reactions${picking ? ' picking' : ''}`} onClick={(e) => e.stopPropagation()}>
            {lead}
            {have.map((r) => (
                <button key={r} type="button" className="note-reaction on" title="Remove this reaction" onClick={() => onToggle(r)}>
                    {r}
                </button>
            ))}
            {rest.length > 0 && (
                <button
                    type="button"
                    className="note-reaction-add"
                    title={picking ? 'Close' : 'Add a reaction'}
                    aria-label={picking ? 'Close the reaction picker' : 'Add a reaction'}
                    aria-expanded={picking}
                    onClick={() => setPicking((p) => !p)}
                >
                    {picking ? '×' : '+'}
                </button>
            )}
            {picking &&
                rest.map((r) => (
                    <button
                        key={r}
                        type="button"
                        className="note-reaction"
                        title="Add this reaction"
                        onClick={() => {
                            onToggle(r);
                            setPicking(false);
                        }}
                    >
                        {r}
                    </button>
                ))}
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
                <PanelClose />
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
                <PanelClose />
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
