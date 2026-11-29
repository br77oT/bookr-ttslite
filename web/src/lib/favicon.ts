/**
 * The tab's favicon becomes the book: the cover, full-bleed on a rounded
 * tile, a brand-yellow bar along the foot and the app mark as a badge in the
 * corner — so a row of reader tabs can be told apart by their icons. Port of
 * setBookFavicon in public/js/reader.js (composited on a canvas; covers are
 * same-origin, so the canvas stays clean and no file has to exist on disk).
 */

export const FAVICON_SIZE = 64;
export const FAVICON_RADIUS = 11;
/** Height of the yellow bar along the foot. */
export const FAVICON_BAR = 9;
/** Diameter of the app-mark badge. */
export const FAVICON_BADGE = 42;

export interface CoverFit {
    scale: number;
    w: number;
    h: number;
    x: number;
    y: number;
}

/** Scale a cover to fill an S×S tile, cropped centred (object-fit: cover). */
export function coverFit(size: number, coverW: number, coverH: number): CoverFit {
    const scale = Math.max(size / coverW, size / coverH);
    const w = coverW * scale;
    const h = coverH * scale;
    return { scale, w, h, x: (size - w) / 2, y: (size - h) / 2 };
}

/** Centre of the badge: tucked into the bottom-right corner. */
export function badgeCenter(size: number, badge: number, pad = 0): { cx: number; cy: number } {
    return { cx: size - pad - badge / 2, cy: size - pad - badge / 2 };
}

/** The cover's pre-resampled thumb, which is what the icon is drawn from. */
export function faviconSourceFor(coverUrl: string): string {
    return coverUrl.replace(/cover\.jpg$/, 'cover-360.jpg');
}

function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = src;
    });
}

export function drawBookFavicon(ctx: CanvasRenderingContext2D, cover: HTMLImageElement, mark: HTMLImageElement | null, yellow: string) {
    const S = FAVICON_SIZE;
    const R = FAVICON_RADIUS;
    // The book is a rounded tile: everything below clips to it
    ctx.beginPath();
    ctx.roundRect(0, 0, S, S, R);
    ctx.clip();
    const fit = coverFit(S, cover.width, cover.height);
    ctx.drawImage(cover, fit.x, fit.y, fit.w, fit.h);
    // Brand-yellow bar along the foot, matching the logo
    ctx.fillStyle = yellow;
    ctx.fillRect(0, S - FAVICON_BAR, S, FAVICON_BAR);
    // A hairline frame so a light cover still reads as a tile
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(1, 1, S - 2, S - 2, R - 1);
    ctx.stroke();
    if (mark) {
        // App mark badge, bottom-right: most of the icon's height, on a dark
        // disc with a light ring, so it reads at 16px while the cover's
        // top-left corner identifies the book.
        const b = FAVICON_BADGE;
        const { cx, cy } = badgeCenter(S, b);
        ctx.fillStyle = 'rgba(14, 22, 40, 0.96)';
        ctx.beginPath();
        ctx.arc(cx, cy, b / 2 + 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, b / 2 + 2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.drawImage(mark, cx - b / 2, cy - b / 2, b, b);
    }
}

/**
 * Composite the icon and install it as the page's favicon. Resolves to a
 * function that puts the original icon links back (the SPA leaves the reader
 * without a page load), or null when the default favicon was left alone.
 */
export async function setBookFavicon(coverUrl: string | null | undefined): Promise<(() => void) | null> {
    if (!coverUrl || typeof document === 'undefined') return null;
    try {
        // Thumb first (small, already resampled), full cover if it's missing
        const cover = await loadImage(faviconSourceFor(coverUrl)).catch(() => loadImage(coverUrl));
        const mark = await loadImage('/favicon-32.png').catch(() => null);
        const c = document.createElement('canvas');
        c.width = c.height = FAVICON_SIZE;
        const ctx = c.getContext('2d');
        if (!ctx) return null;
        const yellow = getComputedStyle(document.documentElement).getPropertyValue('--logo-yellow').trim() || '#F7C51E';
        drawBookFavicon(ctx, cover, mark, yellow);
        const href = c.toDataURL('image/png');
        // Replace the page's icon links with the one composited icon
        const removed = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="alternate icon"]'));
        removed.forEach((l) => l.remove());
        const link = document.createElement('link');
        link.rel = 'icon';
        link.type = 'image/png';
        link.href = href;
        document.head.appendChild(link);
        return () => {
            link.remove();
            removed.forEach((l) => document.head.appendChild(l));
        };
    } catch {
        return null; // default favicon stays
    }
}
