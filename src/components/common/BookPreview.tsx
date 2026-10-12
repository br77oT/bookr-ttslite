// Hover preview for book cards. Port of public/js/book-preview.js.
//
// Rest on a card for HOVER_MS and a flyout fades in at the bottom-right
// corner with a large cover, the title, and whatever we know about the book —
// the publisher's blurb when the import captured one (EPUB dc:description),
// the metadata line-up otherwise. Long enough a dwell that scanning a shelf
// does not set it off, short enough to answer "what is this one again?".
//
// Mounted once (App.tsx). Works on any element registered with its book
// (bookRegistry): grid cards and shelf books (spines, face-front covers, flat
// piles). Enabled by default; the preference is HoverPreview (prefs.ts) and
// follows the account.

import { useEffect, useRef, useState } from 'react';
import { formatWordCount } from '../../lib/api';
import { bookOf } from '../../lib/bookRegistry';
import { coverThumb } from '../../lib/covers';
import { getTypeIcon } from '../../lib/icons';
import { HoverPreview } from '../../lib/prefs';
import { getBookProgress } from '../../lib/storage';
import { displayTitle } from '../../lib/titles';
import type { BookSummary } from '../../lib/types';

export const HOVER_MS = 2000;
// Grid cards and shelf books all carry their book on the element
export const CARD_SEL = '.book-card, .book-spine, .book-front, .book-flat';

export function metaLine(book: BookSummary): string {
    const bits: string[] = [];
    if (book.publisher) bits.push(book.publisher);
    if (book.publishDate) bits.push(String(book.publishDate).slice(0, 4));
    if (book.pageCount) bits.push(`${book.pageCount} pages`);
    if (book.totalWords) bits.push(`${formatWordCount(book.totalWords)} words`);
    if (book.chapterCount) bits.push(`${book.chapterCount} chapters`);
    return bits.join(' · ');
}

export default function BookPreview() {
    const [book, setBook] = useState<BookSummary | null>(null);
    const [shown, setShown] = useState(false);
    const [hidden, setHidden] = useState(true);
    const [coverFailed, setCoverFailed] = useState(false);
    const panel = useRef<HTMLDivElement>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const openFor = useRef<string | null>(null); // book id currently previewed
    const hoverCard = useRef<Element | null>(null);

    useEffect(() => {
        const clear = () => {
            if (timer.current) clearTimeout(timer.current);
            timer.current = null;
        };

        const open = (card: Element) => {
            const b = bookOf(card);
            if (!b) return;
            openFor.current = b.id;
            if (hideTimer.current) clearTimeout(hideTimer.current);
            setBook(b);
            setCoverFailed(false);
            setHidden(false);
            // Next frame, so the transition has a hidden→shown edge to animate
            requestAnimationFrame(() => setShown(true));
        };

        const close = () => {
            clear();
            openFor.current = null;
            setShown(false);
            // Matches the CSS transition; leaving it in the DOM would swallow
            // clicks on whatever sits in that corner
            if (hideTimer.current) clearTimeout(hideTimer.current);
            hideTimer.current = setTimeout(() => {
                if (!openFor.current) setHidden(true);
            }, 260);
        };

        const onOver = (e: MouseEvent) => {
            if (!HoverPreview.get()) return;
            const card = (e.target as Element | null)?.closest?.(CARD_SEL) ?? null;
            if (!card || card.classList.contains('trashed')) return;
            if (card === hoverCard.current) return; // moving within the same card
            hoverCard.current = card;
            clear();
            const b = bookOf(card);
            if (openFor.current && b && openFor.current === b.id) return;
            timer.current = setTimeout(() => open(card), HOVER_MS);
        };

        const onOut = (e: MouseEvent) => {
            const card = (e.target as Element | null)?.closest?.(CARD_SEL) ?? null;
            if (!card) return;
            const to = e.relatedTarget as Node | null;
            if (to && card.contains(to)) return;
            hoverCard.current = null;
            clear();
            // Leaving the card closes it, unless the pointer landed on the panel
            if (!(panel.current && to && panel.current.contains(to))) close();
        };

        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close();
        };
        // A click through to the reader should not leave the preview hanging
        const onClick = () => close();
        const onScroll = () => close();

        const p = panel.current;
        // Hovering the preview itself keeps it open — it can hold a long blurb
        const onEnter = () => clear();
        const onLeave = () => close();
        p?.addEventListener('mouseenter', onEnter);
        p?.addEventListener('mouseleave', onLeave);

        document.addEventListener('mouseover', onOver);
        document.addEventListener('mouseout', onOut);
        document.addEventListener('keydown', onKey);
        document.addEventListener('click', onClick);
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => {
            clear();
            if (hideTimer.current) clearTimeout(hideTimer.current);
            p?.removeEventListener('mouseenter', onEnter);
            p?.removeEventListener('mouseleave', onLeave);
            document.removeEventListener('mouseover', onOver);
            document.removeEventListener('mouseout', onOut);
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('click', onClick);
            window.removeEventListener('scroll', onScroll);
        };
    }, []);

    const progress = book ? getBookProgress(book.id) : 0;
    return (
        <div ref={panel} className={`book-preview${shown ? ' shown' : ''}`} hidden={hidden}>
            {book && (
                <>
                    <div className={`book-preview-cover ${book.type}${book.coverUrl ? ' has-cover' : ''}`}>
                        {book.coverUrl ? (
                            <img
                                src={coverFailed ? book.coverUrl : coverThumb(book, 720) || book.coverUrl}
                                alt=""
                                onError={() => setCoverFailed(true)}
                            />
                        ) : (
                            getTypeIcon(book.type)
                        )}
                    </div>
                    <div className="book-preview-body">
                        <div className="book-preview-title">{displayTitle(book.title)}</div>
                        {book.author ? <div className="book-preview-author">{book.author}</div> : null}
                        {book.description ? (
                            <p className="book-preview-blurb">{book.description}</p>
                        ) : (
                            <p className="book-preview-blurb empty">No blurb for this one.</p>
                        )}
                        <div className="book-preview-meta">{metaLine(book)}</div>
                        {progress > 0 ? <div className="book-preview-meta">{progress}% read</div> : null}
                    </div>
                </>
            )}
        </div>
    );
}
