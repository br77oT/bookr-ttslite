// The collections side panel: a second column beside the library grid,
// toggled by the Collections button. Two layouts — "All": every collection
// as a horizontal strip of covers with a comment button per book and an
// inline comment editor under the strip; "One": a single collection, its
// books stacked with notes. A picker chooses the collection, the text box
// filters collections by name, and the sort orders each collection's books.
// Strips are drop targets. Port of the panel half of public/js/collections.js.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCollections } from '../../hooks/useCollections';
import { collKey, dueClass, dueLabel, isPanelSort, matchesQuery, panelMembers, plural, type PanelSort } from '../../lib/collections';
import { Icon } from '../../lib/icons';
import { isBackgroundClick, openBackgroundTab } from '../../lib/linkClicks';
import { store } from '../../lib/storage';
import type { BookSummary, Collection } from '../../lib/types';
import { dropTargetProps, NoteArea, readerHref, Thumb } from './collShared';

type Mode = 'rows' | 'single';

export default function CollPanel({ books }: { books: BookSummary[] }) {
    const coll = useCollections();
    const { all, list, panelOpen, actions } = coll;
    const [mode, setModeState] = useState<Mode>(() => (store.get(collKey('panel-mode')) === 'single' ? 'single' : 'rows'));
    const [pick, setPickState] = useState<number | null>(() => parseInt(store.get(collKey('panel-pick')) || '', 10) || null);
    const [sort, setSortState] = useState<PanelSort>(() => {
        const v = store.get(collKey('panel-sort'));
        return isPanelSort(v) ? v : 'opened';
    });
    const [query, setQuery] = useState('');
    const [editing, setEditing] = useState<{ id: number; bookId: string } | null>(null);

    useEffect(() => {
        document.body.classList.toggle('coll-panel-open', panelOpen);
        return () => document.body.classList.remove('coll-panel-open');
    }, [panelOpen]);

    if (!panelOpen) return null;

    const setMode = (m: Mode) => {
        store.set(collKey('panel-mode'), m);
        setModeState(m);
    };
    const setPick = (id: number | null) => {
        const v = id && coll.byId(id) ? id : null;
        if (v) store.set(collKey('panel-pick'), String(v));
        else store.remove(collKey('panel-pick'));
        setPickState(v);
    };
    const setSort = (s: PanelSort) => {
        store.set(collKey('panel-sort'), s);
        setSortState(s);
    };

    const byBook = new Map(books.map((b) => [b.id, b]));
    // Picker: every visible collection, plus "All" in rows mode
    let effectivePick = pick && list.some((c) => c.id === pick) ? pick : null;
    if (mode === 'single' && !effectivePick && list.length) effectivePick = list[0].id;

    let shown = list;
    if (effectivePick) shown = shown.filter((c) => c.id === effectivePick);
    if (query.trim()) shown = shown.filter((c) => matchesQuery(c, query));

    function onNameClick(e: React.MouseEvent, id: number) {
        if (isBackgroundClick(e)) return openBackgroundTab(`${location.pathname}?collection=${id}`);
        if (mode === 'single') {
            setMode('rows');
            setPick(null);
        } else {
            setPick(id);
            setMode('single');
        }
    }

    const drop = dropTargetProps('.coll-strip', (t, refs) => void actions.addBooks(parseInt(t.dataset.id!, 10), refs.bookIds, refs.paths));

    const head = (c: Collection, members: BookSummary[]) => {
        const open = c.tasks.filter((t) => !t.done).length;
        return (
            <div className="coll-strip-head">
                <span className={`coll-prio p${c.priority}`} />
                <button type="button" className="coll-strip-name" data-pick={c.id} title="Show only this collection" onClick={(e) => onNameClick(e, c.id)}>
                    {c.name}
                </button>
                <span className="coll-row-meta">
                    <span>{plural(members.length, 'book')}</span>
                    {open > 0 && (
                        <span className="coll-tasks-badge">
                            <Icon name="checkbox" size={11} /> {open}
                        </span>
                    )}
                    {c.dueDate && <span className={`coll-due ${dueClass(c.dueDate)}`}>{dueLabel(c.dueDate)}</span>}
                    {c.hidden && <span className="coll-hidden-tag">hidden</span>}
                </span>
                <button type="button" className="coll-row-edit" data-edit={c.id} title="Open collection details" onClick={() => actions.openDetail(c.id)}>
                    <Icon name="folder" size={14} />
                </button>
            </div>
        );
    };

    let body: React.ReactNode;
    if (!all.length) {
        body = (
            <div className="coll-empty">
                No collections yet.
                <br />
                <button type="button" className="link-btn" data-new onClick={() => actions.openCreate()}>
                    ＋ New collection
                </button>
            </div>
        );
    } else if (!shown.length) {
        body = <div className="coll-empty">No collections match.</div>;
    } else if (mode === 'single') {
        const c = shown[0];
        const members = panelMembers(c, byBook, sort);
        body = (
            <section className="coll-strip single" data-id={c.id}>
                {head(c, members)}
                {c.description && <p className="coll-strip-desc">{c.description}</p>}
                <ul className="coll-items coll-vlist">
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
                                        </span>
                                        <NoteArea bookId={b.id} value={c.notes?.[b.id] || ''} onSave={(note) => actions.setNote(c.id, b.id, note)} />
                                    </span>
                                    <Link className="coll-resume icon" to={href} title="Open" aria-label="Open">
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
                        <li className="coll-empty">No books yet — drag books here from the library.</li>
                    )}
                </ul>
            </section>
        );
    } else {
        body = shown.map((c) => {
            const members = panelMembers(c, byBook, sort);
            const editBook = editing && editing.id === c.id ? byBook.get(editing.bookId) : undefined;
            return (
                <section key={c.id} className="coll-strip" data-id={c.id}>
                    {head(c, members)}
                    <div className="coll-hlist">
                        {members.length ? (
                            members.map((b) => {
                                const note = c.notes?.[b.id] || '';
                                const isEditing = !!editing && editing.id === c.id && editing.bookId === b.id;
                                return (
                                    <div key={b.id} className={`coll-hbook ${note ? 'has-note' : ''} ${isEditing ? 'editing' : ''}`} data-book={b.id}>
                                        <Link className="coll-hcover" to={readerHref(b)} title={b.title + (note ? '\n— ' + note : '')}>
                                            {b.coverUrl ? <Thumb url={b.coverUrl} px={72} /> : <span className="coll-hcover-txt">{b.title}</span>}
                                        </Link>
                                        <span className="coll-htitle" title={b.title}>
                                            {b.title}
                                        </span>
                                        {note && (
                                            <span className="coll-hnote-text" title={note}>
                                                {note}
                                            </span>
                                        )}
                                        <button
                                            type="button"
                                            className={`coll-hnote ${note ? '' : 'empty'}`}
                                            data-editnote={b.id}
                                            title={note ? 'Edit comment' : 'Add a comment'}
                                            onClick={(e) => {
                                                e.preventDefault();
                                                setEditing(isEditing ? null : { id: c.id, bookId: b.id });
                                            }}
                                        >
                                            <Icon name={note ? 'note' : 'pencil'} size={11} />
                                        </button>
                                    </div>
                                );
                            })
                        ) : (
                            <span className="coll-empty">Empty — drag books here.</span>
                        )}
                    </div>
                    {editBook && (
                        <div className="coll-hedit">
                            <span className="coll-hedit-for">{editBook.title}</span>
                            <NoteArea
                                key={editBook.id}
                                bookId={editBook.id}
                                autoFocus
                                placeholder="Add a comment…"
                                value={c.notes?.[editBook.id] || ''}
                                onSave={(note) => actions.setNote(c.id, editBook.id, note)}
                                onDone={() => setEditing(null)}
                            />
                        </div>
                    )}
                </section>
            );
        });
    }

    return (
        <aside className="coll-panel" id="collPanel" aria-label="Collections">
            <div className="coll-panel-bar">
                <div className="coll-panel-modes" role="group" aria-label="Layout">
                    <button type="button" className={`coll-mode-btn${mode === 'rows' ? ' active' : ''}`} data-mode="rows" title="Every collection as a row of books" onClick={() => setMode('rows')}>
                        <Icon name="menu" size={14} /> All
                    </button>
                    <button
                        type="button"
                        className={`coll-mode-btn${mode === 'single' ? ' active' : ''}`}
                        data-mode="single"
                        title="One collection, its books listed down the column"
                        onClick={() => setMode('single')}
                    >
                        <svg className="ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect x="5" y="3.5" width="14" height="17" rx="2" />
                            <path d="M9 9h6" />
                            <path d="M9 13h6" />
                        </svg>{' '}
                        One
                    </button>
                </div>
                <select id="collPanelPick" className="coll-select" aria-label="Collection" value={effectivePick ? String(effectivePick) : ''} onChange={(e) => setPick(parseInt(e.target.value, 10) || null)}>
                    {mode === 'rows' && <option value="">All collections</option>}
                    {list.map((c) => (
                        <option key={c.id} value={c.id}>
                            {c.name}
                            {c.hidden ? ' (hidden)' : ''}
                        </option>
                    ))}
                </select>
                <input
                    type="search"
                    id="collPanelFilter"
                    className="coll-panel-filter"
                    placeholder="Filter collections…"
                    autoComplete="off"
                    aria-label="Filter collections by name"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                />
                <select id="collPanelSort" className="coll-select" aria-label="Sort books" title="Sort the books in each collection" value={sort} onChange={(e) => setSort(e.target.value as PanelSort)}>
                    <option value="opened">Last opened</option>
                    <option value="added">Recently added</option>
                    <option value="title">Title A–Z</option>
                    <option value="author">Author A–Z</option>
                    <option value="progress">Progress</option>
                    <option value="noted">Commented first</option>
                </select>
                <button type="button" className="coll-panel-close" id="collPanelClose" title="Hide collections" onClick={() => actions.setPanelOpen(false)}>
                    <Icon name="close" size={15} />
                </button>
            </div>
            <div className="coll-panel-body" id="collPanelBody" {...drop}>
                {body}
            </div>
        </aside>
    );
}
