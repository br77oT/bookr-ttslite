// How a title is shown anywhere in the UI (the record keeps the raw text).
// Port of public/js/api.js displayTitle / shortTitle / recaseAllCaps, which
// mirror pojo's utils/book-title.js.
//
//   - parenthesised and [bracketed] groups are dropped:
//       "Dune (Dune #1) [Z-Library]" → "Dune"
//   - a title set in ALL CAPS is re-cased as Title Case, keeping acronyms and
//     roman numerals: "THE ART OF WAR II" → "The Art of War II"

export const TITLE_SMALL_WORDS = new Set([
    'a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet',
    'of', 'in', 'on', 'at', 'to', 'by', 'up', 'as', 'vs', 'via', 'per', 'with', 'from', 'into', 'onto', 'over',
]);

export const TITLE_KEEP_UPPER =
    /^(?:I{1,3}|IV|VI{0,3}|IX|XI{0,3}|XIV|XVI{0,3}|XIX|XX|AI|UK|US|USA|UN|EU|NASA|CIA|FBI|NSA|DNA|RNA|TV|PC|PHD|MBA|CEO|CTO|CFO|API|SQL|HTML|CSS|JS|AWS|GPT|LLM|ML|UX|UI|IBM|MIT|NYC|DC|WWI|WWII|USSR|NATO|IQ|OK|HD|SAAS|IOT|GPU|CPU|PDF|MRI|HIV|AIDS|NBA|NFL|MLB|NHL|BBC|CNN|NPR|PBS|SF|SCI-FI)$/;

/** Title-case one segment, but only when it is shouted (all caps, 4+ letters). */
export function recaseAllCaps(seg: string): string {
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
            words[i] = w
                .toLowerCase()
                .replace(/(^|[\s\-/(«"“])([a-zà-ɏ])/g, (_m, pre: string, c: string) => pre + c.toUpperCase())
                .replace(/^([odl])['’]([a-zà-ɏ])/i, (m, a: string, b: string) => a.toUpperCase() + m[1] + b.toUpperCase());
        }
    }
    return words.join('');
}

export function displayTitle(t: unknown): string {
    let s = String(t || '');
    // Parenthesised / bracketed groups, innermost first so nested ones go too
    for (let prev: string | null = null; prev !== s; ) {
        prev = s;
        s = s.replace(/\s*(?:\([^()]*\)|\[[^[\]]*\])/g, ' ');
    }
    s = s.replace(/\s{2,}/g, ' ').replace(/[\s:;,\-–—]+$/, '').trim();
    if (!s) s = String(t || '').trim();
    // Re-case segment by segment, so "SHOUTED TITLE: quiet subtitle" gets its
    // head fixed while a mixed-case subtitle is left alone
    return s
        .split(/(\s*(?::|—|–|;|\s-\s|_ |\s--\s)\s*)/)
        .map((seg, i) => (i % 2 ? seg : recaseAllCaps(seg)))
        .join('');
}

/**
 * The part of a title before the first subtitle separator (":", " - ", "—",
 * "–", ";", "_ ") — for cards, rows and headers with room for one line. The
 * full title belongs in the tooltip.
 */
export function shortTitle(t: unknown): string {
    const s = displayTitle(t);
    const m = s.match(/^(.{3,}?)\s*(?::|—|–|;|\s-\s|_ )\s+?(.+)$/);
    return m ? m[1].trim() : s;
}
