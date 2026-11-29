/**
 * Do Not Read — the pure half of reader-noread.js.
 *
 * Two ways to silence a line, kept side by side in one list:
 *
 *   marks  one sentence (or a selected run), pinned by chapter + its
 *          `data-sentence` index — the sentence-level equivalent of a bookmark.
 *   rules  "skip any line that begins with …". A book's preamble furniture
 *          ("Licensed to", "Download from Wow! eBook", a running head the
 *          converter turned into a sentence) recurs on page after page, and one
 *          rule silences every recurrence. Three line match modes plus
 *          'section' (a heading that matches, and everything under it up to
 *          the next heading of the same or a shallower level — "What's New in
 *          This Chapter" in every chapter), case-insensitive unless asked
 *          otherwise, and each rule is either this book's or the whole
 *          library's (`scope: 'all'`).
 *
 * The verdict lands on the shared sentence-data objects as `noRead` — the same
 * objects the player holds — so the player skips them the way it skips code.
 * Everything here is free of React and the DOM; `useNoRead` owns the state and
 * paints the classes.
 */

import type { NoReadMark, NoReadPayload, NoReadRule, NoReadRuleMode, Sentence } from './types';

export interface NoReadRecord {
    marks: NoReadMark[];
    rules: NoReadRule[];
}

/** 'marked' = silenced by hand, 'rule' = caught by a rule, null = read aloud. */
export type NoReadState = 'marked' | 'rule' | null;

export const emptyNoRead = (): NoReadRecord => ({ marks: [], rules: [] });

export const MARK_TEXT_MAX = 300;
export const RULE_TEXT_MAX = 300;

// ---------------------------------------------------------------- matching

/**
 * Normalised comparison text for a sentence or a rule. Typographic quotes
 * fold to the straight ones a keyboard types, so "What's" finds "What’s".
 */
export function norm(text: unknown, caseSensitive = false): string {
    const t = String(text ?? '')
        .replace(/[\u2018\u2019\u02bc]/g, "'")
        .replace(/[\u201c\u201d]/g, '"')
        .replace(/\s+/g, ' ')
        .trim();
    return caseSensitive ? t : t.toLowerCase();
}

/**
 * Does this rule silence this text? False for an empty rule or empty text. A
 * 'section' rule is compared against a heading's text (begins-with) — the
 * caller decides which texts are headings.
 */
export function ruleMatches(rule: Pick<NoReadRule, 'text' | 'mode' | 'caseSensitive'>, text: unknown): boolean {
    const needle = norm(rule.text, rule.caseSensitive);
    if (!needle) return false;
    const hay = norm(text, rule.caseSensitive);
    if (!hay) return false;
    return rule.mode === 'contains' ? hay.includes(needle) : rule.mode === 'exact' ? hay === needle : hay.startsWith(needle);
}

export const isSectionRule = (rule: Pick<NoReadRule, 'mode'>) => rule.mode === 'section';

/** The first enabled line rule that silences this text, or null (section rules match headings, not lines — see sectionCover). */
export function ruleFor(rules: NoReadRule[], text: unknown): NoReadRule | null {
    for (const rule of rules) {
        if (rule.enabled === false || isSectionRule(rule)) continue;
        if (ruleMatches(rule, text)) return rule;
    }
    return null;
}

/**
 * Which sentences the enabled section rules cover, by sentence index, walking
 * the chapter in order: a heading that matches opens a run, and the run ends
 * at the next heading of the same or a shallower level (a figure caption or a
 * "Note" box, which books mark up as deep headings, stays inside it). The
 * first matching rule owns the run; one that matches a heading inside an open
 * run does not start a second.
 */
export function sectionCover(rules: NoReadRule[], sentences: Sentence[]): Map<number, NoReadRule> {
    const cover = new Map<number, NoReadRule>();
    const sectionRules = rules.filter((r) => r.enabled !== false && isSectionRule(r));
    if (!sectionRules.length) return cover;
    let open: { rule: NoReadRule; level: number; headingId: number } | null = null;
    for (const s of sentences) {
        if (!s) continue;
        const h = s.heading;
        if (h) {
            if (open && h.id !== open.headingId && h.level <= open.level) open = null;
            if (!open) {
                const rule = sectionRules.find((r) => ruleMatches(r, h.text));
                if (rule) open = { rule, level: h.level, headingId: h.id };
            }
        }
        if (open) cover.set(s.index, open.rule);
    }
    return cover;
}

/** How many of these sentences the rule silences (enabled or not); null with no chapter loaded. */
export function ruleHits(rule: NoReadRule, sentences: Sentence[]): number | null {
    if (!sentences.length) return null;
    if (!norm(rule.text, rule.caseSensitive)) return 0;
    if (isSectionRule(rule)) return sectionCover([{ ...rule, enabled: true }], sentences).size;
    let n = 0;
    for (const s of sentences) if (s && ruleMatches(rule, s.text)) n++;
    return n;
}

export function ruleLabel(rule: Pick<NoReadRule, 'mode' | 'text'>): string {
    const mode = rule.mode === 'contains' ? 'contains' : rule.mode === 'exact' ? 'is exactly' : rule.mode === 'section' ? 'in the section' : 'begins with';
    return `${mode} “${rule.text}”`;
}

/** The short mode word the panel's rule rows show. */
export const modeWord = (mode: NoReadRuleMode | undefined) => (mode === 'contains' ? 'contains' : mode === 'exact' ? 'is' : mode === 'section' ? 'section' : 'starts');

// ------------------------------------------------------------------- marks

const markEnd = (m: NoReadMark) => m.sentenceEndIndex ?? m.sentenceIndex;

/** Is this sentence marked by hand (as against caught by a rule)? */
export function isMarked(marks: NoReadMark[], chapterIndex: number, sentenceIndex: number): boolean {
    return marks.some((m) => m.chapterIndex === chapterIndex && sentenceIndex >= m.sentenceIndex && sentenceIndex <= markEnd(m));
}

/** Every data-sentence id the chapter's marks cover. */
export function markedIndexes(marks: NoReadMark[], chapterIndex: number): Set<number> {
    const out = new Set<number>();
    for (const m of marks) {
        if (m.chapterIndex !== chapterIndex) continue;
        const end = markEnd(m);
        for (let i = m.sentenceIndex; i <= end; i++) out.add(i);
    }
    return out;
}

/** Why this sentence is silent, given the loaded chapter's sentences (or none). */
export function stateOf(rec: NoReadRecord, chapterIndex: number, sentenceIndex: number, loadedChapter: number, sentences: Sentence[]): NoReadState {
    if (isMarked(rec.marks, chapterIndex, sentenceIndex)) return 'marked';
    if (chapterIndex !== loadedChapter) return null; // text not loaded
    const data = sentences.find((s) => s && s.index === sentenceIndex);
    if (!data) return null;
    return ruleFor(rec.rules, data.text) || sectionCover(rec.rules, sentences).has(sentenceIndex) ? 'rule' : null;
}

/**
 * Decide every sentence of the loaded chapter, writing `noRead` / `noReadWhy`
 * onto the objects themselves — the player reads them off these same objects,
 * so mutating is all it takes for the next sentence to be skipped.
 */
export function applyVerdict(rec: NoReadRecord, chapterIndex: number, sentences: Sentence[]): void {
    const marked = markedIndexes(rec.marks, chapterIndex);
    const sections = sectionCover(rec.rules, sentences);
    for (const data of sentences) {
        if (!data) continue;
        if (marked.has(data.index)) {
            data.noRead = true;
            data.noReadWhy = 'marked';
        } else {
            const rule = ruleFor(rec.rules, data.text) ?? sections.get(data.index) ?? null;
            data.noRead = !!rule;
            data.noReadWhy = rule ? ruleLabel(rule) : undefined;
        }
    }
}

/** Marks in book order, for the panel. */
export function sortMarks(marks: NoReadMark[]): NoReadMark[] {
    return [...marks].sort((a, b) => a.chapterIndex - b.chapterIndex || a.sentenceIndex - b.sentenceIndex);
}

const newId = (prefix: string) => `${prefix}${Date.now()}${Math.random().toString(36).slice(2, 6)}`;

export interface MarkInput {
    chapterIndex: number;
    sentenceIndex: number;
    sentenceEndIndex?: number;
    text?: string;
}

/** The mark to add for this input, or null when it is invalid or already marked. */
export function buildMark(marks: NoReadMark[], input: MarkInput, chapterTitle: string): NoReadMark | null {
    if (!input || !Number.isInteger(input.sentenceIndex)) return null;
    if (marks.some((m) => m.chapterIndex === input.chapterIndex && m.sentenceIndex === input.sentenceIndex)) return null;
    return {
        id: newId('n'),
        chapterIndex: input.chapterIndex,
        chapterTitle,
        sentenceIndex: input.sentenceIndex,
        sentenceEndIndex: input.sentenceEndIndex ?? input.sentenceIndex,
        text: String(input.text ?? '').slice(0, MARK_TEXT_MAX),
        createdAt: new Date().toISOString(),
    };
}

/** Marks with whatever covers this sentence removed. */
export function withoutSentence(marks: NoReadMark[], chapterIndex: number, sentenceIndex: number): NoReadMark[] {
    return marks.filter((m) => !(m.chapterIndex === chapterIndex && sentenceIndex >= m.sentenceIndex && sentenceIndex <= markEnd(m)));
}

// ------------------------------------------------------------------- rules

export interface RuleInput {
    text: string;
    mode?: NoReadRuleMode;
    caseSensitive?: boolean;
    scope?: 'book' | 'all';
}

export const normalizeMode = (mode: unknown): NoReadRuleMode => (mode === 'contains' || mode === 'exact' || mode === 'section' ? mode : 'starts');

/** Same text (ignoring case and spacing), mode and scope — a rule already here. */
export function isDuplicateRule(rules: NoReadRule[], input: RuleInput): boolean {
    const mode = normalizeMode(input.mode);
    const scope = input.scope === 'all' ? 'all' : 'book';
    const key = norm(input.text, false);
    return rules.some((r) => r.mode === mode && r.scope === scope && norm(r.text, false) === key);
}

/** The rule to add for this input: null when blank, 'duplicate' when already here. */
export function buildRule(rules: NoReadRule[], input: RuleInput): NoReadRule | null | 'duplicate' {
    const clean = String(input.text ?? '').trim();
    if (!clean) return null;
    if (isDuplicateRule(rules, { ...input, text: clean })) return 'duplicate';
    return {
        id: newId('r'),
        text: clean.slice(0, RULE_TEXT_MAX),
        mode: normalizeMode(input.mode),
        caseSensitive: !!input.caseSensitive,
        scope: input.scope === 'all' ? 'all' : 'book',
        enabled: true,
        createdAt: new Date().toISOString(),
    };
}

/**
 * What "Never read lines like this…" offers: a whole sentence as a begins-with
 * rule is brittle (where the converter ends a preamble line moves about), so
 * the seed is its opening words, which is what actually repeats. A section
 * rule takes the whole heading.
 */
export function seedFromText(text: string, { mode = 'starts', words = 6 }: { mode?: NoReadRuleMode; words?: number } = {}): string {
    const clean = norm(text, true);
    if (!clean) return '';
    return mode === 'starts' ? clean.split(' ').slice(0, words).join(' ') : clean;
}

// ------------------------------------------------------------- persistence

/** `reader-noread-<bookId>` holds the marks and the book's rules; `reader-noread-global` the all-books rules. */
export const bookStorageKey = (bookId: string) => `reader-noread-${bookId}`;
export const GLOBAL_STORAGE_KEY = 'reader-noread-global';
/** Whether the marked lines are actually skipped; the list is kept either way. */
export const SKIPPING_KEY = 'noread-skipping';

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Rebuild one record from the two localStorage halves, re-stamping each rule's scope. */
export function fromLocal(local: unknown, global: unknown): NoReadRecord {
    const rec = (local && typeof local === 'object' ? local : {}) as Partial<NoReadRecord>;
    const bookRules = arr<NoReadRule>(rec.rules).map((r) => ({ ...r, scope: 'book' as const }));
    const globalRules = arr<NoReadRule>(global).map((r) => ({ ...r, scope: 'all' as const }));
    return { marks: arr<NoReadMark>(rec.marks), rules: [...bookRules, ...globalRules] };
}

/** Split one record back into the two localStorage halves. */
export function toLocal(rec: NoReadRecord): { book: NoReadRecord; global: NoReadRule[] } {
    return {
        book: { marks: rec.marks, rules: rec.rules.filter((r) => r.scope !== 'all') },
        global: rec.rules.filter((r) => r.scope === 'all'),
    };
}

/**
 * The account copy is the authority once it exists, so a rule deleted on
 * another device stays deleted. A book with no server record (`marks: null`)
 * gets this browser's copy pushed up instead of thrown away.
 */
export function reconcile(local: NoReadRecord, server: NoReadPayload | null): { record: NoReadRecord; pushLocal: boolean } {
    if (!server || server.marks === null) {
        return { record: local, pushLocal: local.marks.length > 0 || local.rules.length > 0 };
    }
    return { record: { marks: arr<NoReadMark>(server.marks), rules: arr<NoReadRule>(server.rules) }, pushLocal: false };
}
