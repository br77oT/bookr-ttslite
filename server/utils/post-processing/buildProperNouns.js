/**
 * Build a book's proper-nouns.json — the People & Places panel's data.
 *
 * Runs the proper-noun extractor over every chapter's sentences, then drops
 * the "names" the book itself writes in lowercase elsewhere (sentence-initial
 * "Under", "Run"…). The result is cached beside the chapters; the reader's
 * /api/books/:id/proper-nouns route builds it on first request and again
 * whenever chapters.json is newer than the cache (a re-import).
 *
 * Whole-book extraction takes well under a second even for a 25k-sentence
 * technical book, so building synchronously inside a request is fine.
 */

const fs = require('fs');
const path = require('path');
const { extractFromSentences, CATEGORIES } = require('./properNounExtractor');

const NOUNS_FILE = 'proper-nouns.json';

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

function sentencesFile(bookPath, i) {
    return path.join(bookPath, 'chapters', `sentences_${i}.json`);
}

/**
 * Extract the book's proper nouns. Returns the payload the API serves (and the
 * CLI writes). `log` receives progress lines; omit it for a silent build.
 */
function buildProperNouns(bookPath, { log = () => {} } = {}) {
    const chaptersFile = path.join(bookPath, 'chapters.json');
    if (!fs.existsSync(chaptersFile)) throw new Error(`chapters.json not found in ${bookPath}`);
    const chapters = readJson(chaptersFile);
    log(`Processing ${chapters.length} chapters...\n`);

    // Global noun tracking
    const globalNouns = new Map();
    const chapterNouns = []; // Per-chapter noun data

    for (let i = 0; i < chapters.length; i++) {
        const chapter = chapters[i];
        const file = sentencesFile(bookPath, i);

        if (!fs.existsSync(file)) {
            log(`  Chapter ${i}: No sentences file, skipping`);
            chapterNouns.push({ nouns: [], sentenceNouns: [] });
            continue;
        }

        const sentences = readJson(file);
        log(`  Chapter ${i} (${chapter.title || 'Untitled'}): ${sentences.length} sentences`);

        const result = extractFromSentences(sentences, { minOccurrences: 1 });

        chapterNouns.push({
            chapterIndex: i,
            title: chapter.title,
            nouns: result.nouns.map(n => ({
                name: n.name,
                displayName: n.displayName,
                category: n.category,
                count: n.count,
                sentences: n.sentences
            })),
            sentenceNouns: result.sentenceNouns
        });

        for (const noun of result.nouns) {
            if (!globalNouns.has(noun.name)) {
                globalNouns.set(noun.name, {
                    name: noun.name,
                    displayName: noun.displayName,
                    category: noun.category,
                    totalCount: 0,
                    chapters: [],
                    firstSeen: { chapter: i, sentence: noun.sentences[0] }
                });
            }

            const global = globalNouns.get(noun.name);
            global.totalCount += noun.count;
            global.chapters.push({
                chapterIndex: i,
                count: noun.count,
                sentences: noun.sentences
            });

            // Update category if we have better info
            if (noun.category !== CATEGORIES.OTHER && global.category === CATEGORIES.OTHER) {
                global.category = noun.category;
            }
        }

        log(`    Found ${result.nouns.length} unique proper nouns`);
    }

    // --- Corpus-based filtering -------------------------------------------
    // Sentence-initial capitalization makes ordinary words ("Under", "Run")
    // look like names. Scan the whole book once for evidence: how often each
    // word appears lowercase vs capitalized genuinely mid-sentence. A "name"
    // the book itself writes in lowercase is a common word — drop it.
    const lowerCounts = new Map();
    const midCapCounts = new Map();
    // Previous token ends a sentence/clause, or current opens a quote — the
    // next capital is positional, not a name signal.
    const BREAK_BEFORE = /[.!?:;]["”’']?$/;

    for (let i = 0; i < chapters.length; i++) {
        const file = sentencesFile(bookPath, i);
        if (!fs.existsSync(file)) continue;
        const sentences = readJson(file);
        for (const s of sentences) {
            const words = (s.text || '').split(/\s+/);
            for (let w = 1; w < words.length; w++) {
                const raw = words[w];
                const clean = raw.replace(/^[^\w]+|[^\w]+$/g, '');
                if (!clean || clean.length < 2) continue;
                if (/^[a-z]/.test(clean)) {
                    const key = clean.toLowerCase();
                    lowerCounts.set(key, (lowerCounts.get(key) || 0) + 1);
                } else if (/^[A-Z]/.test(clean) &&
                           !BREAK_BEFORE.test(words[w - 1]) && !/^["“‘]/.test(raw)) {
                    const base = clean.replace(/['’]s?$/, '');
                    midCapCounts.set(base, (midCapCounts.get(base) || 0) + 1);
                }
            }
        }
    }

    function isLikelyCommonWord(name) {
        if (name.includes(' ')) return false;           // multi-word names are safe
        const lower = lowerCounts.get(name.toLowerCase()) || 0;
        if (lower === 0) return false;                  // never lowercase → real name
        const midCap = midCapCounts.get(name) || 0;
        if (midCap === 0) return true;                  // only capitalized at sentence starts
        return lower >= 3 * midCap;                     // overwhelmingly a lowercase word
    }

    const removedNames = new Set();
    for (const name of globalNouns.keys()) {
        if (isLikelyCommonWord(name)) {
            globalNouns.delete(name);
            removedNames.add(name);
        }
    }

    // Keep the per-chapter data consistent with the filtered global list
    for (const ch of chapterNouns) {
        if (ch.nouns) ch.nouns = ch.nouns.filter(n => !removedNames.has(n.name));
        if (ch.sentenceNouns) {
            ch.sentenceNouns = ch.sentenceNouns.map(list =>
                list.filter(name => !removedNames.has(name)));
        }
    }

    if (removedNames.size > 0) {
        const sample = [...removedNames].slice(0, 20).join(', ');
        log(`\nCorpus filter removed ${removedNames.size} common-word entries` +
            ` (e.g. ${sample}${removedNames.size > 20 ? ', …' : ''})`);
    }

    const sortedNouns = Array.from(globalNouns.values())
        .sort((a, b) => b.totalCount - a.totalCount);

    const output = {
        bookId: path.basename(bookPath),
        extractedAt: new Date().toISOString(),
        summary: {
            totalNouns: sortedNouns.length,
            byCategory: {}
        },
        nouns: sortedNouns,
        chapterNouns
    };

    for (const noun of sortedNouns) {
        output.summary.byCategory[noun.category] = (output.summary.byCategory[noun.category] || 0) + 1;
    }

    return output;
}

/** Build and save proper-nouns.json. Returns the payload. */
function writeProperNouns(bookPath, opts) {
    const output = buildProperNouns(bookPath, opts);
    fs.writeFileSync(path.join(bookPath, NOUNS_FILE), JSON.stringify(output, null, 2));
    return output;
}

/**
 * True when the cache is missing or older than chapters.json — the book was
 * (re-)imported since the nouns were last extracted.
 */
function properNounsStale(bookPath) {
    const nounsFile = path.join(bookPath, NOUNS_FILE);
    if (!fs.existsSync(nounsFile)) return true;
    const chaptersFile = path.join(bookPath, 'chapters.json');
    if (!fs.existsSync(chaptersFile)) return false; // nothing to rebuild from
    return fs.statSync(chaptersFile).mtimeMs > fs.statSync(nounsFile).mtimeMs;
}

/**
 * The payload for the API: the cached file when fresh, otherwise a rebuild
 * (also on `force`). Books without chapters.json get an empty payload.
 */
function loadOrBuildProperNouns(bookPath, { force = false } = {}) {
    const nounsFile = path.join(bookPath, NOUNS_FILE);
    if (!force && !properNounsStale(bookPath)) {
        try { return readJson(nounsFile); } catch (err) {
            console.error('Error reading proper nouns, rebuilding:', err.message);
        }
    }
    if (!fs.existsSync(path.join(bookPath, 'chapters.json'))) {
        return { nouns: [], chapterNouns: [], summary: { totalNouns: 0 } };
    }
    return writeProperNouns(bookPath);
}

module.exports = { buildProperNouns, writeProperNouns, properNounsStale, loadOrBuildProperNouns, NOUNS_FILE };
