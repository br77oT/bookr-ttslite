/**
 * Names in the margin — the extraction half of reader-margin-nouns.js.
 *
 * Settings → "Names beside the text" draws every sentence's proper nouns in the
 * margin column, level with the sentence they came from. The names are found
 * in the browser from the rendered text rather than read from the server's
 * extraction, which only one book in the library has run. Two passes over the
 * chapter:
 *   1. collect every capitalized word that appears *mid*-sentence — a word
 *      that only ever opens a sentence is "That", "It", "Perhaps", not a name;
 *   2. per sentence, take runs of capitalized tokens, dropping stopwords and
 *      dropping a sentence-opening capital unless pass 1 vouched for it.
 *
 * Everything here is pure: text in, names out, and a row-merging pass over
 * measured tops. The drawing lives in useMargin, which positions the names by
 * the same numbers the note cards use so the two always agree about where a
 * sentence is.
 */

/** Names shown beside one sentence before the rest are dropped. */
export const PER_SENTENCE = 3;
/** …and on one line of the margin, where sentences share a label. */
export const PER_LINE = 4;
/** Vertical room one line of names needs, in px — closer ones are merged. */
export const LINE = 15;

/**
 * Capitals that are grammar rather than names. Kept in step by hand with
 * pojo's utils/post-processing/capitalizedTerms.js.
 */
export const STOPWORDS = new Set(
    (
        'The A An And But Or Nor For Yet So As At By In On To Of Up If It He She They ' +
        'We You I His Her Its Our Their My Your This That These Those There Here Then Thus Hence When Where While ' +
        'What Who Whom Whose Why How Which Because Since Although Though However Meanwhile Perhaps Maybe Yes No Not ' +
        'Now Later Soon Once Also Still Just Only Even Well Oh Ah Do Did Does Was Were Is Are Be Been Being Had Have ' +
        'Has Will Would Can Could Should Shall May Might Must Let Chapter Part Section Figure Table Listing Page ' +
        'One Two Three Four Five Six Seven Eight Nine Ten First Second ' +
        'Third Next Last New Some Any All Both Each Every Either Neither None Other Another Such Same Many Much ' +
        'More Most Few Less Least Several Nothing Something Everything Anything Someone Everyone Nobody Somebody ' +
        "Everybody Anybody Don't Doesn't Didn't Isn't Aren't Wasn't Weren't Won't Can't Couldn't Shouldn't Wouldn't " +
        "I'm I'd I've I'll It's That's What's Who's There's Here's Let's He's She's You're We're They're " +
        'Me Him Them Us Said Says Told Asked Went Come Came Get Got Go Going Gone Very Off Out Down Over Under ' +
        'Again Away Back Ever Never Always Quite Rather Indeed Instead Enough Alone Together'
    )
        .split(' ')
        .map((w) => w.toLowerCase()),
);

/** Titles that belong to the name after them: "Dr. Elias Moss". */
export const TITLES = new Set([
    'mr', 'mrs', 'ms', 'dr', 'prof', 'professor', 'captain', 'capt', 'sgt',
    'sergeant', 'lt', 'lieutenant', 'col', 'colonel', 'gen', 'general', 'sir', 'lady', 'lord',
    'president', 'senator', 'judge', 'justice', 'rev', 'reverend', 'st', 'saint', 'king', 'queen',
    'prince', 'princess', 'uncle', 'aunt', 'father', 'mother', 'detective', 'inspector', 'officer',
]);

/**
 * Strip the punctuation around a token, keeping what is inside a name — the
 * apostrophe of O'Brien stays, the one in "Sarah's" goes with its s, so a
 * character is not listed twice under two spellings.
 */
export function clean(raw: unknown): string {
    return String(raw ?? '')
        .replace(/[“”"(){}[\]]/g, '')
        .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
        .replace(/[’']s$/, '')
        // A footnote marker runs into the word before it once the superscript
        // is flattened into text: "America.16".
        .replace(/\.\d+$/, '');
}

/** A capital at the front, and not SHOUTING a whole clause. */
export function capitalized(w: string): boolean {
    if (!/^[A-Z]/.test(w) || w.length < 2) return false;
    // All-caps up to 8 characters is an acronym (NASA, MCP); longer is a
    // heading or a shout, and every word of it would be "a name".
    if (!/[a-z]/.test(w)) return w.length <= 8;
    return true;
}

export function isStopword(w: string): boolean {
    return STOPWORDS.has(w.replace(/[’‘]/g, "'").toLowerCase());
}

/** A sentence's text as the tokens the passes work on. */
export function splitWords(text: string | null | undefined): string[] {
    return (text || '').trim().split(/\s+/);
}

/**
 * Pass 1: every capitalized word seen away from a sentence's first word. A
 * name opens sentences too, but only a word that also appears in the middle
 * of one has earned the benefit of the doubt.
 */
export function vouchedWords(texts: string[][]): Set<string> {
    const vouched = new Set<string>();
    for (const words of texts) {
        for (let i = 1; i < words.length; i++) {
            const w = clean(words[i]);
            if (w && capitalized(w) && !isStopword(w)) vouched.add(w.toLowerCase());
        }
    }
    return vouched;
}

/** Pass 2: the names in one sentence's words, in the order they appear. */
export function namesIn(words: string[], vouched: Set<string>): string[] {
    const out: string[] = [];
    for (let i = 0; i < words.length; i++) {
        const word = clean(words[i]);
        if (!word || !capitalized(word) || isStopword(word)) continue;

        // Run on while the next word is capitalized too: "Mara Vega", "New
        // Orleans". A title ("Dr.") only counts with a name after it.
        const run = [word];
        let j = i + 1;
        while (j < words.length) {
            const next = clean(words[j]);
            if (!next || !capitalized(next) || isStopword(next)) break;
            run.push(next);
            j++;
            if (run.length >= 4) break;
        }
        if (TITLES.has(run[0].toLowerCase())) {
            // "Captain Mara Vega" and "Mara Vega" are the same person and
            // should read as one name; a title with nobody after it is not a
            // name at all.
            if (run.length === 1) {
                i = j - 1;
                continue;
            }
            run.shift();
        }

        // A sentence's first word is capitalized whatever it is, so it counts
        // only when something else vouches for it: the same word used
        // mid-sentence somewhere in the chapter, or a second capital right
        // after it ("Takeshi Kovacs said…" opens with a name; "Chemically
        // alert, I…" does not).
        if (i === 0 && run.length === 1 && !vouched.has(word.toLowerCase())) continue;

        const name = run.join(' ');
        if (!out.includes(name)) out.push(name);
        i = j - 1;
        if (out.length >= PER_SENTENCE) break;
    }
    return out;
}

/** Both passes over a chapter: one list of names per sentence, in order. */
export function extractNames(texts: (string | null | undefined)[]): string[][] {
    const words = texts.map(splitWords);
    const vouched = vouchedWords(words);
    return words.map((w) => namesIn(w, vouched));
}

/** One sentence's names and its measured top within the column. */
export interface NounLine<T> {
    top: number;
    names: string[];
    ref: T;
}

/** One line of the margin, holding the names of every sentence that starts on it. */
export interface NounRow<T> {
    top: number;
    items: { name: string; ref: T }[];
}

/**
 * Sentences run on inside a paragraph, so two of them often start on the same
 * line of text. Their names share one label rather than one of them being
 * dropped for want of room: a line closer than LINE px to the one above joins
 * it. Only what is within the column's height is kept, and a name whose line
 * would land on top of the one above it is merged rather than nudged — a
 * label that is not level with its sentence is worse than no label.
 */
export function rowsFor<T>(lines: NounLine<T>[], height: number): NounRow<T>[] {
    const rows: NounRow<T>[] = [];
    for (const line of lines) {
        if (line.top < -LINE || line.top > height) continue;
        const last = rows[rows.length - 1];
        if (last && line.top - last.top < LINE) {
            for (const name of line.names) {
                if (!last.items.some((item) => item.name === name)) last.items.push({ name, ref: line.ref });
            }
        } else {
            rows.push({ top: line.top, items: line.names.map((name) => ({ name, ref: line.ref })) });
        }
    }
    return rows;
}

/** The names a row shows — the title lists them all, the label only PER_LINE. */
export function visibleItems<T>(row: NounRow<T>) {
    return row.items.slice(0, PER_LINE);
}
