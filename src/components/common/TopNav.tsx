import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { API } from '../../lib/api';

// Shared top navigation bar, ported from pojo's js/topnav.js:
// Book viewer | Recent | Library | Files | Arrange | Bookmarks | Sharing.
const LINKS = [
    { label: 'Book viewer', href: '/reader', id: 'reader' },
    { label: 'Recent', href: '/#recent', id: 'home' },
    { label: 'Library', href: '/library', id: 'library' },
    { label: 'Files', href: '/browse', id: 'browse' },
    { label: 'Arrange', href: '/arrange', id: 'arrange' },
    { label: 'Bookmarks', href: '/bookmarks', id: 'bookmarks' },
    // webOnly: sharing is server-only — the Android app has no server to
    // answer /api/sharing, so the tab is hidden there (the app's overlay
    // hides .web-only). Harmless class in a browser.
    { label: 'Sharing', href: '/sharing', id: 'sharing', webOnly: true },
] as const;

export function currentTopNavPage(pathname: string): string | null {
    if (pathname === '/' || pathname === '/index.html') return 'home';
    if (pathname.startsWith('/reader')) return 'reader';
    if (pathname.startsWith('/library')) return 'library';
    if (pathname.startsWith('/browse')) return 'browse';
    if (pathname.startsWith('/arrange')) return 'arrange';
    if (pathname.startsWith('/bookmarks')) return 'bookmarks';
    if (pathname.startsWith('/sharing')) return 'sharing';
    return null;
}

// "Book viewer" opens the most recently opened book; with no books yet it
// falls back to the library. Looked up once per page load.
let readerHrefCache: string | null = null;

export default function TopNav() {
    const { pathname } = useLocation();
    const [readerHref, setReaderHref] = useState(readerHrefCache || '/reader');

    useEffect(() => {
        if (readerHrefCache) return;
        let alive = true;
        API.getRecentBooks(1)
            .then((books) => {
                const b = books && books[0];
                readerHrefCache = b ? `/reader/${b.slug || encodeURIComponent(b.id)}` : '/library';
                if (alive) setReaderHref(readerHrefCache);
            })
            .catch(() => {});
        return () => {
            alive = false;
        };
    }, []);

    // A page framed inside the reader has the reader's rail for navigation.
    if (document.documentElement.classList.contains('embed')) return null;

    const page = currentTopNavPage(pathname);
    return (
        <nav className="topnav" aria-label="Main">
            {LINKS.map((link) => {
                const cls = [link.id === page ? 'topnav-current' : '', 'webOnly' in link && link.webOnly ? 'web-only' : '']
                    .filter(Boolean)
                    .join(' ');
                const href = link.id === 'reader' ? readerHref : link.href;
                // The Files page is still served by the library backend, so it
                // is a full navigation rather than a route.
                if (link.id === 'browse') {
                    return (
                        <a key={link.id} href={href} className={cls || undefined}>
                            {link.label}
                        </a>
                    );
                }
                return (
                    <Link key={link.id} to={href} className={cls || undefined} data-topnav-reader={link.id === 'reader' ? '1' : undefined}>
                        {link.label}
                    </Link>
                );
            })}
        </nav>
    );
}
