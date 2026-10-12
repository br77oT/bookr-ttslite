// The collection detail drawer: name, description, priority, due date,
// hidden, who sees it, delete; tasks; the books in it (notes, resume, ×, a
// "+ book" picker); files (add by path, import). Drops onto the panel add to
// the collection. On the library page it is a modal at the right (Esc or a
// backdrop click closes it, body.coll-drawer-open while open); on a
// collection's own page it is rendered inline (`page`). Port of the drawer
// half of public/js/collections.js.

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { useCollections } from '../../hooks/useCollections';
import {
    bookPickerRows,
    drawerMembers,
    dueClass,
    dueLabel,
    openedLabel,
    pageHref,
    PRIORITY,
    VISIBILITY,
} from '../../lib/collections';
import { setPageTitle } from '../../lib/config';
import { Icon } from '../../lib/icons';
import { displayTitle } from '../../lib/titles';
import type { BookSummary, Collection, CollectionTask } from '../../lib/types';
import { dropTargetProps, NoteArea, readerHref, Thumb, useAnchoredPicker } from './collShared';

export default function CollDrawer({
    books,
    page = false,
    filterLabel = 'Open in library',
}: {
    books: BookSummary[];
    /** The drawer is the page (collection.html): no backdrop, no close, delete goes back to the library. */
    page?: boolean;
    /** Label of the "show only this collection's books" button; false hides it. */
    filterLabel?: string | false;
}) {
    const coll = useCollections();
    const { detailId, actions } = coll;
    const navigate = useNavigate();
    const c = coll.byId(detailId);
    const open = !!c;

    useEffect(() => {
        if (page) return;
        document.body.classList.toggle('coll-drawer-open', open);
        return () => document.body.classList.remove('coll-drawer-open');
    }, [open, page]);

    useEffect(() => {
        if (page || !open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') actions.closeDetail();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open, page, actions]);

    useEffect(() => {
        if (page && c) setPageTitle(c.name);
    }, [page, c]);

    if (!c) return null;

    const drop = dropTargetProps('.coll-drawer-panel', (_t, refs) => void actions.addBooks(c.id, refs.bookIds, refs.paths));

    function openFilter() {
        if (!c) return;
        // On the collection's own page the library is another page
        if (page) {
            navigate(`/library?collection=${c.id}`);
            return;
        }
        actions.setDockOpen(true);
        coll.setCurrent(c.id);
        actions.closeDetail();
    }

    return (
        <div
            className="coll-drawer"
            id="collDrawer"
            role={page ? 'region' : 'dialog'}
            aria-label="Collection details"
            onClick={(e) => {
                if (!page && e.target === e.currentTarget) actions.closeDetail();
            }}
            {...drop}
        >
            <div className="coll-drawer-panel">
                <Head c={c} page={page} filterLabel={filterLabel} onFilter={openFilter} />
                <Fields c={c} />
                <Tasks c={c} />
                <Books c={c} books={books} />
                <Files c={c} />
            </div>
        </div>
    );
}

function Head({ c, page, filterLabel, onFilter }: { c: Collection; page: boolean; filterLabel: string | false; onFilter: () => void }) {
    const { actions } = useCollections();
    const [name, setName] = useState(c.name);
    useEffect(() => setName(c.name), [c.name]);
    return (
        <div className="coll-drawer-head">
            <span className={`coll-prio p${c.priority}`} />
            <input
                className="coll-name-input"
                value={name}
                placeholder="Collection name"
                maxLength={120}
                autoFocus={!page}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => {
                    const v = name.trim();
                    if (v && v !== c.name) void actions.update(c.id, { name: v });
                    else setName(c.name);
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        e.currentTarget.blur();
                    }
                }}
            />
            {filterLabel !== false && (
                <button type="button" className="link-btn" id="collOpenFilter" title="Show only this collection's books in the library" onClick={onFilter}>
                    <Icon name="books" size={14} /> {filterLabel}
                </button>
            )}
            {!page && (
                <Link className="link-btn" id="collPageLink" to={pageHref(c)} title="Open on its own page (a link you can share or bookmark)">
                    <Icon name="externalLink" size={14} /> Page
                </Link>
            )}
            {!page && (
                <button type="button" className="coll-drawer-close" title="Close" onClick={() => actions.closeDetail()}>
                    <Icon name="close" size={16} />
                </button>
            )}
        </div>
    );
}

function Fields({ c }: { c: Collection }) {
    const { actions } = useCollections();
    const [desc, setDesc] = useState(c.description || '');
    useEffect(() => setDesc(c.description || ''), [c.description]);
    const save = (patch: Partial<Collection>) => void actions.update(c.id, patch);
    return (
        <>
            <textarea
                className="coll-desc-input"
                placeholder="What is this collection for? Notes, scope, where you left off…"
                rows={3}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                onBlur={() => {
                    if (desc !== (c.description || '')) save({ description: desc });
                }}
            />
            <div className="coll-fields">
                <label>
                    Priority
                    <select className="coll-prio-select" value={c.priority} onChange={(e) => save({ priority: parseInt(e.target.value, 10) })}>
                        {PRIORITY.map((p, i) => (
                            <option key={i} value={i}>
                                {p || 'None'}
                            </option>
                        ))}
                    </select>
                </label>
                <label>
                    Due
                    <input type="date" className="coll-due-input" value={c.dueDate || ''} onChange={(e) => save({ dueDate: e.target.value || null })} />
                    {c.dueDate && <span className={`coll-due ${dueClass(c.dueDate)}`}>{dueLabel(c.dueDate)}</span>}
                </label>
                <label className="coll-check">
                    <input type="checkbox" className="coll-hidden-input" checked={!!c.hidden} onChange={(e) => save({ hidden: e.target.checked })} /> Hidden
                </label>
                <label title="Who else sees this collection. Books show through only to people who may see the book itself.">
                    Share
                    <select
                        className="coll-vis-select"
                        value={c.visibility || 'private'}
                        onChange={(e) => save({ visibility: e.target.value as Collection['visibility'] })}
                    >
                        {VISIBILITY.map((v) => (
                            <option key={v.value} value={v.value}>
                                {v.label}
                            </option>
                        ))}
                    </select>
                </label>
                <button type="button" className="link-btn coll-delete" title="Delete this collection" onClick={() => void actions.destroy(c.id)}>
                    <Icon name="trash" size={14} /> Delete
                </button>
            </div>
        </>
    );
}

function Tasks({ c }: { c: Collection }) {
    const { actions } = useCollections();
    const [title, setTitle] = useState('');
    const [due, setDue] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const openTasks = c.tasks.filter((t) => !t.done);
    const doneTasks = c.tasks.filter((t) => t.done);

    async function submit(e: FormEvent) {
        e.preventDefault();
        const t = title.trim();
        if (!t) return inputRef.current?.focus();
        if (await actions.addTask(c.id, { title: t, dueDate: due || null })) {
            setTitle('');
            setDue('');
            inputRef.current?.focus();
        }
    }

    const row = (t: CollectionTask) => (
        <li key={t.id} className={`coll-task ${t.done ? 'done' : ''} ${dueClass(t.dueDate, t.done)}`} data-task={t.id}>
            <input
                type="checkbox"
                checked={!!t.done}
                data-toggle={t.id}
                title={t.done ? 'Reopen' : 'Mark done'}
                onChange={(e) => void actions.updateTask(c.id, t.id, { done: e.target.checked })}
            />
            <span className="coll-task-title">{t.title}</span>
            <input
                type="date"
                className="coll-task-date"
                value={t.dueDate || ''}
                data-date={t.id}
                title="Due date"
                onChange={(e) => void actions.updateTask(c.id, t.id, { dueDate: e.target.value || null })}
            />
            {t.dueDate && <span className={`coll-due ${dueClass(t.dueDate, t.done)}`}>{dueLabel(t.dueDate)}</span>}
            <button type="button" className="coll-x" data-deltask={t.id} title="Delete task" onClick={() => void actions.deleteTask(c.id, t.id)}>
                ×
            </button>
        </li>
    );

    return (
        <>
            <h3 className="coll-h">
                Tasks{' '}
                <span>
                    {openTasks.length} open{doneTasks.length ? `, ${doneTasks.length} done` : ''}
                </span>
            </h3>
            <form className="coll-task-form" onSubmit={submit}>
                <input
                    ref={inputRef}
                    type="text"
                    className="coll-task-input"
                    placeholder="Add a research item…"
                    maxLength={500}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                />
                <input type="date" className="coll-task-date-new" title="Due date" value={due} onChange={(e) => setDue(e.target.value)} />
                <button type="submit" className="bulk-btn add">
                    Add
                </button>
            </form>
            <ul className="coll-tasks">
                {openTasks.map(row)}
                {doneTasks.map(row)}
            </ul>
        </>
    );
}

function Books({ c, books }: { c: Collection; books: BookSummary[] }) {
    const { actions } = useCollections();
    const byBook = new Map(books.map((b) => [b.id, b]));
    const members = drawerMembers(c, byBook);
    const missing = c.bookIds.length - members.length;
    return (
        <>
            <h3 className="coll-h">
                Books{' '}
                <span>
                    {members.length}
                    {missing ? ` (+${missing} not in your library)` : ''}
                </span>
            </h3>
            <div className="coll-book-add">
                <BookPill c={c} books={books} />
            </div>
            <ul className="coll-items">
                {members.length ? (
                    members.map((b) => {
                        const pct = typeof b.progressPercent === 'number' ? Math.round(b.progressPercent) : null;
                        const href = readerHref(b);
                        return (
                            <li key={b.id} className="coll-item coll-vitem" data-book={b.id}>
                                <Link className="coll-item-cover" to={href}>
                                    <Thumb url={b.coverUrl} px={34} />
                                </Link>
                                <span className="coll-item-main">
                                    <Link className="coll-item-title" to={href}>
                                        {b.title}
                                    </Link>
                                    <span className="coll-item-meta">
                                        {b.author || ''}
                                        {pct !== null ? ` · ${pct}%` : ''}
                                        {b.lastOpened ? ` · opened ${openedLabel(b.lastOpened)}` : ''}
                                    </span>
                                    <NoteArea bookId={b.id} value={c.notes?.[b.id] || ''} onSave={(note) => actions.setNote(c.id, b.id, note)} />
                                </span>
                                <Link className="coll-resume icon" to={href} title={pct ? `Resume — ${pct}% read` : 'Open'} aria-label={pct ? 'Resume' : 'Open'}>
                                    <Icon name="play" size={15} />
                                </Link>
                                <button
                                    type="button"
                                    className="coll-x"
                                    data-delbook={b.id}
                                    title="Remove from collection"
                                    onClick={() => void actions.removeBooks(c.id, [b.id])}
                                >
                                    ×
                                </button>
                            </li>
                        );
                    })
                ) : (
                    <li className="coll-empty">
                        Type a title in “+ book” above, drag books from the library onto this collection, or use “Select books” → Add to collection.
                    </li>
                )}
            </ul>
        </>
    );
}

/**
 * The "+ book" pill: focus it and the library drops down (books not yet in
 * the collection); type to filter by title or author; Enter takes the top
 * match, a click takes that row. The list stays open and the pill keeps the
 * focus, so several books go in one after another.
 */
function BookPill({ c, books }: { c: Collection; books: BookSummary[] }) {
    const { actions } = useCollections();
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const [busy, setBusy] = useState(false);
    const pillRef = useRef<HTMLInputElement>(null);
    const pickerRef = useRef<HTMLDivElement>(null);
    const close = useCallback(() => {
        setOpen(false);
        setQ('');
    }, []);
    useAnchoredPicker(open, pillRef, pickerRef, close, [340, 300]);

    const rows = bookPickerRows(books, c, q);
    const shown = rows.slice(0, 40);

    async function add(b: BookSummary) {
        if (busy) return;
        setBusy(true);
        try {
            await actions.addBooks(c.id, [b.id], []);
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <input
                ref={pillRef}
                type="text"
                className={`coll-pill coll-book-pill${open ? ' open' : ''}`}
                placeholder="+ book"
                autoComplete="off"
                aria-label="Add a book from the library — type a title or author"
                title="Type a title or author — Enter adds the top match"
                data-coll={c.id}
                value={q}
                onFocus={() => setOpen(true)}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                        close();
                        e.currentTarget.blur();
                        return;
                    }
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        if (shown[0]) void add(shown[0]);
                    }
                }}
                onBlur={() =>
                    setTimeout(() => {
                        const a = document.activeElement;
                        if (open && a !== pillRef.current && !pickerRef.current?.contains(a)) close();
                    }, 150)
                }
            />
            {open &&
                createPortal(
                    <div ref={pickerRef} className="coll-pick coll-book-pick" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()}>
                        <div className="coll-pick-list">
                            {!rows.length ? (
                                <div className="coll-pick-empty">{q.trim() ? 'No library book matches.' : 'Every library book is already in this collection.'}</div>
                            ) : (
                                shown.map((b) => (
                                    <button
                                        key={b.id}
                                        type="button"
                                        className="coll-pick-row coll-book-row"
                                        title={`Add “${b.title}”`}
                                        disabled={busy}
                                        onClick={() => void add(b)}
                                    >
                                        <span className="coll-book-row-cover">
                                            <Thumb url={b.coverUrl} px={24} />
                                        </span>
                                        <span className="coll-pick-name">
                                            <span className="coll-book-row-title">{displayTitle(b.title)}</span>
                                            <span className="coll-book-row-author">{b.author || ''}</span>
                                        </span>
                                    </button>
                                ))
                            )}
                            {rows.length > 40 && <div className="coll-pick-empty">{rows.length - 40} more — keep typing to narrow it down.</div>}
                        </div>
                    </div>,
                    document.body,
                )}
        </>
    );
}

function Files({ c }: { c: Collection }) {
    const { actions } = useCollections();
    const [path, setPath] = useState('');
    const [importing, setImporting] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    async function submit(e: FormEvent) {
        e.preventDefault();
        const p = path.trim();
        if (!p) return inputRef.current?.focus();
        if (await actions.addBooks(c.id, [], [p])) setPath('');
    }

    async function importOne(p: string) {
        setImporting(p);
        try {
            await actions.importFile(p);
        } finally {
            setImporting(null);
        }
    }

    return (
        <>
            <h3 className="coll-h">
                Files <span>{c.files.length}</span>
            </h3>
            <form className="coll-file-form" onSubmit={submit}>
                <input
                    ref={inputRef}
                    type="text"
                    className="coll-file-input"
                    placeholder="Absolute path to a file under your home folder (not imported yet)…"
                    value={path}
                    onChange={(e) => setPath(e.target.value)}
                />
                <button type="submit" className="bulk-btn add">
                    Add file
                </button>
            </form>
            <ul className="coll-items">
                {c.files.map((f) => (
                    <li key={f.path} className={`coll-item file ${f.exists ? '' : 'missing'}`} data-path={f.path}>
                        <span className="coll-item-cover file">
                            <Icon name="folder" size={16} />
                        </span>
                        <span className="coll-item-main">
                            <span className="coll-item-title">{f.name}</span>
                            <span className="coll-item-meta" title={f.path}>
                                {f.exists ? f.path : `File not found — ${f.path}`}
                            </span>
                        </span>
                        {f.imported ? (
                            <Link className="coll-resume icon" to={`/reader/${f.imported.slug || encodeURIComponent(f.imported.id)}`} title="Open" aria-label="Open">
                                <Icon name="play" size={15} />
                            </Link>
                        ) : f.exists ? (
                            <button type="button" className="coll-resume as-btn" data-import={f.path} disabled={importing === f.path} onClick={() => void importOne(f.path)}>
                                {importing === f.path ? 'Importing…' : 'Import'}
                            </button>
                        ) : null}
                        <button
                            type="button"
                            className="coll-x"
                            data-delfile={f.path}
                            title="Remove from collection"
                            onClick={() => void actions.removeBooks(c.id, [], [f.path])}
                        >
                            ×
                        </button>
                    </li>
                ))}
            </ul>
        </>
    );
}
