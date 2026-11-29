/**
 * Title and author from a book's filename, for imports whose file carries no
 * metadata (most PDFs). Download sites bake a lot into the name:
 *
 *   z-library   "Title (Author, Author) (z-library.sk, 1lib.sk, z-lib.sk)"
 *   Anna's      "Title_ Subtitle -- Author & Author -- 2, 2024 -- Publisher -- isbn13 978… -- hash -- Anna’s Archive"
 *   libgen      "Title...{Author}(2024){107387079} libgen.li"
 *   Packt       "Title - B18413_02 (for Buyer Name)"
 *
 * parseBookFilename() peels those layers off and returns { title, author },
 * author '' when the name held none. Anything it does not recognise passes
 * through untouched (bar the library tags), so it is safe to run on a title
 * that was already clean.
 *
 * shortTitle() is the display cut for tight spots such as the reader header:
 * the part before the first subtitle separator (":", " - ", "—", "–", ";",
 * "_ "). The full title stays in the record.
 */
const { stripLibraryTags } = require('./clean-filename');

// A parenthesised group that reads as people rather than as part of a title:
// "(Alan Alickovic, Anthony Alicea)", "(L. S. Stavrianos)", "(SolGuruz)".
// Rejects years, editions, series names and the like.
const NOT_A_NAME = /\b(edition|editions|series|book|vol|volume|press|imprint|collection|guide|version|\d{4}|[0-9]{2,})\b/i;
const NAME_CHARS = /^[A-Za-zÀ-ɏ.'’\s-]+$/;
function looksLikeAuthors(s) {
    const items = s.split(/\s*(?:,|&|;| and )\s*/).filter(Boolean);
    if (!items.length || items.length > 5) return false;
    return items.every(n => n.split(/\s+/).length <= 4 && NAME_CHARS.test(n) && !NOT_A_NAME.test(n));
}

function tidy(s) {
    return String(s || '')
        .replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .replace(/[\s._-]*[-–—:;,]+[\s._-]*$/g, '')
        .replace(/^[\s._-]+|[\s._-]+$/g, '')
        .trim();
}

function cleanAuthor(a) {
    if (/^\s*(unknown|none)\s*$/i.test(a || '')) return '';
    return tidy(String(a || '')
        .replace(/\s*-\s*undifferentiated\b/gi, '')      // library-catalogue suffix
        .replace(/\s*\(author\)/gi, '')
        .replace(/^written by\s+/i, '')
        .replace(/\s+etc\.?$/i, '')
        .replace(/_/g, ' ')
        .replace(/\s*&\s*/g, ', ')
        .replace(/;\s*$/, ''));
}

function parseBookFilename(name) {
    let title = stripLibraryTags(String(name || '')).replace(/\s+/g, ' ').trim();
    let author = '';
    if (!title) return { title: String(name || ''), author };

    // Anna's Archive: fields joined by " -- ". Title first, author second;
    // the rest (edition/year, publisher, isbn, hash) is dropped. A ':' in
    // the title came through as '_'.
    if (/ -- /.test(title)) {
        const parts = title.split(/ -- /).map(p => p.trim());
        title = parts[0];
        const a = parts[1];
        if (a && !/^(none|unknown)$/i.test(a) && !/^\d/.test(a) && !/^isbn/i.test(a)) author = cleanAuthor(a);
    }

    // libgen: "...{Author}(2024){id}"
    const lg = title.match(/^(.*?)\s*\{([^}]*)\}\s*\(\d{4}\)\s*\{[^}]*\}\s*$/);
    if (lg) { title = lg[1]; if (!author) author = cleanAuthor(lg[2]); }

    // Packt watermark: "(for Buyer Name)" and the "B18413_02" product code.
    title = title.replace(/\s*\(for [^)]*\)\s*/gi, ' ').replace(/\s*[-–—]\s*B\d{4,6}(?:_\d+)?\b/g, '');

    // Trailing "(Author, Author)" groups, one or more.
    for (;;) {
        const m = title.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
        if (!m || !looksLikeAuthors(m[2])) break;
        title = m[1];
        if (!author) author = cleanAuthor(m[2]);
    }

    // "Title_ Subtitle" / "Title _ Subtitle" is a ':' that could not be in
    // a filename.
    title = title.replace(/(\S)\s*_ /g, '$1: ');

    return { title: tidy(title) || String(name), author };
}

// The part before the first subtitle separator; whole title when there is
// none or the cut would leave too little.
function shortTitle(t) {
    const m = String(t || '').match(/^(.{3,}?)\s*(?::|—|–|;|\s-\s|_ )\s+?(.+)$/);
    return m ? m[1].trim() : String(t || '');
}

// How a title is shown (the record keeps the raw text): parenthesised and
// [bracketed] groups dropped, and an ALL-CAPS title re-cased as Title Case with acronyms and
// roman numerals kept. Mirrors public/js/api.js displayTitle().
const TITLE_SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet',
    'of', 'in', 'on', 'at', 'to', 'by', 'up', 'as', 'vs', 'via', 'per', 'with', 'from', 'into', 'onto', 'over']);
const TITLE_KEEP_UPPER = /^(?:I{1,3}|IV|VI{0,3}|IX|XI{0,3}|XIV|XVI{0,3}|XIX|XX|AI|UK|US|USA|UN|EU|NASA|CIA|FBI|NSA|DNA|RNA|TV|PC|PHD|MBA|CEO|CTO|CFO|API|SQL|HTML|CSS|JS|AWS|GPT|LLM|ML|UX|UI|IBM|MIT|NYC|DC|WWI|WWII|USSR|NATO|IQ|OK|HD|SAAS|IOT|GPU|CPU|PDF|MRI|HIV|AIDS|NBA|NFL|MLB|NHL|BBC|CNN|NPR|PBS|SF|SCI-FI)$/;
function recaseAllCaps(seg) {
    const letters = seg.replace(/[^A-Za-zÀ-ɏ]/g, '');
    if (letters.length < 4 || letters !== letters.toUpperCase()) return seg;
    const words = seg.split(/(\s+)/);
    for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (!w || /^\s+$/.test(w)) continue;
        const edge = i === 0 || i === words.length - 1;
        if (TITLE_KEEP_UPPER.test(w.replace(/[^A-Za-z-]/g, '')) || /\d/.test(w)) {
            // acronym / numeral / "3D": leave as typed
        } else if (!edge && TITLE_SMALL_WORDS.has(w.toLowerCase())) {
            words[i] = w.toLowerCase();
        } else {
            words[i] = w.toLowerCase()
                .replace(/(^|[\s\-\/(«"“])([a-zà-ɏ])/g, (m, pre, c) => pre + c.toUpperCase())
                .replace(/^([odl])['’]([a-zà-ɏ])/i, (m, a, b) => a.toUpperCase() + m[1] + b.toUpperCase());
        }
    }
    return words.join('');
}
function displayTitle(t) {
    let s = String(t || '');
    // Parenthesised / bracketed groups, innermost first so nested ones go too
    for (let prev = null; prev !== s;) { prev = s; s = s.replace(/\s*(?:\([^()]*\)|\[[^\[\]]*\])/g, ' '); }
    s = s.replace(/\s{2,}/g, ' ').replace(/[\s:;,\-–—]+$/, '').trim();
    if (!s) s = String(t || '').trim();
    // Re-case segment by segment, so "SHOUTED TITLE: quiet subtitle" gets its
    // head fixed while a mixed-case subtitle is left alone
    return s.split(/(\s*(?::|—|–|;|\s-\s|_ |\s--\s)\s*)/).map((seg, i) => i % 2 ? seg : recaseAllCaps(seg)).join('');
}

module.exports = { parseBookFilename, shortTitle, displayTitle, looksLikeAuthors };
