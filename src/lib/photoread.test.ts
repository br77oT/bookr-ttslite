import { describe, expect, it } from 'vitest';
import {
    PHOTOREAD_STEPS,
    PR_BOOK_RES,
    atBottom,
    bookFraction,
    bookPreviewLabel,
    bookTarget,
    bookmarkText,
    collectedGroups,
    deleteConfirmText,
    hasPrFlag,
    isDuplicateHighlight,
    makeEntry,
    nextSessionTitle,
    normalizeSession,
    pageAt,
    pageCount,
    pageHeight,
    pageLabel,
    pageStep,
    pickCurrent,
    readInterval,
    stepDef,
    stepHint,
    stepIndex,
    weights,
    withPrFlag,
    type Session,
} from './photoread';

const session = (over: Partial<Session> = {}): Session =>
    normalizeSession({ id: 's1', bookId: 'b', title: 'Session 1', step: 'prepare', createdAt: '2026-01-01T00:00:00Z', ...over });

describe('steps', () => {
    it('has the five steps in order with their fields', () => {
        expect(PHOTOREAD_STEPS.map((s) => s.key)).toEqual(['prepare', 'preview', 'photoread', 'activate', 'postview']);
        expect(PHOTOREAD_STEPS.map((s) => s.num)).toEqual([1, 2, 3, 4, 5]);
        expect(stepDef('prepare')?.fields.map((f) => f.key)).toEqual(['purpose', 'known']);
        expect(stepDef('photoread')?.fields).toEqual([]);
        expect(stepDef('nope')).toBeNull();
        expect(stepIndex('activate')).toBe(3);
        expect(stepIndex(null)).toBe(-1);
    });

    it('hints the pace on PhotoRead and capture keys on Preview / Postview', () => {
        expect(stepHint('photoread')).toBe('pace');
        expect(stepHint('preview')).toBe('capture');
        expect(stepHint('postview')).toBe('capture');
        expect(stepHint('prepare')).toBeNull();
    });
});

describe('sessions', () => {
    it('normalizes a bare server record and repairs an unknown step', () => {
        const s = normalizeSession({ id: 'x', bookId: 'b', title: 't', step: 'bogus', createdAt: '' });
        expect(s.step).toBe('prepare');
        expect(s.fields).toEqual({});
        expect(s.stepNotes).toEqual({});
        expect(s.highlights).toEqual([]);
        expect(s.notes).toEqual([]);
    });

    it('picks the remembered session, else the first', () => {
        const a = session({ id: 'a' });
        const b = session({ id: 'b' });
        expect(pickCurrent([a, b], 'b')).toBe(b);
        expect(pickCurrent([a, b], 'zzz')).toBe(a);
        expect(pickCurrent([], 'a')).toBeNull();
    });

    it('numbers new sessions and words the delete confirmation', () => {
        expect(nextSessionTitle([])).toBe('Session 1');
        expect(nextSessionTitle([1, 2])).toBe('Session 3');
        expect(deleteConfirmText(session())).toBe('Delete "Session 1"? Your global bookmarks and notes are kept.');
        const s = session();
        s.highlights.push(makeEntry('h', s, { sentences: [{ index: 1, text: 'a' }], rawText: '' }, 0, 'One'));
        expect(deleteConfirmText(s)).toContain('and its 1 collected item?');
    });

    it('builds an entry from the selection, preferring the raw text', () => {
        const s = session({ step: 'preview' });
        const cap = { sentences: [{ index: 4, text: 'Four.' }, { index: 6, text: 'Six.' }], rawText: 'our. Si' };
        const e = makeEntry('h', s, cap, 2, 'Chapter 3', new Date('2026-02-03T04:05:06Z'));
        expect(e.id.startsWith('h')).toBe(true);
        expect(e).toMatchObject({ step: 'preview', chapterIndex: 2, sentenceIndex: 4, sentenceEndIndex: 6, chapterTitle: 'Chapter 3', text: 'our. Si', createdAt: '2026-02-03T04:05:06.000Z' });
        expect(makeEntry('n', s, { ...cap, rawText: '' }, 2, 'c').text).toBe('Four. Six.');
        expect(bookmarkText({ sentences: [{ index: 0, text: 'x'.repeat(250) }], rawText: 'ignored' })).toBe('x'.repeat(200) + '...');
    });

    it('spots a duplicate highlight by chapter and span', () => {
        const s = session();
        s.highlights.push(makeEntry('h', s, { sentences: [{ index: 1, text: 'a' }, { index: 2, text: 'b' }], rawText: '' }, 0, 'c'));
        expect(isDuplicateHighlight(s, 0, 1, 2)).toBe(true);
        expect(isDuplicateHighlight(s, 0, 1, 3)).toBe(false);
        expect(isDuplicateHighlight(s, 1, 1, 2)).toBe(false);
    });

    it('groups the collected tab per step, oldest first, with counts and field values', () => {
        const s = session({ step: 'preview' });
        s.fields = { purpose: 'learn', triggers: 'loop, await' };
        s.stepNotes = { postview: 'done well' };
        s.highlights.push({ ...makeEntry('h', s, { sentences: [{ index: 1, text: 'a' }], rawText: '' }, 0, 'c'), id: 'h2', createdAt: '2026-01-02T00:00:00Z' });
        s.highlights.push({ ...makeEntry('h', s, { sentences: [{ index: 2, text: 'b' }], rawText: '' }, 0, 'c'), id: 'h1', createdAt: '2026-01-01T00:00:00Z' });
        s.notes.push({ ...makeEntry('n', s, { sentences: [{ index: 3, text: 'c' }], rawText: '' }, 0, 'c'), id: 'n1', note: 'why', createdAt: '2026-01-03T00:00:00Z' });
        const groups = collectedGroups(s);
        expect(groups.map((g) => g.def.key)).toEqual(['preview', 'postview']);
        expect(groups[0].items.map((i) => i.id)).toEqual(['h1', 'h2', 'n1']);
        expect(groups[0].counts).toBe('2 highlights · 1 note');
        expect(groups[0].extra).toEqual([{ key: 'triggers', label: 'Trigger words & key terms you spotted', value: 'loop, await' }]);
        expect(groups[1].stepNote).toBe('done well');
        expect(groups[1].counts).toBe('');
        // purpose heads the tab; it is never a per-step "extra"
        expect(collectedGroups(session({ fields: { purpose: 'p' } }))).toEqual([]);
    });
});

describe('mode maths', () => {
    const m = { scrollTop: 0, scrollHeight: 3000, clientHeight: 640 };

    it('pages are viewport-height steps with a 40px overlap', () => {
        expect(pageHeight(640)).toBe(600);
        expect(pageHeight(100)).toBe(120);
        // scrollable 2360 / 600 -> ceil 4, + 1
        expect(pageCount(m)).toBe(5);
        expect(pageCount({ ...m, scrollHeight: 500 })).toBe(1);
        expect(pageAt(m)).toBe(0);
        expect(pageAt({ ...m, scrollTop: 1250 })).toBe(2);
        expect(pageAt({ ...m, scrollTop: 99999 })).toBe(4);
        expect(atBottom({ ...m, scrollTop: 2359 })).toBe(true);
        expect(atBottom({ ...m, scrollTop: 2000 })).toBe(false);
    });

    it('steps within the section, then into the neighbours, then ends', () => {
        expect(pageStep(1, m, 0, 3)).toEqual({ kind: 'scroll', top: 600 });
        expect(pageStep(5, m, 0, 3)).toEqual({ kind: 'next' });
        expect(pageStep(5, m, 2, 3)).toEqual({ kind: 'end' });
        // A short last page: pageAt rounds back to 3 (2080/600) though there
        // are 5 pages, so forward from the bottom must still leave the section
        const short = { scrollTop: 2080, scrollHeight: 2720, clientHeight: 640 };
        expect(pageAt(short)).toBe(3);
        expect(pageStep(4, short, 0, 3)).toEqual({ kind: 'next' });
        expect(pageStep(-1, m, 1, 3)).toEqual({ kind: 'prev' });
        expect(pageStep(-1, m, 0, 3)).toEqual({ kind: 'none' });
    });

    it('weights the book scrubber by sentence counts', () => {
        const chapters = [{ sentenceCount: 100 }, { sentenceCount: 300 }, { sentenceCount: 0 }];
        expect(weights(chapters)).toEqual([100, 300, 1]);
        expect(bookFraction(chapters, 0, m)).toBe(0);
        expect(bookFraction(chapters, 1, m)).toBeCloseTo(100 / 401);
        expect(bookFraction(chapters, 1, { ...m, scrollTop: 1180 })).toBeCloseTo((100 + 150) / 401);
        expect(bookFraction([{ sentenceCount: 5 }], 0, { ...m, scrollTop: 1180 })).toBe(0);
        // Unscrollable section counts as its start
        expect(bookFraction(chapters, 1, { scrollTop: 0, scrollHeight: 100, clientHeight: 640 })).toBeCloseTo(100 / 401);
    });

    it('maps a scrubber value back to a section and a fraction within it', () => {
        const chapters = [{ sentenceCount: 100 }, { sentenceCount: 300 }];
        expect(bookTarget(chapters, 0)).toEqual({ idx: 0, frac: 0 });
        expect(bookTarget(chapters, 125)).toEqual({ idx: 0, frac: 0.5 });
        expect(bookTarget(chapters, 250)).toEqual({ idx: 1, frac: 0 });
        expect(bookTarget(chapters, PR_BOOK_RES)).toEqual({ idx: 1, frac: 1 });
        expect(bookTarget([], 500)).toEqual({ idx: 0, frac: 0 });
    });

    it('labels', () => {
        expect(pageLabel(0, 5, 1, 9)).toBe('pg 1/5 · sec 2/9');
        expect(bookPreviewLabel([{ title: 'Intro' }, {}], 0)).toBe('1. Intro');
        expect(bookPreviewLabel([{ title: 'Intro' }, {}], 1)).toBe('sec 2');
    });

    it('flags the URL and reads the pace', () => {
        const on = withPrFlag(new URL('http://x/reader/b?ch=1#s=2'), true);
        expect(on.search).toBe('?ch=1&pr=1');
        expect(on.hash).toBe('#s=2');
        expect(withPrFlag(on, false).search).toBe('?ch=1');
        expect(hasPrFlag('?pr=1')).toBe(true);
        expect(hasPrFlag('?pr=0')).toBe(false);
        expect(readInterval('8')).toBe(8);
        expect(readInterval(null)).toBe(5);
        expect(readInterval('junk')).toBe(5);
    });
});
