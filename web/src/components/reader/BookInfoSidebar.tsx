/**
 * Book panel — the book itself, in the right-hand column. Port of
 * #bookInfoSidebar in reader.html + reader-bookinfo.js (the data lives in
 * useBookInfo). Everything the reader knows about the book in one place, and
 * the things one reader adds to that record: tags, a rating, a note.
 */
import { isValidElement, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import CoverImg from '../common/CoverImg';
import { useBookInfo, type BookPatch } from '../../hooks/useBookInfo';
import { bookQuery, bookYear, fmtAgo, fmtBytes, fmtDate, fmtNum, mergeTags, ratingWord } from '../../lib/bookInfo';
import type { BookInfo, BookRatings } from '../../lib/types';
import { LearnRailButton } from './LearnRail';
import PanelClose from './PanelClose';

const SEARCH_SVG = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="M15.4 15.4 21 21" />
    </svg>
);
const STAR_SVG = (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="m12 3.5 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 10l6.1-.9z" />
    </svg>
);
const INFO_SVG = (
    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5" />
        <path d="M12 8h.01" />
    </svg>
);

/**
 * A magnifying glass that runs a DuckDuckGo search. A real anchor, so the
 * browser's own modifiers apply: plain click opens a foreground tab,
 * Ctrl/Cmd+click (or the middle button) opens one in the background.
 */
function SearchLink({ query, tip, small }: { query: string; tip: string; small?: boolean }) {
    return (
        <a className={`bookinfo-search${small ? ' is-small' : ''}`} href={'https://duckduckgo.com/?q=' + encodeURIComponent(query)} target="_blank" rel="noopener noreferrer" title={tip} aria-label={tip}>
            {SEARCH_SVG}
        </a>
    );
}

/** Title / tagline: save on Enter or blur when the value changed; Escape reverts. */
function InlineField({
    className,
    value,
    canEdit,
    maxLength,
    placeholder,
    title,
    ariaLabel,
    hidden,
    required,
    onCommit,
}: {
    className: string;
    value: string;
    canEdit: boolean;
    maxLength: number;
    placeholder?: string;
    title?: string;
    ariaLabel: string;
    hidden?: boolean;
    required?: boolean;
    onCommit: (value: string) => Promise<boolean>;
}) {
    const [draft, setDraft] = useState(value);
    useEffect(() => setDraft(value), [value]);
    const commit = async () => {
        let next = draft.trim();
        if (required && !next) next = value;
        if (next === (value || '')) {
            setDraft(value);
            return;
        }
        const ok = await onCommit(next);
        if (!ok) setDraft(value || '');
    };
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
        }
        if (e.key === 'Escape') {
            setDraft(value || '');
            // Blur after the revert has been applied
            setTimeout(() => (e.target as HTMLInputElement).blur(), 0);
        }
    };
    return (
        <input
            type="text"
            className={`${className}${hidden ? ' hidden' : ''}`}
            value={draft}
            readOnly={!canEdit}
            maxLength={maxLength}
            placeholder={placeholder}
            title={title}
            aria-label={ariaLabel}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={canEdit ? onKeyDown : undefined}
            onBlur={canEdit ? () => void commit() : undefined}
        />
    );
}

function Rating({ rating, onChange }: { rating: number; onChange: (n: number) => Promise<void> }) {
    const [hover, setHover] = useState(0);
    return (
        <div className="bookinfo-rating" role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((i) => (
                <button
                    key={i}
                    type="button"
                    className={`bookinfo-star${i <= rating ? ' is-on' : ''}${i <= hover ? ' is-hover' : ''}`}
                    title={ratingWord(i)}
                    aria-label={`${i} star${i > 1 ? 's' : ''}`}
                    onMouseEnter={() => setHover(i)}
                    onMouseLeave={() => setHover(0)}
                    // Clicking the current rating again clears it.
                    onClick={() => void onChange(rating === i ? 0 : i)}
                >
                    {STAR_SVG}
                </button>
            ))}
            <span className="bookinfo-rating-label">{ratingWord(rating)}</span>
            <button type="button" className={`bookinfo-rating-clear${rating ? '' : ' hidden'}`} title="Remove the rating" onClick={() => void onChange(0)}>
                clear
            </button>
        </div>
    );
}

function Tags({ tags, suggestions, onSave, onFocus }: { tags: string[]; suggestions: string[] | null; onSave: (tags: string[]) => Promise<void>; onFocus: () => void }) {
    const [value, setValue] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const add = () => {
        const next = mergeTags(tags, value);
        setValue('');
        if (next.length !== tags.length) void onSave(next);
    };
    return (
        <div className="bookinfo-tags">
            {tags.map((t) => (
                <span key={t} className="bookinfo-tag">
                    <span>{t}</span>
                    <button type="button" className="bookinfo-tag-x" title={`Remove "${t}"`} aria-label={`Remove tag ${t}`} onClick={() => void onSave(tags.filter((o) => o !== t))}>
                        ×
                    </button>
                </span>
            ))}
            <input
                ref={inputRef}
                type="text"
                className="bookinfo-tag-input"
                placeholder={tags.length ? 'Add a tag…' : 'Add a tag — Enter to add'}
                autoComplete="off"
                aria-label="Add a tag"
                list="bookInfoTagList"
                value={value}
                onFocus={onFocus}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        add();
                    }
                    if (e.key === 'Backspace' && !value && tags.length) void onSave(tags.slice(0, -1));
                }}
                onBlur={add}
            />
            <datalist id="bookInfoTagList">{(suggestions || []).map((t) => <option key={t} value={t} />)}</datalist>
        </div>
    );
}

/** A date with "x days ago" beside it. */
function DateValue({ value, withTime }: { value: unknown; withTime?: boolean }) {
    const text = fmtDate(value, withTime);
    if (!text) return null;
    const ago = fmtAgo(value);
    return (
        <>
            <span className={`bookinfo-date${withTime ? ' has-time' : ''}`}>{text}</span>
            {ago ? <span className="bookinfo-ago">{ago}</span> : null}
        </>
    );
}

/** Five stars filled to a fractional rating (4.35 → 87%). */
function StarBar({ rating }: { rating: number }) {
    const pct = Math.max(0, Math.min(100, (rating / 5) * 100));
    const row = [1, 2, 3, 4, 5].map((i) => <span key={i}>{STAR_SVG}</span>);
    return (
        <span className="bookinfo-starbar" aria-hidden="true">
            <span className="bookinfo-starbar-bg">{row}</span>
            <span className="bookinfo-starbar-fg" style={{ width: `${pct}%` }}>
                {row}
            </span>
        </span>
    );
}

function RatingCell({ site, ratings }: { site: 'goodreads' | 'amazon'; ratings: BookRatings | null | 'loading' | 'error' }) {
    if (ratings === 'loading' || ratings === null) return <dd className="bookinfo-public-rating">Looking up…</dd>;
    if (ratings === 'error') return <dd className="bookinfo-public-rating is-missing">Unavailable</dd>;
    const hit = ratings[site];
    const when = ratings.fetchedAt ? `Looked up ${fmtDate(ratings.fetchedAt, true)}` : undefined;
    if (!hit || !hit.rating) return <dd className="bookinfo-public-rating is-missing" title={when}>Not found</dd>;
    return (
        <dd className="bookinfo-public-rating" title={when}>
            <StarBar rating={Number(hit.rating)} />{' '}
            <a href={hit.url || undefined} target="_blank" rel="noopener noreferrer" title={`Open on ${site === 'amazon' ? 'Amazon' : 'Goodreads'}`}>
                {Number(hit.rating).toFixed(1)} / 5
            </a>
            {hit.count ? ` · ${fmtNum(hit.count)} rating${hit.count === 1 ? '' : 's'}` : ''}
        </dd>
    );
}

function Facts({ info, ratings, onRefreshRatings }: { info: BookInfo; ratings: BookRatings | null | 'loading' | 'error'; onRefreshRatings: () => void }) {
    const rows: [string, React.ReactNode, string?][] = [];
    const row = (label: string, value: unknown, cls?: string) => {
        if (value == null || value === '' || value === 0) return;
        rows.push([label, isValidElement(value) ? value : String(value), cls]);
    };
    const date = (label: string, value: unknown, list = rows) => {
        if (fmtDate(value, true)) list.push([label, <DateValue value={value} withTime />]);
    };
    const format = [info.type ? info.type.toUpperCase() : null, info.converter, info.fixedLayout ? 'fixed layout' : null].filter(Boolean).join(' · ');
    const length = [
        info.pageCount ? `${fmtNum(info.pageCount)} pages` : null,
        info.chapterCount ? `${fmtNum(info.chapterCount)} sections` : null,
        info.totalWords ? `${fmtNum(info.totalWords)} words` : null,
    ]
        .filter(Boolean)
        .join(' · ');
    const head: typeof rows = [];
    const pushTo = (list: typeof rows) => (label: string, value: unknown, cls?: string) => {
        if (value == null || value === '' || value === 0) return;
        list.push([label, isValidElement(value) ? value : String(value), cls]);
    };
    const h = pushTo(head);
    h('Author', info.author);
    h('Published', fmtDate(info.publishDate) ? <DateValue value={info.publishDate} /> : info.publishDate);
    h('Publisher', info.publisher);
    h('ISBN', info.isbn);
    row('Format', format);
    row('Length', length);
    row('Audio', info.hasAudio ? 'Pre-generated MP3' : null);
    row('File', info.originalFilename, 'is-path');
    row('File size', fmtBytes(info.fileSize));
    row('On disk', info.folderSize ? `${fmtBytes(info.folderSize)} (with pages, audio, covers)` : null);
    date('File date', info.fileModified);
    date('Imported', info.dateAdded);
    date('Last opened', info.lastOpened);
    date('Rated', info.reviewedAt);
    if (info.titleBefore && info.titleBefore !== info.title) row('Was titled', info.titleBefore);
    if (info.sourcePath) row('Source', info.sourcePath, 'is-path');
    row('Id', info.id, 'is-path');
    const render = (list: typeof rows) =>
        list.map(([k, v, cls]) => (
            <div key={k} style={{ display: 'contents' }}>
                <dt>{k}</dt>
                <dd className={cls || ''}>{v}</dd>
            </div>
        ));
    return (
        <dl className="bookinfo-facts">
            {render(head)}
            <dt>
                Goodreads{' '}
                <button type="button" className="bookinfo-rating-clear" title="Look the ratings up again" aria-label="Refresh ratings" disabled={ratings === 'loading'} onClick={onRefreshRatings}>
                    refresh
                </button>
            </dt>
            <RatingCell site="goodreads" ratings={ratings} />
            <dt>Amazon</dt>
            <RatingCell site="amazon" ratings={ratings} />
            {render(rows)}
        </dl>
    );
}

function Advanced({ info, b }: { info: BookInfo; b: ReturnType<typeof useBookInfo> }) {
    const [author, setAuthor] = useState(info.author || '');
    const [publisher, setPublisher] = useState(info.publisher || '');
    const [published, setPublished] = useState(info.publishDate || '');
    const [desc, setDesc] = useState(info.description || '');
    const [url, setUrl] = useState('');
    const [coverBusy, setCoverBusy] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);
    const detailsRef = useRef<HTMLDetailsElement>(null);
    useEffect(() => {
        setAuthor(info.author || '');
        setPublisher(info.publisher || '');
        setPublished(info.publishDate || '');
        setDesc(info.description || '');
    }, [info.author, info.publisher, info.publishDate, info.description]);

    const withCover = async (run: () => Promise<boolean>) => {
        setCoverBusy(true);
        try {
            return await run();
        } finally {
            setCoverBusy(false);
        }
    };

    return (
        <details
            ref={detailsRef}
            className="bookinfo-advanced"
            onToggle={() => {
                if (detailsRef.current?.open) detailsRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }}
        >
            <summary>Advanced</summary>
            <div className="bookinfo-advanced-body">
                {!info.canEdit ? (
                    <p className="bookinfo-readonly">
                        This book was shared with you. Only its owner can rename it or change the cover, author or description — your tags, rating and note are your own.
                    </p>
                ) : (
                    <>
                        <div className="bookinfo-field">
                            <label>Author</label>
                            <div className="bookinfo-row">
                                <input type="text" value={author} maxLength={300} placeholder="Author" onChange={(e) => setAuthor(e.target.value)} />
                                <button
                                    type="button"
                                    className="bookinfo-btn"
                                    onClick={() => {
                                        if (author.trim() === (info.author || '')) return;
                                        void b.saveShared({ author });
                                    }}
                                >
                                    Save
                                </button>
                            </div>
                        </div>
                        <div className="bookinfo-field">
                            <label>Publisher · published</label>
                            <div className="bookinfo-row">
                                <input type="text" value={publisher} maxLength={200} placeholder="Publisher" onChange={(e) => setPublisher(e.target.value)} />
                                <input type="text" value={published} maxLength={40} placeholder="Year or date" style={{ flex: '0 0 110px' }} onChange={(e) => setPublished(e.target.value)} />
                                <button
                                    type="button"
                                    className="bookinfo-btn"
                                    onClick={() => {
                                        const patch: { publisher?: string; publishDate?: string } = {};
                                        if (publisher.trim() !== (info.publisher || '')) patch.publisher = publisher;
                                        if (published.trim() !== (info.publishDate || '')) patch.publishDate = published;
                                        if (!Object.keys(patch).length) return;
                                        void b.saveShared(patch);
                                    }}
                                >
                                    Save
                                </button>
                            </div>
                        </div>
                        <div className="bookinfo-field">
                            <label>Description</label>
                            <textarea
                                value={desc}
                                maxLength={5000}
                                placeholder="The publisher's blurb, or your own summary. Shown in the library's hover preview."
                                onChange={(e) => setDesc(e.target.value)}
                            />
                            <div className="bookinfo-row">
                                <button
                                    type="button"
                                    className="bookinfo-btn"
                                    onClick={() => {
                                        if (desc.trim() === (info.description || '')) return;
                                        void b.saveShared({ description: desc });
                                    }}
                                >
                                    Save description
                                </button>
                            </div>
                        </div>
                        <div className="bookinfo-field">
                            <label>Cover</label>
                            <div className="bookinfo-row">
                                <button type="button" className="bookinfo-btn" disabled={coverBusy} onClick={() => fileRef.current?.click()}>
                                    Choose image…
                                </button>
                                <input
                                    ref={fileRef}
                                    type="file"
                                    className="bookinfo-file"
                                    accept=".png,.jpg,.jpeg,.webp,.gif,image/*"
                                    onChange={async (e) => {
                                        const f = e.target.files?.[0];
                                        if (!f) return;
                                        await withCover(() => b.uploadCover(f));
                                        e.target.value = '';
                                    }}
                                />
                            </div>
                            <div className="bookinfo-row">
                                <input
                                    type="text"
                                    placeholder="https://… image URL"
                                    autoComplete="off"
                                    value={url}
                                    onChange={(e) => setUrl(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            (e.currentTarget.nextElementSibling as HTMLButtonElement | null)?.click();
                                        }
                                    }}
                                />
                                <button
                                    type="button"
                                    className="bookinfo-btn"
                                    disabled={coverBusy}
                                    onClick={async () => {
                                        const u = url.trim();
                                        if (!u) return;
                                        if (await withCover(() => b.coverFromUrl(u))) setUrl('');
                                    }}
                                >
                                    Use URL
                                </button>
                            </div>
                            <p className="bookinfo-hint">Replaces cover.jpg and its thumbnails everywhere: shelf, library, previews.</p>
                        </div>
                    </>
                )}
            </div>
        </details>
    );
}

interface Props {
    open: boolean;
    bookId: string;
    /** After a shared field is saved: the header, TOC and document title follow. */
    onBookChanged?: (patch: BookPatch) => void;
}

export default function BookInfoSidebar({ open, bookId, onBookChanged }: Props) {
    const b = useBookInfo(bookId, open, onBookChanged);
    const info = b.info;
    const [note, setNote] = useState('');
    useEffect(() => setNote(info?.note || ''), [info?.note, info?.id]);

    let body;
    if (b.error) body = <p className="toc-empty">{b.error}</p>;
    else if (!info) body = <p className="toc-empty">Loading…</p>;
    else {
        const canEdit = !!info.canEdit;
        const year = bookYear(info);
        body = (
            <>
                <div className="bookinfo-top">
                    {info.coverUrl ? (
                        // The pre-resampled thumbs; the browser scaling the full cover down to 84px leaves artefacts.
                        <CoverImg key={info.coverUrl} url={info.coverUrl} px={84} className="bookinfo-cover" alt="" loading="eager" />
                    ) : (
                        <div className="bookinfo-cover is-empty">No cover</div>
                    )}
                    <div className="bookinfo-titleblock">
                        <div className="bookinfo-title-row">
                            <InlineField
                                className="bookinfo-title"
                                value={info.title}
                                canEdit={canEdit}
                                maxLength={300}
                                required
                                title={canEdit ? 'Click to rename the book' : info.title}
                                ariaLabel="Title"
                                onCommit={(v) => b.saveShared({ title: v })}
                            />
                            <SearchLink query={bookQuery(info)} tip="Search the web for this book — Ctrl+click to open in a background tab" />
                        </div>
                        <InlineField
                            className="bookinfo-tagline"
                            value={info.tagline || ''}
                            canEdit={canEdit}
                            maxLength={200}
                            placeholder={canEdit ? 'A line about this book…' : ''}
                            ariaLabel="Tagline"
                            hidden={!canEdit && !info.tagline}
                            onCommit={(v) => b.saveShared({ tagline: v })}
                        />
                        <p className="bookinfo-byline">
                            {info.author ? (
                                <>
                                    by <strong>{info.author}</strong>
                                </>
                            ) : (
                                <span>Author unknown</span>
                            )}
                            {year ? ` · ${year}` : ''}
                            {info.author && (
                                <>
                                    {' '}
                                    <SearchLink query={`"${info.author}" books`} tip={`Search the web for other books by ${info.author} — Ctrl+click to open in a background tab`} small />
                                </>
                            )}
                        </p>
                        <Rating rating={info.rating || 0} onChange={(n) => b.saveReview({ rating: n })} />
                    </div>
                </div>

                <div className="bookinfo-section">
                    <div className="bookinfo-label">Tags</div>
                    <Tags tags={info.tags || []} suggestions={b.suggestions} onSave={b.saveTags} onFocus={() => void b.fillSuggestions()} />
                </div>

                <div className="bookinfo-section">
                    <div className="bookinfo-label">My note</div>
                    <textarea
                        className="bookinfo-note"
                        rows={4}
                        maxLength={4000}
                        placeholder="A quick note about the book as a whole — what it is, what you took from it…"
                        aria-label="Note about the book"
                        value={note}
                        onChange={(e) => {
                            setNote(e.target.value);
                            b.noteInput(e.target.value);
                        }}
                        onBlur={b.flushNote}
                    />
                </div>

                <div className="bookinfo-section">
                    <div className="bookinfo-label">Details</div>
                    <Facts info={info} ratings={b.ratings} onRefreshRatings={() => void b.lookupRatings(true)} />
                </div>

                <Advanced key={info.id} info={info} b={b} />
            </>
        );
    }

    return (
        <aside id="bookInfoSidebar" className={`ask-sidebar bookinfo-sidebar${open ? '' : ' hidden'}`} aria-label="Book info">
            <div className="sidebar-header">
                <PanelClose />
                <span>{INFO_SVG} Book</span>
                <span id="bookInfoStatus" className={`bookinfo-status${b.status.kind ? ` is-${b.status.kind}` : ''}`} aria-live="polite">
                    {b.status.text}
                </span>
            </div>
            <div id="bookInfoBody" className="bookinfo-body">
                {body}
            </div>
            <span className="ask-sidebar-watermark" aria-hidden="true">
                book
            </span>
        </aside>
    );
}

/** The rail button (`#railBookInfoBtn`) that opens the panel. */
export function BookInfoRailButton({ active, onClick }: { active: boolean; onClick: () => void }) {
    return (
        <LearnRailButton id="railBookInfoBtn" active={active} title="Book — author, dates, size, tags, your rating and a note about the whole book" ariaLabel="Book info" label="Book" onClick={onClick}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v5" />
                <path d="M12 8h.01" />
            </svg>
        </LearnRailButton>
    );
}
