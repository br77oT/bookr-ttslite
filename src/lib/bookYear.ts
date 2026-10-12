/**
 * Publication year for the reader header, beside the author.
 *
 * `publishDate` is the authority when the import captured one. About half
 * the library has none, but its filename often does — the two shapes the
 * usual sources produce are "(2008, Victor Gollancz)" and "-- 2019 --".
 * Only those two are read. A bare four-digit number anywhere in a filename
 * is not a year: "Conspiracies of 1800 and 1802" would otherwise publish a
 * book two centuries early.
 */
export function bookPublicationYear(
    book: { publishDate?: string | null; originalFilename?: string | null } | null | undefined,
    now: number = new Date().getFullYear(),
): string | null {
    if (!book) return null;
    const fromDate = String(book.publishDate || '').match(/\b(1[4-9]\d{2}|20\d{2})\b/);
    if (fromDate) return fromDate[1];

    const m = String(book.originalFilename || '').match(/\((1[4-9]\d{2}|20\d{2})[,)]|--\s*(1[4-9]\d{2}|20\d{2})\s*--/);
    const year = m && (m[1] || m[2]);
    if (year && Number(year) <= now + 1) return year;
    return null;
}
