// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    alignCursor,
    clampCursor,
    clampZoom,
    clickJumpKind,
    contentEdgesOf,
    firstSentenceFrom,
    fitZoomFor,
    pageBadgeLabel,
    pageEdgeVisible,
    pageIndexAtMid,
    screenScrollTarget,
    screenStep,
    ZOOM_MAX,
    ZOOM_MIN,
} from './usePdfView';

describe('clampZoom', () => {
    it('snaps a manual zoom to a tenth inside the manual range', () => {
        expect(clampZoom(1.04)).toBe(1);
        expect(clampZoom(1.06)).toBe(1.1);
        expect(clampZoom(0.3)).toBe(ZOOM_MIN);
        expect(clampZoom(9)).toBe(ZOOM_MAX);
    });

    it('keeps a precise (fit) zoom exact and lets it go below the manual floor', () => {
        expect(clampZoom(0.4137, true)).toBe(0.4137);
        expect(clampZoom(0.05, true)).toBe(0.2);
        expect(clampZoom(9, true)).toBe(ZOOM_MAX);
    });
});

describe('contentEdgesOf', () => {
    it('is at the top within the rounding tolerance', () => {
        expect(contentEdgesOf(0, 2000, 500)).toEqual({ atTop: true, atBottom: false });
        expect(contentEdgesOf(8, 2000, 500)).toEqual({ atTop: true, atBottom: false });
        expect(contentEdgesOf(9, 2000, 500)).toEqual({ atTop: false, atBottom: false });
    });

    it('is at the bottom when scrollTop maxes out a few px short of scrollHeight', () => {
        expect(contentEdgesOf(1500, 2000, 500)).toEqual({ atTop: false, atBottom: true });
        expect(contentEdgesOf(1493, 2000, 500)).toEqual({ atTop: false, atBottom: true });
        expect(contentEdgesOf(1490, 2000, 500)).toEqual({ atTop: false, atBottom: false });
    });

    it('is at both edges when nothing scrolls', () => {
        expect(contentEdgesOf(0, 400, 500)).toEqual({ atTop: true, atBottom: true });
    });
});

describe('alignCursor / clampCursor', () => {
    it('leaves a single-page cursor alone', () => {
        expect(alignCursor(3, 1)).toBe(3);
    });

    it('moves a two-up cursor to the spread\'s first page', () => {
        expect(alignCursor(3, 2)).toBe(2);
        expect(alignCursor(4, 2)).toBe(4);
        expect(alignCursor(0, 2)).toBe(0);
    });

    it('clamps to the page list and then aligns', () => {
        expect(clampCursor(-2, 10, 1)).toBe(0);
        expect(clampCursor(12, 10, 1)).toBe(9);
        expect(clampCursor(12, 10, 2)).toBe(8);
        expect(clampCursor(9, 10, 2)).toBe(8);
        expect(clampCursor(5, 0, 2)).toBe(0);
    });
});

describe('pageEdgeVisible', () => {
    const area = { top: 100, bottom: 700 };

    it('reports the page bottom in view for a forward turn', () => {
        expect(pageEdgeVisible(1, { top: 50, bottom: 690 }, area)).toBe(true);
        expect(pageEdgeVisible(1, { top: 50, bottom: 708 }, area)).toBe(true); // within tolerance
        expect(pageEdgeVisible(1, { top: 50, bottom: 720 }, area)).toBe(false);
    });

    it('reports the page top in view for a backward turn', () => {
        expect(pageEdgeVisible(-1, { top: 110, bottom: 900 }, area)).toBe(true);
        expect(pageEdgeVisible(-1, { top: 92, bottom: 900 }, area)).toBe(true);
        expect(pageEdgeVisible(-1, { top: 80, bottom: 900 }, area)).toBe(false);
    });
});

describe('screenStep / screenScrollTarget', () => {
    it('pages one screen less the overlap, never less than a pixel', () => {
        expect(screenStep(800)).toBe(740);
        expect(screenStep(30)).toBe(1);
    });

    it('clamps to the scroll range', () => {
        expect(screenScrollTarget(0, 3000, 800, 1)).toBe(740);
        expect(screenScrollTarget(2000, 3000, 800, 1)).toBe(2200);
        expect(screenScrollTarget(100, 3000, 800, -1)).toBe(0);
        expect(screenScrollTarget(0, 500, 800, 1)).toBe(0);
    });
});

describe('fitZoomFor', () => {
    it('scales natural to available', () => {
        expect(fitZoomFor(1000, 500)).toBe(0.5);
    });

    it('refuses unusable measurements', () => {
        expect(fitZoomFor(0, 500)).toBeNull();
        expect(fitZoomFor(1000, 0)).toBeNull();
        expect(fitZoomFor(1000, -20)).toBeNull();
    });
});

describe('pageIndexAtMid', () => {
    it('picks the last visible page whose top has passed the middle', () => {
        const pages = [
            { visible: true, top: -500 },
            { visible: true, top: 100 },
            { visible: true, top: 700 },
        ];
        expect(pageIndexAtMid(pages, 400)).toBe(1);
        expect(pageIndexAtMid(pages, 800)).toBe(2);
        expect(pageIndexAtMid(pages, -600)).toBe(0);
    });

    it('ignores pages hidden by the one-page view', () => {
        const pages = [
            { visible: false, top: 0 },
            { visible: false, top: 0 },
            { visible: true, top: 10 },
            { visible: false, top: 0 },
        ];
        expect(pageIndexAtMid(pages, 400)).toBe(2);
    });
});

describe('pageBadgeLabel', () => {
    const probes = (labels: string[], hidden: number[] = []) =>
        labels.map((page, i) => ({ page, visible: !hidden.includes(i), top: i * 600 - 300 }));

    it('is hidden without a page count or pages', () => {
        expect(pageBadgeLabel([], 400, 100, false)).toBeNull();
        expect(pageBadgeLabel(probes(['1']), 400, 0, false)).toBeNull();
    });

    it('names the page crossing the middle of the pane', () => {
        expect(pageBadgeLabel(probes(['10', '11', '12']), 400, 120, false)).toBe('p. 11 / 120');
    });

    it('names both pages of a spread in two-up, lowest first', () => {
        // Pages pair in DOM order (0-1, 2-3); the mate of index 1 is index 0.
        expect(pageBadgeLabel(probes(['10', '11', '12', '13']), 400, 120, true)).toBe('p. 10–11 / 120');
        expect(pageBadgeLabel(probes(['10', '11', '12', '13']), 1500, 120, true)).toBe('p. 12–13 / 120');
    });

    it('falls back to a single page when the spread mate is hidden or missing', () => {
        expect(pageBadgeLabel(probes(['10', '11', '12'], [1]), 400, 120, true)).toBe('p. 10 / 120');
        expect(pageBadgeLabel(probes(['10', '11', '12']), 1500, 120, true)).toBe('p. 12 / 120');
    });

    it('orders numerically, not lexically', () => {
        expect(pageBadgeLabel(probes(['9', '10']), 400, 50, true)).toBe('p. 9–10 / 50');
    });
});

describe('clickJumpKind', () => {
    it('is null for a plain click', () => {
        expect(clickJumpKind(null)).toBeNull();
        expect(clickJumpKind({})).toBeNull();
        expect(clickJumpKind({ altKey: true })).toBeNull();
    });

    it('is bounded with Ctrl or Meta, section with Alt as well', () => {
        expect(clickJumpKind({ ctrlKey: true })).toBe('bounded');
        expect(clickJumpKind({ metaKey: true })).toBe('bounded');
        expect(clickJumpKind({ ctrlKey: true, altKey: true })).toBe('section');
        expect(clickJumpKind({ metaKey: true, altKey: true })).toBe('section');
    });
});

describe('firstSentenceFrom', () => {
    const build = () => {
        document.body.innerHTML = `
            <div id="root">
              <div class="page-container" id="p1"><h2 id="h">Title</h2><span class="sentence" id="s1">A.</span></div>
              <div class="page-container" id="p2"><span class="sentence" id="s2">B. <em id="inner">x</em></span></div>
              <div class="page-container" id="p3"></div>
            </div>`;
        const sentences = Array.from(document.querySelectorAll<HTMLElement>('.sentence'));
        return { sentences, el: (id: string) => document.getElementById(id)! };
    };

    it('returns the first sentence for a null target', () => {
        const { sentences } = build();
        expect(firstSentenceFrom(null, sentences)).toBe(sentences[0]);
    });

    it('returns the target itself when it is a sentence', () => {
        const { sentences, el } = build();
        expect(firstSentenceFrom(el('s2'), sentences)).toBe(el('s2'));
    });

    it('returns the sentence that contains the target', () => {
        const { sentences, el } = build();
        expect(firstSentenceFrom(el('inner'), sentences)).toBe(el('s2'));
    });

    it('returns the first sentence inside a page container', () => {
        const { sentences, el } = build();
        expect(firstSentenceFrom(el('p2'), sentences)).toBe(el('s2'));
    });

    it('returns the next sentence along for a non-sentence target', () => {
        const { sentences, el } = build();
        expect(firstSentenceFrom(el('h'), sentences)).toBe(el('s1'));
    });

    it('is null when nothing follows the target', () => {
        const { sentences, el } = build();
        expect(firstSentenceFrom(el('p3'), sentences)).toBeNull();
    });
});
