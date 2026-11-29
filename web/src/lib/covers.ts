// Cover thumbnails — the one place that knows how to ask for a cover at the
// size it is actually drawn at. Port of coverThumb / coverSrcset from
// public/js/api.js and the Covers helper in public/js/covers.js.
//
// A book's coverUrl points at the full-size scan. A browser squeezing that
// into a tile leaves moiré and ringing; the library backend keeps properly
// resampled copies beside it as cover-<w>.jpg (120 / 360 / 720 pre-made, any
// other width on demand). Callers fall back to the full cover on error, so a
// book imported seconds ago — before its thumbs were written — still shows.

export interface HasCover {
    coverUrl?: string | null;
}

/** The pre-resampled cover at `size` px wide, or null for a book without a cover. */
export function coverThumb(book: HasCover, size = 360): string | null {
    return book.coverUrl ? book.coverUrl.replace(/cover\.jpg$/, `cover-${size}.jpg`) : null;
}

/** srcset over the three pre-resampled sizes, so a 2x screen gets the 720 and a small row the 120. */
export function coverSrcset(book: HasCover): string {
    return book.coverUrl ? `${coverThumb(book, 120)} 120w, ${coverThumb(book, 360)} 360w, ${coverThumb(book, 720)} 720w` : '';
}

const STEP = 30;
const MAX = 720;

/** The canonical source width to ask for, for a cover drawn `cssPx` wide. */
export function coverWidth(cssPx: number): number {
    const dev = (cssPx || 0) * (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    return Math.min(MAX, Math.max(STEP, Math.ceil(dev / STEP) * STEP));
}

/** That cover's URL at that drawn size (library covers and scanned-file covers alike). */
export function coverAt(url: string | null | undefined, cssPx: number): string | null | undefined {
    if (!url) return url;
    const w = coverWidth(cssPx);
    if (/cover\.jpg$/.test(url)) return url.replace(/cover\.jpg$/, `cover-${w}.jpg`);
    if (/^\/api\/fs\/cover\//.test(url)) return `${url}${url.includes('?') ? '&' : '?'}w=${w}`;
    return url;
}

/**
 * Point an existing <img> at the thumbs with a fallback to the full cover
 * (the imperative form, for DOM the app builds outside React).
 */
export function setCoverImg(img: HTMLImageElement | null, book: HasCover, sizes: string) {
    if (!img || !book.coverUrl) return;
    const full = book.coverUrl;
    img.srcset = coverSrcset(book);
    img.sizes = sizes;
    img.src = coverThumb(book, 360) || full;
    img.onerror = () => {
        img.onerror = null;
        img.removeAttribute('srcset');
        img.removeAttribute('sizes');
        img.src = full;
    };
}
