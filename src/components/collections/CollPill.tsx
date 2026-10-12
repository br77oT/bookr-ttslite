// The "+ collection" pill: a chip per collection the item is in (× removes,
// the name opens the collection's details), then a text input that works
// like the "+ add tag" input — focus it and the collections drop down; type
// to filter; Enter adds to the collection named exactly, or makes a new one
// with that name and adds to it. Clicking a row toggles it. The list stays
// open across ticks, so several collections can be chosen in a row.
// Port of makePill / the picker in public/js/collections.js.

import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCollections } from '../../hooks/useCollections';
import { exactMatch, itemCount, membershipsOf, pickerRows, refKey, refLists, type ItemRef } from '../../lib/collections';
import { swallow, useAnchoredPicker } from './collShared';

export default function CollPill({ bookId, path, name, onOpen }: ItemRef & { onOpen?: (id: number) => void }) {
    const ref: ItemRef = { bookId, path, name };
    const { all, actions } = useCollections();
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const [busy, setBusy] = useState(false);
    const pillRef = useRef<HTMLInputElement>(null);
    const pickerRef = useRef<HTMLDivElement>(null);

    const close = useCallback(() => {
        setOpen(false);
        setQ('');
    }, []);
    useAnchoredPicker(open, pillRef, pickerRef, close, [240, 300]);

    const memberships = membershipsOf(all, ref);
    const { rows, inIds, create } = pickerRows(all, ref, q);
    const { ids, paths } = refLists(ref);

    async function toggle(id: number) {
        if (busy) return;
        setBusy(true);
        try {
            if (inIds.has(id)) await actions.removeBooks(id, ids, paths);
            else await actions.addBooks(id, ids, paths);
        } finally {
            setBusy(false);
        }
        // The rows refill from the store; the list stays open for more.
    }

    // Enter: the collection named exactly gets the item; any other text makes
    // a new collection with that name first. Empty text with one visible row
    // takes that row.
    async function submit() {
        if (busy) return;
        const text = q.trim();
        if (!text) {
            if (rows.length === 1) await toggle(rows[0].id);
            return;
        }
        setBusy(true);
        try {
            let c = exactMatch(all, text);
            if (!c) c = await actions.create({ name: text });
            if (c) await actions.addBooks(c.id, ids, paths);
        } finally {
            setBusy(false);
            setQ('');
            pillRef.current?.focus();
        }
    }

    return (
        <span className="coll-pill-wrap" data-ref={refKey(ref)}>
            {memberships.map((c) => (
                <span key={c.id} className="coll-chip" title={`In “${c.name}”` + (onOpen ? ' — click to open the collection' : '')}>
                    <span
                        className="coll-chip-name"
                        onClick={(e) => {
                            swallow(e);
                            onOpen?.(c.id);
                        }}
                    >
                        {c.name}
                    </span>
                    <button
                        type="button"
                        className="coll-chip-x"
                        title={`Remove from “${c.name}”`}
                        onClick={(e) => {
                            swallow(e);
                            void actions.removeBooks(c.id, ids, paths);
                        }}
                    >
                        ×
                    </button>
                </span>
            ))}
            <input
                ref={pillRef}
                type="text"
                className={`coll-pill${open ? ' open' : ''}`}
                placeholder="+ collection"
                maxLength={120}
                autoComplete="off"
                aria-label="Add to a collection — type a name; Enter adds to it or makes a new one"
                title="Type a collection name — Enter adds to it, or makes a new one"
                value={q}
                // Inside a library card the pill sits in the card's link: swallow
                // the click so the reader never opens, keep the focus the mousedown gave
                onClick={swallow}
                onMouseDown={(e) => e.stopPropagation()}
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
                        void submit();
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
                    // Clicks inside never reach a card's link or a page-level
                    // "click outside"; a mousedown never steals the focus from the pill
                    <div ref={pickerRef} className="coll-pick" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()}>
                        <div className="coll-pick-list">
                            {create && (
                                <button
                                    type="button"
                                    className="coll-pick-row coll-pick-create"
                                    title="Make this collection and add to it (Enter)"
                                    onClick={() => void submit()}
                                >
                                    <span className="coll-pick-tick">+</span>
                                    <span className="coll-pick-name">Create “{q.trim()}”</span>
                                </button>
                            )}
                            {!rows.length && !q.trim() ? (
                                <div className="coll-pick-empty">No collections yet — type a name and press Enter.</div>
                            ) : (
                                rows.map((c) => (
                                    <button
                                        key={c.id}
                                        type="button"
                                        className={`coll-pick-row${inIds.has(c.id) ? ' in' : ''}`}
                                        title={inIds.has(c.id) ? `Remove from “${c.name}”` : `Add to “${c.name}”`}
                                        disabled={busy}
                                        onClick={() => void toggle(c.id)}
                                    >
                                        <span className="coll-pick-tick">{inIds.has(c.id) ? '✓' : ''}</span>
                                        <span className="coll-pick-name">{c.name}</span>
                                        <span className="coll-pick-count">{itemCount(c)}</span>
                                    </button>
                                ))
                            )}
                        </div>
                    </div>,
                    document.body,
                )}
        </span>
    );
}
