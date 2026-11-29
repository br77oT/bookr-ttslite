// Modifier-click conventions that work on every link in the app. Port of the
// background-tab and bottom-shelf helpers at the end of public/js/api.js.
//
//   Ctrl+Alt+click (Cmd+Alt on Mac)    open the link in a background tab
//   Ctrl+Shift+click (Cmd+Shift)       pin the book behind a /reader/<slug>
//                                      link to the bottom shelf
//
// Both are installed once, on document in the capture phase, so they run
// before React Router's own click handling and can stop it.

import { API } from './api';
import { appToast } from './toast';
import { displayTitle } from './titles';

export const IS_MAC_PLATFORM = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

// ---- Background tabs -------------------------------------------------------

/** True when a click carries the background-tab modifiers. */
export function isBackgroundClick(e: MouseEvent | React.MouseEvent | null | undefined): boolean {
    return !!(e && e.altKey && (IS_MAC_PLATFORM ? e.metaKey : e.ctrlKey));
}

/**
 * A synthetic modifier-click on a link is the only way a page can ask the
 * browser for an unfocused tab: window.open always focuses the new tab. Must
 * run inside the user's own click so the popup blocker allows it.
 */
export function openBackgroundTab(url: string) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.dispatchEvent(
        new MouseEvent('click', {
            bubbles: false,
            cancelable: true,
            view: window,
            ctrlKey: !IS_MAC_PLATFORM,
            metaKey: IS_MAC_PLATFORM,
        }),
    );
    a.remove();
}

/**
 * Make every real link on the page honour Ctrl+Alt+click. A plain Ctrl+click
 * already opens a background tab natively, but adding Alt makes Chrome
 * *download* the link target instead, so the click is intercepted here.
 * Skipped for in-page links (href="#…") and for links inside a `.select-mode`
 * container, where a click toggles selection.
 */
export function installBackgroundLinkClicks() {
    document.addEventListener(
        'click',
        (e) => {
            if (!isBackgroundClick(e)) return;
            const link = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]');
            if (!link || !/^https?:/.test(link.href) || link.target === '_blank') return;
            if ((link.getAttribute('href') || '').startsWith('#')) return;
            if (link.closest('.select-mode')) return;
            e.preventDefault();
            e.stopPropagation();
            openBackgroundTab(link.href);
        },
        true,
    );
}

// ---- Bottom shelf ----------------------------------------------------------

export interface BottomShelfChange {
    bookId: string;
    bottomShelfAt: string | null;
    title?: string | null;
}

/** Ctrl+Shift+click (Cmd+Shift on Mac) on a book anywhere pins it to the bottom shelf. */
export function isBottomShelfClick(e: MouseEvent | React.MouseEvent | null | undefined): boolean {
    return !!(e && e.shiftKey && !e.altKey && (IS_MAC_PLATFORM ? e.metaKey : e.ctrlKey));
}

const BOTTOM_TITLE_ON = 'Remove from bottom shelf';
const BOTTOM_TITLE_OFF = "Pin to bottom shelf — the row of books you're reading now (Ctrl+Shift+click a book does the same)";

/**
 * Pin or unpin, toast the outcome, and tell the page (`bottom-shelf-change`
 * on document, detail {bookId, bottomShelfAt, title}) so cards, tiles and the
 * reader's flyout can update without a reload. `ref` may be an id or a slug.
 */
export async function setBottomShelf(ref: string, on: boolean, title?: string | null) {
    let r: Awaited<ReturnType<typeof API.setBookBottomShelf>>;
    try {
        r = await API.setBookBottomShelf(ref, on);
    } catch (err) {
        appToast('Could not update the bottom shelf: ' + (err as Error).message);
        return null;
    }
    const name = displayTitle(title || r.title || '');
    const label = name ? `“${name}”` : 'Book';
    if (on) appToast(r.changed ? `${label} pinned to the bottom shelf` : `${label} is already on the bottom shelf`);
    else appToast(`${label} removed from the bottom shelf`);
    document.querySelectorAll<HTMLElement>(`.book-card[data-book-id="${CSS.escape(r.bookId)}"]`).forEach((card) => {
        card.classList.toggle('on-bottom', !!r.bottomShelfAt);
        const btn = card.querySelector<HTMLElement>('.book-bottom');
        if (btn) btn.title = r.bottomShelfAt ? BOTTOM_TITLE_ON : BOTTOM_TITLE_OFF;
    });
    document.dispatchEvent(
        new CustomEvent<BottomShelfChange>('bottom-shelf-change', {
            detail: { bookId: r.bookId, bottomShelfAt: r.bottomShelfAt, title: r.title },
        }),
    );
    return r;
}

/**
 * Make every reader link on the page honour Ctrl+Shift+click: pin the book
 * instead of opening it. Covers grid cards, spines, list rows and the
 * reader's own flyout tiles. Select mode is exempt, like background clicks.
 */
export function installBottomShelfClicks() {
    document.addEventListener(
        'click',
        (e) => {
            if (!isBottomShelfClick(e)) return;
            const link = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]');
            if (!link || link.closest('.select-mode')) return;
            const href = link.getAttribute('href') || '';
            const m = href.match(/^\/reader\/([^/?#]+)/) || href.match(/^\/reader\.html\?(?:.*&)?id=([^&#]+)/);
            if (!m) return;
            e.preventDefault();
            e.stopPropagation();
            const titleEl = link.querySelector('.book-title, .book-name, .lf-title, .spine-title');
            const title = (titleEl && titleEl.textContent?.trim()) || link.title || '';
            void setBottomShelf(decodeURIComponent(m[1]), true, title.split(' — ')[0]);
        },
        true,
    );
}

let installed = false;
/** Install both conventions once per page (App.tsx). */
export function installLinkClicks() {
    if (installed || typeof document === 'undefined') return;
    installed = true;
    installBackgroundLinkClicks();
    installBottomShelfClicks();
}
