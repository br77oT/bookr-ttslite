// Pure formatting helpers for the Book panel (port of the statics on
// ReaderBookInfo in public/js/reader-bookinfo.js).

import type { BookInfo } from './types';

export const RATING_WORDS = ['', 'Not for me', 'Meh', 'Good', 'Great', 'Loved it'];

/** The word for a 1–5 rating; '' for none / out of range. */
export function ratingWord(rating: number | null | undefined): string {
    const n = Number(rating);
    return Number.isInteger(n) && n >= 1 && n <= 5 ? RATING_WORDS[n] : '';
}

/** The first plausible year in a free-text publish date ("2008", "March 2008", "2008-03-01"). */
export function yearOf(value: unknown): string | null {
    const m = String(value || '').match(/\b(1[4-9]\d{2}|20\d{2})\b/);
    return m ? m[1] : null;
}

/** The year download sites bake into a filename: "(2008, Publisher)" or "-- 2008 --". */
export function filenameYear(name: unknown): string | null {
    const m = String(name || '').match(/\((1[4-9]\d{2}|20\d{2})[,)]|--\s*(1[4-9]\d{2}|20\d{2})\s*--/);
    const year = m && (m[1] || m[2]);
    return year && Number(year) <= new Date().getFullYear() + 1 ? year : null;
}

/** The year shown in the byline: the publish date first, then the filename. */
export function bookYear(info: Pick<BookInfo, 'publishDate' | 'originalFilename'>): string | null {
    return yearOf(info.publishDate) || filenameYear(info.originalFilename);
}

/** What to ask the web about this book: title, author and the year if known. */
export function bookQuery(info: Pick<BookInfo, 'title' | 'author' | 'publishDate' | 'originalFilename'>): string {
    return [`"${info.title}"`, info.author, bookYear(info), 'book'].filter(Boolean).join(' ');
}

export function fmtNum(n: number | string): string {
    return Number(n).toLocaleString();
}

export function fmtBytes(n: unknown): string | null {
    const v0 = Number(n);
    if (!Number.isFinite(v0) || v0 <= 0) return null;
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let v = v0;
    while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
    }
    return `${i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

/** "27 Sep 2026", or with the time. Null for anything that is not a date. */
export function fmtDate(value: unknown, withTime = false): string | null {
    if (!value) return null;
    const d = new Date(value as string);
    if (Number.isNaN(d.getTime())) return null;
    // A bare year ("2008") parses as a date but is only a year — keep it as-is.
    if (/^\d{4}$/.test(String(value).trim())) return String(value).trim();
    // mm/dd/yyyy, whatever the browser's locale
    const opts: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' };
    if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleString('en-US', opts);
}

/** "today", "yesterday", "12 days ago" ("in 3 days" for a future date), by calendar day. Null for a bare year or junk. */
export function fmtAgo(value: unknown, now: Date = new Date()): string | null {
    if (!value || /^\d{4}$/.test(String(value).trim())) return null;
    const d = new Date(value as string);
    if (Number.isNaN(d.getTime())) return null;
    const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
    const n = Math.round((day(now) - day(d)) / 86400000);
    if (n === 0) return 'today';
    if (n === 1) return 'yesterday';
    if (n === -1) return 'tomorrow';
    const abs = Math.abs(n).toLocaleString('en-US');
    return n > 0 ? `${abs} days ago` : `in ${abs} days`;
}

/** Merge new tags into the list, case-insensitively, keeping the first spelling. */
export function mergeTags(tags: string[], raw: string): string[] {
    const parts = raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    const have = new Set(tags.map((t) => t.toLowerCase()));
    const next = [...tags];
    for (const t of parts) {
        if (!have.has(t.toLowerCase())) {
            have.add(t.toLowerCase());
            next.push(t);
        }
    }
    return next;
}
