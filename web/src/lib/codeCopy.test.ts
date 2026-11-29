// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { addCopyButtons, codeBlockText, codeSelectionText } from './codeCopy';

const listing = () => {
    document.body.innerHTML =
        '<div class="content-viewer"><p id="before">Intro</p><pre class="code-auto">' +
        '<p class="code-auto-caption">File: app/main.py</p>' +
        '<p class="code-auto-line"><span class="sentence">def f():</span></p>' +
        '<p class="code-auto-line"><span class="code-auto-indent">    </span><span class="sentence">return <span>1</span></span></p>' +
        '<p class="code-auto-line"><span class="code-auto-indent">    </span><span class="sentence">x = (a,\n b)</span></p>' +
        '<div class="code-auto-tools"><span class="code-auto-badge">✦</span><button class="code-auto-btn">undo</button></div>' +
        '</pre></div>';
    return document.querySelector('pre')!;
};

const select = (start: Node, startOffset: number, end: Node, endOffset: number) => {
    const range = document.createRange();
    range.setStart(start, startOffset);
    range.setEnd(end, endOffset);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    return sel;
};

describe('codeSelectionText', () => {
    it('joins whole lines with single newlines, keeps the indent, drops the tools', () => {
        const pre = listing();
        const sel = select(pre, 0, pre, pre.childNodes.length);
        expect(codeSelectionText(sel)).toBe('File: app/main.py\ndef f():\n    return 1\n    x = (a, b)');
    });

    it('keeps a partial first and last line partial', () => {
        const pre = listing();
        const lines = pre.querySelectorAll('.code-auto-line');
        const first = lines[0].querySelector('.sentence')!.firstChild!; // "def f():"
        const last = lines[1].querySelector('.sentence')!.firstChild!; // "return "
        const sel = select(first, 4, last, 6);
        expect(codeSelectionText(sel)).toBe('f():\n    return');
    });

    it('a selection inside one line is just its text', () => {
        const pre = listing();
        const text = pre.querySelectorAll('.code-auto-line')[0].querySelector('.sentence')!.firstChild!;
        expect(codeSelectionText(select(text, 0, text, 3))).toBe('def');
    });

    it('leaves selections outside a listing to the browser', () => {
        listing();
        const p = document.getElementById('before')!.firstChild!;
        expect(codeSelectionText(select(p, 0, p, 5))).toBeNull();
        expect(codeSelectionText(select(p, 2, p, 2))).toBeNull();
    });
});

describe('codeBlockText', () => {
    it('a reader-assembled listing: the code lines only, caption and tools left out', () => {
        const pre = listing();
        expect(codeBlockText(pre)).toBe('def f():\n    return 1\n    x = (a, b)');
    });

    it("a book's own <pre>: its text as is, minus the copy button", () => {
        document.body.innerHTML = '<div class="content-viewer"><pre>a = 1\n  b = 2\n</pre></div>';
        const pre = document.querySelector('pre')!;
        addCopyButtons(pre.parentElement as HTMLElement);
        expect(pre.querySelectorAll('.code-copy-btn').length).toBe(1);
        addCopyButtons(pre.parentElement as HTMLElement);
        expect(pre.querySelectorAll('.code-copy-btn').length).toBe(1);
        expect(codeBlockText(pre)).toBe('a = 1\n  b = 2');
    });
});
