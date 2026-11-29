// Fake book spines for the library's shelf view.
//
// A spine is generated once and stored on the book record, so a book keeps the
// same colour and width every time the shelf is drawn — a shelf that reshuffles
// its colours on each load reads as noise rather than as your library. The
// stored shape is:
//
//   spine: { v, color, ink, band, width, html, … }
//
// `v` is the generator version: bump SPINE_VERSION and every spine is rebuilt
// on the next read, which is how a palette or layout change rolls out.
// `html` is the cached inner markup — built here from escaped fields, so it is
// safe to inject client-side.

const { displayTitle } = require('./book-title');
const SPINE_VERSION = 4;

// Cloth-and-ink colours rather than web primaries: saturated enough to tell
// apart down a shelf, muted enough to sit next to each other. `ink` is the
// text colour that carries on that ground, `band` the darker rule used for the
// publisher's mark near the foot of the spine.
const PALETTE = [
    { color: '#8C2F39', ink: '#F6E7D8', band: '#6B222A' }, // oxblood
    { color: '#2F4858', ink: '#EAF0F4', band: '#22343F' }, // slate
    { color: '#3A6B35', ink: '#F0F5E8', band: '#2B5027' }, // forest
    { color: '#C9722C', ink: '#2A1B0E', band: '#A65B20' }, // amber
    { color: '#1F3A6E', ink: '#E8EEF9', band: '#162B52' }, // navy
    { color: '#D9C6A5', ink: '#3A2E1C', band: '#BCA684' }, // buckram
    { color: '#6B4E8C', ink: '#F2ECF8', band: '#523A6D' }, // plum
    { color: '#B03A48', ink: '#FBEAEC', band: '#8A2B36' }, // crimson
    { color: '#2E7D74', ink: '#E8F5F2', band: '#1F5C55' }, // teal
    { color: '#E0B23C', ink: '#332609', band: '#BE9526' }, // mustard
    { color: '#4A4A4A', ink: '#F0F0F0', band: '#333333' }, // graphite
    { color: '#7D9A5A', ink: '#20290F', band: '#657F45' }, // sage
    { color: '#A8523A', ink: '#FAEDE7', band: '#833D2A' }, // brick
    { color: '#35558A', ink: '#EAF0FA', band: '#28406B' }  // cobalt
];

// Typefaces, so a shelf doesn't look like one publisher set every book. System
// families with a fallback each — the app's own Plus Jakarta Sans is in there
// as one voice among several, not the default.
const FONTS = [
    "'Plus Jakarta Sans', system-ui, sans-serif",
    "Georgia, 'Nimbus Roman', 'Liberation Serif', serif",
    "'URW Bookman', 'Bookman Old Style', 'P052', Georgia, serif",
    "'Trebuchet MS', 'Ubuntu Sans', 'DejaVu Sans', sans-serif",
    "'Liberation Sans Narrow', 'Nimbus Sans Narrow', 'Arial Narrow', sans-serif",
    "'Noto Serif', 'DejaVu Serif', Georgia, serif",
    "'URW Gothic', 'Century Gothic', 'Futura', sans-serif"
];

// Per-spine type treatment. Publishers set spines every which way: some in
// small caps, some in a heavier weight, sizes never quite matching.
const SCALES = [0.88, 0.95, 1, 1, 1.06, 1.14];
const WEIGHTS = [500, 600, 650, 700, 800];

// Roughly one spine in three has its title outlined, the way blocked or
// foil-edged lettering is set on a real jacket. One in seven books leans, and
// one in three stands a little apart from its neighbour — a shelf where every
// book is plumb and touching reads as a printed pattern, not as books.
// Percentages rather than every-nth: over a small divisor the hash is lumpy,
// and on a real library "every third" landed nearer one in five. See chance().
const OUTLINE_PCT = 38;
const LEAN_PCT = 18;
const LEANS = [-6, -5, -4, -3, 3, 4, 5];   // degrees; negative leans left
const GAP_PCT = 38;
const GAP_MIN = 3;
const GAP_RANGE = 12;                       // px, on top of GAP_MIN

// Spine widths, in px, at the shelf's reference height. A pamphlet and a
// 1400-page reference book should be obviously different on the shelf without
// the fat ones swallowing a row.
const MIN_WIDTH = 35;
const MAX_WIDTH = 90;

// Below this a second column of type has nowhere to go, so the author stays
// on the title's line
const TWO_LINE_MIN_WIDTH = 46;

function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < String(str).length; i++) {
        h ^= String(str).charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
}

// 0–99 from the id, for the "some spines do X" decisions. The FNV hash's low
// bits are lumpy, so the byte above them is what gets taken modulo 100 — with
// the raw hash, "38%" came out at 25% of a real library.
function chance(id, salt) {
    return (hash(id + salt) >>> 8) % 100;
}

function escapeHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Pages, or a rough stand-in when the importer never counted any (~450 words
// to a page). Books with neither land on the shelf at a middling width.
function pageEstimate(book) {
    if (book.pageCount > 0) return book.pageCount;
    if (book.totalWords > 0) return Math.round(book.totalWords / 450);
    if (book.chapterCount > 0) return book.chapterCount * 12;
    return 200;
}

function spineWidth(book) {
    const pages = pageEstimate(book);
    // sqrt, not linear: page counts run 20–1400 and a linear map would leave
    // almost everything bunched at the thin end
    const t = Math.min(1, Math.sqrt(pages / 900));
    return Math.round(MIN_WIDTH + t * (MAX_WIDTH - MIN_WIDTH));
}

// Author as it reads on a spine: surname only, which is all there is room for
// once a long title has had its turn.
function spineAuthor(author) {
    const first = String(author || '').split(/[;,&]/)[0].trim();
    if (!first) return '';
    const parts = first.split(/\s+/);
    return parts.length > 1 ? parts[parts.length - 1] : first;
}

// Title and author. On a spine wide enough for it the author gets its own
// line — a second column of type running alongside the title, as on a real
// spine; on a thin one it trails the title on the same line.
function buildHtml(book, width) {
    const author = spineAuthor(book.author);
    const title = '<span class="spine-title">' + escapeHtml(displayTitle(book.title)) + '</span>';
    if (!author) return title;
    const line = '<span class="spine-author">' + escapeHtml(author) + '</span>';
    return width >= TWO_LINE_MIN_WIDTH
        ? '<span class="spine-line">' + title + '</span><span class="spine-line">' + line + '</span>'
        : title + line;
}

// Light lettering wants a darker outline and dark lettering a lighter one;
// the reverse just fills the glyph in with itself.
function isLightInk(hex) {
    const h = String(hex || '').replace('#', '');
    if (h.length < 6) return true;
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    return (0.299 * r + 0.587 * g + 0.114 * b) > 140;
}

// The spine for a book, built if it is missing or was made by an older
// generator. Returns null when the stored one is already current, so callers
// can tell whether they need to save.
function buildSpine(book) {
    if (book.spine && book.spine.v === SPINE_VERSION) return null;
    const swatch = PALETTE[hash(book.id) % PALETTE.length];
    const width = spineWidth(book);
    return {
        v: SPINE_VERSION,
        color: swatch.color,
        ink: swatch.ink,
        band: swatch.band,
        width,
        // A shelf of identical-height books looks printed, not collected
        heightPct: 88 + (hash(book.id + ':h') % 13),   // 88–100
        font: FONTS[hash(book.id + ':f') % FONTS.length],
        scale: SCALES[hash(book.id + ':s') % SCALES.length],
        weight: WEIGHTS[hash(book.id + ':w') % WEIGHTS.length],
        // Roughly one spine in four is set in caps, as on a shelf
        caps: hash(book.id + ':c') % 4 === 0,
        twoLine: width >= TWO_LINE_MIN_WIDTH && !!spineAuthor(book.author),
        // Blocked lettering on some spines — the band colour reads as a ridge
        // around light type, a white line around dark type
        outline: chance(book.id, ':o') < OUTLINE_PCT,
        outlineColor: isLightInk(swatch.ink) ? swatch.band : 'rgba(255,255,255,0.85)',
        // Degrees this book leans, 0 for most of them
        tilt: chance(book.id, ':t') < LEAN_PCT
            ? LEANS[hash(book.id + ':ta') % LEANS.length] : 0,
        // Extra px of shelf before this book, 0 for most of them
        gap: chance(book.id, ':g') < GAP_PCT
            ? GAP_MIN + hash(book.id + ':gw') % GAP_RANGE : 0,
        html: buildHtml(book, width)
    };
}

module.exports = { buildSpine, SPINE_VERSION, PALETTE, MIN_WIDTH, MAX_WIDTH };
