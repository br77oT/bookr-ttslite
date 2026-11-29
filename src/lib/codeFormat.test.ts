// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CodeFormatter, captionFor, clampDepths, compactDepths, findRuns, inferDepths, reconcileDepths, settleDepths, structuralDepths } from './codeFormat';

const entries = (texts: string[], cls: string[] = []) => texts.map((text, i) => ({ text, offset: 0, cls: cls[i] ?? '' }));

describe('structuralDepths', () => {
    it('opens on : and {, closes on else/except/}', () => {
        expect(structuralDepths(['def f():', 'if x:', 'return 1', 'else:', 'return 2'])).toEqual([0, 1, 2, 1, 2]);
        expect(structuralDepths(['function f() {', 'a();', '}'])).toEqual([0, 1, 0]);
    });

    it('a second class sits level with the first, not inside its body', () => {
        const lines = ['class A(Base):', 'x: int', 'y: str', 'class B(Base):', 'z: int'];
        expect(structuralDepths(lines)).toEqual([0, 1, 1, 0, 1]);
    });

    it('methods sit one inside the class; a plain def goes back to the last plain def', () => {
        const lines = ['def helper(x):', 'return x', 'class S:', 'def __init__(self):', 'self.n = 0', 'def add(self, p):', 'self.n += 1', 'return p', 'def main():', 'run()'];
        expect(structuralDepths(lines)).toEqual([0, 1, 0, 1, 2, 1, 2, 2, 0, 1]);
    });

    it('a bracket left open hangs the lines after it until the one that closes it', () => {
        const lines = ['class S:', 'def create(', 'self,', 'payload: P,', ') -> R:', 'project = R(', 'id=1,', 'name=payload.name,', ')', 'self.store[1] = project', 'return project', 'def other(self):', 'pass'];
        expect(structuralDepths(lines)).toEqual([0, 1, 2, 2, 1, 2, 3, 3, 2, 2, 2, 1, 2]);
    });

    it('a brace opening a block is the block rule’s, not a hanging bracket', () => {
        expect(structuralDepths(['function f(a) {', 'g(a);', '}', 'h();'])).toEqual([0, 1, 0, 0]);
        expect(structuralDepths(['x = f("(", y)', 'z = 1'])).toEqual([0, 0]);
    });

    it('the line after a return, raise or pass comes out a level', () => {
        const lines = ['def f(x):', 'if x:', 'return 1', 'return 2', 'class A:', 'pass', 'x = 1'];
        expect(structuralDepths(lines)).toEqual([0, 1, 2, 1, 0, 1, 0]);
        // A raise spread over lines ends its block where its bracket closes.
        const spread = ['if bad:', 'raise E(', 'code=1,', ')', 'if other:', 'pass'];
        expect(structuralDepths(spread)).toEqual([0, 1, 2, 1, 0, 1]);
        // else/except place themselves.
        expect(structuralDepths(['try:', 'return f()', 'except E:', 'raise'])).toEqual([0, 1, 0, 1]);
    });

    it('a return { … } ends its block at the closing brace, not the next line', () => {
        const lines = ['def f():', 'return {', '"a": 1,', '"b": {', '"c": 2,', '},', '}', 'x = 1'];
        expect(structuralDepths(lines)).toEqual([0, 1, 2, 2, 3, 2, 1, 0]);
    });

    it('a decorator takes the depth of the definition under it', () => {
        const lines = ['class R:', 'def a(self):', 'pass', '@router.get("/")', '@cache', 'async def index():', 'return 1'];
        expect(structuralDepths(lines)).toEqual([0, 1, 2, 0, 0, 0, 1]);
    });
});

describe('clampDepths', () => {
    it('allows at most one level past an opener, never deeper otherwise', () => {
        expect(clampDepths(['a:', 'b', 'c'], [0, 3, 3])).toEqual([0, 1, 1]);
        expect(clampDepths(['a', 'b'], [0, 1])).toEqual([0, 0]);
    });
    it('a line ending in an open bracket is an opener too', () => {
        expect(clampDepths(['f(', 'a,', ')'], [0, 1, 0])).toEqual([0, 1, 0]);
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

describe('one-paragraph-per-line books', () => {
    const code = (i: number, t: string, cls = 'c') => `<p class="${cls}"><span class="sentence code-sentence" data-sentence="${i}">${t}</span></p>`;
    const prose = (i: number, t: string) => `<p><span class="sentence" data-sentence="${i}">${t}</span></p>`;

    it('a sentence-less bracket line between two code lines joins the run', () => {
        const root = document.createElement('div');
        root.innerHTML = code(1, 'x = f(') + '<p><span class="z">&nbsp;&nbsp;&nbsp;&nbsp;)</span> </p>' + code(2, 'y = 2') + code(3, 'z = 3') + prose(4, 'Then prose.');
        const runs = findRuns(root);
        expect(runs).toHaveLength(1);
        expect(runs[0].map((el) => el.textContent?.trim())).toEqual(['x = f(', ')', 'y = 2', 'z = 3']);
    });

    it('a stray bracket paragraph next to prose, or just before a run, is not a line', () => {
        const root = document.createElement('div');
        root.innerHTML = prose(1, 'Prose.') + '<p>)</p>' + prose(2, 'More prose.');
        expect(findRuns(root)).toHaveLength(0);
        root.innerHTML = prose(1, 'Prose.') + '<p>)</p>' + code(2, 'a = 1') + code(3, 'b = 2') + code(4, 'c = 3');
        expect(findRuns(root)[0]).toHaveLength(3);
    });

    it('captionFor finds the "File:" paragraph right before the run, and nothing else', () => {
        const root = document.createElement('div');
        root.innerHTML = prose(0, 'Now create the schemas.') + '<p class="lbl"><span class="sentence" data-sentence="1">File: app/schemas/projects.py</span></p>' + code(2, 'from x import y') + code(3, 'a = 1') + code(4, 'b = 2');
        const run = findRuns(root)[0];
        expect(captionFor(run[0])?.className).toBe('lbl');
        root.innerHTML = prose(0, 'Now create the schemas.') + code(2, 'from x import y') + code(3, 'a = 1') + code(4, 'b = 2');
        expect(captionFor(findRuns(root)[0][0])).toBeNull();
    });

    it('leaves fixed-layout PDF pages alone, raster or not', () => {
        const lines = code(1, 'from fastapi import APIRouter') + code(2, 'router = APIRouter()') + code(3, 'def f():');
        const root = document.createElement('div');
        root.innerHTML = `<div class="pf">${lines}</div>`;
        new CodeFormatter(root, () => {}).apply(true);
        expect(root.querySelector('pre.code-auto, .code-auto-badge')).toBeNull();
    });

    it('a block is stamped with the language it looks like', () => {
        const root = document.createElement('div');
        root.innerHTML = prose(0, 'The route:') + code(1, 'from fastapi import APIRouter') + code(2, 'router = APIRouter()') + code(3, 'def f():');
        new CodeFormatter(root, () => {}).apply(true);
        expect(root.querySelector<HTMLElement>('pre.code-auto')?.dataset.codeLanguage).toBe('python');
    });

    it('a class worn by nearly every line gets no vote on indentation', () => {
        // Fluent-tutorial shape: the first line has its own class, every other
        // line the same one. The class vote must not flatten the listing.
        const e = entries(['class A:', 'x = 1', 'def f(self):', 'return 1', 'y = 2'], ['first', 'rest', 'rest', 'rest', 'rest']);
        expect(settleDepths(e)).toEqual([0, 1, 1, 2, 1]);
        // …but with lines genuinely split across classes the vote still runs.
        expect(reconcileDepths([{ cls: 'a' }, { cls: 'b' }, { cls: 'a' }, { cls: 'b' }], [0, 1, 2, 1])).toEqual([0, 1, 0, 1]);
    });
});
