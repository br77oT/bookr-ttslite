import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, BookmarksApi, type BookmarksBook, type BookmarksRow } from '../lib/apiPages';
import { lib, setPageTitle } from '../lib/config';
import { store } from '../lib/storage';
import type { Bookmark, Note, RememberItem } from '../lib/types';
import { usePageClass } from '../hooks/usePageClass';
import TopNav from '../components/common/TopNav';
import CoverImg from '../components/common/CoverImg';
import { confirmDialog } from '../lib/dialog';
import { appToast } from '../lib/toast';

type Kind = 'bookmarks' | 'notes' | 'remember';
const KINDS: Kind[] = ['bookmarks', 'notes', 'remember'];
const KIND_LABEL: Record<Kind, string> = { bookmarks: 'Bookmark', notes: 'Note', remember: 'Remember' };
const STATE_KEY = 'bookmarksPage';

type Item = Bookmark | Note | RememberItem;
interface Entry {
    book: BookmarksBook;
    kind: Kind;
    item: Item;
    rec: BookmarksRow;
}
interface PageState {
    kinds: Kind[];
    sort: 'book' | 'date';
}

function loadState(): PageState {
    const saved = store.getJSON<PageState | null>(STATE_KEY, null);
    if (saved && Array.isArray(saved.kinds) && saved.kinds.length) return saved;
    return { kinds: ['bookmarks'], sort: 'book' };
}

function fmtDate(iso?: string): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Every case-insensitive match of the filter wrapped in <mark>. */
function hl(text: string | undefined | null, q: string): ReactNode {
    const s = text == null ? '' : String(text);
    if (!q) return s;
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig');
    const out: ReactNode[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    let i = 0;
    while ((m = re.exec(s))) {
        if (m.index > last) out.push(s.slice(last, m.index));
        out.push(<mark key={i++}>{m[0]}</mark>);
        last = m.index + m[0].length;
        if (!m[0].length) re.lastIndex++;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
}

function readerHref(book: BookmarksBook, item: Item): string | null {
    if (!book.readable) return null;
    const base = `/reader/${book.slug || encodeURIComponent(book.id)}`;
    const ch = Number.isInteger(item.chapterIndex) ? item.chapterIndex : null;
    // Bookmarks store the DOM data-sentence value, not the player's array
    // index that ?s= means — so pass it as ?ds= for the reader to resolve.
    if (ch == null) return base;
    const si = (item as Bookmark).sentenceIndex;
    return Number.isInteger(si) ? `${base}?ch=${ch}&ds=${si}` : `${base}?ch=${ch}`;
}

const byDate = (a: Entry, b: Entry) => new Date(b.item.createdAt || 0).getTime() - new Date(a.item.createdAt || 0).getTime();

/** /bookmarks: everything marked, across every book. */
export default function BookmarksPage() {
    usePageClass('bookmarks');
    const navigate = useNavigate();
    const [data, setData] = useState<BookmarksRow[] | null>(null);
    const [loadError, setLoadError] = useState(false);
    const [state, setState] = useState<PageState>(loadState);
    const [filterText, setFilterText] = useState('');
    const [q, setQ] = useState('');
    const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => setPageTitle('All bookmarks'), []);

    useEffect(() => {
        BookmarksApi.all()
            .then(setData)
            .catch((err) => {
                if (err instanceof ApiError && err.status === 401) {
                    window.location.href = '/login?next=/bookmarks';
                    return;
                }
                setLoadError(true);
            });
    }, []);

    const persist = useCallback((s: PageState) => {
        setState(s);
        store.setJSON(STATE_KEY, s);
    }, []);

    // Totals on the chips count everything, not just what's filtered
    const totals = useMemo(() => {
        const tot: Record<Kind, number> = { bookmarks: 0, notes: 0, remember: 0 };
        for (const rec of data || []) for (const k of KINDS) tot[k] += (rec[k] || []).length;
        return tot;
    }, [data]);

    // Flatten to one list of entries for whatever kinds are switched on, then filter.
    const entries = useMemo(() => {
        const out: Entry[] = [];
        for (const rec of data || []) {
            for (const kind of state.kinds) {
                for (const item of (rec[kind] || []) as Item[]) {
                    const e: Entry = { book: rec.book, kind, item, rec };
                    if (!q) {
                        out.push(e);
                        continue;
                    }
                    const hay = [item.text, (item as Note).note, item.chapterTitle, rec.book.title, rec.book.author].join('\n').toLowerCase();
                    if (hay.includes(q)) out.push(e);
                }
            }
        }
        return out;
    }, [data, state.kinds, q]);

    // Remove one entry: the per-book record is saved whole (same call the
    // reader makes), so the other two lists ride along untouched.
    async function remove(e: Entry) {
        if (!await confirmDialog(`Remove this ${KIND_LABEL[e.kind].toLowerCase()}?`)) return;
        const rec = e.rec;
        const before = rec[e.kind] as Item[];
        const after = before.filter((x) => x !== e.item);
        const patch = (items: Item[]) => setData((d) => (d || []).map((r) => (r === rec ? { ...r, [e.kind]: items } : r)));
        patch(after);
        try {
            const next = { ...rec, [e.kind]: after } as BookmarksRow;
            await BookmarksApi.put(rec.book.id, {
                bookmarks: next.bookmarks || [],
                notes: next.notes || [],
                remember: next.remember || [],
            });
        } catch {
            patch(before);
            appToast('Could not remove it — the server did not accept the change.');
        }
    }

    function renderItem(e: Entry, showBook: boolean) {
        const { book, kind, item } = e;
        const href = readerHref(book, item);
        const note = kind === 'notes' ? (item as Note) : null;
        return (
            <div
                className={`item${showBook ? ' flat-book' : ''}${href ? '' : ' gone'}`}
                key={`${kind}:${item.id}`}
                title={href ? 'Open in the reader' : 'This book is no longer in the library'}
                onClick={() => {
                    if (href) navigate(href);
                }}
            >
                <div className="item-where">
                    {state.kinds.length > 1 && <span className={`kind ${kind === 'notes' ? 'note' : kind}`}>{KIND_LABEL[kind]}</span>}
                    {note?.minor && <span className="kind minor" title="A minor note — running commentary">Minor</span>}
                    {showBook && <span className="item-book">{hl(book.title, q)}</span>}
                    {item.chapterTitle && <span>{hl(item.chapterTitle, q)}</span>}
                </div>
                <div className="item-text">{hl(item.text || '', q)}</div>
                {note && note.note && <div className="item-note">{hl(note.note, q)}</div>}
                {note && note.image && <img className="item-image" src={lib(note.image)} alt={note.note || 'Picture'} loading="lazy" />}
                <div className="item-date">{fmtDate(item.createdAt)}</div>
                <div className="item-actions">
                    <button
                        className="del"
                        title="Remove"
                        onClick={(ev) => {
                            ev.stopPropagation();
                            remove(e);
                        }}
                    >
                        &times;
                    </button>
                </div>
            </div>
        );
    }

    function bookHead(book: BookmarksBook, counts: Record<Kind, number>) {
        const parts: string[] = [];
        if (counts.bookmarks) parts.push(`${counts.bookmarks} bookmark${counts.bookmarks === 1 ? '' : 's'}`);
        if (counts.notes) parts.push(`${counts.notes} note${counts.notes === 1 ? '' : 's'}`);
        if (counts.remember) parts.push(`${counts.remember} to remember`);
        const readerTo = `/reader/${book.slug || encodeURIComponent(book.id)}`;
        return (
            <div className="book-head">
                {book.coverUrl ? (
                    <CoverImg url={book.coverUrl} px={44} className="book-cover" />
                ) : (
                    <div className="book-cover blank">{book.type || ''}</div>
                )}
                <div>
                    <div className="book-title">{book.readable ? <Link to={readerTo}>{book.title}</Link> : book.title}</div>
                    {book.author && <div className="book-author">{book.author}</div>}
                    <div className="book-counts">
                        {parts.join(' · ')}
                        {!book.readable && <span className="book-gone"> · no longer in the library</span>}
                    </div>
                </div>
            </div>
        );
    }

    let list: ReactNode;
    if (loadError) list = <p className="empty">Could not load your bookmarks.</p>;
    else if (!data) list = <p className="empty">Loading…</p>;
    else if (!entries.length) {
        list = (
            <p className="empty">
                {q
                    ? 'Nothing matches that filter.'
                    : totals.bookmarks || totals.notes || totals.remember
                      ? 'Nothing of that kind yet — switch on Notes or To remember above.'
                      : 'No bookmarks yet. Open a book and Ctrl+click a sentence to add one.'}
            </p>
        );
    } else if (state.sort === 'date') {
        list = <div className="book">{[...entries].sort(byDate).map((e) => renderItem(e, true))}</div>;
    } else {
        // Grouped by book; books ordered by their most recent entry
        const groups = new Map<string, { book: BookmarksBook; items: Entry[] }>();
        for (const e of entries) {
            if (!groups.has(e.book.id)) groups.set(e.book.id, { book: e.book, items: [] });
            groups.get(e.book.id)!.items.push(e);
        }
        const ordered = [...groups.values()]
            .map((g) => ({ ...g, items: [...g.items].sort(byDate) }))
            .sort((a, b) => byDate(a.items[0], b.items[0]));
        list = ordered.map((g) => {
            const counts: Record<Kind, number> = { bookmarks: 0, notes: 0, remember: 0 };
            for (const e of g.items) counts[e.kind]++;
            return (
                <div className="book" key={g.book.id}>
                    {bookHead(g.book, counts)}
                    {g.items.map((e) => renderItem(e, false))}
                </div>
            );
        });
    }

    return (
        <>
            <TopNav />
            <div className="page">
                <h1>All bookmarks</h1>
                <p className="lede">
                    Everything you marked, across every book. Click one to open the book at that sentence. Bookmarks are made in the reader:
                    Ctrl+click a sentence, Shift+drag across several, or right-click / long-press.
                </p>

                <div className="toolbar">
                    <input
                        type="search"
                        className="filter"
                        id="filter"
                        placeholder="Filter by text, chapter or book…"
                        autoComplete="off"
                        value={filterText}
                        onChange={(e) => {
                            setFilterText(e.target.value);
                            if (debounce.current) clearTimeout(debounce.current);
                            const v = e.target.value;
                            debounce.current = setTimeout(() => setQ(v.trim().toLowerCase()), 120);
                        }}
                    />
                    <div className="chips" id="kinds">
                        {(
                            [
                                ['bookmarks', 'Bookmarks', 'nBookmarks'],
                                ['notes', 'Notes', 'nNotes'],
                                ['remember', 'To remember', 'nRemember'],
                            ] as [Kind, string, string][]
                        ).map(([k, label, nid]) => (
                            <button
                                key={k}
                                className={`chip${state.kinds.includes(k) ? ' on' : ''}`}
                                data-kind={k}
                                onClick={() => {
                                    if (state.kinds.includes(k)) {
                                        if (state.kinds.length === 1) return; // keep at least one on
                                        persist({ ...state, kinds: state.kinds.filter((x) => x !== k) });
                                    } else {
                                        persist({ ...state, kinds: KINDS.filter((x) => x === k || state.kinds.includes(x)) });
                                    }
                                }}
                            >
                                {label}
                                <span className="n" id={nid}>
                                    {totals[k] || ''}
                                </span>
                            </button>
                        ))}
                    </div>
                    <div className="chips sort" id="sort">
                        <button className={`chip${state.sort === 'book' ? ' on' : ''}`} data-sort="book" onClick={() => persist({ ...state, sort: 'book' })}>
                            By book
                        </button>
                        <button className={`chip${state.sort === 'date' ? ' on' : ''}`} data-sort="date" onClick={() => persist({ ...state, sort: 'date' })}>
                            Newest first
                        </button>
                    </div>
                </div>

                <div id="list">{list}</div>
            </div>
        </>
    );
}
