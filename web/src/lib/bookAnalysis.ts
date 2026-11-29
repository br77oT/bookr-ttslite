/**
 * Extended structural analysis of a book: one row per chapter with its
 * length, pages, reading time, sections, code listings and pictures, plus a
 * total and an average row. Pure functions — the panel fetches the chapter
 * HTML and feeds it through here.
 */

import type { Chapter, TocItem } from './types';

/** Silent reading speed used for the reading-time column. */
export const READING_WPM = 238;
/** Words on a printed page, for books (EPUB) that have no real pages. */
export const WORDS_PER_PAGE = 300;

export interface ChapterCounts {
    paragraphs: number;
    code: number;
    pictures: number;
    headings: number;
}

export interface AnalysisRow {
    index: number;
    title: string;
    words: number;
    pages: number;
    /** Pages are an estimate from the word count (no real pages in the book). */
    pagesEstimated: boolean;
    minutes: number;
    sections: number;
    paragraphs: number;
    code: number;
    pictures: number;
}

export type AnalysisField = 'words' | 'pages' | 'minutes' | 'sections' | 'paragraphs' | 'code' | 'pictures';
export const ANALYSIS_FIELDS: AnalysisField[] = ['words', 'pages', 'minutes', 'sections', 'paragraphs', 'code', 'pictures'];

/** Code listings, pictures and sub-headings in one chapter's HTML. */
export function countChapterHtml(html: string): ChapterCounts {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // A <pre> inside another <pre> (or a <code> block's wrapper) is one listing
    const code = [...doc.querySelectorAll('pre')].filter((p) => !p.parentElement?.closest('pre')).length;
    // Inline <svg> icons and 1px spacers are not pictures; <img> and figure-level <svg> are
    const imgs = [...doc.querySelectorAll('img')].filter((img) => {
        const w = parseInt(img.getAttribute('width') || '', 10);
        const h = parseInt(img.getAttribute('height') || '', 10);
        return !(w && w < 16) && !(h && h < 16);
    }).length;
    const figSvgs = [...doc.querySelectorAll('figure svg')].filter((s) => !s.closest('figure')?.querySelector('img')).length;
    const headings = doc.querySelectorAll('h2, h3, h4').length;
    // Body paragraphs: <p> with text, not captions or list/table/listing furniture
    const paragraphs = [...doc.querySelectorAll('p')].filter(
        (p) => (p.textContent || '').trim().length > 0 && !p.closest('figure, figcaption, pre, table, li, aside, nav'),
    ).length;
    return { paragraphs, code, pictures: imgs + figSvgs, headings };
}

function flattenToc(items: TocItem[] | undefined, out: TocItem[] = []): TocItem[] {
    for (const t of items || []) {
        out.push(t);
        flattenToc(t.children, out);
    }
    return out;
}

/**
 * Sections in a chapter: the book's own contents entries pointing into that
 * chapter's file, less the one for the chapter itself. Falls back to the
 * chapter's sub-headings when the contents doesn't point at the file.
 */
export function sectionsFor(chapter: Chapter, flatToc: TocItem[], headings: number): number {
    const file = (chapter.href || '').split('#')[0];
    if (file) {
        const hits = flatToc.filter((t) => (t.href || '').split('#')[0] === file);
        if (hits.length) return hits.filter((t) => (t.level ?? 0) > 0).length || Math.max(0, hits.length - 1);
    }
    return headings;
}

export function buildRows(chapters: Chapter[], toc: TocItem[] | undefined, counts: Map<number, ChapterCounts>): AnalysisRow[] {
    const flat = flattenToc(toc);
    return chapters
        .filter((c) => (c.wordCount ?? 0) > 0)
        .map((c) => {
            const words = c.wordCount ?? 0;
            const realPages = c.startPage != null && c.endPage != null ? c.endPage - c.startPage + 1 : null;
            const k = counts.get(c.index) ?? { paragraphs: 0, code: 0, pictures: 0, headings: 0 };
            return {
                index: c.index,
                title: c.title || `Chapter ${c.index + 1}`,
                words,
                pages: realPages ?? Math.max(1, Math.round(words / WORDS_PER_PAGE)),
                pagesEstimated: realPages == null,
                minutes: words / READING_WPM,
                sections: sectionsFor(c, flat, k.headings),
                paragraphs: k.paragraphs,
                code: k.code,
                pictures: k.pictures,
            };
        });
}

/**
 * The body of the book: from the first numbered chapter ("1.", "Chapter 1",
 * "1 Intro") to the last, dropping praise, title pages, index, colophon.
 * All rows when nothing is numbered.
 */
export function mainChapters(rows: AnalysisRow[]): AnalysisRow[] {
    const numbered = (t: string) => /^(chapter\s+)?\d+[.:\s]/i.test(t.trim());
    const first = rows.findIndex((r) => numbered(r.title));
    if (first < 0) return rows;
    let last = first;
    rows.forEach((r, i) => numbered(r.title) && (last = i));
    return rows.slice(first, last + 1);
}

export function totals(rows: AnalysisRow[]): Record<AnalysisField, number> {
    const t = { words: 0, pages: 0, minutes: 0, sections: 0, paragraphs: 0, code: 0, pictures: 0 };
    for (const r of rows) for (const f of ANALYSIS_FIELDS) t[f] += r[f];
    return t;
}

export function averages(rows: AnalysisRow[]): Record<AnalysisField, number> {
    const t = totals(rows);
    const n = rows.length || 1;
    return Object.fromEntries(ANALYSIS_FIELDS.map((f) => [f, t[f] / n])) as Record<AnalysisField, number>;
}

/** 47 → "47m", 135 → "2h 15m". */
export function fmtMinutes(m: number): string {
    const r = Math.round(m);
    if (r < 60) return `${r}m`;
    return `${Math.floor(r / 60)}h ${String(r % 60).padStart(2, '0')}m`;
}
