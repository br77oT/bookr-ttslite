// The reader's view of the window selection: which sentence spans it touches
// and the exact highlighted string. Shared by the context menu, the bb / rr
// chords and the Shift+drag highlight, so all of them act on the same thing.

import type { SentenceElement } from './decorations';

export interface PickedSentence {
    /** The DOM data-sentence id — not the player's array position. */
    index: number;
    text: string;
    element: SentenceElement;
}

export interface CapturedSelection {
    sentences: PickedSentence[];
    /** The exact highlighted string; '' when the capture fell back to one sentence. */
    rawText: string;
}

const pick = (el: SentenceElement): PickedSentence => ({
    index: parseInt(el.dataset.sentence ?? '', 10),
    text: (el.textContent ?? '').trim(),
    element: el,
});

/**
 * Read the current text selection into every sentence the range touches plus
 * the raw selected text. Falls back to `fallback` when nothing is selected.
 */
export function captureSelection(viewer: HTMLElement | null, fallback: SentenceElement | null = null): CapturedSelection {
    const selection = window.getSelection();
    const rawText = selection?.toString().trim() ?? '';
    let sentences: PickedSentence[] = [];

    if (rawText && selection && selection.rangeCount > 0 && viewer) {
        const range = selection.getRangeAt(0);
        viewer.querySelectorAll<SentenceElement>('[data-sentence]').forEach((s) => {
            if (range.intersectsNode(s)) sentences.push(pick(s));
        });
    }
    if (!sentences.length && fallback) sentences = [pick(fallback)];
    return { sentences, rawText };
}

/** True when the user has a non-empty selection inside the book text. */
export function hasContentSelection(viewer: HTMLElement | null): boolean {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
    if (!sel.toString().trim()) return false;
    return !!viewer && viewer.contains(sel.getRangeAt(0).commonAncestorContainer);
}

/** Paint `.sentence-selected` over exactly these sentences. */
export function highlightSentences(elements: Iterable<Element>) {
    document.querySelectorAll('.sentence-selected').forEach((el) => el.classList.remove('sentence-selected'));
    for (const el of elements) el.classList.add('sentence-selected');
}

/** The sentence elements between two data-sentence ids, in text order. */
export function sentencesBetween(viewer: HTMLElement | null, a: number, b: number): SentenceElement[] {
    if (!viewer || !Number.isFinite(a) || !Number.isFinite(b)) return [];
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return [...viewer.querySelectorAll<SentenceElement>('[data-sentence]')].filter((el) => {
        const i = parseInt(el.dataset.sentence ?? '', 10);
        return i >= lo && i <= hi;
    });
}

export const clip = (text: string, max: number, ellipsis = '...') => text.substring(0, max) + (text.length > max ? ellipsis : '');
