import { describe, expect, it } from 'vitest';
import { etaColumns, etaHourWidth, etaMinutes, padColumns, pageSpan, pagesLeft, pagesRemaining, splitLeadingZeros } from './progressLabel';

describe('etaColumns', () => {
    it('writes an under-an-hour countdown with the whole hours field dim', () => {
        // 9 sentences × 5 s = 45 s → 1 min
        expect(etaColumns(9, 5, 2)).toEqual({ sign: '-', dim: '00:', lit: '01' });
        // 540 sentences × 5 s = 45 min
        expect(etaColumns(540, 5, 2)).toEqual({ sign: '-', dim: '00:', lit: '45' });
    });

    it('lights the hours once there are any, padding to the column width', () => {
        // 792 × 5 s = 66 min
        expect(etaColumns(792, 5, 2)).toEqual({ sign: '-', dim: '0', lit: '1:06' });
        expect(etaColumns(792, 5, 3)).toEqual({ sign: '-', dim: '00', lit: '1:06' });
        // 12 h exactly
        expect(etaColumns(8640, 5, 2)).toEqual({ sign: '-', dim: '', lit: '12:00' });
    });

    it('is empty when nothing remains', () => {
        expect(etaColumns(0, 5, 2)).toBeNull();
        expect(etaColumns(-3, 5, 2)).toBeNull();
    });

    it('follows the playback speed', () => {
        expect(etaMinutes(600, 5)).toBe(50);
        expect(etaMinutes(600, 2.5)).toBe(25);
    });
});

describe('etaHourWidth', () => {
    it('is at least two columns', () => {
        expect(etaHourWidth(10, 20, 5)).toBe(2);
    });
    it('widens for a book with 100+ hours left', () => {
        // 100 h = 6000 min = 72000 sentences at 5 s
        expect(etaHourWidth(10, 72000, 5)).toBe(3);
    });
});

describe('padColumns', () => {
    it('separates the padding zeros from the number', () => {
        expect(padColumns(7, 3)).toEqual({ dim: '00', lit: '7' });
        expect(padColumns(123, 3)).toEqual({ dim: '', lit: '123' });
        expect(padColumns(1234, 3)).toEqual({ dim: '', lit: '1234' });
    });
});

describe('pageSpan', () => {
    const base = { totalWords: 8000, totalSentences: 400, cur: 100, tot: 400 };

    it('uses the real page of a PDF against the whole book', () => {
        expect(pageSpan({ ...base, scope: 'book', livePage: 28, totalBookPages: 380, chapter: null })).toEqual({ at: 28, total: 380 });
    });

    it('places the page inside the chapter own range', () => {
        const chapter = { startPage: 20, endPage: 39 };
        expect(pageSpan({ ...base, scope: 'chapter', livePage: 28, totalBookPages: 380, chapter })).toEqual({ at: 9, total: 20 });
        // clamped to the range when the sentence sits just outside it
        expect(pageSpan({ ...base, scope: 'chapter', livePage: 45, totalBookPages: 380, chapter })).toEqual({ at: 20, total: 20 });
    });

    it('falls back to the words-per-page estimate without pages', () => {
        // 8000 words / 400 sentences = 20 words per sentence → 400 sentences = 20 pages
        const span = pageSpan({ ...base, scope: 'book', livePage: null, totalBookPages: 0, chapter: null });
        expect(span).toEqual({ at: 6, total: 20 });
        expect(pagesLeft(span!)).toBe(14);
    });

    it('is null for an empty section', () => {
        expect(pageSpan({ ...base, cur: 0, tot: 0, scope: 'chapter', livePage: null, totalBookPages: 0, chapter: null })).toBeNull();
    });
});

describe('pagesRemaining', () => {
    it('rounds a part-page up and never reports zero for something left', () => {
        expect(pagesRemaining(1, 8000, 400)).toBe(1);
        expect(pagesRemaining(0, 8000, 400)).toBe(0);
    });
    it('assumes 20 words a sentence when the book has no totals', () => {
        expect(pagesRemaining(40, 0, 0)).toBe(2);
    });
});

describe('splitLeadingZeros', () => {
    it('dims whole zero fields and the padding of the first lit field', () => {
        expect(splitLeadingZeros('00:19')).toEqual({ dim: '00:', rest: '19' });
        expect(splitLeadingZeros('00:05')).toEqual({ dim: '00:', rest: '05' });
        expect(splitLeadingZeros('02:13')).toEqual({ dim: '0', rest: '2:13' });
        expect(splitLeadingZeros('12:13')).toEqual({ dim: '', rest: '12:13' });
        expect(splitLeadingZeros('00:00:07')).toEqual({ dim: '00:00:', rest: '07' });
    });
});
