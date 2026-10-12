import { useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../../../lib/api';
import { chaptersFilter } from '../../../lib/flyoutLists';
import { Icon } from '../../../lib/icons';
import { ChaptersGlass, ChaptersShort } from '../../../lib/prefs';
import { displayTitle, shortTitle } from '../../../lib/titles';
import type { RecentChapterEntry, RecentChaptersBook } from '../../../lib/types';
import CoverImg from '../../common/CoverImg';
import PrefButton, { GLASS_TITLE, SHORT_TITLE } from './PrefButton';

// The list is fetched on every open — positions move between opens — but the
// last answer is kept so a reopen shows it at once while the fresh one lands.
let cached: RecentChaptersBook[] | null = null;

/** A thin labelled bar: 'Book 42%' / 'Chapter 15%' */
function ChapterBarRow({ label, pct }: { label: string; pct?: number }) {
    return (
        <>
            <span className="chapter-card-bar-label">{label}</span>
            <div className="chapter-card-bar">
                <div style={{ width: `${Math.min(100, Math.max(0, pct || 0))}%` }} />
            </div>
            <span className="chapter-card-bar-value">{(pct || 0) + '%'}</span>
        </>
    );
}

function ChapterCard({ b, c, sameBook, onJump }: { b: RecentChaptersBook; c: RecentChapterEntry; sameBook: boolean; onJump: (c: RecentChapterEntry) => void }) {
    const chapterIndex = c.chapterIndex ?? c.index ?? 0;
    return (
        // Another book: a real link, landing on the chapter through the hash
        // the reader already understands (ch = chapter index, s = sentence).
        <a
            className={`chapter-card ${c.state || ''}`}
            href={`/reader/${encodeURIComponent(b.slug || b.id)}#ch=${chapterIndex}&s=${c.sentenceIndex || 0}`}
            title={`${c.title} — ${b.title}${b.author ? ' · ' + b.author : ''}`}
            onClick={(e) => {
                // This book: jump in place — no reload, and the jump can be undone
                if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
                if (!sameBook) return;
                e.preventDefault();
                onJump(c);
            }}
        >
            <div className="chapter-card-cover">
                {/* The 44px slot wants the pre-resampled thumb (a 2x screen draws 88px) */}
                {b.coverUrl ? <CoverImg book={b} px={44} /> : <Icon name="book" size={20} />}
            </div>
            <div className="chapter-card-top">
                <span className="chapter-card-title">{c.title}</span>
                <span className="chapter-card-num" title={`Chapter ${c.ordinal} of ${b.chapterCount}`}>
                    {c.ordinal}/{b.chapterCount}
                </span>
            </div>
            <div className="chapter-card-book">{shortTitle(b.title || b.id)}</div>
            <div className="chapter-card-bars">
                <ChapterBarRow label="Book" pct={b.bookPercent} />
                <ChapterBarRow label="Chapter" pct={c.percent} />
            </div>
        </a>
    );
}

/**
 * Every level-1 chapter of the recent books as one card — the book's cover,
 * the chapter title, how far into the book and into that chapter — so a
 * half-remembered chapter can be found by name across books and opened in
 * one click. `/api/me/chapters`, fetched on every open.
 */
export default function ChaptersFlyout({
    currentBookId,
    style,
    onJump,
}: {
    currentBookId: string;
    style: React.CSSProperties;
    /** Same-book card: jump in place (page or chapter + sentence). */
    onJump: (c: RecentChapterEntry) => void;
}) {
    const [books, setBooks] = useState<RecentChaptersBook[] | null>(cached);
    const [failed, setFailed] = useState(false);
    const [query, setQuery] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let alive = true;
        API.getRecentChapters(12)
            .then((r) => {
                cached = r.books || [];
                if (!alive) return;
                setBooks(cached);
                // Ready to type on desktop; no keyboard pop-up on touch screens
                if (matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
            })
            .catch((err) => {
                console.warn('Could not load the chapters overview:', err);
                if (alive) setFailed(true);
            });
        return () => {
            alive = false;
        };
    }, []);

    const groups = useMemo(() => chaptersFilter(books || [], query), [books, query]);

    return (
        <div id="chaptersFlyout" className="library-flyout chapters-flyout" aria-label="Chapters" style={style}>
            <div className="library-flyout-head board-flyout-head">
                <span className="board-flyout-title">Chapters</span>
                <input
                    ref={inputRef}
                    type="search"
                    id="chaptersFlyoutFilter"
                    className="search-input board-flyout-filter"
                    placeholder="Search the chapters of your recent books…"
                    aria-label="Search chapters"
                    autoComplete="off"
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        if (listRef.current) listRef.current.scrollTop = 0;
                    }}
                    onKeyDown={(e) => {
                        // Esc in the box clears a query first; a second Esc closes the flyout
                        if (e.key === 'Escape' && query) {
                            e.stopPropagation();
                            setQuery('');
                        }
                    }}
                />
                <span className="shelf-view-opts" role="group" aria-label="Chapters view">
                    <PrefButton id="chaptersShortBtn" pref={ChaptersShort} title={SHORT_TITLE}>
                        60%
                    </PrefButton>
                    <PrefButton id="chaptersGlassBtn" pref={ChaptersGlass} title={GLASS_TITLE}>
                        Glass
                    </PrefButton>
                </span>
            </div>
            <p className="board-flyout-sub">The chapters of your recent reads, one card each. The bars say how far you are into the book and into that chapter; click a card to go there.</p>
            <div id="chaptersFlyoutList" className="library-flyout-list chapters-flyout-list" ref={listRef}>
                {!books && !failed && <div className="library-flyout-empty">Loading…</div>}
                {!books && failed && <div className="library-flyout-empty">Could not load the chapters</div>}
                {books && !books.length && <div className="library-flyout-empty shelf-section-empty">No recent reads yet. Open a book and its chapters show here.</div>}
                {books && books.length > 0 && !groups.length && <div className="library-flyout-empty shelf-section-empty">No chapters match.</div>}
                {groups.map(({ book: b, chapters }) => (
                    <section key={b.id} className={`shelf-section chapters-book${b.id === currentBookId ? ' current' : ''}`}>
                        <h3 className="chapters-book-head">
                            <span className="chapters-book-title">{displayTitle(b.title) || b.id}</span>
                            <span className="chapters-book-author">{b.author || ''}</span>
                            <span className="chapters-book-where">
                                {(b.currentOrdinal ? `chapter ${b.currentOrdinal} of ${b.chapterCount}` : `${b.chapterCount} chapters`) + ` · ${b.bookPercent || 0}%`}
                            </span>
                        </h3>
                        <div className="chapters-grid">
                            {chapters.map((c, i) => (
                                <ChapterCard key={`${c.chapterIndex ?? c.index ?? i}-${c.ordinal ?? i}`} b={b} c={c} sameBook={b.id === currentBookId} onJump={onJump} />
                            ))}
                        </div>
                    </section>
                ))}
            </div>
        </div>
    );
}
