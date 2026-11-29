// Nesting a flat PDF outline under its chapters.
//
// Packt-style PDFs carry an outline where the chapter number and the chapter
// title are two separate top-level bookmarks on the same page ("5", then
// "Communicating with the API"), and every section of the chapter is a
// top-level bookmark too. Read as a tree that is a flat list with a stray
// "5" in it. This pass folds the number into the title entry (kept as
// `number`, so the reader can show it or replace it) and pushes everything
// up to the next chapter number one level deeper, so the chapter is the
// parent of its sections. Front matter before the first chapter, and back
// matter (index, publisher pages) after the last, are left at the top.

const CHAPTER_NUMBER_RE = /^\s*(\d{1,3})\s*$/;
// Top-level titles that end a chapter's run of sections: what publishers put
// after the last chapter, which is not part of it.
const BACK_MATTER_RE = /^\s*(index|appendix\b|glossary|bibliography|references|other books you may enjoy|why subscribe|packt is searching|share your thoughts|about packt)/i;

/**
 * @param {Array<{id:string,title:string,level:number,href:string}>} toc
 * @returns {Array} a new list; the input is not changed
 */
function nestNumberedChapters(toc) {
    if (!Array.isArray(toc)) return toc;
    const hasChapterNumbers = toc.some((e, i) => e && (e.level || 0) === 0 &&
        CHAPTER_NUMBER_RE.test(String(e.title || '')) && toc[i + 1] && (toc[i + 1].level || 0) === 0);
    if (!hasChapterNumbers) return toc.map(e => ({ ...e }));

    const out = [];
    let inChapter = false;
    for (let i = 0; i < toc.length; i++) {
        const e = toc[i];
        const level = e.level || 0;
        const next = toc[i + 1];
        const m = level === 0 ? String(e.title || '').match(CHAPTER_NUMBER_RE) : null;
        if (m && next && (next.level || 0) === 0) {
            // "5" + "Communicating with the API": one entry, the title's id
            // and href (section notes and the reader's jump both key on it).
            out.push({ ...next, level: 0, number: m[1] });
            inChapter = true;
            i++;
            continue;
        }
        if (inChapter && level === 0 && BACK_MATTER_RE.test(String(e.title || ''))) inChapter = false;
        out.push({ ...e, level: inChapter ? level + 1 : level });
    }
    return out;
}

module.exports = { nestNumberedChapters };
