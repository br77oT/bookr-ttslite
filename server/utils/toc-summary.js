// The opening top-level entries of a book's table of contents, snapshotted
// onto the book record at import. Lets a caller say what a book covers without
// opening its toc.json — the library list already carries the record, the TOC
// file is a second read per book.
//
// Two TOC shapes exist in the library: flat lists where every entry carries a
// `level` (0 = top level, 1+ = nested), and lists whose top-level entries hold
// their subsections in `children`. Taking the level-0 entries of the top array
// covers both, and an entry with no `level` at all is treated as top level.

const TOC_TOP_LIMIT = 10;
const TITLE_MAX = 120;

function topLevelToc(toc, limit = TOC_TOP_LIMIT) {
    if (!Array.isArray(toc)) return [];
    const named = toc.filter(e => e && typeof e.title === 'string');
    // Usually 0, but a PDF outline can start at a deeper level with no level-0
    // entry at all; the shallowest level present is that book's top level.
    const top = named.reduce(
        (min, e) => Math.min(min, e.level === undefined ? 0 : e.level), Infinity);
    const out = [];
    for (const entry of named) {
        if ((entry.level === undefined ? 0 : entry.level) !== top) continue;
        const title = entry.title.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
        if (!title) continue;
        out.push(title);
        if (out.length >= limit) break;
    }
    return out;
}

module.exports = { topLevelToc, TOC_TOP_LIMIT };
