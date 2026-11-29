/**
 * Book cover thumbnails in the chrome (header, transport bar) and the tab
 * favicon drawn from the cover. Port of the "Book cover thumbnails" block of
 * public/js/reader.js (8168–8274). The Show-book-cover preference is the
 * CoversHidden chrome flag; useChromeToggles keeps body.covers-hidden in step.
 */

import { useEffect } from 'react';
import { setBookFavicon } from '../lib/favicon';
import type { Book } from '../lib/types';

/** Clicking the jacket looks the book up on the web. */
export function searchBookOnWeb(book: Pick<Book, 'title' | 'author'> | null | undefined) {
    const q = [book?.title, book?.author].filter(Boolean).join(' ');
    if (!q) return;
    window.open('https://duckduckgo.com/?q=' + encodeURIComponent(q), '_blank', 'noopener');
}

/** The tab's favicon becomes this book while the reader is open; the default comes back when it closes. */
export function useBookFavicon(coverUrl: string | null | undefined) {
    useEffect(() => {
        let restore: (() => void) | null = null;
        let gone = false;
        void setBookFavicon(coverUrl).then((r) => {
            if (gone) r?.();
            else restore = r;
        });
        return () => {
            gone = true;
            restore?.();
        };
    }, [coverUrl]);
}
