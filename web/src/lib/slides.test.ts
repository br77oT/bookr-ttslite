// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    applySlide,
    collectMedia,
    computeSlides,
    continueHint,
    hideOutside,
    padCount,
    rangeFor,
    relation,
    sectionProgress,
    showEverything,
    slideFor,
    tocLabel,
    visibleSentences,
} from './slides';

function viewerFrom(html: string): HTMLElement {
    const el = document.createElement('div');
    el.innerHTML = html;
    document.body.appendChild(el);
    return el;
}

const q = (root: Element, sel: string) => root.querySelector(sel)!;
const hidden = (root: Element) => Array.from(root.querySelectorAll('.slide-hidden')).map((e) => e.id || e.tagName.toLowerCase());

describe('tocLabel', () => {
    it('replaces the dot after a section number with a gap', () => {
        expect(tocLabel('', '6. Title')).toBe('6   Title');
        expect(tocLabel('6', 'Title')).toBe('6   Title');
    });

    it('keeps interior dots in the number', () => {
        expect(tocLabel('', '6.1 Sub')).toBe('6.1   Sub');
    });

    it('leaves a title that is itself a number alone', () => {
        expect(tocLabel('', '1984')).toBe('1984');
    });

    it('falls back to Section when there is nothing to show', () => {
        expect(tocLabel(null, '  ')).toBe('Section');
    });
});

describe('padCount', () => {
    it('pads to the width of the total', () => {
        expect(padCount(7, 312)).toEqual({ zeros: '00', digits: '7' });
        expect(padCount(42, 312)).toEqual({ zeros: '0', digits: '42' });
        expect(padCount(312, 312)).toEqual({ zeros: '', digits: '312' });
    });

    it('never pads negatively', () => {
        expect(padCount(1234, 5)).toEqual({ zeros: '', digits: '1234' });
    });
});

describe('computeSlides', () => {
    it('is one slide per target, in document order, deduplicated', () => {
        const v = viewerFrom('<h2 id="a">A</h2><p>a</p><h2 id="b">B</h2><p>b</p><h2 id="c">C</h2>');
        const a = q(v, '#a');
        const b = q(v, '#b');
        const c = q(v, '#c');
        const slides = computeSlides([
            { el: c, title: 'C', key: 3 },
            { el: a, title: 'A', key: 1 },
            { el: a, title: 'A again', key: 4 },
            { el: b, title: 'B', key: 2 },
        ]);
        expect(slides.map((s) => s.title)).toEqual(['A', 'B', 'C']);
        expect(slides.map((s) => s.key)).toEqual([1, 2, 3]);
    });

    it('skips detached targets and falls back to one whole-chapter slide', () => {
        const loose = document.createElement('h2');
        const slides = computeSlides([{ el: loose, title: 'x', key: 'x' }]);
        expect(slides).toEqual([{ el: null, title: 'This section', key: null }]);
    });
});

describe('rangeFor', () => {
    it('starts the first slide at the very top', () => {
        const v = viewerFrom('<h2 id="a">A</h2><h2 id="b">B</h2>');
        const slides = computeSlides([
            { el: q(v, '#a'), title: 'A', key: 1 },
            { el: q(v, '#b'), title: 'B', key: 2 },
        ]);
        expect(rangeFor(slides, 0)).toEqual({ start: null, end: q(v, '#b') });
        expect(rangeFor(slides, 1)).toEqual({ start: q(v, '#b'), end: null });
    });
});

describe('relation / hideOutside', () => {
    it('hides flat siblings outside the range', () => {
        const v = viewerFrom('<p id="p0">0</p><h2 id="a">A</h2><p id="p1">1</p><h2 id="b">B</h2><p id="p2">2</p>');
        hideOutside(v, q(v, '#a'), q(v, '#b'));
        expect(hidden(v)).toEqual(['p0', 'b', 'p2']);
        expect(relation(q(v, '#a'), q(v, '#a'), q(v, '#b'))).toBe('inside');
        expect(relation(q(v, '#b'), q(v, '#a'), q(v, '#b'))).toBe('outside');
    });

    it('recurses into a wrapper that straddles a boundary', () => {
        // A sect1 wrapper physically contains the sect2 that starts the next
        // slide: the wrapper must stay, and only its tail be hidden.
        const v = viewerFrom(
            '<div id="s1"><h2 id="a">A</h2><p id="p1">1</p>' +
                '<div id="s2"><h3 id="b">B</h3><p id="p2">2</p></div>' +
                '<div id="s3"><h3 id="c">C</h3><p id="p3">3</p></div></div>',
        );
        const a = q(v, '#a');
        const b = q(v, '#b');
        const c = q(v, '#c');
        expect(relation(q(v, '#s1'), a, b)).toBe('partial');

        hideOutside(v, a, b);
        expect(hidden(v)).toEqual(['b', 'p2', 's3']);

        showEverything(v);
        hideOutside(v, b, c);
        // The start anchor's own wrapper holds the end anchor too — partial,
        // never "inside" on the strength of the start bound alone.
        expect(hidden(v)).toEqual(['a', 'p1', 'c', 'p3']);

        showEverything(v);
        hideOutside(v, c, null);
        expect(hidden(v)).toEqual(['a', 'p1', 's2']);
    });

    it('applySlide clears a previous slide before cutting the next', () => {
        const v = viewerFrom('<h2 id="a">A</h2><p id="p1">1</p><h2 id="b">B</h2><p id="p2">2</p>');
        const slides = computeSlides([
            { el: q(v, '#a'), title: 'A', key: 1 },
            { el: q(v, '#b'), title: 'B', key: 2 },
        ]);
        applySlide(v, slides, 0);
        expect(hidden(v)).toEqual(['b', 'p2']);
        applySlide(v, slides, 1);
        expect(hidden(v)).toEqual(['a', 'p1']);
    });
});

describe('slideFor', () => {
    it('finds the last anchor at or before an element', () => {
        const v = viewerFrom(
            '<p id="p0">0</p><h2 id="a">A</h2><p id="p1">1</p><div id="w"><h2 id="b">B</h2><p id="p2"><span id="s">2</span></p></div><h2 id="c">C</h2>',
        );
        const slides = computeSlides([
            { el: q(v, '#a'), title: 'A', key: 1 },
            { el: q(v, '#b'), title: 'B', key: 2 },
            { el: q(v, '#c'), title: 'C', key: 3 },
        ]);
        expect(slideFor(slides, q(v, '#p0'))).toBe(0);
        expect(slideFor(slides, q(v, '#a'))).toBe(0);
        expect(slideFor(slides, q(v, '#p1'))).toBe(0);
        expect(slideFor(slides, q(v, '#b'))).toBe(1);
        expect(slideFor(slides, q(v, '#s'))).toBe(1);
        expect(slideFor(slides, q(v, '#c'))).toBe(2);
    });
});

describe('visibleSentences / collectMedia', () => {
    it('lists the sentences the slicing left visible', () => {
        const v = viewerFrom('<p><span data-sentence="1">a</span></p><div class="slide-hidden"><span data-sentence="2">b</span></div>');
        expect(visibleSentences(v).map((e) => e.dataset.sentence)).toEqual(['1']);
    });

    it('lifts visible figures with their captions and marks the originals', () => {
        const v = viewerFrom(
            '<figure id="f"><img src="a.png" alt="A"><figcaption> Fig 1 </figcaption></figure>' +
                '<p><img id="bare" src="b.png"></p>' +
                '<div class="slide-hidden"><img src="c.png"></div>',
        );
        const figures = collectMedia(v);
        expect(figures.map((f) => [f.src, f.alt, f.caption])).toEqual([
            ['a.png', 'A', 'Fig 1'],
            ['b.png', '', null],
        ]);
        expect(q(v, '#f').classList.contains('slide-media-source')).toBe(true);
        expect(q(v, '#bare').classList.contains('slide-media-source')).toBe(true);
        showEverything(v);
        expect(v.querySelectorAll('.slide-media-source, .slide-hidden').length).toBe(0);
    });
});

describe('foot text', () => {
    it('continueHint', () => {
        expect(continueHint(true, 1, false, 'B')).toBe('1 sentence to come');
        expect(continueHint(true, 3, false, 'B')).toBe('3 sentences to come');
        expect(continueHint(false, 0, true, 'B')).toBe('Reading is paused here');
        expect(continueHint(false, 0, false, 'B')).toBe('Next: B');
        expect(continueHint(false, 0, false, null)).toBe('End of chapter');
    });

    it('sectionProgress', () => {
        expect(sectionProgress(4, -1)).toEqual({ pct: 0, title: '0 of 4 sentences in this section' });
        expect(sectionProgress(4, 1)).toEqual({ pct: 50, title: '2 of 4 sentences in this section' });
        expect(sectionProgress(4, 9)).toEqual({ pct: 100, title: '4 of 4 sentences in this section' });
        expect(sectionProgress(0, 0).title).toBe('This section has no sentences of its own');
    });
});
