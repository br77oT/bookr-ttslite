import { useLayoutEffect, useRef } from 'react';
import { bottomShelfBooks } from '../../../lib/flyoutLists';
import { Icon } from '../../../lib/icons';
import { setBottomShelf } from '../../../lib/linkClicks';
import type { BookSummary } from '../../../lib/types';
import BookTile from './BookTile';

/**
 * A task bar for the books being read right now: one row of covers along the
 * bottom edge, rail to learning rail, so switching between a handful of books
 * is one click. Membership is per user (bottomShelfAt on the library record).
 * Ctrl+Shift+click on any book link pins it from anywhere (linkClicks.ts);
 * the tiles here are links, so that works inside the flyout too. The
 * `bottom-shelf-change` event keeps the shared list in step (useLibraryBooks).
 */
export default function BottomShelfFlyout({ books, loading, currentBookId, style }: { books: BookSummary[] | null; loading: boolean; currentBookId: string; style: React.CSSProperties }) {
    const listRef = useRef<HTMLDivElement>(null);
    const shelf = bottomShelfBooks(books || []);
    const current = (books || []).find((b) => b.id === currentBookId);
    const on = !!current?.bottomShelfAt;

    // The book being read sits in view when the row overflows
    useLayoutEffect(() => {
        listRef.current?.querySelector('.library-flyout-item.current')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    }, [shelf.length]);

    return (
        // One row tall, sitting on the transport bar: keep the rail-left and
        // bottom anchors, let the content set the height.
        <div id="bottomShelfFlyout" className="library-flyout bottom-shelf-flyout" aria-label="Bottom shelf" style={{ ...style, top: 'auto' }}>
            <div className="library-flyout-head board-flyout-head">
                <span className="board-flyout-title">Bottom shelf</span>
                <span className="browse-flyout-hint">The books you're reading now, one row — click a cover to switch. Ctrl+Shift+click a book anywhere to pin it here.</span>
                {current && (
                    <button
                        id="bottomShelfAddThisBtn"
                        className={`board-add-this${on ? ' on' : ''}`}
                        type="button"
                        title={on ? "Take the book you're reading off the bottom shelf" : "Pin the book you're reading to the bottom shelf"}
                        onClick={() => void setBottomShelf(current.id, !on, current.title)}
                    >
                        {on ? (
                            <>
                                <Icon name="check" size={14} /> On the shelf
                            </>
                        ) : (
                            '+ Pin this book'
                        )}
                    </button>
                )}
            </div>
            <div id="bottomShelfList" className="bottom-shelf-list" ref={listRef}>
                {loading && !books && <div className="library-flyout-empty">Loading…</div>}
                {books && shelf.length === 0 && (
                    <div className="library-flyout-empty shelf-section-empty">
                        Nothing here yet. Pin the book you're reading with the button above, or Ctrl+Shift+click any book in the library or the Files page.
                    </div>
                )}
                {shelf.map((b) => (
                    <BookTile
                        key={b.id}
                        b={b}
                        currentBookId={currentBookId}
                        coverExtra={
                            <button
                                type="button"
                                className="lf-board-btn bs-remove"
                                title="Remove from bottom shelf"
                                onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    void setBottomShelf(b.id, false, b.title);
                                }}
                            >
                                <Icon name="close" size={15} />
                            </button>
                        }
                    />
                ))}
            </div>
        </div>
    );
}
