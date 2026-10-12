// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    codeLineScore,
    detectCodeRuns,
    describeSnippet,
    groupSnippets,
    guessLanguage,
    readsAsProse,
    snippetsFromHtml,
    titleFor,
} from './codeDetect';

describe('codeLineScore', () => {
    it('scores structural code lines as certain', () => {
        expect(codeLineScore('from pydantic import BaseModel')).toBe(1);
        expect(codeLineScore('def main():')).toBe(1);
        expect(codeLineScore('@dataclass')).toBe(1);
        expect(codeLineScore('const x = 1;')).toBe(1);
        expect(codeLineScore('return result')).toBe(1);
        expect(codeLineScore('>>> print(x)')).toBe(1);
        expect(codeLineScore('}')).toBe(1);
        expect(codeLineScore('name: str')).toBe(1);
    });

    it('keeps capitalised prose out, even with keywords', () => {
        expect(codeLineScore('Return the value to the caller.')).toBe(0);
        expect(codeLineScore('The import statement loads a module.')).toBe(0);
        expect(codeLineScore('')).toBe(0);
    });

    it('treats comments as code-ish, numbered markers weakly', () => {
        expect(codeLineScore('# Production metadata schema')).toBe(0.8);
        expect(codeLineScore('// handles the retry')).toBe(0.8);
        expect(codeLineScore('# 1.')).toBe(0.5);
    });

    it('falls back to symbol density with an identifier', () => {
        expect(codeLineScore('root.set_attribute("x", y.z)')).toBeGreaterThanOrEqual(0.7);
    });
});

describe('detectCodeRuns', () => {
    const line = (score: number, block = 'a') => ({ score, block });

    it('needs three code-shaped lines in one block', () => {
        expect(detectCodeRuns([line(1), line(1)]).size).toBe(0);
        expect([...detectCodeRuns([line(1), line(1), line(1)])]).toEqual([0, 1, 2]);
    });

    it('tolerates up to two weak lines inside a run', () => {
        const runs = detectCodeRuns([line(1), line(0), line(0), line(1), line(1)]);
        expect([...runs]).toEqual([0, 1, 2, 3, 4]);
        // Three weak lines break the run; the prose after keeps the block
        // below the whole-block density, so pass 2 does not fill it either.
        const broken = detectCodeRuns([line(1), line(0), line(0), line(0), line(1), line(1), ...Array(6).fill(line(0))]);
        expect(broken.size).toBe(0);
    });

    it('never crosses a block boundary', () => {
        const runs = detectCodeRuns([line(1, 'a'), line(1, 'a'), line(1, 'b'), line(1, 'b')]);
        expect(runs.size).toBe(0);
    });

    it('fills a dense block between its first and last statement', () => {
        // 3 strong of 6 (50%) with interior weak lines — pass 2 marks the span.
        const items = [line(1), line(0), line(0), line(0), line(1), line(1)];
        const runs = detectCodeRuns(items);
        expect([...runs].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    });

    it('does not fill a sparse chapter-level container', () => {
        const items = [line(1), ...Array(10).fill(line(0)), line(1), line(1)];
        const runs = detectCodeRuns(items);
        expect(runs.has(5)).toBe(false);
    });
});

describe('readsAsProse', () => {
    it('spots English by its function words', () => {
        expect(readsAsProse('The JSON response provides detailed information about the newly created role')).toBe(true);
    });
    it('leaves statements and comments alone', () => {
        expect(readsAsProse('response = client.create_role(name=role_name)')).toBe(false);
        expect(readsAsProse('# the response has the role')).toBe(false);
        expect(readsAsProse('for item in items:')).toBe(false);
    });
});

describe('snippets', () => {
    it('titles a listing from its leading comment, else a declaration', () => {
        expect(titleFor(['# Production schema', 'x = 1'])).toBe('Production schema');
        expect(titleFor(['import os', 'def load(path):', '    pass'])).toBe('def load');
        expect(titleFor(['x = 1', 'y = 2'])).toBe('x = 1');
    });

    it('guesses the language', () => {
        expect(guessLanguage(['from x import y', 'print(y)'])).toBe('Python');
        expect(guessLanguage(['const a = 1;', 'console.log(a)'])).toBe('JavaScript');
        expect(guessLanguage(['SELECT * FROM t'])).toBe('SQL');
        expect(guessLanguage(['$ pip install x'])).toBe('Shell');
        expect(guessLanguage(['{', '"a": 1', '}'])).toBe('JSON');
        expect(guessLanguage(['???'])).toBe('Code');
    });

    it('drops single-line runs', () => {
        expect(describeSnippet(['x = 1'], 3)).toBeNull();
    });

    it('groups flagged lines by block and breaks on prose', () => {
        const items = [
            { text: 'a = 1', block: 'p1', sentenceIndex: 0 },
            { text: 'b = 2', block: 'p1', sentenceIndex: 1 },
            { text: 'Prose.', block: 'p1', sentenceIndex: 2 },
            { text: 'c = 3', block: 'p2', sentenceIndex: 3 },
            { text: 'd = 4', block: 'p2', sentenceIndex: 4 },
        ];
        const flagged = new Set([0, 1, 3, 4]);
        const out = groupSnippets(items, (i) => flagged.has(i), 7);
        expect(out).toHaveLength(2);
        expect(out[0].sentenceIndex).toBe(0);
        expect(out[1].sentenceIndex).toBe(3);
        expect(out[1].chapterIndex).toBe(7);
    });

    it('scores an unrendered chapter from its HTML', () => {
        const html = `
            <p><span class="sentence" data-sentence="1">Here is the listing.</span></p>
            <blockquote>
              <p><span class="sentence" data-sentence="2">from fastapi import FastAPI</span></p>
              <p><span class="sentence" data-sentence="3">app = FastAPI()</span></p>
              <p><span class="sentence" data-sentence="4">@app.get("/")</span></p>
              <p><span class="sentence" data-sentence="5">def root():</span></p>
            </blockquote>`;
        const out = snippetsFromHtml(html, 2);
        expect(out).toHaveLength(1);
        expect(out[0].lines).toHaveLength(4);
        expect(out[0].sentenceIndex).toBe(2);
        expect(out[0].lang).toBe('Python');
    });
});
