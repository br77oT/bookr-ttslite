/**
 * The chrome visibility switches, each remembered per browser under the
 * original reader's localStorage key and applied as a class on <body>:
 *
 *   hide-progress-bars  → progress-hidden   (default on for phone layouts)
 *   hide-rail           → rail-hidden
 *   hide-chrome         → chrome-hidden     (rail + header together)
 *   raise-bottom        → bottom-raised     (app shell 100px shorter)
 *   hide-transport-info → transport-info-hidden
 *   hide-mini-play      → mini-play-off
 *   hide-book-covers    → covers-hidden
 *
 * Port of the toggles after line 8295 of public/js/reader.js. The flags are
 * tiny external stores so the Settings boxes, the header / corner / transport
 * buttons and the body classes all read one value and never drift.
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { store } from '../lib/storage';

/** Are we in a phone layout? Used by the TOC, the floating dialogs and the progress-bar default. */
export const isMobileLayout = () =>
    typeof document !== 'undefined' && (document.body.classList.contains('mobile-mode') || window.matchMedia('(max-width: 768px)').matches);

export interface ChromeFlag {
    readonly key: string;
    readonly cls: string;
    get(): boolean;
    set(on: boolean): void;
    toggle(): void;
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

function flag(key: string, cls: string, fallback: () => boolean = () => false): ChromeFlag {
    return {
        key,
        cls,
        get() {
            const v = store.get(key);
            return v === null ? fallback() : v === '1';
        },
        set(on) {
            store.set(key, on ? '1' : '0');
            document.dispatchEvent(new CustomEvent('bkr:setting', { detail: { key, value: on } }));
            notify();
        },
        toggle() {
            this.set(!this.get());
        },
    };
}

// Phones start without the chapter/book bars — the reading area is the scarce
// thing there, and the same numbers are in the transport bar. An explicit
// choice (either toggle) is remembered and wins on every layout.
export const ProgressHidden = flag('hide-progress-bars', 'progress-hidden', isMobileLayout);
export const RailHidden = flag('hide-rail', 'rail-hidden');
export const ChromeHidden = flag('hide-chrome', 'chrome-hidden');
export const BottomRaised = flag('raise-bottom', 'bottom-raised');
export const TransportInfoHidden = flag('hide-transport-info', 'transport-info-hidden');
export const MiniPlayHidden = flag('hide-mini-play', 'mini-play-off');
export const CoversHidden = flag('hide-book-covers', 'covers-hidden');
// The album-art cover in the transport bar: off unless asked for (the header
// cover is CoversHidden's alone). styles.css hides it without the class.
export const TransportCoverShown = flag('show-transport-cover', 'transport-cover-on');

export const CHROME_FLAGS: readonly ChromeFlag[] = [ProgressHidden, RailHidden, ChromeHidden, BottomRaised, TransportInfoHidden, MiniPlayHidden, CoversHidden, TransportCoverShown];

const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

/** The live value of a flag and its setter, re-rendering whenever any flag changes. */
export function useChromeFlag(f: ChromeFlag): [boolean, (on: boolean) => void] {
    const value = useSyncExternalStore(subscribe, () => f.get(), () => false);
    const set = useCallback((on: boolean) => f.set(on), [f]);
    return [value, set];
}

/**
 * Keep <body> in step with every flag. Mounted once by the reader page;
 * `mobileMode` is a dependency because the progress-bar default follows the
 * layout, so the band has to be re-evaluated when the layout flips.
 */
export function useChromeToggles(mobileMode: boolean, updatePageFloat?: () => void) {
    useEffect(() => {
        const apply = () => CHROME_FLAGS.forEach((f) => document.body.classList.toggle(f.cls, f.get()));
        apply();
        const onChange = () => {
            apply();
            // The viewer grew or shrank; the float that tracks the page number has to be told.
            updatePageFloat?.();
        };
        const unsubscribe = subscribe(onChange);
        // A change made elsewhere (another tab, a settings box that only emits) still lands here.
        const onSetting = (e: Event) => {
            const key = (e as CustomEvent<{ key?: string }>).detail?.key;
            if (CHROME_FLAGS.some((f) => f.key === key)) onChange();
        };
        const onStorage = (e: StorageEvent) => {
            if (e.key && CHROME_FLAGS.some((f) => store.rawKey(f.key) === e.key)) notify();
        };
        document.addEventListener('bkr:setting', onSetting);
        window.addEventListener('storage', onStorage);
        return () => {
            unsubscribe();
            document.removeEventListener('bkr:setting', onSetting);
            window.removeEventListener('storage', onStorage);
        };
        // updatePageFloat is read at call time; mobileMode is the re-evaluation trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mobileMode]);

    // Leaving the reader takes its classes with it.
    useEffect(() => () => CHROME_FLAGS.forEach((f) => document.body.classList.remove(f.cls)), []);
}

/**
 * The mobile play-options sheet sits just above the transport bar, so it
 * needs the bar's live height (it wraps and changes with the viewport):
 * published as the `--transport-h` custom property.
 */
export function useTransportHeightVar() {
    useEffect(() => {
        const bar = document.querySelector<HTMLElement>('.transport-bar');
        const setH = () => document.documentElement.style.setProperty('--transport-h', `${bar?.offsetHeight || 0}px`);
        const ro = bar && 'ResizeObserver' in window ? new ResizeObserver(setH) : null;
        if (bar && ro) ro.observe(bar);
        window.addEventListener('resize', setH);
        setH();
        return () => {
            ro?.disconnect();
            window.removeEventListener('resize', setH);
            document.documentElement.style.removeProperty('--transport-h');
        };
    }, []);
}
