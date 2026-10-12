/**
 * Immersive mode: while something is being read aloud, the chrome round the
 * text gets out of the way. Five seconds into playback the left rail, the
 * header and the whole bottom band (progress, play options, transport) leave;
 * the page itself and any sidebar the reader opened stay, so the space goes to
 * what is being read. Port of the block at reader.js 4718–4908 plus the Esc Esc
 * handler at 4961–4990.
 *
 * Esc Esc (two taps inside half a second) clears the screen and clears it
 * back. A double-click is deliberately not a way out: double-clicking a
 * sentence moves the play position, and that gesture has to keep working with
 * the chrome away.
 *
 * Off unless Play options ▸ Scrolling turns it on (PlaybackBar persists
 * `immersive-play` / `immersive-toc` and announces them as `bkr:setting`).
 * Pausing with the mouse brings the chrome back; the transport keys are the
 * exception — see pausedFromKeyboard.
 */

import { useEffect, useRef } from 'react';
import { store } from '../lib/storage';
import type { TTSPlayer } from '../lib/ttsPlayer';

export const IMMERSIVE_DELAY = 5000; // from the start of playback
export const IMMERSIVE_REARM = 20000; // after the reader asked for the chrome back
export const IMMERSIVE_ANIM = 300; // keep in step with the transition in styles.css
const IMMERSIVE_KEEP_MS = 1000;
const INPUT_GUARD_MS = 400;
const ESC_DOUBLE_MS = 500;

// The transport keys are not a way out of the cleared screen. Space pauses
// and the arrows (and PgUp/PgDn) move the play position; each of those can
// stop the voice on its way, and a listener who taps one is still listening.
const IMMERSIVE_KEEP_KEYS = new Set([' ', 'Spacebar', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']);

export const immersiveEnabled = () => store.get('immersive-play') === '1';
export const immersiveTocToo = () => store.get('immersive-toc') === '1';
export const immersiveNow = () => typeof document !== 'undefined' && document.body.classList.contains('immersive');

interface Options {
    playerRef: React.RefObject<TTSPlayer | null>;
    isPlaying: boolean;
    tocOpen: boolean;
    setTocOpen: (open: boolean) => void;
    updatePageFloat: () => void;
    showToast: (msg: string) => void;
}

export function useImmersive({ playerRef, isPlaying, tocOpen, setTocOpen, updatePageFloat, showToast }: Options) {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const delay = useRef(IMMERSIVE_DELAY);
    const armedAt = useRef(0);
    const hintShown = useRef(false);
    const keyAt = useRef(0);
    const closedToc = useRef(false);
    const cleanup = useRef<ReturnType<typeof setTimeout> | null>(null);
    // When this hook itself changes the TOC, the "reader opened/closed the
    // contents themselves" rule below must not fire.
    const ourTocChange = useRef(false);
    const tocOpenRef = useRef(tocOpen);
    tocOpenRef.current = tocOpen;

    const latest = useRef({ setTocOpen, updatePageFloat, showToast });
    latest.current = { setTocOpen, updatePageFloat, showToast };

    interface Fns {
        setImmersive: (on: boolean) => void;
        armImmersive: (d?: number) => void;
        takeToc: () => void;
        giveBackToc: () => void;
        pausedFromKeyboard: () => boolean;
    }
    const fns = useRef<Fns | null>(null);
    if (!fns.current) {
        const pausedFromKeyboard = () => Date.now() - keyAt.current < IMMERSIVE_KEEP_MS;
        const bands = () => ['.reader-header', '.reader-bottom'].map((sel) => document.querySelector<HTMLElement>(sel)).filter(Boolean) as HTMLElement[];

        // The contents are a panel the reader opened, so the mode leaves them
        // alone unless the second switch is on.
        const takeToc = () => {
            if (!immersiveTocToo() || !tocOpenRef.current) return;
            closedToc.current = true;
            ourTocChange.current = true;
            latest.current.setTocOpen(false);
        };
        const giveBackToc = () => {
            if (!closedToc.current) return;
            closedToc.current = false;
            ourTocChange.current = true;
            latest.current.setTocOpen(true);
        };

        // The rail collapses on its own (its width is a length CSS can
        // animate), but the header and the bottom band are auto-height: a
        // transition has nothing to run from until their current height is
        // pinned as a length. So pin it for one frame, then let the class take
        // it to zero — and once the chrome is back, drop the pin so the bands
        // size themselves again.
        const setImmersive = (on: boolean) => {
            if (timer.current) clearTimeout(timer.current);
            timer.current = null;
            if (on === immersiveNow()) return;
            if (cleanup.current) clearTimeout(cleanup.current);

            if (on) takeToc();
            else giveBackToc();

            const els = bands();
            const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            if (still) {
                els.forEach((el) => {
                    el.style.maxHeight = '';
                });
                document.body.classList.toggle('immersive', on);
            } else if (on) {
                els.forEach((el) => {
                    el.dataset.immersiveH = String(el.offsetHeight);
                    el.style.maxHeight = el.offsetHeight + 'px';
                });
                // The pin has to be a committed style before it can be
                // transitioned away from — flush it here.
                void document.body.offsetHeight;
                requestAnimationFrame(() => {
                    document.body.classList.add('immersive');
                    els.forEach((el) => {
                        el.style.maxHeight = '0px';
                    });
                });
            } else {
                document.body.classList.remove('immersive');
                requestAnimationFrame(() => {
                    els.forEach((el) => {
                        el.style.maxHeight = (el.dataset.immersiveH || 0) + 'px';
                    });
                });
                cleanup.current = setTimeout(() => {
                    els.forEach((el) => {
                        el.style.maxHeight = '';
                        delete el.dataset.immersiveH;
                    });
                }, IMMERSIVE_ANIM + 40);
            }

            // The viewer grew or shrank by the height of the bands; the float
            // that tracks the page number has to be told once the motion is over.
            setTimeout(() => latest.current.updatePageFloat(), still ? 0 : IMMERSIVE_ANIM + 40);
            if (on && !hintShown.current) {
                hintShown.current = true;
                latest.current.showToast('Esc Esc brings the controls back');
            }
        };

        // Start (or restart) the countdown to hiding: when playback starts,
        // when the chrome has just been brought back, and on every input while
        // a countdown is running — so the wait always starts again from the
        // last thing the reader did, never mid-gesture.
        const armImmersive = (d = IMMERSIVE_DELAY) => {
            if (timer.current) clearTimeout(timer.current);
            timer.current = null;
            if (!immersiveEnabled() || !playerRef.current?.isPlaying || immersiveNow()) return;
            delay.current = d;
            armedAt.current = Date.now();
            timer.current = setTimeout(() => setImmersive(true), d);
        };

        fns.current = { setImmersive, armImmersive, takeToc, giveBackToc, pausedFromKeyboard };
    }
    const api = fns.current;

    // Document listeners: the keep-key stamp, the input guard and Esc Esc.
    useEffect(() => {
        const { setImmersive, armImmersive } = api;
        const onKeep = (e: KeyboardEvent) => {
            if (IMMERSIVE_KEEP_KEYS.has(e.key) || e.code === 'Space') keyAt.current = Date.now();
        };
        // Any real input postpones the hide. Capture phase and passive: this
        // only watches. The 400ms guard keeps a moving mouse from re-arming on
        // every pixel.
        const onInput = () => {
            if (immersiveNow() || !timer.current) return;
            if (Date.now() - armedAt.current < INPUT_GUARD_MS) return;
            armImmersive(delay.current);
        };
        // Esc Esc toggles the cleared screen: the way in without waiting five
        // seconds into playback, and the way out. A third tap starts a new pair.
        let lastEscAt = 0;
        const onEsc = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            const now = Date.now();
            const doubled = now - lastEscAt < ESC_DOUBLE_MS;
            lastEscAt = doubled ? 0 : now;
            if (!doubled) return;
            if (immersiveNow()) {
                setImmersive(false);
                armImmersive(IMMERSIVE_REARM);
            } else {
                setImmersive(true);
            }
        };
        const inputs = ['mousemove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
        document.addEventListener('keydown', onKeep, { capture: true, passive: true });
        inputs.forEach((ev) => document.addEventListener(ev, onInput, { capture: true, passive: true }));
        document.addEventListener('keydown', onEsc);
        return () => {
            document.removeEventListener('keydown', onKeep, { capture: true });
            inputs.forEach((ev) => document.removeEventListener(ev, onInput, { capture: true }));
            document.removeEventListener('keydown', onEsc);
        };
        // api is created once and never replaced.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Counts down from the start of playback and gives the chrome back the
    // moment the reading stops — unless the pause came from the keyboard,
    // which is a listener pausing to think and carrying on.
    useEffect(() => {
        const { setImmersive, armImmersive, pausedFromKeyboard } = api;
        if (isPlaying) armImmersive();
        else if (!(immersiveNow() && pausedFromKeyboard())) setImmersive(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isPlaying]);

    // The switches live in the Play options panel; act on their changes here.
    useEffect(() => {
        const onSetting = (e: Event) => {
            const { key, value } = (e as CustomEvent<{ key?: string; value?: unknown }>).detail ?? {};
            const on = value === true || value === '1' || value === 'true';
            if (key === 'immersive-play') {
                if (on) api.armImmersive();
                else api.setImmersive(false);
            } else if (key === 'immersive-toc' && immersiveNow()) {
                // Switched on mid-flight: take the contents now rather than at
                // the next hide. Switched off: hand them straight back.
                if (on) api.takeToc();
                else api.giveBackToc();
            }
        };
        document.addEventListener('bkr:setting', onSetting);
        return () => document.removeEventListener('bkr:setting', onSetting);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // The reader opening or closing the contents themselves ends the mode's
    // claim on them, so leaving it does not reopen a TOC they shut.
    useEffect(() => {
        if (ourTocChange.current) ourTocChange.current = false;
        else closedToc.current = false;
    }, [tocOpen]);

    // Leaving the reader: no timers, no class, no pinned bands.
    useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current);
            if (cleanup.current) clearTimeout(cleanup.current);
            document.body.classList.remove('immersive');
            ['.reader-header', '.reader-bottom'].forEach((sel) => {
                const el = document.querySelector<HTMLElement>(sel);
                if (el) {
                    el.style.maxHeight = '';
                    delete el.dataset.immersiveH;
                }
            });
        },
        [],
    );

    return {
        /** Clear the screen or bring it back now (what Esc Esc does). */
        set: (on: boolean) => api.setImmersive(on),
        isOn: immersiveNow,
    };
}
