/**
 * Procedural SVG avatar generator for book characters.
 *
 * Renders a monogram tile: the character's initials in a serif face on a
 * muted, deterministically-chosen background — the look of a library plate
 * rather than a cartoon. Fully self-contained: no network, no image assets,
 * no webfonts (system serif stack only).
 *
 * The tile is faceless by design, so `gender` and `ageBand` no longer affect
 * the artwork. Both are still accepted so existing callers keep working.
 */

// Small seeded RNG (mulberry32) so avatars are reproducible per seed
function makeRng(seed) {
    let h = 1779033703 ^ String(seed).length;
    for (const ch of String(seed)) {
        h = Math.imul(h ^ ch.charCodeAt(0), 3432918353);
        h = (h << 13) | (h >>> 19);
    }
    let a = h >>> 0;
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Muted book-jacket tones. Each is dark enough for the cream monogram to
// stay legible at deck size.
const TILE_COLORS = [
    '#2F3E4E', // slate ink
    '#5B2733', // wine
    '#2E4739', // forest
    '#7A4A2E', // clay
    '#33345E', // indigo
    '#5A4632', // umber
    '#1F3B45', // teal shadow
    '#4A2F4E', // plum
    '#6A3B2A', // brick
    '#3C4A2E'  // olive
];

const INK = '#F2EADC'; // warm cream for the letters and the rule

// Which style generateAvatar() renders. Switch to 'monogram' for the
// initials tiles instead of drawn portraits.
const DEFAULT_STYLE = 'portrait';

function pick(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
}

// Name particles that shouldn't claim an initial: "Ludwig van Beethoven" → LB
const PARTICLES = new Set(['de', 'del', 'della', 'da', 'di', 'du', 'van', 'von',
    'der', 'den', 'la', 'le', 'el', 'al', 'bin', 'ibn', 'st', 'the', 'of']);

/**
 * Initials for a display name: up to two letters, skipping particles.
 * "Kristin Ortega" → KO, "Narrator" → N, "Ludwig van Beethoven" → LB
 */
function initialsFor(name) {
    const all = String(name || '')
        .replace(/[^\p{L}\p{N}\s'’-]/gu, ' ')
        .split(/\s+/)
        .filter(Boolean);
    // Drop particles, but never drop every word (a name that is only a
    // particle still deserves a letter).
    const significant = all.filter(w => !PARTICLES.has(w.toLowerCase()));
    const words = significant.length ? significant : all;

    if (!words.length) return '?';
    const letters = words.length === 1
        ? [words[0][0]]
        : [words[0][0], words[words.length - 1][0]];
    return letters.join('').toUpperCase();
}

/**
 * Monogram tile: initials in a serif face on a muted bookplate ground.
 * Faceless, so gender/ageBand don't apply.
 */
function monogramAvatar({ seed = 'x', name = null } = {}) {
    // When no name is given, fall back to the seed — dropping any "bookId:"
    // prefix so the initials come from the character, not the book id.
    const label = name != null ? name : String(seed).replace(/^[^:]*:/, '');
    const initials = initialsFor(label);

    const rng = makeRng(seed);
    const tile = TILE_COLORS[Math.floor(rng() * TILE_COLORS.length)];

    // A letter pair needs to be a little smaller to breathe inside the rule
    const fontSize = initials.length > 1 ? 42 : 52;
    const tracking = initials.length > 1 ? 3 : 0;
    // Letter-spacing adds a trailing gap after the final letter; shift left by
    // half of it so the pair stays optically centred.
    const x = 60 - tracking / 2;

    const serif = "Georgia, 'Iowan Old Style', 'Palatino Linotype', Palatino, 'Times New Roman', serif";

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">` +
        `<rect width="120" height="120" fill="${tile}"/>` +
        // Faint inset rule, like a bookplate border
        `<rect x="7.5" y="7.5" width="105" height="105" fill="none" ` +
        `stroke="${INK}" stroke-opacity="0.28" stroke-width="1"/>` +
        `<text x="${x}" y="60" dy=".35em" text-anchor="middle" ` +
        `font-family="${serif}" font-size="${fontSize}" letter-spacing="${tracking}" ` +
        `fill="${INK}">${escapeXml(initials)}</text>` +
        `</svg>`;
}

function escapeXml(s) {
    return String(s).replace(/[<>&"']/g, ch => (
        { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[ch]
    ));
}

// ==================== Refined portrait style ====================
// A drawn face, but deliberately restrained: desaturated palette, elongated
// proportions, fine line work, almond eyes with a real lid line rather than
// dot pupils, and a neutral mouth. Gender and age band shape the hair, jaw
// and colouring.

const P_SKIN = ['#E8C8AE', '#DDB392', '#C99A76', '#AE7E5D', '#8D6248', '#6E4B37', '#F0D6BE'];
const P_HAIR = ['#3A3129', '#4E3B2A', '#63482F', '#7A5B3A', '#2A2620', '#5C3A2A', '#38302B', '#8E6B44'];
// Grey/white hair has to stay darker than the palest skin tones or the head
// reads as bald — these are steel and pewter greys rather than true white.
const P_HAIR_SENIOR = ['#A8A5A0', '#B6B3AC', '#98969A', '#8E9498', '#A29C93'];
const P_GARMENT = ['#4A5A68', '#5C6552', '#6B5A63', '#7A6A58', '#4F5A72', '#63564E', '#556660'];
const P_GROUND = ['#DAD8D2', '#D6DCDD', '#DDD8D4', '#D8DAD5', '#E0DAD6', '#D4D9DE', '#D9DCD8'];
const P_IRIS = ['#4A3B2E', '#3C3833', '#4E5A5E', '#55432F', '#3E4A42'];

// Mix a hex colour toward black (t<0) or white (t>0) by fraction |t|
function mix(hex, t) {
    const n = parseInt(hex.slice(1), 16);
    const ch = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v =>
        Math.max(0, Math.min(255, Math.round(t >= 0 ? v + (255 - v) * t : v * (1 + t)))));
    return '#' + ch.map(v => v.toString(16).padStart(2, '0')).join('');
}

function portraitAvatar({ seed = 'x', gender = 'unknown', ageBand = 'adult' } = {}) {
    const rng = makeRng(seed);
    const female = gender === 'female';
    const male = gender === 'male';
    const band = ['child', 'young', 'adult', 'senior'].includes(ageBand) ? ageBand : 'adult';
    const senior = band === 'senior';
    const child = band === 'child';

    const ground = pick(rng, P_GROUND);
    const skin = pick(rng, P_SKIN);
    const hair = senior ? pick(rng, P_HAIR_SENIOR) : pick(rng, P_HAIR);
    const garment = pick(rng, P_GARMENT);
    const iris = pick(rng, P_IRIS);

    const line = mix(skin, -0.45);   // fine feature lines, derived from skin
    const shade = mix(skin, -0.14);  // soft form shadow

    // Elongated head; children keep a slightly shorter, rounder skull
    const cx = 60;
    const cy = child ? 58 : 55;
    const rx = child ? 20 : 19;
    const ry = child ? 23 : 26;
    // Male jaw is squarer: a higher taper factor keeps the jaw wide longer
    const jaw = male ? 0.72 : female ? 0.5 : 0.6;

    const p = [];
    p.push(`<rect width="120" height="120" fill="${ground}"/>`);

    // --- Hair mass behind the head (long styles) --------------------------
    const longHair = female ? rng() > 0.25 : (!male && rng() > 0.55);
    const updo = female && !longHair && rng() > 0.5;
    if (longHair) {
        const drop = child ? 26 : 46;
        p.push(`<path d="M${cx - rx - 5} ${cy - 2} C${cx - rx - 9} ${cy + drop * 0.6} ${cx - rx - 6} ${cy + drop} ${cx - rx + 2} ${cy + drop}` +
            ` L${cx + rx - 2} ${cy + drop} C${cx + rx + 6} ${cy + drop} ${cx + rx + 9} ${cy + drop * 0.6} ${cx + rx + 5} ${cy - 2} Z" fill="${hair}"/>`);
    }
    if (updo) {
        p.push(`<circle cx="${cx}" cy="${cy - ry - 4}" r="8" fill="${hair}"/>`);
    }

    // --- Neck and shoulders ----------------------------------------------
    p.push(`<path d="M${cx - 7} ${cy + ry - 6} L${cx - 7} ${cy + ry + 6} L${cx + 7} ${cy + ry + 6} L${cx + 7} ${cy + ry - 6} Z" fill="${mix(skin, -0.1)}"/>`);
    const shoulderY = cy + ry + 8;
    p.push(`<path d="M18 120 C20 ${shoulderY + 6} ${cx - 20} ${shoulderY} ${cx} ${shoulderY}` +
        ` C${cx + 20} ${shoulderY} 100 ${shoulderY + 6} 102 120 Z" fill="${garment}"/>`);
    // Collar
    p.push(`<path d="M${cx - 9} ${shoulderY} L${cx} ${shoulderY + 8} L${cx + 9} ${shoulderY}" fill="none" stroke="${mix(garment, -0.18)}" stroke-width="1.6" stroke-linejoin="round"/>`);

    // --- Head: tapered cranium to a soft chin -----------------------------
    p.push(`<path d="M${cx - rx} ${cy - 3}` +
        ` C${cx - rx} ${cy - ry - 5} ${cx + rx} ${cy - ry - 5} ${cx + rx} ${cy - 3}` +
        ` C${cx + rx} ${cy + ry * jaw} ${cx + rx * 0.6} ${cy + ry} ${cx} ${cy + ry}` +
        ` C${cx - rx * 0.6} ${cy + ry} ${cx - rx} ${cy + ry * jaw} ${cx - rx} ${cy - 3} Z" fill="${skin}"/>`);
    // Form shadow down the left cheek
    p.push(`<path d="M${cx - rx} ${cy - 3} C${cx - rx} ${cy + ry * jaw} ${cx - rx * 0.6} ${cy + ry} ${cx} ${cy + ry}` +
        ` C${cx - rx * 0.25} ${cy + ry - 3} ${cx - rx * 0.55} ${cy + 6} ${cx - rx * 0.5} ${cy - 3} Z" fill="${shade}" opacity="0.55"/>`);
    // Ears
    p.push(`<ellipse cx="${cx - rx + 1}" cy="${cy + 3}" rx="2.4" ry="4.5" fill="${mix(skin, -0.06)}"/>`);
    p.push(`<ellipse cx="${cx + rx - 1}" cy="${cy + 3}" rx="2.4" ry="4.5" fill="${mix(skin, -0.06)}"/>`);

    // --- Eyes: almond with a lid line, small iris -------------------------
    const eyeY = cy + (child ? 1 : 0);
    const dx = 7.5;
    const ew = 4.6, eh = 2.6;
    const eye = (ex) => {
        p.push(`<path d="M${ex - ew} ${eyeY} Q${ex} ${eyeY - eh} ${ex + ew} ${eyeY} Q${ex} ${eyeY + eh * 0.8} ${ex - ew} ${eyeY} Z" fill="#F7F3EE"/>`);
        p.push(`<circle cx="${ex}" cy="${eyeY - 0.1}" r="1.9" fill="${iris}"/>`);
        p.push(`<circle cx="${ex}" cy="${eyeY - 0.1}" r="0.8" fill="#241F1B"/>`);
        // Upper lid — the heaviest line on the face
        p.push(`<path d="M${ex - ew} ${eyeY} Q${ex} ${eyeY - eh - 0.5} ${ex + ew} ${eyeY}" fill="none" stroke="${mix(line, -0.25)}" stroke-width="1.1" stroke-linecap="round"/>`);
    };
    eye(cx - dx); eye(cx + dx);

    // Brows: fine, a little heavier and flatter on men
    const browY = eyeY - (male ? 6.5 : 7.5);
    const browLift = male ? 1 : 2;
    const browColor = senior ? mix(hair, -0.12) : mix(hair, 0.05);
    [-1, 1].forEach(s => {
        const bx = cx + s * dx;
        p.push(`<path d="M${bx - s * 4.6} ${browY + 1} Q${bx} ${browY - browLift} ${bx + s * 4.6} ${browY + 0.6}"` +
            ` fill="none" stroke="${browColor}" stroke-width="${male ? 1.8 : 1.3}" stroke-linecap="round"/>`);
    });

    // Nose: a bridge shadow and a soft base, no outline
    p.push(`<path d="M${cx - 0.5} ${eyeY + 3} L${cx - 1.5} ${eyeY + 8.5} Q${cx} ${eyeY + 9.8} ${cx + 1.8} ${eyeY + 8.6}"` +
        ` fill="none" stroke="${line}" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" opacity="0.75"/>`);

    // Mouth: neutral. A faint line with the barest curve, plus a lip shadow.
    const mouthY = cy + ry - (child ? 9 : 10);
    const curve = senior ? -0.6 : 0.7; // seniors settle very slightly downward
    p.push(`<path d="M${cx - 5.5} ${mouthY} Q${cx} ${mouthY + curve} ${cx + 5.5} ${mouthY}"` +
        ` fill="none" stroke="${mix('#9C6258', -0.1)}" stroke-width="1.5" stroke-linecap="round"/>`);
    p.push(`<path d="M${cx - 4} ${mouthY + 2.6} Q${cx} ${mouthY + 3.4} ${cx + 4} ${mouthY + 2.6}"` +
        ` fill="none" stroke="${shade}" stroke-width="0.9" stroke-linecap="round" opacity="0.6"/>`);

    // --- Top hair --------------------------------------------------------
    // Sideburn depth is what separates a crop from a helmet: the old single
    // shape ran to eye level on both sides and read as a bowl cut, so each
    // style sets how far down the sides the mass reaches.
    const receding = senior && male && rng() > 0.5;
    if (!receding) {
        const styles = longHair || updo
            ? ['framed']
            : male ? ['crop', 'part', 'sweptBack']
            : ['part', 'sweptBack', 'crop', 'framed'];
        const style = pick(rng, styles);

        // side  = how far below the temple the mass runs
        // dip   = how low the hairline sits over the forehead
        // slant = asymmetry of the fringe (a parting)
        const geom = {
            crop:      { side: 6,  dip: 5 + rng() * 2, slant: 0 },
            part:      { side: 8,  dip: 7 + rng() * 3, slant: (rng() > 0.5 ? 1 : -1) * (5 + rng() * 3) },
            sweptBack: { side: 5,  dip: 1.5 + rng() * 2, slant: 0 },
            framed:    { side: 13, dip: 7 + rng() * 3, slant: (rng() - 0.5) * 6 }
        }[style];
        const sideY = cy - ry + Math.max(geom.side, child ? 8 : 6) + (child ? 3 : 0);
        const hairY = cy - ry + geom.dip;

        p.push(`<path d="M${cx - rx - 0.5} ${sideY}` +
            ` C${cx - rx - 1} ${cy - ry - 7} ${cx + rx + 1} ${cy - ry - 7} ${cx + rx + 0.5} ${sideY}` +
            // right temple back in to the hairline
            ` C${cx + rx - 1} ${hairY + 3} ${cx + geom.slant + 7} ${hairY} ${cx + geom.slant} ${hairY + 0.5}` +
            // across the forehead to the left temple
            ` C${cx - rx + 5} ${hairY + 1.5} ${cx - rx + 1} ${hairY + 2} ${cx - rx - 0.5} ${sideY} Z" fill="${hair}"/>`);

        // (A parting crease was tried here and cut: any stroke long enough to
        // read at deck size poked out past the crown, since the hair's top
        // edge drops away toward the temples.)
    } else {
        // Receding: temples only
        p.push(`<path d="M${cx - rx - 1} ${cy + 2} C${cx - rx - 1} ${cy - ry - 2} ${cx - 4} ${cy - ry - 3} ${cx - 6} ${cy - ry + 4}` +
            ` C${cx - 10} ${cy - ry + 2} ${cx - rx + 2} ${cy - ry + 8} ${cx - rx + 2} ${cy + 2} Z" fill="${hair}"/>`);
        p.push(`<path d="M${cx + rx + 1} ${cy + 2} C${cx + rx + 1} ${cy - ry - 2} ${cx + 4} ${cy - ry - 3} ${cx + 6} ${cy - ry + 4}` +
            ` C${cx + 10} ${cy - ry + 2} ${cx + rx - 2} ${cy - ry + 8} ${cx + rx - 2} ${cy + 2} Z" fill="${hair}"/>`);
    }

    // Facial hair: adult/senior men, sometimes. Drawn low-contrast so it
    // reads as stubble/close beard rather than a cartoon lump.
    if (male && !child && band !== 'young' && rng() > 0.5) {
        p.push(`<path d="M${cx - rx + 3} ${cy + 2} C${cx - rx + 3} ${cy + ry * jaw + 4} ${cx - rx * 0.6} ${cy + ry} ${cx} ${cy + ry}` +
            ` C${cx + rx * 0.6} ${cy + ry} ${cx + rx - 3} ${cy + ry * jaw + 4} ${cx + rx - 3} ${cy + 2}` +
            ` C${cx + 6} ${cy + 8} ${cx - 6} ${cy + 8} ${cx - rx + 3} ${cy + 2} Z" fill="${hair}" opacity="0.62"/>`);
        // Restate the mouth over the beard
        p.push(`<path d="M${cx - 5} ${mouthY} Q${cx} ${mouthY + curve} ${cx + 5} ${mouthY}"` +
            ` fill="none" stroke="${mix('#7E4C44', -0.1)}" stroke-width="1.4" stroke-linecap="round"/>`);
    }

    // Age lines: a suggestion only — brow furrow and nasolabial hints
    if (senior) {
        p.push(`<path d="M${cx - 12} ${cy + 8} q3 3 5.5 3.5 M${cx + 6.5} ${cy + 11.5} q2.5 -0.5 5.5 -3.5"` +
            ` fill="none" stroke="${line}" stroke-width="0.85" stroke-linecap="round" opacity="0.5"/>`);
        p.push(`<path d="M${cx - 5} ${browY - 4} q5 -1.5 10 0" fill="none" stroke="${line}" stroke-width="0.8" stroke-linecap="round" opacity="0.35"/>`);
    }

    // Glasses on some adults/seniors — thin wire, no thick rims
    if (!child && rng() > (senior ? 0.5 : 0.82)) {
        const r = 5.6;
        p.push(`<g fill="none" stroke="${mix(garment, -0.35)}" stroke-width="1" opacity="0.85">` +
            `<circle cx="${cx - dx}" cy="${eyeY}" r="${r}"/><circle cx="${cx + dx}" cy="${eyeY}" r="${r}"/>` +
            `<path d="M${cx - dx + r} ${eyeY} q${dx - r} -1.4 ${(dx - r) * 2} 0"/>` +
            `<path d="M${cx - dx - r} ${eyeY - 0.5} L${cx - rx + 1} ${eyeY - 1.5}"/>` +
            `<path d="M${cx + dx + r} ${eyeY - 0.5} L${cx + rx - 1} ${eyeY - 1.5}"/></g>`);
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">${p.join('')}</svg>`;
}

// ==================== Victorian cameo style ====================
// A paper-cut silhouette in an oval vignette. The front edge is cut landmark
// by landmark (brow, nose, lips, chin) with y strictly decreasing as it
// climbs, so no segment doubles back into a spur. Those landmarks are what
// distinguish one character from another, since everything is one flat tone.

const C_GROUND = ['#EFE6D6', '#ECE7DA', '#EDE4D4', '#EAE6DC', '#F0E8DA'];
const C_INK = ['#2B2723', '#2A2A2E', '#332B26', '#26292B', '#302A2A'];

function cameoAvatar({ seed = 'x', gender = 'unknown', ageBand = 'adult' } = {}) {
    const rng = makeRng(seed);
    const female = gender === 'female';
    const male = gender === 'male';
    const band = ['child', 'young', 'adult', 'senior'].includes(ageBand) ? ageBand : 'adult';
    const child = band === 'child';

    const ground = pick(rng, C_GROUND);
    const ink = pick(rng, C_INK);

    // Per-character variation in the profile itself
    const nose = 24 + rng() * 4 - (male ? 1.2 : 0);   // how far the tip projects
    const noseTipY = 56.4 + rng() * 1.8;
    const chinX = 33 + rng() * 2.4 + (male ? 0.8 : 0); // chin projection
    const brow = 34.4 + rng() * 1.6;                   // brow ridge depth
    const lip = 30.2 + rng() * 1.2;                    // lip projection
    // Children get a shorter face and a snubber nose
    const yTop = child ? 21 : 17;

    const d = [
        `M 63 ${yTop}`,
        `C 78 ${yTop}, 90 ${yTop + 13}, 90 47`,
        'C 90 61, 87 69, 83 74',
        'C 81 80, 83 84, 87 88',
        'C 97 94, 106 104, 108 120',
        'L 16 120',
        'C 18 104, 27 96, 40 90',
        'C 47 87, 52.5 84.5, 53.5 79.5',
        `C 47 79.5, 39.5 78.5, ${chinX + 1.5} 75.5`,
        `C ${chinX - 0.2} 74.2, ${chinX} 73.4, ${chinX} 72.4`,
        `C ${lip + 0.6} 71.4, ${lip} 70.8, ${lip + 0.2} 69.8`,
        `C ${lip + 2} 69, ${lip + 2.2} 68.2, ${lip + 2} 67.4`,
        `C ${lip + 0.4} 66.6, ${lip - 0.2} 65.8, ${lip} 64.8`,
        `C ${lip + 2.2} 64, ${lip + 3} 63, ${lip + 3} 61.6`,
        `C ${nose + 6} 60.4, ${nose + 0.4} ${noseTipY + 2} ${nose} ${noseTipY}`,
        `C ${nose + 0.8} 53.6, ${brow - 3.6} 50, ${brow - 1.2} 46.4`,
        `C ${brow} 44.4, ${brow - 0.8} 43, ${brow + 0.6} 41`,
        `C ${brow + 1.8} 34.4, 41 25.4, 48.5 ${yTop + 4}`,
        `C 52.6 ${yTop + 1}, 57.6 ${yTop}, 63 ${yTop}`,
        'Z'
    ].join(' ');

    const hair = [];
    if (female || (!male && rng() > 0.5)) {
        // Upswept with a chignon at the nape
        hair.push(`<ellipse cx="64" cy="${yTop + 8}" rx="21" ry="13"/>`);
        hair.push(`<circle cx="80" cy="30" r="7"/>`);
        hair.push(`<circle cx="${85 + rng() * 3}" cy="${39 + rng() * 4}" r="${9 + rng() * 2.5}"/>`);
    } else if (male) {
        // Short, with a slight sweep at the brow
        hair.push(`<ellipse cx="64" cy="${yTop + 7}" rx="20" ry="11"/>`);
        if (rng() > 0.5) hair.push(`<path d="M${brow + 2} 40 C40 30, 52 24, 66 25 L66 34 Z"/>`);
        // Some men get a beard along the jaw
        if (band !== 'child' && band !== 'young' && rng() > 0.55) {
            hair.push(`<path d="M${chinX + 1} 73 C${chinX + 4} 84, 46 88, 56 82 C56 76, 54 74, 53.5 79.5 C47 79.5, 40 78.5, ${chinX + 1.5} 75.5 Z"/>`);
        }
    } else {
        hair.push(`<ellipse cx="64" cy="${yTop + 8}" rx="20.5" ry="12"/>`);
        hair.push(`<path d="M84 44 C90 56, 88 68, 80 74 L74 60 Z"/>`);
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">` +
        `<defs><clipPath id="ov"><ellipse cx="60" cy="60" rx="47" ry="53"/></clipPath></defs>` +
        `<rect width="120" height="120" fill="${ground}"/>` +
        `<ellipse cx="60" cy="60" rx="47" ry="53" fill="${mix(ground, -0.07)}"/>` +
        // Scale the figure down inside the vignette so the head clears the
        // rule and the shoulders aren't sliced off by the oval clip
        `<g clip-path="url(#ov)" fill="${ink}">` +
        `<g transform="translate(60 64) scale(0.82) translate(-60 -60)">` +
        `<path d="${d}"/>${hair.join('')}</g></g>` +
        `<ellipse cx="60" cy="60" rx="47" ry="53" fill="none" stroke="${ink}" stroke-opacity="0.5" stroke-width="1.5"/>` +
        `<ellipse cx="60" cy="60" rx="43.5" ry="49.5" fill="none" stroke="${ink}" stroke-opacity="0.25" stroke-width="0.8"/>` +
        `</svg>`;
}

const STYLES = ['portrait', 'cameo', 'monogram'];

/**
 * Generate an SVG avatar.
 * @param {Object} opts
 * @param {string} opts.seed    - any string; same seed → same avatar
 * @param {string} opts.name    - display name (used by the monogram style)
 * @param {string} opts.gender  - 'male' | 'female' | other
 * @param {string} opts.ageBand - 'child' | 'young' | 'adult' | 'senior'
 * @param {string} opts.style   - 'portrait' (default) | 'cameo' | 'monogram'
 * @returns {string} SVG markup
 */
function generateAvatar(opts = {}) {
    const style = STYLES.includes(opts.style) ? opts.style : DEFAULT_STYLE;
    if (style === 'monogram') return monogramAvatar(opts);
    if (style === 'cameo') return cameoAvatar(opts);
    return portraitAvatar(opts);
}

module.exports = {
    generateAvatar, monogramAvatar, portraitAvatar, cameoAvatar,
    initialsFor, STYLES
};
