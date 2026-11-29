// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    buildIndexPage,
    chapterStart,
    codeLabel,
    dedupeDefinitions,
    detectLanguage,
    extractCode,
    extractDefinitions,
    filterItems,
    findCaption,
    findIntro,
    highlightTokens,
    kindsOf,
    locate,
    matchDefinition,
    sentenceIndexOf,
    splitSentences,
    type CodeItem,
} from './learn';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html').body;

describe('extractCode', () => {
    it('reads <pre> blocks with caption, file, intro and heading', () => {
        const root = parse(`
            <h2>Coordinates</h2>
            <p>Example 5-1 shows how a class holds a point in two dimensions, with a method for distance.</p>
            <p class="title">Example 5-1. class/coordinates.py</p>
            <pre>class Coordinate:
    def __init__(self, lat, lon):
        self.lat = lat</pre>`);
        const [item] = extractCode(root, 3);
        expect(item.label).toBe('Example 5-1.');
        expect(item.file).toBe('class/coordinates.py');
        expect(item.whatSource).toBe('text');
        expect(item.what).toMatch(/^Example 5-1 shows/);
        expect(item.heading).toBe('Coordinates');
        expect(item.lang).toBe('python');
        expect(item.lines).toBe(3);
        expect(item.chapter).toBe(3);
        expect(item.el).toBeNull(); // parsed document, not the live one
    });

    it('uses a worded caption as the "what"', () => {
        const root = parse(`<h5>Listing 2. Retry with backoff</h5><pre>for i in range(3):\n    sleep(i)</pre>`);
        const [item] = extractCode(root, 0);
        expect(item.what).toBe('Retry with backoff');
        expect(item.whatSource).toBe('caption');
    });

    it('falls back to the line detector when there is no code markup', () => {
        const root = parse(`
            <p><span class="sentence" data-sentence="1">Prose.</span></p>
            <blockquote>
              <p><span class="sentence" data-sentence="2">import os</span></p>
              <p><span class="sentence" data-sentence="3">x = os.getcwd()</span></p>
              <p><span class="sentence" data-sentence="4">print(x)</span></p>
            </blockquote>`);
        const items = extractCode(root, 1);
        expect(items).toHaveLength(1);
        expect(items[0].found).toBe('detected');
        expect(items[0].sentence).toBe(2);
        expect(items[0].lines).toBe(3);
    });

    it('skips tiny blocks', () => {
        expect(extractCode(parse('<pre>x=1</pre>'), 0)).toHaveLength(0);
    });
});

describe('placement helpers', () => {
    it('finds the sentence nearest a block', () => {
        const root = parse(`<p><span data-sentence="7">a</span></p><p><span data-sentence="9">b</span></p><pre>x</pre>`);
        expect(sentenceIndexOf(root.querySelector('pre'))).toBe(9);
        expect(sentenceIndexOf(root.querySelector('[data-sentence="7"]'))).toBe(7);
    });

    it('reads captions and intros', () => {
        const root = parse(`<p>Short.</p><p>This paragraph is long enough to count as an introduction to the block.</p><figcaption>Figure 3</figcaption><pre>x</pre>`);
        const pre = root.querySelector('pre')!;
        expect(findCaption(pre)).toBe('Figure 3');
        expect(findIntro(pre)).toMatch(/^This paragraph/);
        expect(codeLabel('Listing 4.2 Foo', 0)).toBe('Listing 4.2');
        expect(codeLabel('', 2)).toBe('Sample 3');
    });

    it('sums chapter starts when metadata lacks them', () => {
        const chapters = [{ index: 0, sentenceCount: 10 }, { index: 1, sentenceCount: 5 }, { index: 2 }];
        expect(chapterStart(chapters, 0)).toBe(0);
        expect(chapterStart(chapters, 2)).toBe(15);
        expect(chapterStart([{ index: 0, startSentence: 42 }], 0)).toBe(42);
    });

    it('locates by percent and estimated page', () => {
        const book = { totalSentences: 1000, totalWords: 40000 };
        const chapters = [{ index: 0, startSentence: 0 }, { index: 1, startSentence: 500 }];
        const at = locate({ chapter: 1, sentence: 250, page: null }, book, chapters);
        // 250 < chapter start 500 → PDF-style numbering, offset added: 750.
        expect(at.percent).toBe(75);
        expect(at.pages).toBe(100);
        expect(at.page).toBe(76);
        expect(at.estimated).toBe(true);
        expect(locate({ chapter: 0, sentence: 1, page: 12 }, book, chapters).page).toBe(12);
    });
});

describe('detectLanguage', () => {
    it('names the common ones', () => {
        expect(detectLanguage('def f():\n  return self.x')).toBe('python');
        expect(detectLanguage('const a = () => 1;')).toBe('javascript');
        expect(detectLanguage('interface A { x: string }')).toBe('typescript');
        expect(detectLanguage('$ npm install')).toBe('bash');
        expect(detectLanguage('SELECT a FROM b')).toBe('sql');
        expect(detectLanguage('{ "a": 1 }')).toBe('json');
        expect(detectLanguage('func main() {')).toBe('go');
        expect(detectLanguage('fn main() {')).toBe('rust');
        expect(detectLanguage('hello there')).toBe('');
    });
});

describe('definitions', () => {
    it('reads <dl> lists', () => {
        const root = parse('<dl><dt>Tensor</dt><dd>A multi-dimensional array of numbers.</dd></dl>');
        const defs = extractDefinitions(root, 0);
        expect(defs).toHaveLength(1);
        expect(defs[0]).toMatchObject({ term: 'Tensor', source: 'list', confidence: 1 });
    });

    it('matches cue phrases and prefers the author’s emphasis', () => {
        const hit = matchDefinition('A tensor is defined as a multi-dimensional array of numerical values.', ['tensor']);
        expect(hit?.term).toBe('tensor');
        expect(hit?.confidence).toBe(1);
        expect(matchDefinition('This is a good idea to keep in mind when you start out.')).toBeNull();
        expect(matchDefinition('If self.handle is the empty string, the call is skipped.')).toBeNull();
    });

    it('finds one definition per paragraph in prose', () => {
        const root = parse(`
            <p>Intro paragraph of no consequence at all, here to make three.</p>
            <p>An <em>embedding</em> is defined as a dense vector that captures meaning. Embeddings are great.</p>
            <p>Another paragraph that explains nothing in particular, but is long.</p>`);
        const defs = extractDefinitions(root, 2);
        expect(defs).toHaveLength(1);
        expect(defs[0].term).toBe('embedding');
        expect(defs[0].source).toBe('pattern');
    });

    it('splits sentences and dedupes by term, keeping the most confident', () => {
        expect(splitSentences('One. Two! Three? "Four"')).toHaveLength(4);
        const out = dedupeDefinitions({
            code: [],
            definitions: [
                { kind: 'def', chapter: 0, term: 'Foo', definition: 'a', source: 'pattern', confidence: 0.6, anchor: null },
                { kind: 'def', chapter: 0, term: 'foo', definition: 'b', source: 'list', confidence: 1, anchor: null },
            ],
        });
        expect(out.definitions).toHaveLength(1);
        expect(out.definitions[0].definition).toBe('b');
    });
});

describe('kinds and filters', () => {
    const item = (code: string, lang = 'python'): CodeItem => ({
        kind: 'code', chapter: 0, ordinal: 0, found: 'markup', sentence: null, page: null, label: 'Sample 1',
        lang, file: '', heading: '', what: 'shows retries', whatSource: 'text', code, lines: 1, anchor: null, el: null,
    });

    it('classifies repl and shell shapes', () => {
        expect(kindsOf(item('>>> x = 1'))).toEqual(['lang:python', 'shape:repl']);
        expect(kindsOf(item('$ npm i', 'bash'))).toEqual(['lang:bash', 'shape:shell']);
    });

    it('filters by kind and text', () => {
        const list = [item('>>> x'), item('y = 2')];
        expect(filterItems(list, { kind: 'shape:repl' })).toHaveLength(1);
        expect(filterItems(list, { text: 'RETRIES' })).toHaveLength(2);
        expect(filterItems(list, { text: 'nothing' })).toHaveLength(0);
    });
});

describe('highlightTokens', () => {
    it('tokenises python with comments, strings, keywords and calls', () => {
        const toks = highlightTokens('def f(x):  # note\n    return "s" + str(1)', 'python');
        const by = (cls: string) => toks.filter((t) => t.cls === cls).map((t) => t.text);
        expect(by('tok-kw')).toEqual(['def', 'return']);
        expect(by('tok-fn')).toEqual(['f', 'str']);
        expect(by('tok-com')).toEqual(['# note']);
        expect(by('tok-str')).toEqual(['"s"']);
        expect(by('tok-num')).toEqual(['1']);
        expect(toks.map((t) => t.text).join('')).toBe('def f(x):  # note\n    return "s" + str(1)');
    });

    it('marks prompts and folds SQL keywords', () => {
        expect(highlightTokens('$ ls', 'bash')[0]).toEqual({ cls: 'tok-prompt', text: '$' });
        expect(highlightTokens('select a from b', 'sql').filter((t) => t.cls === 'tok-kw')).toHaveLength(2);
    });

    it('does not loop on a language without comments', () => {
        const toks = highlightTokens('{"a": true}', 'json');
        expect(toks.map((t) => t.text).join('')).toBe('{"a": true}');
        expect(toks.some((t) => t.cls === 'tok-kw' && t.text === 'true')).toBe(true);
    });
});

describe('buildIndexPage', () => {
    it('escapes book text and groups by section', () => {
        const html = buildIndexPage({
            bookTitle: 'A <Book>',
            view: 'code',
            items: [
                { kind: 'code', chapter: 1, ordinal: 0, found: 'markup', sentence: null, page: null, label: 'Sample 1', lang: 'python', file: '', heading: '', what: 'x', whatSource: 'ai', code: '<b>', lines: 1, anchor: null, el: null },
            ],
            chapterTitle: (i) => `Ch ${i}`,
            whereLabel: () => ' · p.3',
            scanLabel: 'whole book',
            engine: 'llm',
        });
        expect(html).toContain('A &lt;Book&gt; — Code samples');
        expect(html).toContain('<h2>Ch 1</h2>');
        expect(html).toContain('<pre>&lt;b&gt;</pre>');
        expect(html).toContain('class="what ai"');
        expect(html).toContain('described by Claude');
    });
});
