import { describe, expect, it } from 'vitest';
import {
    applyVerdict,
    buildMark,
    buildRule,
    fromLocal,
    isDuplicateRule,
    isMarked,
    norm,
    reconcile,
    ruleFor,
    ruleHits,
    ruleLabel,
    ruleMatches,
    seedFromText,
    sortMarks,
    stateOf,
    toLocal,
    withoutSentence,
} from './noread';
import type { NoReadMark, NoReadRule, Sentence } from './types';

const rule = (over: Partial<NoReadRule> = {}): NoReadRule => ({
    id: 'r1',
    text: 'Licensed to',
    mode: 'starts',
    caseSensitive: false,
    scope: 'book',
    enabled: true,
    ...over,
});

const sentences: Sentence[] = [
    { index: 0, text: 'Licensed to Jane Doe <jane@example.com>' },
    { index: 1, text: '  licensed   to someone else ' },
    { index: 2, text: 'The chapter begins here.' },
    { index: 3, text: 'Download from Wow! eBook' },
    { index: 5, text: '' },
];

describe('norm', () => {
    it('collapses whitespace, trims and lower-cases by default', () => {
        expect(norm('  Hello   World \n')).toBe('hello world');
    });
    it('keeps case when asked', () => {
        expect(norm('  Hello   World ', true)).toBe('Hello World');
    });
    it('treats null and undefined as empty', () => {
        expect(norm(null)).toBe('');
        expect(norm(undefined)).toBe('');
    });
});

describe('ruleMatches', () => {
    it('begins with, case-insensitively by default', () => {
        expect(ruleMatches(rule(), 'LICENSED TO Bob')).toBe(true);
        expect(ruleMatches(rule(), 'Not licensed to Bob')).toBe(false);
    });
    it('contains', () => {
        expect(ruleMatches(rule({ mode: 'contains' }), 'Not licensed to Bob')).toBe(true);
    });
    it('exact', () => {
        expect(ruleMatches(rule({ mode: 'exact' }), ' licensed   TO ')).toBe(true);
        expect(ruleMatches(rule({ mode: 'exact' }), 'licensed to bob')).toBe(false);
    });
    it('honours the case flag', () => {
        expect(ruleMatches(rule({ caseSensitive: true }), 'licensed to Bob')).toBe(false);
        expect(ruleMatches(rule({ caseSensitive: true }), 'Licensed to Bob')).toBe(true);
    });
    it('never matches on an empty rule or empty text', () => {
        expect(ruleMatches(rule({ text: '   ' }), 'anything')).toBe(false);
        expect(ruleMatches(rule({ mode: 'contains', text: 'x' }), '')).toBe(false);
    });
});

describe('ruleFor', () => {
    it('returns the first enabled rule that hits', () => {
        const off = rule({ id: 'off', enabled: false });
        const on = rule({ id: 'on', mode: 'contains', text: 'to' });
        expect(ruleFor([off, on], 'Licensed to Bob')?.id).toBe('on');
    });
    it('returns null when nothing hits', () => {
        expect(ruleFor([rule()], 'The chapter begins here.')).toBeNull();
    });
});

describe('ruleHits', () => {
    it('counts matching sentences in the chapter', () => {
        expect(ruleHits(rule(), sentences)).toBe(2);
        expect(ruleHits(rule({ caseSensitive: true }), sentences)).toBe(1);
    });
    it('is null with no chapter loaded and 0 for a blank rule', () => {
        expect(ruleHits(rule(), [])).toBeNull();
        expect(ruleHits(rule({ text: '' }), sentences)).toBe(0);
    });
});

describe('ruleLabel', () => {
    it('spells each mode out', () => {
        expect(ruleLabel(rule())).toBe('begins with “Licensed to”');
        expect(ruleLabel(rule({ mode: 'contains' }))).toBe('contains “Licensed to”');
        expect(ruleLabel(rule({ mode: 'exact' }))).toBe('is exactly “Licensed to”');
    });
});

describe('marks', () => {
    const marks: NoReadMark[] = [
        { id: 'a', chapterIndex: 2, sentenceIndex: 10, sentenceEndIndex: 12 },
        { id: 'b', chapterIndex: 0, sentenceIndex: 4 },
    ];

    it('isMarked covers the whole run and only that chapter', () => {
        expect(isMarked(marks, 2, 11)).toBe(true);
        expect(isMarked(marks, 2, 13)).toBe(false);
        expect(isMarked(marks, 0, 4)).toBe(true);
        expect(isMarked(marks, 1, 4)).toBe(false);
    });

    it('sortMarks orders by chapter then sentence', () => {
        expect(sortMarks(marks).map((m) => m.id)).toEqual(['b', 'a']);
    });

    it('buildMark refuses a duplicate and an invalid index', () => {
        expect(buildMark(marks, { chapterIndex: 0, sentenceIndex: 4 }, 'Ch')).toBeNull();
        expect(buildMark(marks, { chapterIndex: 0, sentenceIndex: NaN }, 'Ch')).toBeNull();
    });

    it('buildMark fills the defaults and clips the text', () => {
        const m = buildMark(marks, { chapterIndex: 1, sentenceIndex: 7, text: 'x'.repeat(400) }, 'Chapter 2');
        expect(m).toMatchObject({ chapterIndex: 1, chapterTitle: 'Chapter 2', sentenceIndex: 7, sentenceEndIndex: 7 });
        expect(m?.text).toHaveLength(300);
        expect(m?.id.startsWith('n')).toBe(true);
    });

    it('withoutSentence removes whatever covers the sentence', () => {
        expect(withoutSentence(marks, 2, 12).map((m) => m.id)).toEqual(['b']);
        expect(withoutSentence(marks, 2, 13)).toHaveLength(2);
    });
});

describe('stateOf / applyVerdict', () => {
    const rec = { marks: [{ id: 'a', chapterIndex: 3, sentenceIndex: 2 }], rules: [rule()] };

    it('reports marked, rule or null', () => {
        expect(stateOf(rec, 3, 2, 3, sentences)).toBe('marked');
        expect(stateOf(rec, 3, 0, 3, sentences)).toBe('rule');
        expect(stateOf(rec, 3, 2 + 0, 3, [])).toBe('marked');
        expect(stateOf(rec, 4, 0, 3, sentences)).toBeNull(); // that chapter's text is not loaded
        expect(stateOf({ marks: [], rules: [] }, 3, 0, 3, sentences)).toBeNull();
    });

    it('writes noRead and the reason onto the sentence objects in place', () => {
        const data = sentences.map((s) => ({ ...s }));
        applyVerdict(rec, 3, data);
        expect(data[0]).toMatchObject({ noRead: true, noReadWhy: 'begins with “Licensed to”' });
        expect(data[1].noRead).toBe(true);
        expect(data[2]).toMatchObject({ noRead: true, noReadWhy: 'marked' }); // index 2 is the mark
        expect(data[3]).toMatchObject({ noRead: false });
        expect(data[3].noReadWhy).toBeUndefined();
    });

    it('a mark wins over a rule, and an edit clears a stale verdict', () => {
        const data: Sentence[] = [{ index: 0, text: 'Licensed to X', noRead: true, noReadWhy: 'marked' }];
        applyVerdict({ marks: [], rules: [rule({ enabled: false })] }, 0, data);
        expect(data[0].noRead).toBe(false);
    });
});

describe('rules', () => {
    it('isDuplicateRule ignores case and spacing but not mode or scope', () => {
        const rules = [rule()];
        expect(isDuplicateRule(rules, { text: '  licensed   TO ' })).toBe(true);
        expect(isDuplicateRule(rules, { text: 'Licensed to', mode: 'contains' })).toBe(false);
        expect(isDuplicateRule(rules, { text: 'Licensed to', scope: 'all' })).toBe(false);
    });

    it('buildRule returns null for blank, duplicate for a repeat, else a fresh rule', () => {
        expect(buildRule([], { text: '   ' })).toBeNull();
        expect(buildRule([rule()], { text: 'licensed to' })).toBe('duplicate');
        const r = buildRule([], { text: ' Wow! eBook ', mode: 'contains', caseSensitive: true, scope: 'all' });
        expect(r).toMatchObject({ text: 'Wow! eBook', mode: 'contains', caseSensitive: true, scope: 'all', enabled: true });
    });

    it('buildRule falls back to begins-with for an unknown mode', () => {
        const r = buildRule([], { text: 'x', mode: 'bogus' as never });
        expect(r).toMatchObject({ mode: 'starts' });
    });

    it('seedFromText offers the opening six words for a begins-with rule', () => {
        expect(seedFromText('  Download from   Wow! eBook <www.wowebook.com> for free now ')).toBe('Download from Wow! eBook <www.wowebook.com> for');
        expect(seedFromText('a b c', { words: 2 })).toBe('a b');
        expect(seedFromText('Whole line kept', { mode: 'exact' })).toBe('Whole line kept');
        expect(seedFromText('   ')).toBe('');
    });
});

describe('persistence', () => {
    const bookRule = rule({ id: 'b', scope: 'book' });
    const allRule = rule({ id: 'g', text: 'Wow! eBook', scope: 'all' });

    it('fromLocal joins the two halves and re-stamps the scopes', () => {
        const rec = fromLocal({ marks: [{ id: 'm', chapterIndex: 0, sentenceIndex: 1 }], rules: [{ ...bookRule, scope: 'all' }] }, [{ ...allRule, scope: 'book' }]);
        expect(rec.marks).toHaveLength(1);
        expect(rec.rules.map((r) => [r.id, r.scope])).toEqual([
            ['b', 'book'],
            ['g', 'all'],
        ]);
    });

    it('fromLocal tolerates garbage', () => {
        expect(fromLocal(null, 'nope')).toEqual({ marks: [], rules: [] });
        expect(fromLocal({ marks: 'x', rules: 3 }, undefined)).toEqual({ marks: [], rules: [] });
    });

    it('toLocal splits the rules by scope', () => {
        const { book, global } = toLocal({ marks: [], rules: [bookRule, allRule] });
        expect(book.rules.map((r) => r.id)).toEqual(['b']);
        expect(global.map((r) => r.id)).toEqual(['g']);
    });

    it('reconcile pushes the local copy up only when the server has no record and local has something', () => {
        const local = { marks: [], rules: [bookRule] };
        expect(reconcile(local, null)).toEqual({ record: local, pushLocal: true });
        expect(reconcile(local, { marks: null, rules: [], updatedAt: null })).toEqual({ record: local, pushLocal: true });
        expect(reconcile({ marks: [], rules: [] }, null).pushLocal).toBe(false);
    });

    it('reconcile takes the account copy once it exists', () => {
        const server = { marks: [{ id: 's', chapterIndex: 1, sentenceIndex: 2 }], rules: [allRule], updatedAt: 'now' };
        const { record, pushLocal } = reconcile({ marks: [], rules: [bookRule] }, server);
        expect(pushLocal).toBe(false);
        expect(record.marks.map((m) => m.id)).toEqual(['s']);
        expect(record.rules.map((r) => r.id)).toEqual(['g']);
    });
});
