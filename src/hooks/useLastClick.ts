/**
 * Where the reader last double-clicked in this book: one spot per book, kept
 * on the account (GET/PUT /api/me/lastclick/:bookId, mirrored in
 * localStorage as reader-lastclick-<bookId>) and drawn as a rule above that
 * sentence whenever its chapter is on screen. sentenceIndex is the DOM
 * data-sentence value, the same thing bookmarks store. Port of reader.js
 * 280–349 and the dblclick hook at 2307–2318.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../lib/api';
import { store } from '../lib/storage';
import type { LastClick } from '../lib/types';

const keyFor = (bookId: string) => `reader-lastclick-${bookId}`;

interface Rect {
    top: number;
    left: number;
    right: number;
    width: number;
}

/**
 * Where to pin the rule on a pdf2htmlEX page (.pc, position: relative): at
 * the sentence's first line, in the page's own (unscaled) coordinates.
 * `scale` is how far the page is zoomed on screen; `rightEdge` is the line
 * box's right edge, or the page's right edge less a margin without one.
 */
export function lastClickLineGeometry(pc: Rect, pcOffsetWidth: number, first: Rect, rightEdge: number) {
    const scale = pcOffsetWidth ? pc.width / pcOffsetWidth : 1;
    return {
        top: (first.top - pc.top) / scale - 1,
        left: (first.left - pc.left) / scale,
        width: Math.max(40, (rightEdge - first.left) / scale),
    };
}

/** The block the rule spans: the sentence's paragraph, list item, cell, heading… */
const LINE_HOST = 'p, li, blockquote, td, th, dd, dt, figcaption, h1, h2, h3, h4, h5, h6, pre, div';

/** Draw (or move) the rule above the last-clicked sentence of `chapterIndex`, if it is the one showing. */
export function applyLastClickLine(viewer: HTMLElement | null, lastClick: LastClick | null, chapterIndex: number) {
    if (!viewer) return;
    viewer.querySelectorAll('.last-click-line').forEach((el) => el.remove());
    viewer.querySelectorAll('.last-click-host').forEach((el) => el.classList.remove('last-click-host'));
    if (!lastClick || lastClick.chapterIndex !== chapterIndex) return;
    const el = viewer.querySelector<HTMLElement>(`[data-sentence="${CSS.escape(String(lastClick.sentenceIndex))}"]`);
    if (!el) return;
    const line = document.createElement('span');
    line.className = 'last-click-line';
    line.setAttribute('aria-hidden', 'true');
    line.title = 'Where you last double-clicked';
    // A converted PDF's text lives in pdf2htmlEX's scaled, clipped line boxes,
    // where a block child is invisible: pin the rule to the page instead.
    const pc = el.closest<HTMLElement>('.pc');
    if (pc) {
        const pcRect = pc.getBoundingClientRect();
        const first = el.getClientRects()[0] || el.getBoundingClientRect();
        const clip = el.closest('.c');
        const rightEdge = clip ? clip.getBoundingClientRect().right : pcRect.right - 36;
        const g = lastClickLineGeometry(pcRect, pc.offsetWidth, first, rightEdge);
        line.classList.add('fixed');
        line.style.top = `${g.top}px`;
        line.style.left = `${g.left}px`;
        line.style.width = `${g.width}px`;
        pc.appendChild(line);
        return;
    }
    // Just before the sentence, floated out of the flow (position: absolute,
    // top auto) so it hangs over the gap above the sentence's first line and
    // moves nothing. The enclosing block is made the containing block so the
    // rule runs the width of the column, not the whole viewer.
    el.parentElement?.closest(LINE_HOST)?.classList.add('last-click-host');
    el.before(line);
}

interface Options {
    bookId: string;
    viewerRef: React.RefObject<HTMLElement | null>;
    chapterIndex: number;
    loadingChapter: boolean;
}

export function useLastClick({ bookId, viewerRef, chapterIndex, loadingChapter }: Options) {
    const [lastClick, setLastClick] = useState<LastClick | null>(null);
    const lastClickRef = useRef<LastClick | null>(null);
    lastClickRef.current = lastClick;

    // Local copy first, then the account's — which wins unless this browser has a newer one.
    useEffect(() => {
        if (!bookId) return;
        let cancelled = false;
        const local = store.getJSON<LastClick | null>(keyFor(bookId), null);
        const current = local && Number.isInteger(local.chapterIndex) ? local : null;
        setLastClick(current);
        void API.getLastClick(bookId).then((remote) => {
            if (cancelled || !remote || !Number.isInteger(remote.chapterIndex)) return;
            const localAt = current?.at ? Date.parse(current.at) : 0;
            if (Date.parse(remote.at || '') >= localAt) {
                store.setJSON(keyFor(bookId), remote);
                setLastClick(remote);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [bookId]);

    // The rule follows the chapter on screen.
    useEffect(() => {
        if (loadingChapter) return;
        applyLastClickLine(viewerRef.current, lastClick, chapterIndex);
    }, [viewerRef, lastClick, chapterIndex, loadingChapter]);

    const set = useCallback(
        (chapter: number, sentenceIndex: number) => {
            if (!bookId) return;
            const next: LastClick = { chapterIndex: chapter, sentenceIndex, at: new Date().toISOString() };
            store.setJSON(keyFor(bookId), next);
            setLastClick(next);
            void API.saveLastClick(bookId, { chapterIndex: chapter, sentenceIndex }).catch(() => undefined);
        },
        [bookId],
    );

    return { lastClick, set };
}
