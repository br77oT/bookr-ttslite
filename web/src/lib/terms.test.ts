// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { wrapTermRuns } from './decorations';
import { nextOccurrence, sentencesContaining, termCount, termList, termSections } from './terms';
import type { CapitalizedTerms } from './types';

const data: CapitalizedTerms = {
    scanned: true,
    words: [
        { term: 'Kovacs', count: 40 },
        { term: 'Ortega', count: 25 },
    ],
    acronyms: [{ term: 'UN', count: 9 }],
    twoWord: [{ term: 'Kristin Ortega', count: 12 }],
    threeWord: [{ term: 'Bay City Police', count: 3 }],
};

describe('termList', () => {
    it('is empty until the book is scanned', () => {
        expect(termList(null)).toEqual([]);
        expect(termList({ scanned: false })).toEqual([]);
    });

    it('flattens all four lists, longest first, de-duplicated', () => {
        expect(termList(data)).toEqual(['Bay City Police', 'Kristin Ortega', 'Kovacs', 'Ortega', 'UN']);
        expect(termList({ scanned: true, words: [{ term: 'Ortega', count: 1 }], twoWord: [{ term: 'Ortega', count: 1 }] })).toEqual(['Ortega']);
    });

    it('drops one-letter terms', () => {
        expect(termList({ scanned: true, words: [{ term: 'A', count: 100 }, { term: 'AI', count: 2 }] })).toEqual(['AI']);
    });
});

describe('termCount / termSections', () => {
    it('counts every entry and lists only non-empty sections in order', () => {
        expect(termCount(data)).toBe(5);
        expect(termCount(null)).toBe(0);
        expect(termSections(data).map((s) => s.title)).toEqual(['Top words', 'Acronyms', 'Two-word phrases', 'Three-word phrases']);
        expect(termSections({ scanned: true, acronyms: [{ term: 'UN', count: 1 }] }).map((s) => s.title)).toEqual(['Acronyms']);
    });
});

describe('sentencesContaining / nextOccurrence', () => {
    it('matches sentences case-insensitively and cycles through them', () => {
        const root = document.createElement('div');
        root.innerHTML =
            '<span data-sentence="1">Kovacs woke.</span><span data-sentence="2">Nothing here.</span><span data-sentence="3">KOVACS again.</span>';
        const els = sentencesContaining(root, 'kovacs');
        expect(els.map((e) => e.dataset.sentence)).toEqual(['1', '3']);
        expect(sentencesContaining(root, 'ortega')).toEqual([]);

        expect(nextOccurrence(undefined, 2)).toBe(0);
        expect(nextOccurrence(0, 2)).toBe(1);
        expect(nextOccurrence(1, 2)).toBe(0);
        expect(nextOccurrence(5, 0)).toBe(-1);
    });
});

describe('wrapTermRuns', () => {
    it('wraps whole-word matches in .term-hl without changing the text', () => {
        const root = document.createElement('div');
        root.innerHTML = '<p class="sentence">Kristin Ortega met Kovacs; Ortegas was not Ortega.</p><pre>Kovacs</pre>';
        const before = root.textContent;
        expect(wrapTermRuns(root, termList(data))).toBe(true);
        expect(root.textContent).toBe(before);
        const hl = [...root.querySelectorAll('.term-hl')].map((e) => e.textContent);
        // Longest first: the phrase wins over its own second word.
        expect(hl).toEqual(['Kristin Ortega', 'Kovacs', 'Ortega']);
        // Code blocks are left alone.
        expect(root.querySelector('pre .term-hl')).toBeNull();
    });

    it('is a no-op (false) with no terms and does not double-wrap on a second pass', () => {
        const root = document.createElement('div');
        root.innerHTML = '<p>Kovacs</p>';
        expect(wrapTermRuns(root, [])).toBe(false);
        wrapTermRuns(root, ['Kovacs']);
        wrapTermRuns(root, ['Kovacs']);
        expect(root.querySelectorAll('.term-hl').length).toBe(1);
        expect(root.querySelector('.term-hl .term-hl')).toBeNull();
    });
});
