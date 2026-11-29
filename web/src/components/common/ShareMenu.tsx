// Right-click a book → "generate a link I can share". Port of
// public/js/share-menu.js.
//
// Works anywhere a book element is registered with its book (bookRegistry):
// library cards, shelf spines/fronts/piles, the shelf list, and the reader's
// board items. The menu turns the book into a link in one click — it flips
// the share level for you (and switches the public page on, with a confirm,
// if it is off) rather than sending you to /sharing to do it by hand.
//
// Two kinds of link:
//   Public      <origin>/u/<username>?book=<slug> — no account needed
//   Connections <origin>/reader/<slug>            — they sign in, you must be connected
//
// The copied link is left in a selectable box, because navigator.clipboard is
// unavailable over plain http on the LAN (the phone) and a silent failure
// there would look like the feature was broken.
//
// Mounted once (App.tsx).

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { API } from '../../lib/api';
import { announceShareChange, bookOf } from '../../lib/bookRegistry';
import type { BookSummary, ShareLevel, SharingInfo } from '../../lib/types';
import { confirmDialog } from '../../lib/dialog';

export const SHARE_MENU_SEL = '.book-card, .book-spine, .book-front, .book-flat, .shelf-list-row, .board-item';

const slugOf = (b: BookSummary) => b.slug || encodeURIComponent(b.id);

let info: SharingInfo | null = null; // cached GET /api/sharing (username, page state)
async function sharingInfo(): Promise<SharingInfo> {
    if (info) return info;
    try {
        info = await API.getSharing();
    } catch {
        throw new Error('Sharing is not available here');
    }
    return info;
}

// Clipboard first; a plain-http origin (the phone on the LAN) has no
// clipboard API, so fall back to execCommand and then to "copy it yourself".
export async function copyText(text: string): Promise<boolean> {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        /* fall through */
    }
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
    } catch {
        return false;
    }
}

interface Target {
    book: BookSummary;
    x: number;
    y: number;
}

export default function ShareMenu() {
    const [target, setTarget] = useState<Target | null>(null);
    const [status, setStatus] = useState<{ text: string; bad: boolean }>({ text: '', bad: false });
    const [link, setLink] = useState('');
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    const menu = useRef<HTMLDivElement>(null);
    const field = useRef<HTMLInputElement>(null);

    const close = () => {
        setTarget(null);
        setStatus({ text: '', bad: false });
        setLink('');
        setPos(null);
    };

    useEffect(() => {
        const onContext = (e: MouseEvent) => {
            const el = (e.target as Element | null)?.closest?.(SHARE_MENU_SEL) ?? null;
            const book = el && bookOf(el);
            // No book under the pointer (or a text selection the reader may want
            // to act on): leave the browser's own menu alone.
            if (!book) return;
            e.preventDefault();
            setStatus({ text: '', bad: false });
            setLink('');
            setPos(null);
            setTarget({ book, x: e.clientX, y: e.clientY });
        };
        document.addEventListener('contextmenu', onContext);
        return () => document.removeEventListener('contextmenu', onContext);
    }, []);

    // Outside click / Escape / page scroll close it. The menu is
    // position:fixed, so a page scroll would leave it hanging in mid-air — but
    // focusing the link box scrolls *inside* the menu, and that must not shut it.
    useEffect(() => {
        if (!target) return;
        const onOutside = (e: MouseEvent) => {
            if (menu.current && !menu.current.contains(e.target as Node)) close();
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                close();
            }
        };
        const onScroll = (e: Event) => {
            if (menu.current && !menu.current.contains(e.target as Node)) close();
        };
        document.addEventListener('mousedown', onOutside, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('scroll', onScroll, true);
        return () => {
            document.removeEventListener('mousedown', onOutside, true);
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener('scroll', onScroll, true);
        };
    }, [target]);

    // Keep the menu on screen once its size is known.
    useLayoutEffect(() => {
        if (!target || !menu.current || pos) return;
        const w = menu.current.offsetWidth;
        const h = menu.current.offsetHeight;
        setPos({
            left: Math.max(8, Math.min(target.x, window.innerWidth - w - 8)),
            top: Math.max(8, Math.min(target.y, window.innerHeight - h - 8)),
        });
    }, [target, pos]);

    // The finished link: shown, selected and (usually) already on the clipboard
    useEffect(() => {
        if (!link || !field.current) return;
        field.current.focus({ preventScroll: true });
        field.current.select();
    }, [link]);

    const setShare = async (book: BookSummary, level: ShareLevel) => {
        const res = await API.setBookShare(book.id, level);
        book.share = res.share;
        announceShareChange(book.id, res.share);
    };

    async function makeLink(book: BookSummary, level: 'public' | 'connections') {
        try {
            setStatus({ text: 'Working…', bad: false });
            const data = await sharingInfo();
            if (level === 'public' && !data.page.enabled) {
                const ok = await confirmDialog('Your public page is switched off, so a public link would 404.\n\nSwitch the page on and copy the link?');
                if (!ok) {
                    setStatus({ text: '', bad: false });
                    return;
                }
                await API.setSharingPage({ enabled: true });
                data.page.enabled = true;
            }
            if ((book.share || null) !== level) await setShare(book, level);
            const url = level === 'public' ? `${data.page.url}?book=${encodeURIComponent(slugOf(book))}` : `${location.origin}/reader/${slugOf(book)}`;
            const copied = await copyText(url);
            setLink(url);
            setStatus({ text: copied ? 'Link copied to the clipboard' : 'Copy the link below', bad: !copied });
        } catch (err) {
            setStatus({ text: (err as Error).message, bad: true });
        }
    }

    async function stopSharing(book: BookSummary) {
        try {
            setStatus({ text: 'Working…', bad: false });
            await setShare(book, null);
            close();
        } catch (err) {
            setStatus({ text: (err as Error).message, bad: true });
        }
    }

    if (!target) return null;
    const { book } = target;
    return (
        <div
            ref={menu}
            className="share-menu"
            style={pos ? { left: pos.left + 'px', top: pos.top + 'px' } : { left: target.x + 'px', top: target.y + 'px', visibility: 'hidden' }}
        >
            <div className="share-menu-title">{book.title || book.id}</div>
            <button type="button" className="share-menu-item" data-level="public" onClick={() => void makeLink(book, 'public')}>
                <b>Copy public link</b>
                <small>Anyone with the link — also listed on your public page</small>
            </button>
            <button type="button" className="share-menu-item" data-level="connections" onClick={() => void makeLink(book, 'connections')}>
                <b>Copy link for connections</b>
                <small>People you are connected with, once they sign in</small>
            </button>
            {book.share ? (
                <button type="button" className="share-menu-item stop" data-stop="1" onClick={() => void stopSharing(book)}>
                    <b>Stop sharing</b>
                    <small>Currently shared: {book.share}</small>
                </button>
            ) : null}
            <div className={`share-menu-status${status.bad ? ' bad' : ''}`} hidden={!status.text}>
                {status.text}
            </div>
            <div className="share-menu-out" hidden={!link}>
                <input ref={field} type="text" readOnly spellCheck={false} value={link} onClick={(e) => e.currentTarget.select()} />
            </div>
            <Link className="share-menu-link" to="/sharing">
                Connections and public page →
            </Link>
        </div>
    );
}
