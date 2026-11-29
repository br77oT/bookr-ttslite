import { describe, expect, it } from 'vitest';
import { dayLabel, logDays, rankDay, splitDays, toggleMark } from './readingLog';
import type { BookSummary } from './types';

const book = (id: string) => ({ id, title: id }) as BookSummary;
const act = (bookId: string, seconds: number, opens = 0) => ({ bookId, seconds, opens });

describe('readingLog', () => {
    it('lists today and the three days before, from local midnight', () => {
        const days = logDays(new Date(2026, 9, 14, 15, 30));
        expect(days.map((d) => d.key)).toEqual(['2026-10-14', '2026-10-13', '2026-10-12', '2026-10-11']);
        expect(days[1].sinceHour).toBe('2026-10-13T00');
        expect(new Date(days[0].since).getHours()).toBe(0);
    });

    it('labels today and yesterday by name', () => {
        const now = new Date(2026, 9, 14, 9);
        const days = logDays(now);
        expect(dayLabel(days[0], now)).toBe('Today');
        expect(dayLabel(days[1], now)).toBe('Yesterday');
        expect(dayLabel(days[2], now)).not.toBe('Yesterday');
    });

    it('splits cumulative windows into single days', () => {
        const today = [act('a', 100, 1)];
        const sinceYesterday = [act('a', 160, 2), act('b', 50, 1)];
        const days = splitDays([today, sinceYesterday]);
        expect(days[0]).toEqual([act('a', 100, 1)]);
        expect(days[1]).toEqual([act('a', 60, 1), act('b', 50, 1)]);
    });

    it('drops a book with nothing left on that day', () => {
        expect(splitDays([[act('a', 100, 1)], [act('a', 100, 1)]])[1]).toEqual([]);
    });

    it('ranks pinned first, then by time read, hidden last', () => {
        const live = ['a', 'b', 'c', 'd'].map(book);
        const rows = [act('a', 10), act('b', 300), act('c', 200), act('d', 900)];
        const ranked = rankDay(rows, live, { pinned: ['a'], hidden: ['d'] });
        expect(ranked.map((r) => r.book.id)).toEqual(['a', 'b', 'c', 'd']);
        expect(ranked[0].pinned).toBe(true);
        expect(ranked[3].hidden).toBe(true);
        expect(rankDay(rows, live, undefined).map((r) => r.book.id)).toEqual(['d', 'b', 'c', 'a']);
    });

    it('leaves out books no longer in the library', () => {
        expect(rankDay([act('gone', 50)], [book('a')], undefined)).toEqual([]);
    });

    it('pinning un-hides, hiding un-pins, and toggling twice clears the day', () => {
        const now = new Date(2026, 9, 14);
        let m = toggleMark({}, '2026-10-14', 'a', 'hidden', now);
        expect(m['2026-10-14']).toEqual({ hidden: ['a'], pinned: [] });
        m = toggleMark(m, '2026-10-14', 'a', 'pinned', now);
        expect(m['2026-10-14']).toEqual({ pinned: ['a'], hidden: [] });
        m = toggleMark(m, '2026-10-14', 'a', 'pinned', now);
        expect(m).toEqual({});
    });

    it('forgets marks older than a month', () => {
        const old = { '2026-08-01': { pinned: ['x'], hidden: [] } };
        expect(toggleMark(old, '2026-10-14', 'a', 'pinned', new Date(2026, 9, 14))).toEqual({ '2026-10-14': { pinned: ['a'], hidden: [] } });
    });
});
