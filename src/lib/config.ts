// Where the two backends live, from this browser's point of view.
//
// The Express host (server/server.js) and the Vite dev server both put the
// library backend on this origin under /api + /library, and the TTS backend
// under /tts. That keeps every request same-origin — no CORS, and pojo's
// session cookie travels automatically. Either can be pointed elsewhere with
// a build-time env var if you'd rather talk to a backend directly.

import { store } from './storage';

export const LIBRARY_BASE =(import.meta.env.VITE_LIBRARY_URL ?? '').replace(/\/$/, '');
export const TTS_BASE = (import.meta.env.VITE_TTS_URL ?? '/tts').replace(/\/$/, '');

export const APP_NAME = 'Bkr2';

/** A path on the library backend. */
export const lib = (p: string) => `${LIBRARY_BASE}${p}`;
/** A path on the TTS backend. */
export const tts = (p: string) => `${TTS_BASE}${p}`;

export const isLocalhost = () =>
    typeof location !== 'undefined' &&
    (location.hostname === 'localhost' || location.hostname === '127.0.0.1');

export function setPageTitle(pageTitle?: string) {
    document.title = pageTitle ? `${pageTitle} - ${APP_NAME}` : APP_NAME;
}

/** Generated-avatar style, shared by the reader, characters flyout and casting page. */
export const AvatarStyle = {
    OPTIONS: [
        { id: 'portrait', label: 'Portrait' },
        { id: 'cameo', label: 'Victorian cameo' },
        { id: 'monogram', label: 'Monogram' },
    ] as const,
    get(): string {
        const v = store.get('avatar-style');
        return this.OPTIONS.some((o) => o.id === v) ? (v as string) : 'portrait';
    },
    set(v: string) {
        store.set('avatar-style', v);
    },
    url(bookId: string, name: string): string {
        return lib(
            `/api/books/${encodeURIComponent(bookId)}/characters/generated-avatar` +
                `?name=${encodeURIComponent(name)}&style=${encodeURIComponent(this.get())}`,
        );
    },
    /**
     * Re-point every already-rendered generated avatar at the current style,
     * so switching doesn't need a page reload (and can't interrupt playback).
     */
    refreshRendered() {
        document.querySelectorAll<HTMLImageElement>('img[src*="generated-avatar"]').forEach((img) => {
            try {
                const u = new URL(img.src, location.origin);
                u.searchParams.set('style', this.get());
                img.src = u.toString();
            } catch {
                /* leave anything unparseable alone */
            }
        });
    },
};
