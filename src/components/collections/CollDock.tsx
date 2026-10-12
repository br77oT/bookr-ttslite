// The collections dock in the right rail: a collapsible list of drop
// targets, a quick-create box (Enter) and a full create form behind ＋, a
// "Shared with me" list under my own. Clicking a row filters the grid to that
// collection (Ctrl+Alt+click: in a background tab); the folder button opens
// its details. Port of the dock half of public/js/collections.js.

import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useCollections } from '../../hooks/useCollections';
import {
    dueClass,
    dueLabel,
    effectiveDue,
    firstLine,
    itemCount,
    matchesQuery,
    openTasks,
    pageHref,
    plural,
    priorityTitle,
} from '../../lib/collections';
import { Icon } from '../../lib/icons';
import { isBackgroundClick, openBackgroundTab } from '../../lib/linkClicks';
import type { BookSummary } from '../../lib/types';
import { dropTargetProps, readerHref, Thumb } from './collShared';

export default function CollDock({ books }: { books: BookSummary[] }) {
    const coll = useCollections();
    const { all, shared, list, current, dockOpen, showHidden, createOpen, pending, actions } = coll;
    const [quickName, setQuickName] = useState('');
    const [query] = useState(''); // the dock has no #collFilter box on the library page
    const [sharedOpen, setSharedOpen] = useState<Set<number>>(() => new Set());

    // A link into a collection (?collection=) opens the dock to show it.
    useEffect(() => {
        if (coll.loaded && current) actions.setDockOpen(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [coll.loaded]);

    // The filter points at a collection that is gone: drop it from the URL.
    useEffect(() => {
        const raw = new URLSearchParams(location.search).get('collection');
        if (coll.loaded && raw && !current) coll.setCurrent(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [coll.loaded, current, all]);

    const known = new Set(books.map((b) => b.id));
    const byBook = new Map(books.map((b) => [b.id, b]));
    const visible = list.filter((c) => matchesQuery(c, query));
    const hiddenCount = all.filter((c) => c.hidden).length;

    async function submitQuick(e: FormEvent) {
        e.preventDefault();
        const name = quickName.trim();
        if (!name) return;
        const c = await actions.submitCreate({ name });
        if (c) setQuickName('');
    }

    function onListClick(e: React.MouseEvent) {
        const el = e.target as HTMLElement;
        if (el.closest('.coll-row-page')) return; // plain link to the page
        const edit = el.closest<HTMLElement>('[data-edit]');
        if (edit) {
            actions.openDetail(parseInt(edit.dataset.edit!, 10));
            return;
        }
        const row = el.closest<HTMLElement>('.coll-row');
        if (!row || !row.dataset.id) return;
        const id = parseInt(row.dataset.id, 10);
        // Ctrl+Alt+click: this page, filtered to the collection, in a background tab
        if (isBackgroundClick(e)) return openBackgroundTab(`${location.pathname}?collection=${id}`);
        coll.setCurrent(current === id ? null : id);
    }

    // Drop targets: a row adds to that collection; the "New collection" button
    // or form queues the books for a collection about to be made.
    const drop = dropTargetProps('.coll-row, #collNew, #collNewForm, #collQuickForm', (t, refs) => {
        if (t.classList.contains('coll-row')) void actions.addBooks(parseInt(t.dataset.id!, 10), refs.bookIds, refs.paths);
        else actions.openCreate(refs.bookIds);
    });

    return (
        <section className={`coll-dock${dockOpen ? '' : ' collapsed'}`} id="collDock" {...drop}>
            <div className="coll-dock-header" id="collDockHeader" title="Click to collapse or expand" onClick={() => actions.setDockOpen(!dockOpen)}>
                <span className="coll-dock-title">
                    <Icon name="folder" size={15} /> Collections
                </span>
                <span className="tag-cart-count" id="collCount">
                    {all.length}
                </span>
                <span className="tag-cart-chevron" id="collChevron">
                    {dockOpen ? '▾' : '▸'}
                </span>
            </div>
            <div className="coll-dock-body" id="collDockBody">
                <div className="coll-dock-actions">
                    {/* Always-visible one-line create box: type a name, press Enter. */}
                    <form className="coll-quick" id="collQuickForm" onSubmit={submitQuick}>
                        <input
                            type="text"
                            id="collQuickName"
                            placeholder="New collection…"
                            maxLength={120}
                            autoComplete="off"
                            aria-label="Name a new collection and press Enter"
                            value={quickName}
                            onChange={(e) => setQuickName(e.target.value)}
                        />
                    </form>
                    <button
                        type="button"
                        className="link-btn coll-new-plus"
                        id="collNew"
                        title="More options — description, priority, due date"
                        onClick={() => (createOpen ? actions.closeCreate() : actions.openCreate())}
                    >
                        ＋
                    </button>
                    {current && (
                        <button type="button" className="link-btn" id="collClearFilter" onClick={() => coll.setCurrent(null)}>
                            Show all books
                        </button>
                    )}
                </div>
                {createOpen && <CreateForm pending={pending} />}

                <div className="coll-list" id="collList" onClick={onListClick}>
                    {visible.length ? (
                        visible.map((c) => {
                            const count = itemCount(c, known);
                            const open = openTasks(c);
                            const due = effectiveDue(c);
                            const desc = firstLine(c.description);
                            const covers = c.bookIds
                                .map((id) => byBook.get(id))
                                .filter((b): b is BookSummary => !!b && !!b.coverUrl)
                                .slice(0, 7);
                            const cls = ['coll-row', c.id === current ? 'active' : '', c.hidden ? 'is-hidden' : ''].filter(Boolean).join(' ');
                            return (
                                <div key={c.id} className={cls} data-id={c.id} title={c.description || c.name}>
                                    <span className={`coll-prio p${c.priority}`} title={priorityTitle(c.priority)} />
                                    <span className="coll-row-main">
                                        <span className="coll-row-name">{c.name}</span>
                                        {desc && <span className="coll-row-desc">{desc}</span>}
                                        {covers.length > 0 && (
                                            <span className="coll-row-covers">
                                                {covers.map((b) => (
                                                    <Thumb key={b.id} url={b.coverUrl} px={18} title={b.title} />
                                                ))}
                                            </span>
                                        )}
                                        <span className="coll-row-meta">
                                            <span>{plural(count, 'item')}</span>
                                            {open.length > 0 && (
                                                <span className="coll-tasks-badge" title={plural(open.length, 'open task')}>
                                                    <Icon name="checkbox" size={11} /> {open.length}
                                                </span>
                                            )}
                                            {due && <span className={`coll-due ${dueClass(due)}`}>{dueLabel(due)}</span>}
                                            {c.hidden && <span className="coll-hidden-tag">hidden</span>}
                                            {c.visibility === 'public' && (
                                                <span className="coll-share-tag" title="On your public page">
                                                    <Icon name="globe" size={10} /> public
                                                </span>
                                            )}
                                            {c.visibility === 'connections' && (
                                                <span className="coll-share-tag" title="Shared with your connections">
                                                    <Icon name="users" size={10} /> connections
                                                </span>
                                            )}
                                        </span>
                                    </span>
                                    <Link className="coll-row-page" to={pageHref(c)} title="Open on its own page (a link you can share or bookmark)">
                                        <Icon name="externalLink" size={13} />
                                    </Link>
                                    <button type="button" className="coll-row-edit" data-edit={c.id} title="Open collection details">
                                        <Icon name="folder" size={14} />
                                    </button>
                                </div>
                            );
                        })
                    ) : query ? (
                        <div className="coll-empty">No collections match.</div>
                    ) : (
                        <div className="coll-empty">No collections yet. Make one, then drag books onto it.</div>
                    )}
                </div>

                {/* Collections shared with me by connections: read-only rows, each expanding to the books I may see */}
                {shared.length > 0 && (
                    <div className="coll-list coll-shared" id="collSharedList">
                        <div className="coll-shared-h">Shared with me</div>
                        {shared.map((c) => {
                            const open = sharedOpen.has(c.id);
                            const owner = c.owner?.username || 'a connection';
                            return (
                                <div key={c.id}>
                                    <div
                                        className={`coll-row coll-row-shared${open ? ' open' : ''}`}
                                        data-shared={c.id}
                                        title={c.description || c.name}
                                        onClick={() => {
                                            const next = new Set(sharedOpen);
                                            if (next.has(c.id)) next.delete(c.id);
                                            else next.add(c.id);
                                            setSharedOpen(next);
                                        }}
                                    >
                                        <span className={`coll-prio p${c.priority}`} />
                                        <span className="coll-row-main">
                                            <span className="coll-row-name">{c.name}</span>
                                            <span className="coll-row-meta">
                                                <span>
                                                    <Icon name="users" size={10} /> {owner}
                                                </span>
                                                <span>{plural(c.books.length, 'book')}</span>
                                            </span>
                                        </span>
                                        <span className="tag-cart-chevron">{open ? '▾' : '▸'}</span>
                                    </div>
                                    {open && (
                                        <ul className="coll-shared-books">
                                            {c.books.length ? (
                                                c.books.map((b) => (
                                                    <li key={b.id}>
                                                        <Link to={readerHref(b)} title={b.note || b.title}>
                                                            {b.coverUrl ? <Thumb url={b.coverUrl} px={24} /> : <span className="coll-shared-nocover" />}
                                                            <span>
                                                                <span className="coll-shared-title">{b.title}</span>
                                                                <span className="coll-shared-author">{b.author || ''}</span>
                                                            </span>
                                                        </Link>
                                                    </li>
                                                ))
                                            ) : (
                                                <li className="coll-empty">Nothing in it that is shared with you yet.</li>
                                            )}
                                            {!!c.hiddenCount && <li className="coll-empty">{c.hiddenCount} more not shared with you</li>}
                                        </ul>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}

                <div className="coll-dock-footer">
                    {hiddenCount > 0 && (
                        <button type="button" className="link-btn" id="collShowHidden" onClick={() => actions.setShowHidden(!showHidden)}>
                            {showHidden ? `Hide hidden (${hiddenCount})` : `Show hidden (${hiddenCount})`}
                        </button>
                    )}
                </div>
            </div>
        </section>
    );
}

/** The full create form: name, description, priority, due date, hidden. */
function CreateForm({ pending }: { pending: string[] }) {
    const { actions } = useCollections();
    const [name, setName] = useState('');
    const [desc, setDesc] = useState('');
    const [prio, setPrio] = useState('0');
    const [due, setDue] = useState('');
    const [hidden, setHidden] = useState(false);

    async function submit(e: FormEvent) {
        e.preventDefault();
        if (!name.trim()) {
            (e.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>('#collNewName')?.focus();
            return;
        }
        await actions.submitCreate({
            name: name.trim(),
            description: desc,
            priority: parseInt(prio, 10),
            dueDate: due || null,
            hidden,
        });
    }

    return (
        <form className="coll-new-form" id="collNewForm" onSubmit={submit}>
            {pending.length > 0 && (
                <div className="coll-new-pending" id="collNewPending">
                    {plural(pending.length, 'book')} will be added
                </div>
            )}
            <input
                type="text"
                id="collNewName"
                placeholder="Collection name"
                maxLength={120}
                autoComplete="off"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
            />
            <textarea id="collNewDesc" placeholder="Description (optional)" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} />
            <div className="coll-new-row">
                <select id="collNewPrio" title="Priority" value={prio} onChange={(e) => setPrio(e.target.value)}>
                    <option value="0">No priority</option>
                    <option value="1">Low</option>
                    <option value="2">Medium</option>
                    <option value="3">High</option>
                </select>
                <input type="date" id="collNewDue" title="Due date" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
            <label className="coll-check">
                <input type="checkbox" id="collNewHidden" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Hidden
            </label>
            <div className="coll-new-row">
                <button type="submit" className="bulk-btn add">
                    Create
                </button>
                <button type="button" className="link-btn" id="collNewCancel" onClick={() => actions.closeCreate()}>
                    Cancel
                </button>
            </div>
        </form>
    );
}
