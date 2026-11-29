// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    applyAttributionHighlight,
    applyCodeHighlighting,
    codeTextOf,
    detectCodeLanguage,
    escapeHtml,
    fixImagePaths,
    quoteScan,
    speakerColor,
    stripEmbeddedStyles,
    wrapQuoteRuns,
} from './decorations';

describe('fixImagePaths', () => {
    const BOOK = 'My_Book_123';

    it('rewrites EPUB-relative paths onto the library backend', () => {
        expect(fixImagePaths('<img src="../Images/cover.jpeg">', BOOK)).toBe(
            '<img src="/library/My_Book_123/OEBPS/Images/cover.jpeg">',
        );
    });

    it('handles bare Images/ and OEBPS/ prefixes', () => {
        expect(fixImagePaths('<img src="Images/a.png">', BOOK)).toContain('/library/My_Book_123/OEBPS/Images/a.png');
        expect(fixImagePaths('<img src="OEBPS/Text/b.png">', BOOK)).toContain('/library/My_Book_123/OEBPS/Text/b.png');
    });

    it('converts SVG xlink:href to src', () => {
        expect(fixImagePaths('<image xlink:href="x.png"/>', BOOK)).toContain('src="x.png"');
    });

    it('leaves absolute and remote URLs alone', () => {
        const html = '<img src="/library/other/a.png"><img src="https://cdn.example.com/b.png">';
        expect(fixImagePaths(html, BOOK)).toBe(html);
    });
});

describe('stripEmbeddedStyles', () => {
    it('removes the chapter template’s own <style> block by default', () => {
        expect(stripEmbeddedStyles('<style>p{color:red}</style><p>hi</p>', false)).toBe('<p>hi</p>');
    });

    it('keeps it when the escape hatch is on', () => {
        const html = '<style>p{color:red}</style><p>hi</p>';
        expect(stripEmbeddedStyles(html, true)).toBe(html);
    });
});

describe('quoteScan', () => {
    it('finds a complete curly-quoted run', () => {
        const { ranges, inQuote } = quoteScan('He said “follow me” and left.', false);
        expect(ranges).toHaveLength(1);
        expect(inQuote).toBe(false);
    });

    it('carries an open curly quote across nodes', () => {
        const first = quoteScan('“It began', false);
        expect(first.inQuote).toBe(true);
        const second = quoteScan('and ended,” he said.', first.inQuote);
        expect(second.inQuote).toBe(false);
        // The run starts at the node's first character and closes on the ”.
        expect(second.ranges).toEqual([[0, 'and ended,”'.length]]);
    });

    it('pairs straight quotes only within one node', () => {
        expect(quoteScan('"one" and "two"', false).ranges).toHaveLength(2);
        expect(quoteScan('an "unclosed run', false).ranges).toHaveLength(0);
    });
});

describe('wrapQuoteRuns', () => {
    it('wraps dialogue without changing the spoken text', () => {
        const root = document.createElement('div');
        root.innerHTML = '<p><span class="sentence" data-sentence="0">“Follow me,” said Clausewitz.</span></p>';
        const before = root.textContent;
        wrapQuoteRuns(root);
        expect(root.querySelectorAll('.quote-ul').length).toBe(1);
        expect(root.textContent).toBe(before);
    });

    it('does not let an unclosed quote bleed past its block', () => {
        const root = document.createElement('div');
        root.innerHTML = '<p>“an unclosed opener</p><p>a following paragraph</p>';
        wrapQuoteRuns(root);
        const wrapped = [...root.querySelectorAll('.quote-ul')].map((n) => n.textContent);
        expect(wrapped).toEqual(['“an unclosed opener']);
    });
});

describe('detectCodeLanguage', () => {
    it('recognises python', () => {
        expect(detectCodeLanguage('def main():\n    print("hi")')).toBe('python');
    });
    it('recognises javascript', () => {
        expect(detectCodeLanguage('const x = 1;\nconsole.log(x);')).toBe('javascript');
    });
    it('returns null for prose', () => {
        expect(detectCodeLanguage('The ship drifted at the edge of the debris field.')).toBeNull();
    });
    it('dotted imports, classes, decorators and plain JSON', () => {
        expect(detectCodeLanguage('from app.core.config import get_settings\nrouter = APIRouter()')).toBe('python');
        expect(detectCodeLanguage('@router.get("/")\nasync def live():\nreturn {')).toBe('python');
        expect(detectCodeLanguage('{\n"status": "ready",\n"app_name": "Gateway"\n}')).toBe('javascript');
    });
});

describe('applyCodeHighlighting on a reader-built block', () => {
    const line = (t: string) => `<p class="code-auto-line"><span class="sentence">${t}</span></p>`;
    it('reads the lines one per line, names the language from the block, and leaves the caption alone', () => {
        const root = document.createElement('div');
        root.innerHTML =
            '<pre class="code-auto"><p class="code-auto-caption">File: app/main.py</p>' +
            line('from app.core.config import get_settings') +
            line('def create_app():') +
            line('return "x"') +
            '<div class="code-auto-tools">undo</div></pre>';
        const pre = root.querySelector<HTMLElement>('pre')!;
        expect(codeTextOf(pre).split('\n')).toHaveLength(3);
        applyCodeHighlighting(root);
        expect([...pre.querySelectorAll('.tok-kw')].map((n) => n.textContent)).toEqual(['from', 'import', 'def', 'return']);
        expect(pre.querySelector('.tok-str')?.textContent).toBe('"x"');
        expect(pre.querySelector('.code-auto-caption .tok-kw, .code-auto-tools [class^=tok-]')).toBeNull();
    });
    it('tokenizes a publisher block whose <code class> is only a line wrapper, and leaves a tokenized one alone', () => {
        const packt = (t: string) => `<span class="sentence"><code class="hljs-code">${t}</code></span>`;
        const root = document.createElement('div');
        root.innerHTML =
            '<pre class="programlisting snippet-code">' + packt('from fastapi import APIRouter') + '\n' + packt('async def home():') + '</pre>' +
            '<pre><code class="language-python"><span class="kn">from</span> x <span class="kn">import</span> y</code></pre>' +
            '<pre><code class="hljs-code"><span class="hljs-keyword">from</span> x</code></pre>';
        applyCodeHighlighting(root);
        const pres = root.querySelectorAll('pre');
        expect([...pres[0].querySelectorAll('.tok-kw')].map((n) => n.textContent)).toEqual(['from', 'import', 'async', 'def']);
        expect(pres[1].querySelector('[class^=tok-]')).toBeNull();
        expect(pres[2].querySelector('[class^=tok-]')).toBeNull();
    });
    it('honours the language the formatter stamped on it', () => {
        const root = document.createElement('div');
        root.innerHTML = '<pre class="code-auto" data-code-language="json">' + line('"status": "ok",') + line('"count": 3') + '</pre>';
        applyCodeHighlighting(root);
        expect(root.querySelectorAll('.tok-str')).toHaveLength(3);
        expect(root.querySelector('.tok-num')?.textContent).toBe('3');
    });
});

describe('applyAttributionHighlight', () => {
    it('marks citations and restores the original markup when switched off', () => {
        const el = document.createElement('span');
        el.innerHTML = 'Growth slowed sharply <em>(Collins 1998)</em>.';
        const original = el.innerHTML;

        expect(applyAttributionHighlight([el], true)).toBe(1);
        expect(el.querySelectorAll('mark.attribution-hl').length).toBe(1);

        applyAttributionHighlight([el], false);
        expect(el.innerHTML).toBe(original);
    });

    it('leaves sentences with no citation untouched', () => {
        const el = document.createElement('span');
        el.textContent = 'No citation here at all.';
        expect(applyAttributionHighlight([el], true)).toBe(0);
    });
});

describe('misc helpers', () => {
    it('escapes HTML', () => {
        expect(escapeHtml('<b>&</b>')).toBe('&lt;b&gt;&amp;&lt;/b&gt;');
    });

    it('gives Narrator and Unknown fixed colours and everyone else a stable hue', () => {
        expect(speakerColor('Narrator')).toBe('#64748b');
        expect(speakerColor('Unknown')).toBe('#dc2626');
        expect(speakerColor('Vega')).toBe(speakerColor('Vega'));
        expect(speakerColor('Vega')).not.toBe(speakerColor('Moss'));
    });
});
