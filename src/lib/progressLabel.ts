/**
 * The text of the progress rows and the transport readouts. Port of the
 * label-building half of updateProgressDisplay in public/js/reader.js:
 * zero-padded columns whose padding renders dim (.pad0), a countdown ETA in
 * fixed timer columns, and page positions that use a PDF's real page numbers
 * when it has them.
 */

/**
 * Pages are not a real unit in EPUB or text books, so both rows estimate from
 * a flat page size. The word rate comes from the book's own totals when it
 * has them, so the estimate self-calibrates per book.
 */
export const WORDS_PER_PAGE = 400;

export function pagesRemaining(remainingSentences: number, totalWords: number, totalSentences: number): number {
    if (remainingSentences <= 0) return 0;
    const wordsPerSentence = totalWords && totalSentences ? totalWords / totalSentences : 20;
    // Anything left over is at least a part-page.
    return Math.max(1, Math.ceil((remainingSentences * wordsPerSentence) / WORDS_PER_PAGE));
}

/** Padding zeros (dim) and the number itself (lit). */
export function padColumns(n: number, width: number): { dim: string; lit: string } {
    const s = String(n);
    const zeros = Math.max(0, width - s.length);
    return { dim: zeros ? '0'.repeat(zeros) : '', lit: s };
}

export function etaMinutes(remainingSentences: number, avgSecondsPerSentence: number): number {
    return remainingSentences > 0 ? Math.max(1, Math.ceil((remainingSentences * avgSecondsPerSentence) / 60)) : 0;
}

/** Hours always at least two digits (-02:14, -00:20); wider only when a row needs it. */
export function etaHourWidth(chapterRemaining: number, bookRemaining: number, avgSecondsPerSentence: number): number {
    const longest = Math.max(etaMinutes(chapterRemaining, avgSecondsPerSentence), etaMinutes(bookRemaining, avgSecondsPerSentence));
    return Math.max(2, String(Math.floor(longest / 60)).length);
}

export interface EtaColumns {
    /** The leading minus, lit. */
    sign: string;
    /** The dim run: padding hours, or the whole hours field when under an hour. */
    dim: string;
    /** Everything lit after it. */
    lit: string;
}

/**
 * The estimate is a countdown written as fixed timer columns — "-00:45",
 * "-1:06" — rather than in the shortest form that fits, so the two rows'
 * minutes sit in the same place. Under an hour the whole hours field — its
 * digits and the colon — is padding, so it all goes dim; the final two-digit
 * field is always fully lit. Null when nothing remains.
 */
export function etaColumns(remainingSentences: number, avgSecondsPerSentence: number, hourWidth: number): EtaColumns | null {
    const mins = etaMinutes(remainingSentences, avgSecondsPerSentence);
    if (!mins) return null;
    const hours = Math.floor(mins / 60);
    const mm = String(mins % 60).padStart(2, '0');
    if (hours) {
        const h = padColumns(hours, hourWidth);
        return { sign: '-', dim: h.dim, lit: `${h.lit}:${mm}` };
    }
    return { sign: '-', dim: `${'0'.repeat(hourWidth)}:`, lit: mm };
}

export interface PageSpan {
    at: number;
    total: number;
}

export interface PageSpanInput {
    scope: 'chapter' | 'book';
    /** The physical page of the sentence being read (PDF books), else null. */
    livePage: number | null;
    totalBookPages: number;
    chapter: { startPage?: number; endPage?: number } | null | undefined;
    cur: number;
    tot: number;
    totalWords: number;
    totalSentences: number;
}

/**
 * How far in the reader is, in pages: a PDF carries real page numbers, so
 * both rows count the pages on screen (the book row against the whole book,
 * the chapter row against that section's own span). Anything else falls back
 * to the flat words-per-page estimate.
 */
export function pageSpan(input: PageSpanInput): PageSpan | null {
    const { scope, livePage, totalBookPages, chapter, cur, tot, totalWords, totalSentences } = input;
    if (livePage && scope === 'book' && totalBookPages > 0) {
        return { at: Math.min(totalBookPages, livePage), total: totalBookPages };
    }
    if (livePage && scope === 'chapter' && chapter?.startPage && chapter?.endPage) {
        const total = chapter.endPage - chapter.startPage + 1;
        const at = Math.min(chapter.endPage, Math.max(chapter.startPage, livePage)) - chapter.startPage + 1;
        return { at, total };
    }
    const total = pagesRemaining(tot, totalWords, totalSentences);
    if (total <= 0) return null;
    return { at: Math.min(total, Math.max(1, total - pagesRemaining(tot - cur, totalWords, totalSentences) + 1)), total };
}

/** "028/380 · 352 left": the pages still to go. */
export function pagesLeft(span: PageSpan): number {
    return Math.max(0, span.total - span.at);
}

/**
 * The leading zero run of a clock, dimmed like the listen clock's unlit
 * segments: "00:19" reads as "19". The final field keeps both digits lit
 * ("00:05" reads as "05", never "5"), so the run stops at the last colon.
 */
export function splitLeadingZeros(t: string): { dim: string; rest: string } {
    const m = t.match(/^(?:0+:)*(?:0+(?=\d+:))?/);
    const dim = m ? m[0] : '';
    return { dim, rest: t.slice(dim.length) };
}
