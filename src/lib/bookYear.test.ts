import { describe, expect, it } from 'vitest';
import { bookPublicationYear } from './bookYear';

describe('bookPublicationYear', () => {
    it('prefers publishDate, reading the first plausible year out of it', () => {
        expect(bookPublicationYear({ publishDate: '2008' })).toBe('2008');
        expect(bookPublicationYear({ publishDate: 'March 1999' })).toBe('1999');
        expect(bookPublicationYear({ publishDate: '2019-05-01', originalFilename: 'x (2001, Pub).epub' })).toBe('2019');
    });

    it('reads "(2008," and "-- 2019 --" from the filename', () => {
        expect(bookPublicationYear({ originalFilename: 'Altered Carbon (2008, Victor Gollancz).epub' })).toBe('2008');
        expect(bookPublicationYear({ originalFilename: 'Something (1977).pdf' })).toBe('1977');
        expect(bookPublicationYear({ originalFilename: 'Author -- Title -- 2019 -- Pub.epub' })).toBe('2019');
    });

    it('ignores bare numbers in a filename', () => {
        expect(bookPublicationYear({ originalFilename: 'Conspiracies of 1800 and 1802.pdf' })).toBeNull();
        expect(bookPublicationYear({ originalFilename: 'Report 2015 final.pdf' })).toBeNull();
    });

    it('rejects years in the future and odd dates', () => {
        expect(bookPublicationYear({ originalFilename: 'Future (2090, Nobody).epub' }, 2026)).toBeNull();
        expect(bookPublicationYear({ originalFilename: 'Next year (2027).epub' }, 2026)).toBe('2027');
        expect(bookPublicationYear({ publishDate: 'unknown' })).toBeNull();
        expect(bookPublicationYear(null)).toBeNull();
        expect(bookPublicationYear({})).toBeNull();
    });
});
