import { useEffect, useMemo, useState } from 'react';
import { API } from '../../../lib/api';
import { booksHuman, thisWeekMeta } from '../../../lib/flyoutLists';
import { dayLabel, loadMarks, logDays, rankDay, READING_LOG_MARKS_KEY, splitDays, toggleMark, type DayMarks, type LogMarks, type LogRow } from '../../../lib/readingLog';
import { store } from '../../../lib/storage';
import type { ActivityBook, BookSummary } from '../../../lib/types';
import BookTile from './BookTile';

const PIN_ICON = (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 17v5" />
        <path d="M9 3h6l-.8 6.2 3.3 3.1a1 1 0 0 1-.7 1.7H7.2a1 1 0 0 1-.7-1.7l3.3-3.1z" />
    </svg>
);

const HIDE_ICON = (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9.9 4.2A10 10 0 0 1 12 4c7 0 10 8 10 8a17 17 0 0 1-2.2 3.4" />
        <path d="M6.6 6.6C3.6 8.6 2 12 2 12s3 8 10 8a10 10 0 0 0 5.4-1.6" />
        <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
        <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
);

/**
 * The last four days side by side, today on the left: each column is the
 * books read that day, the most-listened first. A book can be pinned to the
 * top of its day or hidden — hidden books drop to the end of the column,
 * folded away behind a "hidden" toggle. Pins and hides are per day and kept
 * in this browser.
 */
export default function ReadingLogFlyout({ style, books, currentBookId }: { style: React.CSSProperties; books: BookSummary[] | null; currentBookId: string }) {
    const days = useMemo(() => logDays(), []);
    const [perDay, setPerDay] = useState<ActivityBook[][] | null | 'failed'>(null);
    const [marks, setMarks] = useState<LogMarks>(loadMarks);
    const [showHidden, setShowHidden] = useState<Record<string, boolean>>({});

    useEffect(() => {
        let alive = true;
        Promise.all(days.map((d) => API.getTopActivity(d.since, d.sinceHour).then((r) => r.books || [])))
            .then((cumulative) => {
                if (alive) setPerDay(splitDays(cumulative));
            })
            .catch(() => {
                if (alive) setPerDay('failed');
            });
        return () => {
            alive = false;
        };
    }, [days]);

    const mark = (day: string, bookId: string, kind: keyof DayMarks) => {
        setMarks((prev) => {
            const next = toggleMark(prev, day, bookId, kind);
            store.setJSON(READING_LOG_MARKS_KEY, next);
            return next;
        });
    };

    const live = (books || []).filter((b) => !b.trashedAt);
    const loading = perDay === null || !books;

    const tile = (day: string, r: LogRow) => (
        <div key={r.book.id} className={`rlog-tile${r.pinned ? ' pinned' : ''}${r.hidden ? ' hidden-book' : ''}`}>
            <BookTile
                b={r.book}
                currentBookId={currentBookId}
                meta={thisWeekMeta(r.stats)}
                coverExtra={
                    <span className="rlog-tile-btns">
                        <button
                            type="button"
                            className={`rlog-btn${r.pinned ? ' on' : ''}`}
                            title={r.pinned ? 'Unpin from this day' : 'Pin to the top of this day'}
                            aria-label={r.pinned ? 'Unpin' : 'Pin'}
                            aria-pressed={r.pinned}
                            onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                mark(day, r.book.id, 'pinned');
                            }}
                        >
                            {PIN_ICON}
                        </button>
                        <button
                            type="button"
                            className={`rlog-btn${r.hidden ? ' on' : ''}`}
                            title={r.hidden ? 'Show this book again for this day' : 'Hide for this day — moves it to the end'}
                            aria-label={r.hidden ? 'Unhide' : 'Hide'}
                            aria-pressed={r.hidden}
                            onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                mark(day, r.book.id, 'hidden');
                            }}
                        >
                            {HIDE_ICON}
                        </button>
                    </span>
                }
            />
        </div>
    );

    return (
        <div id="readingLogFlyout" className="library-flyout books-flyout reading-log-flyout" aria-label="Reading log" style={style}>
            <div className="library-flyout-head board-flyout-head">
                <span className="board-flyout-title">Reading log</span>
                <span className="browse-flyout-hint">The books you read each day, most-listened first. Pin or hide a book for that day from its cover.</span>
            </div>
            <div className="books-flyout-body">
                {days.map((d, i) => {
                    const rows = Array.isArray(perDay) && books ? rankDay(perDay[i], live, marks[d.key]) : [];
                    const shown = rows.filter((r) => !r.hidden);
                    const hidden = rows.filter((r) => r.hidden);
                    const total = rows.reduce((s, r) => s + r.stats.seconds, 0);
                    return (
                        <section key={d.key} className="books-col rlog-col" data-day={d.key} aria-label={dayLabel(d)}>
                            <div className="books-col-head" title={d.key}>
                                <span>{dayLabel(d)}</span>
                                {total > 0 && <span className="rlog-total">{booksHuman(total)}</span>}
                            </div>
                            <div className="library-flyout-list books-col-list">
                                {loading && perDay !== 'failed' && <div className="library-flyout-empty">Loading…</div>}
                                {perDay === 'failed' && <div className="library-flyout-empty">Could not load reading</div>}
                                {!loading && !rows.length && <div className="library-flyout-empty">Nothing read</div>}
                                {shown.map((r) => tile(d.key, r))}
                                {hidden.length > 0 && (
                                    <button type="button" className="rlog-hidden-toggle" aria-expanded={!!showHidden[d.key]} onClick={() => setShowHidden((s) => ({ ...s, [d.key]: !s[d.key] }))}>
                                        {showHidden[d.key] ? 'Fold' : 'Show'} {hidden.length} hidden
                                    </button>
                                )}
                                {showHidden[d.key] && hidden.map((r) => tile(d.key, r))}
                            </div>
                        </section>
                    );
                })}
            </div>
        </div>
    );
}
