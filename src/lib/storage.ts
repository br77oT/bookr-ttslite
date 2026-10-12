// Per-user localStorage namespace.
//
// pojo sets a JS-readable `bkr_uid` cookie at login. Every key written here is
// silently prefixed with "u<id>:" so positions, notes, bookmarks and playback
// settings are per-account on a shared browser. User 1 (the original,
// pre-accounts user) falls back to the old unprefixed keys on read, so nothing
// they had is lost. Not signed in (or no cookie) means no prefix at all.
//
// This is a module rather than a monkey-patch of window.localStorage: every
// call site in the app goes through `store`.

function readUid(): string | null {
    if (typeof document === 'undefined') return null;
    const m = document.cookie.match(/(?:^|; )bkr_uid=([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
}

const uid = readUid();
const prefix = uid ? `u${uid}:` : '';
const legacyFallback = uid === '1';

export const store = {
    get(key: string): string | null {
        try {
            const v = localStorage.getItem(prefix + key);
            if (v !== null) return v;
            return legacyFallback ? localStorage.getItem(key) : null;
        } catch {
            return null;
        }
    },
    set(key: string, value: string | number | boolean) {
        try {
            localStorage.setItem(prefix + key, String(value));
        } catch {
            /* private mode / quota */
        }
    },
    remove(key: string) {
        try {
            localStorage.removeItem(prefix + key);
            if (legacyFallback) localStorage.removeItem(key);
        } catch {
            /* ignore */
        }
    },
    /** The physical key, for `storage` events and one-off raw reads. */
    rawKey(key: string) {
        return prefix + key;
    },

    // --- typed conveniences -------------------------------------------------
    getBool(key: string, fallback = false): boolean {
        const v = this.get(key);
        if (v === null) return fallback;
        return v === 'true' || v === '1';
    },
    getNum(key: string, fallback: number): number {
        const n = parseFloat(this.get(key) ?? '');
        return Number.isFinite(n) ? n : fallback;
    },
    getJSON<T>(key: string, fallback: T): T {
        try {
            const raw = this.get(key);
            if (!raw) return fallback;
            return JSON.parse(raw) as T;
        } catch {
            return fallback;
        }
    },
    setJSON(key: string, value: unknown) {
        this.set(key, JSON.stringify(value));
    },
};

/** Reading progress for a book from this browser's saved position. */
export function getBookProgress(bookId: string): number {
    const data = store.getJSON<{ progressPercent?: number; absolutePosition?: number; totalSentences?: number } | null>(
        `reader-position-${bookId}`,
        null,
    );
    if (!data) return 0;
    if (typeof data.progressPercent === 'number') return data.progressPercent;
    if (data.absolutePosition && data.totalSentences) {
        return Math.round((data.absolutePosition / data.totalSentences) * 100);
    }
    return 0;
}
