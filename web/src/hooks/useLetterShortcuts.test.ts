import { describe, expect, it } from 'vitest';
import { dispatchLetter, freshChordState, LETTER_CHORD_MS, LETTER_CHORDS, LETTER_KEYS, type LetterContext } from './useLetterShortcuts';

const ctx = (over: Partial<LetterContext> = {}): LetterContext => ({ enabled: true, photoread: false, typing: false, now: 1000, ...over });

describe('dispatchLetter', () => {
    it('fires f, h and u on a single press and clears any pending chord', () => {
        const s = freshChordState();
        expect(dispatchLetter({ key: 't' }, ctx(), s)).toEqual({ kind: 'pending', letter: 't' });
        expect(dispatchLetter({ key: 'f' }, ctx({ now: 1100 }), s)).toEqual({ kind: 'fired', action: 'followScroll' });
        expect(s.pendingLetter).toBeNull();
        expect(dispatchLetter({ key: 'H' }, ctx(), s)).toEqual({ kind: 'fired', action: 'shelf' });
        expect(dispatchLetter({ key: 'u' }, ctx(), s)).toEqual({ kind: 'fired', action: 'playOptions' });
    });

    it('fires a chord only when the same letter repeats inside the window', () => {
        const s = freshChordState();
        expect(dispatchLetter({ key: 'a' }, ctx({ now: 1000 }), s)).toEqual({ kind: 'pending', letter: 'a' });
        expect(dispatchLetter({ key: 'a' }, ctx({ now: 1000 + LETTER_CHORD_MS - 1 }), s)).toEqual({ kind: 'fired', action: 'back5' });
        // Fired: the memory is cleared, so a third press starts over.
        expect(dispatchLetter({ key: 'a' }, ctx({ now: 2000 }), s)).toEqual({ kind: 'pending', letter: 'a' });
    });

    it('lets a chord lapse at exactly the window', () => {
        const s = freshChordState();
        dispatchLetter({ key: 'd' }, ctx({ now: 1000 }), s);
        expect(dispatchLetter({ key: 'd' }, ctx({ now: 1000 + LETTER_CHORD_MS }), s)).toEqual({ kind: 'pending', letter: 'd' });
        // ...and the lapsed press is itself the start of a new chord.
        expect(dispatchLetter({ key: 'd' }, ctx({ now: 1000 + LETTER_CHORD_MS + 10 }), s)).toEqual({ kind: 'fired', action: 'forward5' });
    });

    it('a different letter in between restarts the chord on that letter', () => {
        const s = freshChordState();
        dispatchLetter({ key: 'c' }, ctx({ now: 1000 }), s);
        expect(dispatchLetter({ key: 'e' }, ctx({ now: 1100 }), s)).toEqual({ kind: 'pending', letter: 'e' });
        expect(dispatchLetter({ key: 'c' }, ctx({ now: 1200 }), s)).toEqual({ kind: 'pending', letter: 'c' });
        expect(dispatchLetter({ key: 'e' }, ctx({ now: 1300 }), s)).toEqual({ kind: 'pending', letter: 'e' });
        expect(dispatchLetter({ key: 'e' }, ctx({ now: 1400 }), s)).toEqual({ kind: 'fired', action: 'browse' });
    });

    it('maps every chord letter to its target', () => {
        const expected: Record<string, string> = { a: 'back5', d: 'forward5', c: 'settings', e: 'browse', g: 'glance', l: 'books', n: 'notes', s: 'search', t: 'toc' };
        for (const letter of LETTER_CHORDS) {
            const s = freshChordState();
            dispatchLetter({ key: letter }, ctx({ now: 1 }), s);
            expect(dispatchLetter({ key: letter }, ctx({ now: 2 }), s)).toEqual({ kind: 'fired', action: expected[letter] });
        }
        expect(LETTER_KEYS).toEqual(['f', 'h', 'u']);
    });

    it('ignores typing, photoread mode, modifiers and the off switch', () => {
        const s = freshChordState();
        expect(dispatchLetter({ key: 'f' }, ctx({ typing: true }), s)).toEqual({ kind: 'ignored' });
        expect(dispatchLetter({ key: 'h' }, ctx({ photoread: true }), s)).toEqual({ kind: 'ignored' });
        expect(dispatchLetter({ key: 'f', ctrlKey: true }, ctx(), s)).toEqual({ kind: 'ignored' });
        expect(dispatchLetter({ key: 'f', metaKey: true }, ctx(), s)).toEqual({ kind: 'ignored' });
        expect(dispatchLetter({ key: 'f', altKey: true }, ctx(), s)).toEqual({ kind: 'ignored' });
        expect(dispatchLetter({ key: 'f' }, ctx({ enabled: false }), s)).toEqual({ kind: 'ignored' });
        // An ignored press never starts a chord either.
        expect(dispatchLetter({ key: 't' }, ctx({ typing: true }), s)).toEqual({ kind: 'ignored' });
        expect(s.pendingLetter).toBeNull();
    });

    it('leaves the keys the reader already uses alone (b r x m space ? + -)', () => {
        const s = freshChordState();
        for (const key of ['b', 'r', 'x', 'm', ' ', '?', '+', '-', '=', 'ArrowLeft', 'Escape', '1']) {
            expect(dispatchLetter({ key }, ctx(), s)).toEqual({ kind: 'ignored' });
        }
    });
});
