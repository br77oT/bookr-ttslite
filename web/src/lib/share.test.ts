import { describe, expect, it } from 'vitest';
import { bestMode, coverageText, genLabel, missingFor, parseExportFilename, repoSlug, summaryText } from './share';

describe('parseExportFilename', () => {
    it('reads the quoted filename', () => {
        expect(parseExportFilename('attachment; filename="dune.zip"')).toBe('dune.zip');
    });
    it('falls back when the header is missing or unquoted', () => {
        expect(parseExportFilename(null)).toBe('book.zip');
        expect(parseExportFilename('attachment; filename=dune.zip')).toBe('book.zip');
        expect(parseExportFilename('', 'x.zip')).toBe('x.zip');
    });
});

describe('repoSlug', () => {
    it('slugs a title to lowercase dashes, trimmed to 60', () => {
        expect(repoSlug('The Art of War: A Study!')).toBe('the-art-of-war-a-study');
        expect(repoSlug('')).toBe('book');
        expect(repoSlug('a'.repeat(80)).length).toBe(60);
    });
});

describe('coverage', () => {
    const preview = { chapters: 10, withAudio: 4, coverage: { single: 4, quote: 0, multivoice: 2 } };
    it('picks the best-covered mode', () => {
        expect(bestMode(preview.coverage)).toBe('multivoice');
        expect(bestMode({ single: 0, quote: 0, multivoice: 0 })).toBe('none');
        expect(bestMode(undefined)).toBe('none');
    });
    it('counts missing sections per mode', () => {
        expect(missingFor('single', preview)).toEqual({ total: 10, cov: 4, missing: 6 });
        expect(missingFor('none', preview).missing).toBe(0);
    });
    it('describes coverage, the no-voices case and text-only', () => {
        expect(coverageText('single', preview, false)).toBe('4 of 10 sections have single-voice audio — 6 still to render.');
        expect(coverageText('single', { ...preview, coverage: { single: 10, quote: 0, multivoice: 0 } }, false)).toBe('All 10 sections already have single-voice audio.');
        expect(coverageText('single', preview, true)).toMatch(/No local \(Piper\) voices/);
        expect(coverageText('none', preview, false)).toBe('');
    });
    it('formats the summary and generate label', () => {
        expect(summaryText({ chapters: 1, withAudio: 0 })).toBe('1 section, 0 with audio.');
        expect(summaryText({ chapters: 3, withAudio: 2, audioBytes: 1048576 * 1.25 })).toBe('3 sections, 2 with audio (1.3 MB).');
        expect(genLabel(1)).toBe('Generate the 1 missing section before sharing');
        expect(genLabel(2)).toBe('Generate the 2 missing sections before sharing');
    });
});
