import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { API, formatDate, formatWordCount } from '../../lib/api';
import { BOOK_SHARE_EVENT, announceShareChange, useBookRef, type BookShareChange } from '../../lib/bookRegistry';
import { Icon, getTypeIcon } from '../../lib/icons';
import { setBottomShelf, type BottomShelfChange } from '../../lib/linkClicks';
import { getBookProgress } from '../../lib/storage';
import { displayTitle, shortTitle } from '../../lib/titles';
import type { AudioSummary, BookSummary, ShareLevel } from '../../lib/types';
import CoverImg from './CoverImg';
import TagEditor from './TagEditor';
import { confirmDialog } from '../../lib/dialog';
import { appToast } from '../../lib/toast';

function AudioBadge({ audio }: { audio?: AudioSummary }) {
    if (!audio || audio.status === 'none') return null;
    if (audio.status === 'full') {
        return (
            <span className="audio-badge full" title={`Full offline audio generated${audio.multivoice ? ' · multi-voice' : ''}`}>
                <Icon name="volume" size={13} /> Full audio{audio.multivoice ? <Icon name="users" size={13} /> : null}
            </span>
        );
    }
    const denom = audio.needed || audio.total;
    return (
        <span className="audio-badge partial" title={`Partial offline audio: ${audio.withAudio} of ${denom} chapters`}>
            <Icon name="volume" size={13} /> Audio {audio.withAudio}/{denom}
        </span>
    );
}

/** My rating, as five small stars with the first N filled. Nothing when unrated. */
function RatingStars({ rating }: { rating?: number }) {
    const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    if (!n) return null;
    return (
        <div className="book-rating" title={`My rating: ${n} of 5`} aria-label={`Rated ${n} of 5`}>
            {[1, 2, 3, 4, 5].map((i) => (
                <span key={i} className={`book-star${i <= n ? ' on' : ''}`}>
                    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="m12 3.5 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 10l6.1-.9z" />
                    </svg>
                </span>
            ))}
        </div>
    );
}

// ---------- sharing ----------

const SHARE_LEVELS: { level: ShareLevel; label: string; hint: string }[] = [
    { level: null, label: 'Only me', hint: 'The usual rule: private books stay yours, library books stay in the library' },
    { level: 'connections', label: 'My connections', hint: 'People you have connected with see it in their library, with your tags' },
    { level: 'public', label: 'Public page', hint: 'Anyone with the link, and listed on your public page once it is switched on' },
];

function shareTitle(level: ShareLevel | undefined) {
    if (level === 'public') return 'Shared on your public page — change';
    if (level === 'connections') return 'Shared with your connections — change';
    return 'Share with connections or on your public page';
}

/** "from <name>" / "shared" line under the title. */
function ShareBadge({ book, share }: { book: BookSummary; share: ShareLevel | undefined }) {
    if (book.sharedBy) {
        const tags = book.sharedTags && book.sharedTags.length ? ' — their tags: ' + book.sharedTags.join(', ') : '';
        return (
            <div className="book-share-badge in" title={`Shared with you by ${book.sharedBy.username}${tags}`}>
                <Icon name="users" size={11} /> from {book.sharedBy.username}
            </div>
        );
    }
    if (share === 'public') {
        return (
            <div className="book-share-badge out" title="On your public page">
                <Icon name="globe" size={11} /> public
            </div>
        );
    }
    if (share === 'connections') {
        return (
            <div className="book-share-badge out" title="Shared with your connections">
                <Icon name="users" size={11} /> connections
            </div>
        );
    }
    return null;
}

/**
 * Small popover with the three share levels. Appended to <body> like the tag
 * editor, because .book-card clips overflow. Port of openSharePicker (api.js).
 */
function SharePicker({
    book,
    share,
    anchor,
    onChange,
    onClose,
}: {
    book: BookSummary;
    share: ShareLevel | undefined;
    anchor: HTMLElement | null;
    onChange: (level: ShareLevel) => void;
    onClose: () => void;
}) {
    const pop = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const outside = (e: MouseEvent) => {
            if (pop.current && !pop.current.contains(e.target as Node) && e.target !== anchor) onClose();
        };
        const t = setTimeout(() => document.addEventListener('mousedown', outside), 0);
        return () => {
            clearTimeout(t);
            document.removeEventListener('mousedown', outside);
        };
    }, [anchor, onClose]);

    const r = anchor?.getBoundingClientRect() ?? { left: 12, bottom: 12 };
    const width = Math.min(300, window.innerWidth - 24);
    const style: React.CSSProperties = {
        width: width + 'px',
        left: Math.max(12, Math.min(r.left, window.innerWidth - width - 12)) + window.scrollX + 'px',
        top: r.bottom + 6 + window.scrollY + 'px',
    };
    const current = share || null;
    return createPortal(
        <div ref={pop} className="share-picker" style={style}>
            <div className="share-picker-title">{displayTitle(book.title)}</div>
            {SHARE_LEVELS.map((o) => (
                <label key={o.level || ''} className={`share-picker-opt${current === o.level ? ' current' : ''}`}>
                    <input type="radio" name="share-level" value={o.level || ''} checked={current === o.level} onChange={() => onChange(o.level)} />
                    <span>
                        <b>{o.label}</b>
                        <small>{o.hint}</small>
                    </span>
                </label>
            ))}
            <Link className="share-picker-link" to="/sharing">
                Manage connections and your public page →
            </Link>
        </div>,
        document.body,
    );
}

export interface BookCardProps {
    book: BookSummary;
    onDelete?: (id: string) => void;
    onTagsChange?: (book: BookSummary) => void;
    onPinChange?: (book: BookSummary) => void;
    onBoardChange?: (book: BookSummary) => void;
    /** Existing library tags, offered as one-click suggestions in the editor. */
    tagSuggestions?: string[];
    /** Present only where a tag cart runs (the library page). */
    cart?: { has: (id: string) => boolean; toggle: (id: string) => void };
    selectMode?: boolean;
    selected?: boolean;
    onToggleSelect?: (id: string) => void;
    /** Extra chips rendered into the actions row (PDF variant links). */
    extraActions?: React.ReactNode;
    /** Rendered at the end of .book-info, inside the card link (the collection pill row). */
    infoExtra?: React.ReactNode;
    draggable?: boolean;
    onDragStart?: (e: React.DragEvent, id: string) => void;
    onDragEnd?: (e: React.DragEvent) => void;
    onTagClick?: (tag: string) => void;
    /** Show the publication year and how long ago the book was last opened (the home page's Recent Books). */
    showRecency?: boolean;
}

/** "today" / "1 day ago" / "12 days ago" from an ISO date. */
function daysAgo(iso?: string | null): string {
    if (!iso) return '';
    const t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const n = Math.round((start(new Date()) - start(new Date(t))) / 86400000);
    if (n <= 0) return 'today';
    return n === 1 ? '1 day ago' : `${n} days ago`;
}

/** The four-digit year out of "2016-02-19", "2016" or similar. */
function publishYear(date?: string | null): string {
    return date?.match(/\d{4}/)?.[0] ?? '';
}

export default function BookCard({
    book,
    onDelete,
    onTagsChange,
    onPinChange,
    onBoardChange,
    tagSuggestions = [],
    cart,
    selectMode = false,
    selected = false,
    onToggleSelect,
    extraActions,
    infoExtra,
    draggable = false,
    onDragStart,
    onDragEnd,
    onTagClick,
    showRecency = false,
}: BookCardProps) {
    const [pinnedAt, setPinnedAt] = useState(book.pinnedAt ?? null);
    const [boardAt, setBoardAt] = useState(book.boardAt ?? null);
    const [bottomAt, setBottomAt] = useState(book.bottomShelfAt ?? null);
    const [share, setShare] = useState<ShareLevel | undefined>(book.share);
    const [tags, setTags] = useState<string[]>(book.tags ?? []);
    const [editorOpen, setEditorOpen] = useState(false);
    const [shareOpen, setShareOpen] = useState(false);
    const tagBtnRef = useRef<HTMLButtonElement>(null);
    const shareBtnRef = useRef<HTMLButtonElement>(null);
    // The hover preview and the right-click share menu read the book off the
    // element (the `card._book` convention).
    const cardRef = useBookRef<HTMLDivElement>(book);

    // A refreshed list hands the card a new book record: follow its flags
    // rather than keeping what the first render saw.
    useEffect(() => {
        setPinnedAt(book.pinnedAt ?? null);
        setBoardAt(book.boardAt ?? null);
        setBottomAt(book.bottomShelfAt ?? null);
        setShare(book.share);
        setTags(book.tags ?? []);
    }, [book]);

    // The share menu (right-click) changes the level from outside the card.
    useEffect(() => {
        const onShare = (e: Event) => {
            const d = (e as CustomEvent<BookShareChange>).detail;
            if (d?.bookId === book.id) {
                book.share = d.share;
                setShare(d.share);
            }
        };
        document.addEventListener(BOOK_SHARE_EVENT, onShare);
        return () => document.removeEventListener(BOOK_SHARE_EVENT, onShare);
    }, [book]);

    // A Ctrl+Shift+click anywhere (or this card's own button) pins to the
    // bottom shelf and announces it; follow that so the card stays honest.
    useEffect(() => {
        const onChange = (e: Event) => {
            const d = (e as CustomEvent<BottomShelfChange>).detail;
            if (d?.bookId === book.id) {
                book.bottomShelfAt = d.bottomShelfAt;
                setBottomAt(d.bottomShelfAt);
            }
        };
        document.addEventListener('bottom-shelf-change', onChange);
        return () => document.removeEventListener('bottom-shelf-change', onChange);
    }, [book]);

    // The card falls back to this browser's saved position when the account
    // has no server-side progress for the book.
    const progress = book.progressPercent ?? getBookProgress(book.id);
    const wordCount = book.totalWords ? formatWordCount(book.totalWords) + ' words' : '';
    const href = `/reader/${book.slug || encodeURIComponent(book.id)}`;

    const stop = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
    };

    async function handleDelete(e: React.MouseEvent) {
        stop(e);
        if (!await confirmDialog(`Move "${book.title}" to trash?`)) return;
        try {
            await API.deleteBook(book.id);
            onDelete?.(book.id);
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    }

    async function handlePin(e: React.MouseEvent) {
        stop(e);
        try {
            const result = await API.setBookPin(book.id, !pinnedAt);
            book.pinnedAt = result.pinnedAt;
            setPinnedAt(result.pinnedAt);
            onPinChange?.(book);
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    }

    async function handleBoard(e: React.MouseEvent) {
        stop(e);
        try {
            const result = await API.setBookBoard(book.id, !boardAt);
            book.boardAt = result.boardAt;
            setBoardAt(result.boardAt);
            onBoardChange?.(book);
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    }

    async function changeShare(level: ShareLevel) {
        try {
            const result = await API.setBookShare(book.id, level);
            book.share = result.share;
            setShare(result.share);
            announceShareChange(book.id, result.share);
            setShareOpen(false);
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    }

    const canEdit = book.canEdit !== false;
    const cls = [
        'book-card',
        pinnedAt ? 'pinned' : '',
        boardAt ? 'on-board' : '',
        bottomAt ? 'on-bottom' : '',
        book.sharedBy ? 'shared-in' : '',
        share ? 'shared-out' : '',
        cart?.has(book.id) ? 'in-cart' : '',
        selectMode && selected ? 'selected' : '',
    ]
        .filter(Boolean)
        .join(' ');

    return (
        <div
            ref={cardRef}
            className={cls}
            data-book-id={book.id}
            draggable={draggable}
            onDragStart={(e) => onDragStart?.(e, book.id)}
            onDragEnd={onDragEnd}
            onClick={
                selectMode
                    ? (e) => {
                          if ((e.target as HTMLElement).closest('.book-actions')) return;
                          e.preventDefault();
                          onToggleSelect?.(book.id);
                      }
                    : undefined
            }
        >
            <Link to={href} className="book-card-link" draggable={false} onClick={selectMode ? stop : undefined}>
                <div className={`book-cover ${book.type}${book.coverUrl ? ' has-cover' : ''}`}>
                    {book.coverUrl ? (
                        // Grid tiles are minmax(185px, 1fr): ~50vw on a phone, up to ~260px wide.
                        <CoverImg book={book} sizes="(max-width: 768px) 50vw, 260px" draggable={false} />
                    ) : (
                        getTypeIcon(book.type)
                    )}
                </div>
                <div className="book-info">
                    <div className="book-name" title={displayTitle(book.title)}>
                        {shortTitle(book.title)}
                    </div>
                    {book.author ? <div className="book-author">{book.author}</div> : null}
                    {book.tagline ? (
                        <div className="book-tagline" title={book.tagline}>
                            {book.tagline}
                        </div>
                    ) : null}
                    <RatingStars rating={book.rating} />
                    <div className="book-meta">
                        {wordCount}
                        {wordCount && book.dateAdded ? ' · ' : ''}
                        {formatDate(book.dateAdded)}
                    </div>
                    {showRecency && (publishYear(book.publishDate) || book.lastOpened) ? (
                        <div className="book-meta book-recency">
                            {publishYear(book.publishDate) ? <span title={`Published ${book.publishDate}`}>Pub. {publishYear(book.publishDate)}</span> : null}
                            {publishYear(book.publishDate) && book.lastOpened ? ' · ' : ''}
                            {book.lastOpened ? <span title={`Last opened ${new Date(book.lastOpened).toLocaleString()}`}>Opened {daysAgo(book.lastOpened)}</span> : null}
                        </div>
                    ) : null}
                    <AudioBadge audio={book.audio} />
                    <ShareBadge book={book} share={share} />
                    {tags.length > 0 && (
                        <div className="book-tags">
                            {tags.map((t) => (
                                <span
                                    key={t}
                                    className="book-tag"
                                    data-tag={t}
                                    onClick={
                                        onTagClick
                                            ? (e) => {
                                                  stop(e);
                                                  onTagClick(t);
                                              }
                                            : undefined
                                    }
                                >
                                    {t}
                                </span>
                            ))}
                        </div>
                    )}
                    {infoExtra}
                </div>
                {progress > 0 && (
                    <div className="book-progress">
                        <div className="book-progress-bar" style={{ width: `${progress}%` }} />
                        <span className="book-progress-text">{progress}%</span>
                    </div>
                )}
            </Link>

            <div className="book-actions">
                <button
                    ref={tagBtnRef}
                    className="book-tags-edit"
                    title="Edit tags"
                    onClick={(e) => {
                        stop(e);
                        setEditorOpen((v) => !v);
                    }}
                >
                    <Icon name="tag" size={15} />
                </button>
                {cart && (
                    <button
                        className="book-cart"
                        title="Add to tag cart"
                        onClick={(e) => {
                            stop(e);
                            cart.toggle(book.id);
                        }}
                    >
                        <Icon name="cart" size={15} />
                    </button>
                )}
                <button
                    className="book-pin"
                    title={pinnedAt ? 'Unpin from top of library' : 'Pin to top of library'}
                    onClick={handlePin}
                >
                    <Icon name="pin" size={15} />
                </button>
                <button
                    className="book-board"
                    title={boardAt ? 'Remove from shelf' : "Pin to shelf — books you're getting through"}
                    onClick={handleBoard}
                >
                    <Icon name="bookOpen" size={15} />
                </button>
                <button
                    className="book-bottom"
                    title={
                        bottomAt
                            ? 'Remove from bottom shelf'
                            : "Pin to bottom shelf — the row of books you're reading now (Ctrl+Shift+click a book does the same)"
                    }
                    onClick={(e) => {
                        stop(e);
                        void setBottomShelf(book.id, !bottomAt, book.title);
                    }}
                >
                    <Icon name="books" size={15} />
                </button>
                {canEdit && (
                    <button
                        ref={shareBtnRef}
                        className="book-share"
                        title={shareTitle(share)}
                        onClick={(e) => {
                            stop(e);
                            setEditorOpen(false);
                            setShareOpen((v) => !v);
                        }}
                    >
                        <Icon name="users" size={15} />
                    </button>
                )}
                {canEdit && (
                    <button className="book-delete" title="Delete" onClick={handleDelete}>
                        <Icon name="close" size={14} />
                    </button>
                )}
                {extraActions}
                <span className="book-type">{book.type}</span>
            </div>

            {selectMode && (
                <input
                    type="checkbox"
                    className="book-select"
                    checked={selected}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => onToggleSelect?.(book.id)}
                />
            )}

            {shareOpen && (
                <SharePicker book={book} share={share} anchor={shareBtnRef.current} onChange={(level) => void changeShare(level)} onClose={() => setShareOpen(false)} />
            )}

            {editorOpen && (
                <TagEditor
                    book={book}
                    tags={tags}
                    suggestions={tagSuggestions}
                    anchor={tagBtnRef.current}
                    onChange={(next) => {
                        book.tags = next;
                        setTags(next);
                    }}
                    onClose={(changed) => {
                        setEditorOpen(false);
                        if (changed) onTagsChange?.(book);
                    }}
                />
            )}
        </div>
    );
}
