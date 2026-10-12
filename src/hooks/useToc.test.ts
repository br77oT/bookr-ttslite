import { describe, expect, it } from 'vitest';
import { hrefMatchesChapter, hrefPageInChapter } from './useToc';
import type { Chapter } from '../lib/types';

const chapter = (over: Partial<Chapter> = {}): Chapter => ({ index: 0, ...over });

describe('hrefMatchesChapter', () => {
    it('matches on an exact href', () => {
        expect(hrefMatchesChapter('Text/ch01.xhtml', chapter({ href: 'Text/ch01.xhtml' }))).toBe(true);
    });

    it('ignores the fragment', () => {
        expect(hrefMatchesChapter('Text/ch01.xhtml#sec2', chapter({ href: 'Text/ch01.xhtml' }))).toBe(true);
    });

    it('matches when either side carries an extra directory', () => {
        expect(hrefMatchesChapter('OEBPS/Text/ch01.xhtml', chapter({ href: 'Text/ch01.xhtml' }))).toBe(true);
        expect(hrefMatchesChapter('ch01.xhtml', chapter({ href: 'Text/ch01.xhtml' }))).toBe(true);
    });

    it('does not match a different file that merely shares a suffix', () => {
        expect(hrefMatchesChapter('arch01.xhtml', chapter({ href: 'Text/ch01.xhtml' }))).toBe(false);
    });

    it('is false without an href on either side', () => {
        expect(hrefMatchesChapter('', chapter({ href: 'a.xhtml' }))).toBe(false);
        expect(hrefMatchesChapter('a.xhtml', chapter())).toBe(false);
    });
});

describe('hrefPageInChapter', () => {
    const ch = chapter({ startPage: 11, endPage: 20 });

    it('matches a page anchor inside the chapter’s range', () => {
        expect(hrefPageInChapter('doc.html#page-15', ch)).toBe(true);
        expect(hrefPageInChapter('doc.html#page-11', ch)).toBe(true);
        expect(hrefPageInChapter('doc.html#page-20', ch)).toBe(true);
    });

    it('rejects pages outside it', () => {
        expect(hrefPageInChapter('doc.html#page-21', ch)).toBe(false);
        expect(hrefPageInChapter('doc.html#page-10', ch)).toBe(false);
    });

    it('rejects non-page anchors and chapters with no page range', () => {
        expect(hrefPageInChapter('doc.html#intro', ch)).toBe(false);
        expect(hrefPageInChapter('doc.html#page-15', chapter())).toBe(false);
    });
});

// --- tree, numbering, hrefs ---------------------------------------------------

import {
    buildEntries,
    collapsedForDepth,
    computeHidden,
    entryHref,
    numberFor,
    tocBranch,
    tocDuration,
    tocHasHref,
    tocHrefChapterIndex,
    tocLink,
    toggleCollapsed,
} from './useToc';
import { formatClock, formatTimer } from '../lib/time';
import type { TocItem } from '../lib/types';

// Part I
//   Ch 1
//     1.1
//     1.2
//   Ch 2
// Part II
const nested: TocItem[] = [
    {
        title: 'Part I',
        href: 'p1.xhtml',
        children: [
            { title: 'Ch 1', href: 'c1.xhtml', level: 1, children: [{ title: '1.1', href: 'c1.xhtml#a', level: 2 }, { title: '1.2', href: 'c1.xhtml#b', level: 2 }] },
            { title: 'Ch 2', href: 'c2.xhtml', level: 1 },
        ],
    },
    { title: 'Part II', href: 'p2.xhtml' },
];
const chapters: Chapter[] = [
    chapter({ index: 0, href: 'Text/p1.xhtml', sentenceCount: 180 }),
    chapter({ index: 1, href: 'Text/c1.xhtml' }),
    chapter({ index: 2, href: 'Text/c2.xhtml' }),
    chapter({ index: 3, href: 'Text/p2.xhtml', sentenceCount: 1000 }),
];
const entries = buildEntries(nested, chapters);
const ids = (list: { id: number }[]) => list.map((e) => e.id);

describe('buildEntries', () => {
    it('flattens in document order and links each entry to its nearest shallower parent', () => {
        expect(entries.map((e) => [e.title, e.level, e.parentId])).toEqual([
            ['Part I', 0, null],
            ['Ch 1', 1, 0],
            ['1.1', 2, 1],
            ['1.2', 2, 1],
            ['Ch 2', 1, 0],
            ['Part II', 0, null],
        ]);
    });

    it('marks parents and numbers the top level', () => {
        expect(entries.map((e) => e.hasChildren)).toEqual([true, true, false, false, false, false]);
        expect(entries.map((e) => e.topOrdinal)).toEqual([1, undefined, undefined, undefined, undefined, 2]);
    });

    it('gives first-level entries their chapter sentence count', () => {
        expect(entries[0].sentenceCount).toBe(180);
        expect(entries[5].sentenceCount).toBe(1000);
        expect(entries[1].sentenceCount).toBeUndefined();
    });

    it('links parents across a skipped level', () => {
        const skipped = buildEntries([{ title: 'A', level: 0 }, { title: 'deep', level: 2 }, { title: 'B', level: 0 }], []);
        expect(skipped[1].parentId).toBe(0);
        expect(skipped[0].hasChildren).toBe(true);
        expect(skipped[2].hasChildren).toBe(false);
    });

    it('falls back to the chapter list when the book has no TOC', () => {
        const chs = buildEntries([], chapters);
        expect(chs).toHaveLength(4);
        expect(chs[2].chapterIndex).toBe(2);
        expect(entryHref(chs[2])).toBe('chapter:2');
        expect(buildEntries([], [chapter()])).toEqual([]);
    });
});

describe('collapse tree', () => {
    it('hides everything deeper than a collapsed entry until its level reappears', () => {
        expect([...computeHidden(entries, new Set([1]))]).toEqual([2, 3]);
        expect([...computeHidden(entries, new Set([0]))]).toEqual([1, 2, 3, 4]);
        expect(computeHidden(entries, new Set()).size).toBe(0);
    });

    it('a collapsed entry hidden by its own ancestor stays hidden, not double-counted', () => {
        expect([...computeHidden(entries, new Set([0, 1]))]).toEqual([1, 2, 3, 4]);
    });

    it('tocBranch is the run of deeper entries that follows', () => {
        expect(ids(tocBranch(entries, 0))).toEqual([1, 2, 3, 4]);
        expect(ids(tocBranch(entries, 1))).toEqual([2, 3]);
        expect(tocBranch(entries, 5)).toEqual([]);
        expect(tocBranch(entries, 99)).toEqual([]);
    });

    it('toggles one parent, ignoring leaves', () => {
        const once = toggleCollapsed(entries, new Set(), 1);
        expect([...once]).toEqual([1]);
        expect([...toggleCollapsed(entries, once, 1)]).toEqual([]);
        expect(toggleCollapsed(entries, new Set(), 2).size).toBe(0);
    });

    it('Alt-click closes (or opens) the whole branch', () => {
        const closed = toggleCollapsed(entries, new Set(), 0, true);
        expect([...closed].sort()).toEqual([0, 1]);
        expect([...toggleCollapsed(entries, closed, 0, true)]).toEqual([]);
    });

    it('depth presets collapse every parent at or below N-1', () => {
        expect([...collapsedForDepth(entries, '1')].sort()).toEqual([0, 1]);
        expect([...collapsedForDepth(entries, '2')].sort()).toEqual([1]);
        expect(collapsedForDepth(entries, 'all').size).toBe(0);
        expect(collapsedForDepth(entries, 'custom').size).toBe(0);
        // Depth 2 shows exactly the first two levels.
        expect(ids(entries.filter((e) => !computeHidden(entries, collapsedForDepth(entries, '2')).has(e.id)))).toEqual([0, 1, 4, 5]);
    });
});

describe('numbering', () => {
    it('with the toggle on, the ordinal stands in for the book’s own number', () => {
        expect(numberFor({ level: 0, topOrdinal: 3, ownNumber: 'IV' }, true)).toBe('3');
        expect(numberFor({ level: 0, topOrdinal: 3, ownNumber: 'IV' }, false)).toBe('IV');
        expect(numberFor({ level: 0, topOrdinal: 3 }, false)).toBe('');
        expect(numberFor({ level: 1, topOrdinal: 3, ownNumber: 'x' }, true)).toBe('');
    });

    it('reads a numeric `number` off the TOC item', () => {
        const e = buildEntries([{ title: 'Five', number: 5 } as TocItem], []);
        expect(e[0].ownNumber).toBe('5');
    });
});

describe('timer format', () => {
    it('formatClock is HH:MM, rounding sub-minute remainders up', () => {
        expect(formatClock(0)).toBe('00:01');
        expect(formatClock(59)).toBe('00:01');
        expect(formatClock(900)).toBe('00:15');
        expect(formatClock(4560)).toBe('01:16');
    });

    it('formatTimer drops the scaffolding a column of durations does not need', () => {
        expect(formatTimer(900)).toBe('15');
        expect(formatTimer(300)).toBe('5');
        expect(formatTimer(4560)).toBe('1:16');
        expect(formatTimer(36000)).toBe('10:00');
    });

    it('tocDuration is 5 s per sentence, scaled by speed', () => {
        expect(tocDuration(180, 1)).toBe('15');
        expect(tocDuration(180, 2)).toBe('8');
        expect(tocDuration(undefined, 1)).toBeNull();
        expect(tocDuration(0, 1)).toBeNull();
    });
});

describe('tocHrefChapterIndex', () => {
    const pdf: Chapter[] = [chapter({ index: 0, startPage: 1, endPage: 10 }), chapter({ index: 1, startPage: 11, endPage: 20 })];

    it('resolves chapter:N inside the book', () => {
        expect(tocHrefChapterIndex('chapter:2', chapters)).toBe(2);
        expect(tocHrefChapterIndex('chapter:4', chapters)).toBe(-1);
    });

    it('resolves by file, ignoring the fragment and extra directories', () => {
        expect(tocHrefChapterIndex('c2.xhtml', chapters)).toBe(2);
        expect(tocHrefChapterIndex('OEBPS/Text/c1.xhtml#b', chapters)).toBe(1);
    });

    it('resolves a PDF page anchor by range', () => {
        expect(tocHrefChapterIndex('doc.html#page-15', pdf)).toBe(1);
        expect(tocHrefChapterIndex('doc.html#page-21', pdf)).toBe(-1);
    });

    it('is -1 for nothing or an unknown href', () => {
        expect(tocHrefChapterIndex('', chapters)).toBe(-1);
        expect(tocHrefChapterIndex(null, chapters)).toBe(-1);
        expect(tocHrefChapterIndex('zzz.xhtml', chapters)).toBe(-1);
    });

    it('tocHasHref sees TOC hrefs and chapter:N fallbacks', () => {
        expect(tocHasHref(nested, chapters, 'c1.xhtml#a')).toBe(true);
        expect(tocHasHref(nested, chapters, 'nope')).toBe(false);
        expect(tocHasHref([], chapters, 'chapter:3')).toBe(true);
        expect(tocHasHref([], chapters, 'chapter:9')).toBe(false);
    });
});

describe('tocLink', () => {
    it('carries ?toc= with ?ch= as the fallback', () => {
        const u = new URL(tocLink('http://host:4010', 'bk 1', 'c1.xhtml#a', chapters));
        expect(u.pathname).toBe('/reader');
        expect(u.searchParams.get('id')).toBe('bk 1');
        expect(u.searchParams.get('toc')).toBe('c1.xhtml#a');
        expect(u.searchParams.get('ch')).toBe('1');
    });

    it('a chapter:N href becomes ?ch= only', () => {
        const u = new URL(tocLink('http://host', 'bk', 'chapter:2', chapters));
        expect(u.searchParams.get('toc')).toBeNull();
        expect(u.searchParams.get('ch')).toBe('2');
    });

    it('another book uses the chapter index it was given', () => {
        const u = new URL(tocLink('http://host', 'bk', 'x.xhtml', chapters, { bookRef: 'other', chapterIndex: 7 }));
        expect(u.searchParams.get('id')).toBe('other');
        expect(u.searchParams.get('ch')).toBe('7');
    });
});
