// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { clampDepths, compactDepths, findRuns, inferDepths, reconcileDepths, settleDepths, structuralDepths } from './codeFormat';

const entries = (texts: string[], cls: string[] = []) => texts.map((text, i) => ({ text, offset: 0, cls: cls[i] ?? '' }));

describe('structuralDepths', () => {
    it('opens on : and {, closes on else/except/}', () => {
        expect(structuralDepths(['def f():', 'if x:', 'return 1', 'else:', 'return 2'])).toEqual([0, 1, 2, 1, 2]);
        expect(structuralDepths(['function f() {', 'a();', '}'])).toEqual([0, 1, 0]);
    });
});

describe('clampDepths', () => {
    it('allows at most one level past an opener, never deeper otherwise', () => {
        expect(clampDepths(['a:', 'b', 'c'], [0, 3, 3])).toEqual([0, 1, 1]);
        expect(clampDepths(['a', 'b'], [0, 1])).toEqual([0, 0]);
    });
});

describe('compactDepths', () => {
    it('closes up empty levels', () => {
        expect(compactDepths([0, 2, 4, 2])).toEqual([0, 1, 2, 1]);
    });
});

describe('reconcileDepths', () => {
    it('lets lines sharing a class take the shallowest guess', () => {
        expect(reconcileDepths([{ cls: 'a' }, { cls: 'b' }, { cls: 'a' }], [0, 1, 3])).toEqual([0, 1, 0]);
    });
    it('ignores singleton and empty classes', () => {
        expect(reconcileDepths([{ cls: '' }, { cls: '' }, { cls: 'x' }], [0, 2, 1])).toEqual([0, 2, 1]);
    });
});

describe('settleDepths', () => {
    it('pulls a drifted return back level with its class-mates', () => {
        // The structural pass never sees the loop end; the class vote does.
        const e = entries(['for x in xs:', 'y = f(x)', 'if y:', 'g(y)', 'return y'], ['c0', 'c1', 'c1', 'c2', 'c1']);
        expect(settleDepths(e)).toEqual([0, 1, 1, 2, 1]);
    });
});

describe('inferDepths', () => {
    it('trusts leading whitespace the book kept', () => {
        expect(inferDepths(entries(['def f():', '    x = 1', '        y = 2', '    return y']))).toEqual([0, 1, 2, 1]);
        expect(inferDepths(entries(['a', '\tb']))).toEqual([0, 1]);
    });

    it('uses left offsets when they are at least 8px', () => {
        const e = [
            { text: 'def f():', offset: 0, cls: '' },
            { text: 'x = 1', offset: 24, cls: '' },
            { text: 'y = 2', offset: 48, cls: '' },
        ];
        expect(inferDepths(e)).toEqual([0, 1, 2]);
    });

    it('ignores sub-8px offsets and falls back to structure', () => {
        const e = [
            { text: 'def f():', offset: 0, cls: '' },
            { text: 'x = 1', offset: 3, cls: '' },
        ];
        expect(inferDepths(e)).toEqual([0, 1]);
    });

    it('guesses from the code itself and compacts', () => {
        expect(inferDepths(entries(['if a:', 'b()', 'else:', 'c()']))).toEqual([0, 1, 0, 1]);
    });
});

describe('findRuns', () => {
    const code = (i: number, t: string) => `<p class="c"><span class="sentence code-sentence" data-sentence="${i}">${t}</span></p>`;
    const prose = (i: number, t: string) => `<p><span class="sentence" data-sentence="${i}">${t}</span></p>`;

    it('finds three or more sibling code paragraphs', () => {
        const root = document.createElement('div');
        root.innerHTML = prose(0, 'Intro.') + code(1, 'a = 1') + code(2, 'b = 2') + code(3, 'c = 3') + prose(4, 'Outro.');
        const runs = findRuns(root);
        expect(runs).toHaveLength(1);
        expect(runs[0]).toHaveLength(3);
    });

    it('drops runs of two, mixed lines, list children and existing listings', () => {
        const codeDiv = (i: number, t: string) => `<div><span class="sentence code-sentence" data-sentence="${i}">${t}</span></div>`;
        const root = document.createElement('div');
        root.innerHTML =
            code(1, 'a') +
            code(2, 'b') +
            prose(3, 'x') +
            '<ul>' + codeDiv(4, 'a') + codeDiv(5, 'b') + codeDiv(6, 'c') + '</ul>' +
            '<pre>' + code(7, 'a') + code(8, 'b') + code(9, 'c') + '</pre>' +
            `<p><span class="sentence code-sentence" data-sentence="10">a</span><span class="sentence" data-sentence="11">prose</span></p>`;
        expect(findRuns(root)).toHaveLength(0);
    });
});
