// Which book an element stands for. Port of the `el._book` convention in
// public/js/api.js, shelf.js and reader-shelf.js: a card, spine, face-front
// cover, flat pile book, shelf list row or board item carries its book record
// so the hover preview (BookPreview) and the right-click share menu
// (ShareMenu) can act on it without re-parsing or re-fetching. A WeakMap
// rather than an expando so TypeScript stays happy and nothing leaks.

import { useCallback } from 'react';
import type { BookSummary } from './types';

const registry = new WeakMap<Element, BookSummary>();

export function registerBook(el: Element, book: BookSummary) {
    registry.set(el, book);
}

export function unregisterBook(el: Element) {
    registry.delete(el);
}

/** The book an element (or its nearest registered ancestor) was registered with. */
export function bookOf(el: Element | null | undefined): BookSummary | null {
    let cur: Element | null = el ?? null;
    while (cur) {
        const b = registry.get(cur);
        if (b) return b;
        cur = cur.parentElement;
    }
    return null;
}

/**
 * A callback ref that registers the element with its book. Stable per book
 * object, so React does not churn the registration on every render.
 */
export function useBookRef<T extends Element>(book: BookSummary) {
    return useCallback(
        (el: T | null) => {
            if (el) registerBook(el, book);
        },
        [book],
    );
}

// ---- share changes ----------------------------------------------------------
// The share menu changes a book's level from outside React; cards listen for
// this so their badge does not lie until the next reload.

export const BOOK_SHARE_EVENT = 'book-share-change';

export interface BookShareChange {
    bookId: string;
    share: BookSummary['share'];
}

export function announceShareChange(bookId: string, share: BookSummary['share']) {
    if (typeof document === 'undefined') return;
    document.dispatchEvent(new CustomEvent<BookShareChange>(BOOK_SHARE_EVENT, { detail: { bookId, share } }));
}
