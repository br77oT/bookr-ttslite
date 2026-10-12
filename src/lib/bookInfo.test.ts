import { describe, expect, it } from 'vitest';
import { bookQuery, bookYear, filenameYear, fmtBytes, fmtDate, mergeTags, ratingWord, yearOf } from './bookInfo';

describe('filenameYear', () => {
    it('reads the "(year, publisher)" form', () => {
        expect(filenameYear('Dune (2008, Ace) [Z-Library].epub')).toBe('2008');
        expect(filenameYear('Dune (1965).epub')).toBe('1965');
    });
    it('reads the "-- year --" form', () => {
        expect(filenameYear('Herbert, Frank -- 1965 -- Dune.pdf')).toBe('1965');
    });
    it('ignores future years and non-years', () => {
        expect(filenameYear('Book (2999).epub')).toBeNull();
        expect(filenameYear('Book (1234).epub')).toBeNull();
        expect(filenameYear('Book 2008.epub')).toBeNull();
        expect(filenameYear(null)).toBeNull();
    });
});

describe('yearOf / bookYear', () => {
    it('finds a year in a free-text date', () => {
        expect(yearOf('March 2008')).toBe('2008');
        expect(yearOf('2008-03-01')).toBe('2008');
        expect(yearOf('')).toBeNull();
    });
    it('prefers the publish date, then the filename', () => {
        expect(bookYear({ publishDate: '2010', originalFilename: 'x (2008).epub' })).toBe('2010');
        expect(bookYear({ publishDate: null, originalFilename: 'x (2008).epub' })).toBe('2008');
    });
});

describe('ratingWord', () => {
    it('maps 1–5 to words and anything else to empty', () => {
        expect(ratingWord(1)).toBe('Not for me');
        expect(ratingWord(3)).toBe('Good');
        expect(ratingWord(5)).toBe('Loved it');
        expect(ratingWord(0)).toBe('');
        expect(ratingWord(6)).toBe('');
        expect(ratingWord(undefined)).toBe('');
    });
});

describe('bookQuery', () => {
    it('quotes the title and appends author, year and "book"', () => {
        expect(bookQuery({ title: 'Dune', author: 'Frank Herbert', publishDate: '1965', originalFilename: null })).toBe('"Dune" Frank Herbert 1965 book');
        expect(bookQuery({ title: 'Dune', author: null, publishDate: null, originalFilename: null })).toBe('"Dune" book');
    });
});

describe('fmtBytes / fmtDate', () => {
    it('formats sizes', () => {
        expect(fmtBytes(0)).toBeNull();
        expect(fmtBytes(512)).toBe('512 B');
        expect(fmtBytes(1536)).toBe('1.5 KB');
        expect(fmtBytes(150 * 1024 * 1024)).toBe('150 MB');
    });
    it('keeps a bare year and rejects junk', () => {
        expect(fmtDate('2008')).toBe('2008');
        expect(fmtDate('not a date')).toBeNull();
        expect(fmtDate(null)).toBeNull();
    });
});

describe('mergeTags', () => {
    it('adds comma-separated tags without case duplicates', () => {
        expect(mergeTags(['Sci-fi'], 'sci-FI, classic , ')).toEqual(['Sci-fi', 'classic']);
        expect(mergeTags([], '')).toEqual([]);
    });
});
