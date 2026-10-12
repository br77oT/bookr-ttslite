import { useEffect, useMemo, useRef, useState } from 'react';
import { refreshToread, useToread } from '../../../hooks/useToread';
import { tocLink } from '../../../hooks/useToc';
import { copyText } from '../../../lib/clipboard';
import { toreadFilter } from '../../../lib/flyoutLists';
import { Icon } from '../../../lib/icons';
import { displayTitle } from '../../../lib/titles';
import type { Chapter, ToreadItem } from '../../../lib/types';
import CoverImg from '../../common/CoverImg';

function addedOn(iso: string): string {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return 'added ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

/**
 * The chapters marked from any book's TOC (right-click an entry ▸ "Add to
 * to-read chapters") as one list, this book's first. A click opens the
 * chapter — in this book directly through the TOC, in another book through
 * a ?toc= link the reader resolves on load. The list is the shared
 * useToread store, so the TOC stripes and the rail dot follow.
 */
export default function ToreadFlyout({
    bookId,
    chapters,
    style,
    linkFor,
    goHref,
    onLoadChapter,
    toast,
    onClose,
}: {
    bookId: string;
    chapters: Chapter[];
    style: React.CSSProperties;
    /** Absolute link to an entry of this book (useTocNavigation.linkFor). */
    linkFor: (href: string) => string;
    /** Go to an entry of this book; false when it is not in the TOC. */
    goHref: (href: string) => boolean;
    onLoadChapter: (chapterIndex: number) => void;
    toast: (msg: string) => void;
    onClose: () => void;
}) {
    const toread = useToread({ autoLoad: false });
    const [failed, setFailed] = useState(false);
    const [query, setQuery] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    // Fresh on every open; the shared copy shows meanwhile
    useEffect(() => {
        let alive = true;
        refreshToread()
            .then(() => {
                if (alive && matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
            })
            .catch((err) => {
                console.warn('Could not load the to-read chapters:', err);
                if (alive) setFailed(true);
            });
        return () => {
            alive = false;
        };
    }, []);

    const items = toread.items;
    const shown = useMemo(() => toreadFilter(items || [], query, bookId), [items, query, bookId]);

    const linkOf = (item: ToreadItem) =>
        item.bookId === bookId ? linkFor(item.href) : tocLink(location.origin, bookId, item.href, chapters, { bookRef: item.bookId, chapterIndex: item.chapterIndex });

    const open = (item: ToreadItem) => {
        if (goHref(item.href)) {
            onClose();
            return;
        }
        if (Number.isInteger(item.chapterIndex) && (item.chapterIndex as number) < chapters.length) {
            onLoadChapter(item.chapterIndex as number);
            onClose();
            return;
        }
        toast("That entry is no longer in this book's table of contents");
    };

    return (
        <div id="toreadFlyout" className="library-flyout toread-flyout" aria-label="To-read chapters" style={style}>
            <div className="library-flyout-head board-flyout-head">
                <span className="board-flyout-title">To-read chapters</span>
                <input
                    ref={inputRef}
                    type="search"
                    id="toreadFlyoutFilter"
                    className="search-input board-flyout-filter"
                    placeholder="Filter…"
                    aria-label="Filter the to-read chapters"
                    autoComplete="off"
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        if (listRef.current) listRef.current.scrollTop = 0;
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape' && query) {
                            e.stopPropagation();
                            setQuery('');
                        }
                    }}
                />
            </div>
            <p className="board-flyout-sub">Chapters you've marked to come back to. Right-click an entry in the table of contents to add one here or to copy a link to it.</p>
            <div id="toreadFlyoutList" className="library-flyout-list toread-flyout-list" ref={listRef}>
                {!items && !failed && <div className="library-flyout-empty">Loading…</div>}
                {!items && failed && <div className="library-flyout-empty">Could not load the list</div>}
                {items && !items.length && (
                    <div className="library-flyout-empty shelf-section-empty">Nothing marked yet. Right-click a chapter in the table of contents and choose “Add to to-read chapters”.</div>
                )}
                {items && items.length > 0 && !shown.length && <div className="library-flyout-empty shelf-section-empty">Nothing matches.</div>}
                {shown.map((item) => {
                    const same = item.bookId === bookId;
                    const link = linkOf(item);
                    const bookName = displayTitle(item.bookTitle || '') || item.bookId;
                    return (
                        <div key={item.id} className={`toread-row${same ? ' same-book' : ''}${item.missing ? ' missing' : ''}`} data-toread-id={item.id}>
                            <div className="toread-cover">{item.coverUrl ? <CoverImg url={item.coverUrl} px={40} /> : <Icon name="book" size={18} />}</div>
                            <a
                                className="toread-main"
                                href={link}
                                title={`${item.title} — ${bookName}${item.missing ? ' (book not found)' : ''}\nCtrl+click opens in a new tab`}
                                onClick={(e) => {
                                    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // new tab: the plain link
                                    if (!same) return; // another book: navigate
                                    e.preventDefault();
                                    open(item);
                                }}
                            >
                                <div className="toread-title">{item.title}</div>
                                <div className="toread-book">{same ? 'This book' : bookName + (item.bookAuthor ? ' · ' + item.bookAuthor : '')}</div>
                                <div className="toread-when">{addedOn(item.addedAt)}</div>
                            </a>
                            <div className="toread-acts">
                                <button
                                    type="button"
                                    className="toread-act"
                                    title="Copy a link to this chapter"
                                    aria-label="Copy link"
                                    onClick={() => void copyText(link).then(() => toast('Chapter link copied'))}
                                >
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
                                        <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
                                    </svg>
                                </button>
                                <button
                                    type="button"
                                    className="toread-act toread-remove"
                                    title="Remove from the to-read list"
                                    aria-label="Remove"
                                    onClick={() =>
                                        toread
                                            .remove(item)
                                            .then(() => toast(`“${item.title}” removed from to-read chapters`))
                                            .catch((err: Error) => toast('Could not remove: ' + err.message))
                                    }
                                >
                                    <Icon name="close" size={15} />
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
