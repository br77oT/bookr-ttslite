// Find code the reader is going to read aloud as prose.
//
// Two different misses, reported separately:
//
//   lost listings  — the book's source has more <pre> blocks than the stored
//                    chapters do. The sentence processor used to rebuild a
//                    container from its plain text, which destroyed any <pre>
//                    nested inside it (Packt puts a whole example inside a
//                    bullet). Nothing downstream can recover those: the lines
//                    arrive glued into one blob with no monospace face and no
//                    run of code-shaped lines, so neither code detector in the
//                    reader can see them. Fixed in sentenceProcessor.js
//                    (unmixListingContainers) — books imported before the fix
//                    have to be imported again.
//
//   loose code     — sentences outside any <pre> that read as code: a comment
//                    line ("// app/data/getProductData.ts"), a statement, or a
//                    flattened listing (a paragraph with a comment or a brace
//                    buried in the middle of it). These are what the reader's
//                    text fallback is meant to catch, so a hit here is either a
//                    gap in that detector or a lost listing seen from the other
//                    side.
//
// Usage:
//   node scripts/scan-missed-code.js <bookDir>       one book
//   node scripts/scan-missed-code.js --all           the whole library
//   node scripts/scan-missed-code.js --all --brief   one line per book
//   …  [--limit N]   samples shown per chapter (default 5)
//   …  [--weak]      include statement-shaped hits (noisy: a table of contents
//                    line like "useMemo: Memorizes a calculated value" matches)
//   …  [--json]      machine-readable

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

const LIBRARY = path.join(__dirname, '..', 'library');

// Mirrors CODE_PATTERNS / codeLineScore in public/js/reader.js — the detector
// the reader itself runs. Kept case-sensitive for the same reason: prose opens
// with a capital, code with a lowercase identifier, `#`, `@` or a bracket.
const CODE_PATTERNS = [
    /^(from|import)\s+[\w.]+/,
    /^(async\s+)?(def|class)\s+\w+/,
    /^@\w[\w.]*\s*(\(|$)/,
    /^(const|let|var|function|export|public|private|static|void|struct|impl|fn)\b/,
    /^(if|elif|else|for|while|try|except|finally|with|switch|case|do)\b[^.!?]*:\s*$/,
    /^(return|yield|raise|assert|await|break|continue|pass|throw|delete)\b/,
    /^(>>>|\.\.\.|\$)\s/,
    /^[\w.\[\]'"]+\s*(=|\+=|-=|\|=)\s*[^=]/,
    /^\w[\w.]*\(.*\)\s*[;,]?$/,
    /^[)\]}]/,
    /^[a-z_]\w*\s*:\s*[\w\[]/,
    /[{;]\s*$/
];

function codeLineScore(text) {
    const t = (text || '').trim();
    if (!t) return 0;
    if (/^#\s*\w/.test(t)) return /^#\s*\d+[.)]?\s*$/.test(t) ? 0.5 : 0.8;
    if (/^\/\/|^\/\*|^\*\s/.test(t)) return 0.8;
    for (const re of CODE_PATTERNS) if (re.test(t)) return 1;
    const symbols = (t.match(/[(){}\[\]=_:;.'"<>|&/\\-]/g) || []).length;
    const density = symbols / t.length;
    const identifier = /\w+_\w+|\w+\.\w+\(|\w+\(\)/.test(t);
    if (density > 0.14 && identifier && !/^[A-Z]/.test(t)) return 0.7;
    return 0;
}

// A listing that was flattened into a paragraph does not *start* like code —
// it starts with the prose that introduced it ("Cannot use hooks in Server
// Components error: // This will cause an error function Broken…"). The tell is
// code punctuation and a comment or a brace turning up mid-sentence, in a line
// far longer than any real line of code.
function looksFlattened(t) {
    if (t.length < 80) return false;
    const marks = (t.match(/\s\/\/\s|\)\s*\{|=>|\};|\bfunction\s+\w+\(|\bconst\s+\w+\s*=/g) || []).length;
    if (marks < 2) return false;
    const symbols = (t.match(/[(){}\[\]=<>;]/g) || []).length;
    return symbols / t.length > 0.04;
}

const readJSON = (p) => JSON.parse(fs.readFileSync(p, 'utf-8'));

// Every <pre> that holds text, in whatever the book was converted from. The
// extracted source sits beside the chapters for EPUBs (EPUB/, OEBPS/, OPS/),
// which is exactly the case this scan is about; a PDF book has none and is
// simply reported as having no source to compare against.
function sourcePreCount(bookDir) {
    const roots = ['EPUB', 'OEBPS', 'OPS', 'content', 'text']
        .map(d => path.join(bookDir, d)).filter(d => fs.existsSync(d));
    if (!roots.length) return null;
    let total = 0, nested = 0;
    for (const root of roots) {
        for (const file of walk(root)) {
            if (!/\.x?html?$/i.test(file)) continue;
            const $ = cheerio.load(fs.readFileSync(file, 'utf-8'), { xmlMode: false });
            $('pre').each((i, el) => {
                if ($(el).text().trim().length < 2) return;
                total++;
                // The shape that used to be destroyed: a listing inside a
                // container the processor rebuilds from its own text.
                if ($(el).parents('li, td, th, blockquote, figcaption, p').length) nested++;
            });
        }
    }
    return { total, nested };
}

function* walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* walk(full);
        else yield full;
    }
}

function scanBook(bookDir, { limit = 5, weak = false } = {}) {
    const out = { dir: bookDir, name: path.basename(bookDir), chapters: [], storedPre: 0, loose: 0, weakCount: 0 };
    let weakCount = 0;
    let chapters;
    try { chapters = readJSON(path.join(bookDir, 'chapters.json')); }
    catch { return { ...out, error: 'no chapters.json' }; }

    for (const ch of chapters) {
        if (!ch.file) continue;
        const file = path.join(bookDir, 'chapters', ch.file);
        let html;
        try { html = fs.readFileSync(file, 'utf-8'); } catch { continue; }
        const $ = cheerio.load(html, { decodeEntities: false });
        $('pre').each((i, el) => { if ($(el).text().trim().length >= 2) out.storedPre++; });

        const hits = [];
        $('span.sentence').each((i, el) => {
            const $el = $(el);
            if ($el.parents('pre').length) return;
            const text = $el.text().replace(/\s+/g, ' ').trim();
            if (text.length < 8) return;
            // A comment line and a flattened listing are all but certain; a
            // bare statement match is not — "useMemo: Memorizes a calculated
            // value" from a table of contents trips the same rule. Statements
            // are counted, and shown only with --weak.
            const why = /^(\/\/|\/\*|#\s*\w)/.test(text) ? 'comment'
                : looksFlattened(text) ? 'flattened listing'
                : codeLineScore(text) >= 0.8 ? 'statement'
                : null;
            if (!why) return;
            if (why === 'statement' && !weak) { weakCount++; return; }
            hits.push({ sentence: $el.attr('data-sentence'), why, text: text.slice(0, 110) });
        });

        if (hits.length) {
            out.loose += hits.length;
            out.chapters.push({
                index: ch.index, title: ch.title || '',
                count: hits.length, samples: hits.slice(0, limit)
            });
        }
    }

    out.weakCount = weakCount;
    out.source = sourcePreCount(bookDir);
    // Listings the conversion swallowed. Counted against the *nested* ones,
    // since those are the ones flattening could reach.
    out.lostListings = out.source ? Math.max(0, out.source.total - out.storedPre) : null;
    return out;
}

function report(r, { brief, limit }) {
    const src = r.source ? `${r.source.total} in source (${r.source.nested} nested)` : 'no source to compare';
    const lost = r.lostListings ? `  LOST ${r.lostListings}` : '';
    console.log(`\n${r.name}`);
    if (r.error) { console.log(`  ${r.error}`); return; }
    console.log(`  listings: ${r.storedPre} stored, ${src}${lost}`);
    console.log(`  loose code sentences: ${r.loose}`
        + (r.weakCount ? `  (+${r.weakCount} weak — statement-shaped, see --weak)` : ''));
    if (brief) return;
    for (const ch of r.chapters) {
        console.log(`  ch ${ch.index} ${ch.title ? `(${ch.title})` : ''} — ${ch.count}`);
        for (const s of ch.samples) {
            console.log(`      #${s.sentence} [${s.why}] ${s.text}`);
        }
        if (ch.count > limit) console.log(`      … ${ch.count - limit} more`);
    }
}

function main() {
    const args = process.argv.slice(2);
    const flag = (n) => args.includes(n);
    const val = (n, d) => { const i = args.indexOf(n); return i === -1 ? d : args[i + 1]; };
    const limit = parseInt(val('--limit', '5'), 10);
    const brief = flag('--brief');
    const weak = flag('--weak');
    const asJson = flag('--json');

    let dirs;
    if (flag('--all')) {
        dirs = fs.readdirSync(LIBRARY, { withFileTypes: true })
            .filter(e => e.isDirectory())
            .map(e => path.join(LIBRARY, e.name));
    } else {
        const target = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--limit');
        if (!target) {
            console.error('Usage: node scripts/scan-missed-code.js <bookDir> | --all [--brief] [--limit N] [--json]');
            process.exit(1);
        }
        dirs = [path.resolve(target)];
    }

    const results = dirs.map(d => scanBook(d, { limit, weak }));
    if (asJson) { console.log(JSON.stringify(results, null, 2)); return; }

    const interesting = results.filter(r => r.error || r.loose || r.lostListings);
    for (const r of interesting) report(r, { brief, limit });
    if (dirs.length > 1) {
        console.log(`\n${interesting.length} of ${results.length} books have something to look at.`);
        const worst = interesting.filter(r => r.lostListings)
            .sort((a, b) => b.lostListings - a.lostListings).slice(0, 10);
        if (worst.length) {
            console.log('\nMost listings lost in conversion (re-import these):');
            for (const r of worst) console.log(`  ${r.lostListings.toString().padStart(4)}  ${r.name}`);
        }
    }
}

if (require.main === module) main();

module.exports = { scanBook, codeLineScore, looksFlattened };
