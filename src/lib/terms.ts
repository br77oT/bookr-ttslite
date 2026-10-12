/**
 * Key terms — the book's top capitalized words, acronyms and two-/three-word
 * phrases, scanned server-side (utils/post-processing/capitalizedTerms.js) and
 * cached in capitalized-terms.json. The pure parts of reader-terms.js: what the
 * panel lists, what the "Highlight key terms" mark wraps, and how a click finds
 * the term in the open section.
 */

import type { CapitalizedTerm, CapitalizedTerms } from './types';

export const TERM_SECTIONS: { title: string; key: keyof Omit<CapitalizedTerms, 'scanned'> }[] = [
    { title: 'Top words', key: 'words' },
    { title: 'Acronyms', key: 'acronyms' },
    { title: 'Two-word phrases', key: 'twoWord' },
    { title: 'Three-word phrases', key: 'threeWord' },
];

/** Every entry across the four lists. */
export function termCount(data: CapitalizedTerms | null): number {
    if (!data || !data.scanned) return 0;
    return TERM_SECTIONS.reduce((n, s) => n + (data[s.key]?.length || 0), 0);
}

/** The panel's sections, empty ones left out. */
export function termSections(data: CapitalizedTerms | null): { title: string; entries: CapitalizedTerm[] }[] {
    if (!data || !data.scanned) return [];
    return TERM_SECTIONS.map((s) => ({ title: s.title, entries: data[s.key] || [] })).filter((s) => s.entries.length > 0);
}

/**
 * Flat list of every term across the four lists (longest first), for the
 * highlight regex — phrases before the words they contain.
 */
export function termList(data: CapitalizedTerms | null): string[] {
    if (!data || !data.scanned) return [];
    const all = [...(data.threeWord || []), ...(data.twoWord || []), ...(data.words || []), ...(data.acronyms || [])]
        .map((e) => e.term)
        .filter((t) => t && t.length >= 2);
    return [...new Set(all)].sort((a, b) => b.length - a.length);
}

/** The sentence elements in the open section whose text contains the term (case-insensitive). */
export function sentencesContaining(root: ParentNode, term: string): HTMLElement[] {
    const needle = term.toLowerCase();
    if (!needle) return [];
    return [...root.querySelectorAll<HTMLElement>('[data-sentence]')].filter((el) => (el.textContent ?? '').toLowerCase().includes(needle));
}

/**
 * Which occurrence a repeated click lands on: the one after `last` (-1 before
 * the first click), wrapping round at the end.
 */
export function nextOccurrence(last: number | undefined, total: number): number {
    if (total <= 0) return -1;
    return ((last ?? -1) + 1) % total;
}
