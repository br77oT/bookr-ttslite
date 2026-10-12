import { useEffect, useRef, useState } from 'react';
import { useCollectionChoice } from '../../../hooks/useCollectionChoice';
import { collectionBookHref, collectionBooks, visibleCollections } from '../../../lib/flyoutLists';
import type { BookSummary, Collection } from '../../../lib/types';
import BookTile, { FlyoutAllLink } from './BookTile';

/** One collection as a row: a dot when this book is in it, the name, how many of its books are in the library. */
export function CollectionRow({ c, active, currentBookId, known, onSelect }: { c: Collection; active: boolean; currentBookId: string; known: Set<string>; onSelect: (id: number) => void }) {
    const ids = c.bookIds || [];
    return (
        <button type="button" className={`cf-row${active ? ' active' : ''}`} role="option" aria-selected={active} data-id={c.id} title={c.description || c.name} onClick={() => onSelect(c.id)}>
            {ids.includes(currentBookId) && <span className="cf-row-has" title="This book is in it" />}
            <span className="cf-row-name">{c.name}</span>
            <span className="cf-row-count">{ids.filter((id) => known.has(id)).length}</span>
        </button>
    );
}

/**
 * Your collections on the left, the chosen one's books on the right, so you
 * can skip between the books of a collection without leaving the reader. The
 * choice lives in the address (?collection=<id>) — useCollectionChoice.
 */
export default function CollectionsFlyout({ books, currentBookId, style }: { books: BookSummary[] | null; currentBookId: string; style: React.CSSProperties }) {
    const [query, setQuery] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const { collectionId, collections, loadFailed, chosen, select } = useCollectionChoice({ load: true });
    const known = new Set((books || []).map((b) => b.id));
    const rows = collections ? visibleCollections(collections, collectionId, query) : [];
    const chosenBooks = collectionBooks(chosen, books || []);

    useEffect(() => {
        if (matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
    }, []);
    // The chosen collection in view once the list has arrived
    const scrolled = useRef(false);
    useEffect(() => {
        if (scrolled.current || !collections) return;
        scrolled.current = true;
        listRef.current?.querySelector('.cf-row.active')?.scrollIntoView({ block: 'nearest' });
    }, [collections]);

    return (
        <div id="collectionsFlyout" className="library-flyout collections-flyout" aria-label="Collections" style={style}>
            <div className="library-flyout-head board-flyout-head">
                <span className="board-flyout-title">Collections</span>
                <input
                    ref={inputRef}
                    type="search"
                    id="collectionsFlyoutFilter"
                    className="search-input board-flyout-filter"
                    placeholder="Filter collections…"
                    aria-label="Filter collections"
                    autoComplete="off"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape' && query) {
                            e.stopPropagation();
                            setQuery('');
                        } else if (e.key === 'Enter' && rows[0]) {
                            // Enter picks the first listed collection
                            select(rows[0].id);
                        }
                    }}
                />
                <FlyoutAllLink id="collectionsFlyoutAll" to={chosen ? `/collection/${chosen.id}` : '/library'} title={chosen ? `Open “${chosen.name}” on its own page` : 'Open the library'} />
            </div>
            <div className="collections-flyout-body">
                <div id="collectionsFlyoutList" className="cf-list" role="listbox" aria-label="Your collections" ref={listRef}>
                    {!collections && !loadFailed && <div className="cf-empty">Loading…</div>}
                    {!collections && loadFailed && <div className="cf-empty">Could not load your collections</div>}
                    {collections && !rows.length && (
                        <div className="cf-empty">
                            {query ? (
                                'No collections match.'
                            ) : (
                                <>
                                    No collections yet — make one on the <a href="/library">library page</a>.
                                </>
                            )}
                        </div>
                    )}
                    {rows.map((c) => (
                        <CollectionRow key={c.id} c={c} active={c.id === collectionId} currentBookId={currentBookId} known={known} onSelect={select} />
                    ))}
                </div>
                <div id="collectionsFlyoutBooks" className="library-flyout-list cf-books">
                    {!chosen && <div className="cf-empty">Pick a collection on the left to see its books here.</div>}
                    {chosen && !chosenBooks.length && (
                        <div className="cf-empty">
                            Nothing in “{chosen.name}” yet — add books on its <a href={`/collection/${chosen.id}`}>page</a> or in the library.
                        </div>
                    )}
                    {chosenBooks.map((b) => (
                        <BookTile key={b.id} b={b} currentBookId={currentBookId} href={collectionBookHref(b, collectionId)} />
                    ))}
                </div>
            </div>
        </div>
    );
}
