import { describe, expect, it } from 'vitest';
import { renderMiniMarkdown } from './markdown';

describe('renderMiniMarkdown', () => {
    it('escapes HTML before anything else', () => {
        expect(renderMiniMarkdown('<script>alert(1)</script> & co')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; co</p>');
    });

    it('renders headings two levels down from the markdown level', () => {
        expect(renderMiniMarkdown('# Title')).toBe('<h3>Title</h3>');
        expect(renderMiniMarkdown('## Sub')).toBe('<h4>Sub</h4>');
        expect(renderMiniMarkdown('#### Deep')).toBe('<h6>Deep</h6>');
    });

    it('renders inline code, bold and italics', () => {
        expect(renderMiniMarkdown('use `x` and **bold** and *em*')).toBe(
            '<p>use <code>x</code> and <strong>bold</strong> and <em>em</em></p>',
        );
    });

    it('groups bullets and numbered items into lists and closes them on a blank line', () => {
        const md = '- one\n- two\n\n1. first\n2) second\nplain';
        expect(renderMiniMarkdown(md)).toBe('<ul><li>one</li><li>two</li></ul><ol><li>first</li><li>second</li></ol><p>plain</p>');
    });

    it('switches list type without a blank line', () => {
        expect(renderMiniMarkdown('- a\n1. b')).toBe('<ul><li>a</li></ul><ol><li>b</li></ol>');
    });

    it('returns an empty string for empty input', () => {
        expect(renderMiniMarkdown('')).toBe('');
        expect(renderMiniMarkdown('\n\n')).toBe('');
    });
});
