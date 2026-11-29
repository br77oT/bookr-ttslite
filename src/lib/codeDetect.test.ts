// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    codeBlockKey,
    codeLineScore,
    detectCodeRuns,
    elementLineScore,
    describeSnippet,
    groupSnippets,
    guessLanguage,
    isLooseBlock,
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

describe('codeBlockKey', () => {
    it('keys a one-line paragraph to its container, so sibling lines share a block', () => {
        const root = document.createElement('div');
        root.innerHTML = '<p><span class="sentence">a = 1</span></p><p><span class="sentence">b = 2</span></p><blockquote><span class="sentence">c</span></blockquote>';
        const [a, b, c] = Array.from(root.querySelectorAll('.sentence'));
        expect(codeBlockKey(a)).toBe(root);
        expect(codeBlockKey(b)).toBe(root);
        expect(codeBlockKey(c)?.tagName).toBe('BLOCKQUOTE');
        expect(isLooseBlock(root)).toBe(true);
        expect(isLooseBlock(codeBlockKey(c))).toBe(false);
        expect(isLooseBlock('a')).toBe(false);
    });

    it('a sentence directly inside a container div keeps that div as its key', () => {
        const root = document.createElement('div');
        root.innerHTML = '<div class="page"><p>x</p><span class="sentence">loose</span></div>';
        expect(codeBlockKey(root.querySelector('.sentence')!)?.className).toBe('page');
    });

    it('does not fill a loose block between its first and last statement', () => {
        const root = document.createElement('div');
        const line = (score: number) => ({ score, block: root });
        expect(detectCodeRuns([line(1), line(0), line(0), line(0), line(1), line(1)]).size).toBe(0);
        expect([...detectCodeRuns([line(1), line(1), line(1), line(0), line(0), line(0), line(1), line(1), line(1)])]).toEqual([0, 1, 2, 6, 7, 8]);
    });

    it('finds the listings in a one-paragraph-per-line chapter', () => {
        const html =
            '<p><span class="sentence" data-sentence="1">Now create the schemas.</span></p>' +
            '<p><span class="sentence" data-sentence="2">File: app/schemas/projects.py</span></p>' +
            '<p><span class="sentence" data-sentence="2">from datetime import datetime</span></p>' +
            '<p><span class="sentence" data-sentence="2">from enum import StrEnum</span></p>' +
            '<p><span class="sentence" data-sentence="2">class ProjectStatus(StrEnum):</span></p>' +
            '<p><span class="sentence" data-sentence="3">active = "active"</span></p>' +
            '<p><span class="sentence" data-sentence="4">This file creates one enum.</span></p>';
        const snippets = snippetsFromHtml(html, 0);
        expect(snippets).toHaveLength(1);
        expect(snippets[0].lines).toEqual(['from datetime import datetime', 'from enum import StrEnum', 'class ProjectStatus(StrEnum):', 'active = "active"']);
    });
});

describe('elementLineScore', () => {
    it('reads a short split line as a whole, but never a paragraph of prose', () => {
        const root = document.createElement('div');
        root.innerHTML =
            '<p><span class="sentence" id="a">active =</span> <span class="sentence" id="b">"active"</span></p>' +
            '<p><span class="sentence" id="c">import this module when you need it.</span> <span class="sentence" id="d">' +
            'It is the one that does the work, and the rest of the paragraph goes on for long enough to be unmistakably prose rather than a line of code.</span></p>';
        expect(elementLineScore(root.querySelector('#a')!)).toBe(1);
        expect(elementLineScore(root.querySelector('#b')!)).toBe(1);
        expect(elementLineScore(root.querySelector('#d')!)).toBe(0);
    });
});

describe('codeLineScore: bracketed list items', () => {
    it('a code-shaped name with a trailing comma is code-ish; a word of dialogue is not', () => {
        expect(codeLineScore('ProjectCreate,')).toBe(0.7);
        expect(codeLineScore('project_status,')).toBe(0.7);
        expect(codeLineScore('app.main,')).toBe(0.7);
        expect(codeLineScore('Yes,')).toBe(0);
        expect(codeLineScore('Maybe, maybe not')).toBe(0);
    });
});

describe('codeLineScore: JSON entries', () => {
    it('a quoted key with a value is code, however prose-like the value', () => {
        expect(codeLineScore('"status": "ok",')).toBe(1);
        expect(codeLineScore('"service": "fastapi-mcp-gateway",')).toBe(1);
        expect(codeLineScore('"app_name": "FastAPI MCP Gateway",')).toBe(1);
        expect(codeLineScore('"status":')).toBe(0);
        expect(codeLineScore('"Fine," she said: it was not.')).toBe(0);
    });
});
