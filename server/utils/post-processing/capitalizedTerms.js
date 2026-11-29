/**
 * Capitalized-terms scanner.
 *
 * Frequency scan of a book's sentences for:
 *   - the top capitalized single words (mid-sentence only, so "The" at a
 *     sentence start doesn't count)
 *   - capitalized acronyms (RAG, NASA, MCP…)
 *   - the top two-word and three-word capitalized phrases
 *
 * Deliberately simpler than properNounExtractor: no categories, no per-sentence
 * mapping — just counted terms, ranked. The output feeds the Key Terms rail and
 * the "Highlight key terms" text mark in the reader.
 */

// Words that are capitalized for grammatical reasons, not because they name
// something. Filters single words and phrase edges.
const STOPWORDS = new Set(('The A An And But Or Nor For Yet So As At By In On To Of Up If It He She They ' +
    'We You I His Her Its Our Their My Your This That These Those There Here Then Thus Hence When Where While ' +
    'What Who Whom Whose Why How Which Because Since Although Though However Meanwhile Perhaps Maybe Yes No Not ' +
    'Now Later Soon Once Also Still Just Only Even Well Oh Ah Do Did Does Was Were Is Are Be Been Being Had Have ' +
    'Has Will Would Can Could Should Shall May Might Must Let Chapter Part Section Figure Table Listing Page ' +
    'Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July ' +
    'August September October November December One Two Three Four Five Six Seven Eight Nine Ten First Second ' +
    'Third Next Last New Some Any All Both Each Every Either Neither None Other Another Such Same Many Much ' +
    'More Most Few Less Least Several Nothing Something Everything Anything Someone Everyone Nobody Somebody ' +
    "Everybody Anybody Don't Doesn't Didn't Isn't Aren't Wasn't Weren't Won't Can't Couldn't Shouldn't Wouldn't " +
    "I'm I'd I've I'll It's That's What's Who's There's Here's Let's He's She's You're We're They're " +
    'Me Him Them Us Said Says Told Asked Went Come Came Get Got Go Going Gone Very Off Out Down Over Under ' +
    'Again Away Back Ever Never Always Quite Rather Indeed Instead Enough Alone Together').split(' '));

// Case-insensitive stopword test, tolerant of curly apostrophes.
const STOPWORDS_LOWER = new Set([...STOPWORDS].map(w => w.toLowerCase()));
const isStopword = (w) => STOPWORDS_LOWER.has(w.replace(/[’‘]/g, "'").toLowerCase());

// The previous token ending a clause means the next capital is positional.
const BREAK_BEFORE = /[.!?:;]["”’']?$/;

const ROMAN_NUMERAL = /^[IVXLCDM]+$/;

function cleanToken(raw) {
    // strip surrounding punctuation, keep interior apostrophes/hyphens/periods
    return raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9.]+$/g, '').replace(/\.$/, '');
}

function isAcronym(word) {
    // 2–8 capitals (digits allowed after the first letter: MP3, A2A), optional
    // plural s — "APIs". Dotted forms (U.S.) count too. Roman numerals and
    // all-caps stopwords (THE, AND in shouted text or headings) don't count.
    const w = word.replace(/\./g, '').replace(/s$/, '');
    if (!/^[A-Z][A-Z0-9]{1,7}$/.test(w) || !/[A-Z]{2}/.test(w)) return false;
    if (ROMAN_NUMERAL.test(w)) return false;
    if (isStopword(w)) return false;
    return true;
}

// All-caps-ish: the token as it appears is entirely capitals (any length).
// Two or more in a row is a heading or shouting, not acronyms.
function isAllCaps(word) {
    return /^[A-Z][A-Z0-9.'’\-]*$/.test(word) && !/[a-z]/.test(word) && word.replace(/[^A-Z]/g, '').length >= 2;
}

function isCapWord(word) {
    // Word case: capital + lowercase tail ("Alice", "O'Brien", "Jean-Luc")
    return /^[A-Z][a-z'’\-a-zA-Z]*[a-z][a-z'’]*$/.test(word) && !isAcronym(word);
}

function bump(map, key, display) {
    const e = map.get(key);
    if (e) { e.count++; }
    else map.set(key, { term: display, count: 1 });
}

/**
 * Scan an array of chapters, each an array of sentence objects ({text}).
 * Returns { words, acronyms, twoWord, threeWord }, each a ranked
 * [{term, count}] capped at `top` (default 30) — except acronyms, which keeps
 * every acronym seen at least `minCount` times.
 */
function scanChapters(chapterSentences, { top = 30, minCount = 2 } = {}) {
    const words = new Map();      // capitalized words, mid-sentence occurrences
    const acronyms = new Map();
    const twoWord = new Map();
    const threeWord = new Map();

    for (const sentences of chapterSentences) {
        for (const s of sentences || []) {
            const text = s && (s.text || s.textForSpeech) || '';
            if (!text) continue;
            const raws = text.split(/\s+/);
            const tokens = raws.map(cleanToken);

            // Position w starts a sentence/clause if it's the first token or
            // the previous raw token ended one.
            const isStart = (w) => w === 0 || BREAK_BEFORE.test(raws[w - 1]) || /^["“‘]/.test(raws[w]);

            // ---- single words & acronyms --------------------------------
            for (let w = 0; w < tokens.length; w++) {
                const t = tokens[w];
                if (!t || t.length < 2) continue;
                if (isAcronym(t)) {
                    // A neighbour that's also all-caps means a heading or
                    // shouted text ("DRINK ME"), not an acronym.
                    const prev = w > 0 ? tokens[w - 1] : '';
                    const next = w + 1 < tokens.length ? tokens[w + 1] : '';
                    if (isAllCaps(prev) || isAllCaps(next)) continue;
                    const base = t.replace(/\./g, '').replace(/s$/, '');
                    bump(acronyms, base, base);
                } else if (isCapWord(t) && !isStart(w) && !isStopword(t)) {
                    const base = t.replace(/['’]s$/, '');
                    if (base.length >= 2 && !isStopword(base)) bump(words, base.toLowerCase(), base);
                }
            }

            // ---- capitalized runs → 2- and 3-word phrases ---------------
            let run = [];
            const flush = () => {
                if (run.length >= 2) {
                    // trim stopword edges ("The New York" -> "New York")
                    while (run.length && isStopword(run[0])) run.shift();
                    while (run.length && isStopword(run[run.length - 1])) run.pop();
                    for (let i = 0; i + 1 < run.length; i++) {
                        const p2 = `${run[i]} ${run[i + 1]}`;
                        bump(twoWord, p2.toLowerCase(), p2);
                        if (i + 2 < run.length) {
                            const p3 = `${p2} ${run[i + 2]}`;
                            bump(threeWord, p3.toLowerCase(), p3);
                        }
                    }
                }
                run = [];
            };
            for (let w = 0; w < tokens.length; w++) {
                const t = tokens[w];
                const capitalish = t && t.length >= 2 && /^[A-Z]/.test(t) && (isCapWord(t) || isAcronym(t));
                if (!capitalish) { flush(); continue; }
                // A sentence-initial stopword is positional, not part of a name
                if (isStart(w) && isStopword(t)) { flush(); continue; }
                run.push(t.replace(/['’]s$/, ''));
            }
            flush();
        }
    }

    const rank = (map, cap) => [...map.values()]
        .filter(e => e.count >= minCount)
        .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term))
        .slice(0, cap);

    return {
        words: rank(words, top),
        acronyms: rank(acronyms, top),
        twoWord: rank(twoWord, top),
        threeWord: rank(threeWord, top)
    };
}

/**
 * Scan a book folder on disk (library/<bookId>) and write
 * capitalized-terms.json beside chapters.json. Returns the result object.
 */
function scanBook(bookPath, opts = {}) {
    const fs = require('fs');
    const path = require('path');
    const chaptersFile = path.join(bookPath, 'chapters.json');
    if (!fs.existsSync(chaptersFile)) throw new Error(`chapters.json not found in ${bookPath}`);
    const chapters = JSON.parse(fs.readFileSync(chaptersFile, 'utf-8'));

    const chapterSentences = [];
    for (let i = 0; i < chapters.length; i++) {
        const f = path.join(bookPath, 'chapters', `sentences_${i}.json`);
        if (fs.existsSync(f)) chapterSentences.push(JSON.parse(fs.readFileSync(f, 'utf-8')));
    }

    const result = {
        bookId: path.basename(bookPath),
        scannedAt: new Date().toISOString(),
        chapterCount: chapterSentences.length,
        ...scanChapters(chapterSentences, opts)
    };
    fs.writeFileSync(path.join(bookPath, 'capitalized-terms.json'), JSON.stringify(result, null, 2));
    return result;
}

module.exports = { scanChapters, scanBook, STOPWORDS };
