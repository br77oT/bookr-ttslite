import { describe, expect, it } from 'vitest';
import { averages, buildRows, fmtMinutes, mainChapters, sectionsFor, totals, type AnalysisRow } from './bookAnalysis';
import type { Chapter, TocItem } from './types';

const toc: TocItem[] = [
    { title: 'Intro', href: 'ch01.html#top', level: 0, children: [
        { title: 'A', href: 'ch01.html#a', level: 1 },
        { title: 'B', href: 'ch01.html#b', level: 1, children: [{ title: 'B1', href: 'ch01.html#b1', level: 2 }] },
    ] },
    { title: 'Next', href: 'ch02.html', level: 0 },
];
const flat = (function f(xs: TocItem[], out: TocItem[] = []): TocItem[] {
    for (const x of xs) {
        out.push(x);
        f(x.children || [], out);
    }
    return out;
})(toc);

describe('bookAnalysis', () => {
    it('counts sections from the contents entries in the chapter file', () => {
        expect(sectionsFor({ index: 0, href: 'ch01.html' }, flat, 9)).toBe(3);
        expect(sectionsFor({ index: 1, href: 'ch02.html' }, flat, 9)).toBe(0);
        // no contents entry for the file: falls back to the headings
        expect(sectionsFor({ index: 2, href: 'ch03.html' }, flat, 4)).toBe(4);
    });

    it('builds rows, skipping empty chapters, and totals / averages them', () => {
        const chapters: Chapter[] = [
            { index: 0, href: 'cover.html', wordCount: 0 },
            { index: 1, href: 'ch01.html', title: 'Intro', wordCount: 3000 },
            { index: 2, href: 'ch02.html', title: 'Next', wordCount: 1500 },
        ];
        const counts = new Map([
            [1, { paragraphs: 40, code: 4, pictures: 2, headings: 5 }],
            [2, { paragraphs: 20, code: 0, pictures: 1, headings: 0 }],
        ]);
        const rows = buildRows(chapters, toc, counts);
        expect(rows.map((r) => r.index)).toEqual([1, 2]);
        expect(rows[0]).toMatchObject({ pages: 10, pagesEstimated: true, sections: 3, code: 4, pictures: 2 });
        const t = totals(rows);
        expect(t).toMatchObject({ words: 4500, pages: 15, paragraphs: 60, code: 4, pictures: 3, sections: 3 });
        expect(averages(rows)).toMatchObject({ words: 2250, pages: 7.5, code: 2, pictures: 1.5 });
    });

    it('uses real pages when the chapter has them', () => {
        const rows = buildRows([{ index: 0, wordCount: 900, startPage: 11, endPage: 20 }], [], new Map());
        expect(rows[0]).toMatchObject({ pages: 10, pagesEstimated: false });
    });

    it('keeps the numbered chapters as the main body', () => {
        const r = (title: string) => ({ title }) as AnalysisRow;
        const rows = [r('Praise'), r('Preface'), r('1. Intro'), r('Interlude'), r('2. More'), r('Index')];
        expect(mainChapters(rows).map((x) => x.title)).toEqual(['1. Intro', 'Interlude', '2. More']);
        expect(mainChapters([r('A'), r('B')]).length).toBe(2);
    });

    it('formats minutes', () => {
        expect(fmtMinutes(47.4)).toBe('47m');
        expect(fmtMinutes(135)).toBe('2h 15m');
    });
});
