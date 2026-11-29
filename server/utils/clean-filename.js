/**
 * Strip download-source tags that pirate/library sites append to book filenames
 * (e.g. "Altered Carbon (Z-Library).epub", "Foundation_z-lib.org.epub",
 * "... - libgen.li.epub", "... -- Anna's Archive.epub") so they don't leak into
 * the book title or the library directory/URL slug.
 *
 * Covers: z-library / zlibrary / z-lib, 1lib / 1library, libgen / library genesis,
 * anna's archive — each optionally followed by a domain suffix (.org/.sk/.li/…),
 * and repeated in a chain ("z-library.sk, 1lib.sk, z-lib.sk"). Handles them bare,
 * separator-prefixed ("_z-library", " - 1lib"), or wrapped in ()/[]/{} brackets,
 * then tidies leftover separators.
 *
 * Pass the extension-LESS basename (so a trailing ".org" isn't mistaken for a
 * file extension).
 */

// Optional domain suffix ("z-library.sk", "libgen.li", "annas-archive.org").
const TLD = '(?:[\\s._-]*(?:org|se|sk|li|is|rs|st|net|com|gs|fun))?';
// Each known source tag, tolerant of separators between its parts.
const TAG = '(?:' + [
    `z[\\s._-]*lib(?:rary)?${TLD}`,        // z-library, zlibrary, z-lib(.sk/.org)
    `1lib(?:rary)?${TLD}`,                 // 1lib, 1library(.sk)
    `lib(?:rary)?[\\s._-]*gen(?:esis)?${TLD}`, // libgen, library genesis (.li/.rs)
    `anna['’\\u00e2s]*[\\s._-]*archive${TLD}`  // anna's archive, annas-archive (mojibake tolerant)
].join('|') + ')';

function stripLibraryTags(name) {
    if (!name || typeof name !== 'string') return name;

    let cleaned = name
        // Bracketed form: ( … tag … )  [ … tag … ]  { … tag … }
        .replace(new RegExp(`[\\(\\[\\{][^\\(\\)\\[\\]\\{\\}]*${TAG}[^\\(\\)\\[\\]\\{\\}]*[\\)\\]\\}]`, 'gi'), ' ')
        // Bare or separator-prefixed ("_z-library", " - 1lib"), with a right-hand
        // token boundary so "zlibrarian" and the like are left alone.
        .replace(new RegExp(`(?:^|[\\s._-])+${TAG}(?![A-Za-z])`, 'gi'), ' ');

    // Tidy up whatever separators/whitespace are left behind.
    cleaned = cleaned
        .replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, ' ')     // empty brackets
        .replace(/\s{2,}/g, ' ')                       // collapse spaces
        .replace(/[\s._-]*[-–—]+[\s._-]*$/g, '')       // trailing dash runs
        .replace(/^[\s._-]+|[\s._-]+$/g, '')           // trim edge separators
        .trim();

    // Never return an empty string — fall back to the original name.
    return cleaned || name;
}

module.exports = { stripLibraryTags };
