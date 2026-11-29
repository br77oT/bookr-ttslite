import { store } from './storage';
import type { ActivityBook, BookSummary } from './types';

/** How many days the Reading log shows, today first. */
export const READING_LOG_DAYS = 4;
/** localStorage: per-day pins and hides, { 'YYYY-MM-DD': { pinned, hidden } }. */
export const READING_LOG_MARKS_KEY = 'reading-log-marks';
/** Marks older than this many days are dropped on save. */
const MARKS_KEEP_DAYS = 30;

const p2 = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' in local time. */
export function dayKey(d: Date): string {
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

export interface LogDay {
    key: string;
    /** Local midnight that starts the day. */
    start: Date;
    /** activity/top's boundaries for "since this day began". */
    since: string;
    sinceHour: string;
}

/** Today and the days before it, newest first, each from local midnight. */
export function logDays(now: Date = new Date(), n = READING_LOG_DAYS): LogDay[] {
    return Array.from({ length: n }, (_, i) => {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        return { key: dayKey(start), start, since: start.toISOString(), sinceHour: `${dayKey(start)}T00` };
    });
}

/** 'Today' / 'Yesterday' / 'Mon 12' — short enough for a narrow column's heading. */
export function dayLabel(day: LogDay, now: Date = new Date()): string {
    const today = dayKey(now);
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (day.key === today) return 'Today';
    if (day.key === dayKey(y)) return 'Yesterday';
    return `${day.start.toLocaleDateString(undefined, { weekday: 'short' })} ${day.start.getDate()}`;
}

/**
 * activity/top only answers "since X", so each day is the difference of two
 * cumulative windows: since[i] (this day onward) minus since[i-1] (the next
 * day onward). `cumulative` is newest first, matching logDays.
 */
export function splitDays(cumulative: ActivityBook[][]): ActivityBook[][] {
    return cumulative.map((rows, i) => {
        const later = new Map((i ? cumulative[i - 1] : []).map((r) => [r.bookId, r]));
        return rows
            .map((r) => {
                const l = later.get(r.bookId);
                return { bookId: r.bookId, opens: r.opens - (l?.opens || 0), seconds: r.seconds - (l?.seconds || 0) };
            })
            .filter((r) => r.opens > 0 || r.seconds > 0);
    });
}

export interface DayMarks {
    pinned: string[];
    hidden: string[];
}

export type LogMarks = Record<string, DayMarks>;

export const loadMarks = (): LogMarks => store.getJSON<LogMarks>(READING_LOG_MARKS_KEY, {});

/** Pin or hide a book for one day; pinning un-hides it and hiding un-pins it. */
export function toggleMark(marks: LogMarks, day: string, bookId: string, kind: keyof DayMarks, now: Date = new Date()): LogMarks {
    const cur = marks[day] || { pinned: [], hidden: [] };
    const other: keyof DayMarks = kind === 'pinned' ? 'hidden' : 'pinned';
    const on = !cur[kind].includes(bookId);
    const next = { ...cur };
    next[kind] = on ? [...cur[kind], bookId] : cur[kind].filter((id) => id !== bookId);
    if (on) next[other] = cur[other].filter((id) => id !== bookId);
    const cutoff = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - MARKS_KEEP_DAYS));
    const out: LogMarks = {};
    for (const [k, v] of Object.entries({ ...marks, [day]: next })) {
        if (k >= cutoff && (v.pinned.length || v.hidden.length)) out[k] = v;
    }
    return out;
}

export interface LogRow {
    book: BookSummary;
    stats: ActivityBook;
    pinned: boolean;
    hidden: boolean;
}

/**
 * One day's column: pinned books first (in pin order), then the rest by time
 * listened (opens break ties), then the hidden ones at the end.
 */
export function rankDay(rows: ActivityBook[], live: BookSummary[], marks: DayMarks | undefined): LogRow[] {
    const byId = new Map(live.map((b) => [b.id, b]));
    const pinned = marks?.pinned || [];
    const hidden = new Set(marks?.hidden || []);
    const group = (r: ActivityBook) => (pinned.includes(r.bookId) ? 0 : hidden.has(r.bookId) ? 2 : 1);
    return rows
        .filter((r) => byId.has(r.bookId))
        .sort((x, y) => {
            const gx = group(x);
            const gy = group(y);
            if (gx !== gy) return gx - gy;
            if (gx === 0) return pinned.indexOf(x.bookId) - pinned.indexOf(y.bookId);
            return y.seconds - x.seconds || y.opens - x.opens;
        })
        .map((r) => ({ book: byId.get(r.bookId) as BookSummary, stats: r, pinned: group(r) === 0, hidden: group(r) === 2 }));
}
