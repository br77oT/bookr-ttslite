/**
 * Letter shortcuts — port of reader.js `LETTER_KEYS` / `LETTER_CHORDS`.
 *
 * One table, so what a letter does is answerable by reading this and nothing
 * else. f, h and u act on the single press; the rest want the letter twice
 * inside the chord window. Doubling is what keeps a stray keypress from
 * moving the furniture — the same reason bb, rr and xx are chords — and it
 * is reserved for the ones that open a panel or move the play position.
 *
 * Never while typing in a box, never in photoread mode (which has its own H
 * and N), and off altogether when Play options ▸ Scrolling ▸ "Letter keys"
 * is off (store key `letter-keys` = '0').
 */

import { useEffect, useRef } from 'react';
import { store } from '../lib/storage';

/** Same window as bb / rr / xx (useSentenceActions). */
export const LETTER_CHORD_MS = 800;
export const LETTER_KEYS_STORE = 'letter-keys';

export type SingleLetter = 'f' | 'h' | 'u';
export type ChordLetter = 'a' | 'd' | 'c' | 'e' | 'g' | 'l' | 'n' | 's' | 't';

export const LETTER_KEYS: readonly SingleLetter[] = ['f', 'h', 'u'];
export const LETTER_CHORDS: readonly ChordLetter[] = ['a', 'd', 'c', 'e', 'g', 'l', 'n', 's', 't'];

/** What each letter stands for; the page supplies the functions. */
export interface LetterTargets {
    /** f — follow the reading (auto-scroll) on/off */
    followScroll: () => void;
    /** h — shelf (board) flyout */
    shelf: () => void;
    /** u — the play-options rows */
    playOptions: () => void;
    /** aa — back 5 sentences */
    back5: () => void;
    /** dd — on 5 sentences */
    forward5: () => void;
    /** cc — settings flyout */
    settings: () => void;
    /** ee — files on disk (browse flyout) */
    browse: () => void;
    /** gg — code & figures beside the text */
    glance: () => void;
    /** ll — books flyout */
    books: () => void;
    /** nn — notes panel */
    notes: () => void;
    /** ss — search this book */
    search: () => void;
    /** tt — table of contents */
    toc: () => void;
}

const SINGLE: Record<SingleLetter, keyof LetterTargets> = { f: 'followScroll', h: 'shelf', u: 'playOptions' };
const CHORD: Record<ChordLetter, keyof LetterTargets> = {
    a: 'back5',
    d: 'forward5',
    c: 'settings',
    e: 'browse',
    g: 'glance',
    l: 'books',
    n: 'notes',
    s: 'search',
    t: 'toc',
};

/** How a target's letter reads in a tooltip — "h" or "l l" — read off the
 *  tables above so a hint can't drift from the binding. */
export function letterHint(target: keyof LetterTargets): string | undefined {
    const single = (Object.keys(SINGLE) as SingleLetter[]).find((k) => SINGLE[k] === target);
    if (single) return single;
    const chord = (Object.keys(CHORD) as ChordLetter[]).find((k) => CHORD[k] === target);
    return chord && `${chord} ${chord}`;
}

/** `title` with the target's letter shortcut appended, e.g. "Settings (c c)". */
export const withLetterHint = (title: string, target: keyof LetterTargets) => {
    const hint = letterHint(target);
    return hint ? `${title} (${hint})` : title;
};

export const letterKeysOn = () => store.get(LETTER_KEYS_STORE) !== '0';

export const isTypingTarget = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    const tag = (el?.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!el?.isContentEditable;
};

// ---------------------------------------------------------------------------
// Pure dispatch (unit-tested)
// ---------------------------------------------------------------------------

export interface ChordState {
    pendingLetter: string | null;
    pendingAt: number;
}

export const freshChordState = (): ChordState => ({ pendingLetter: null, pendingAt: 0 });

export interface LetterKeyEvent {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    target?: EventTarget | null;
}

export interface LetterContext {
    enabled: boolean;
    photoread: boolean;
    typing: boolean;
    now: number;
}

export type LetterOutcome = { kind: 'ignored' } | { kind: 'fired'; action: keyof LetterTargets } | { kind: 'pending'; letter: ChordLetter };

/**
 * Decide what a keydown does. Mutates `state` (the chord memory). Returns
 * 'ignored' for anything that is not ours, so the caller leaves the event
 * alone for the rest of the reader's handlers.
 */
export function dispatchLetter(e: LetterKeyEvent, ctx: LetterContext, state: ChordState): LetterOutcome {
    if (!ctx.enabled || e.ctrlKey || e.metaKey || e.altKey || ctx.photoread || ctx.typing) return { kind: 'ignored' };
    const k = (e.key || '').toLowerCase();
    if (k in SINGLE) {
        state.pendingLetter = null;
        return { kind: 'fired', action: SINGLE[k as SingleLetter] };
    }
    if (k in CHORD) {
        const letter = k as ChordLetter;
        if (state.pendingLetter === letter && ctx.now - state.pendingAt < LETTER_CHORD_MS) {
            state.pendingLetter = null;
            return { kind: 'fired', action: CHORD[letter] };
        }
        state.pendingLetter = letter;
        state.pendingAt = ctx.now;
        return { kind: 'pending', letter };
    }
    return { kind: 'ignored' };
}

// ---------------------------------------------------------------------------
// The hook
// ---------------------------------------------------------------------------

/**
 * Mount once in the reader page. `targets` may be a fresh object every
 * render — it is read through a ref when a key arrives, so the listener is
 * registered once and never goes stale.
 */
export function useLetterShortcuts(targets: LetterTargets) {
    const targetsRef = useRef(targets);
    targetsRef.current = targets;
    const stateRef = useRef<ChordState>(freshChordState());

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const outcome = dispatchLetter(
                e,
                {
                    enabled: letterKeysOn(),
                    photoread: document.body.classList.contains('photoread-mode'),
                    typing: isTypingTarget(e.target),
                    now: Date.now(),
                },
                stateRef.current,
            );
            if (outcome.kind === 'ignored') return;
            e.preventDefault();
            if (outcome.kind === 'fired') targetsRef.current[outcome.action]();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);
}
