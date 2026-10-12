// Book-grid / shelf / flyout look preferences. Port of bookGridPref(),
// bookGridChoice() and the 27 registrations in public/js/config.js.
//
// Each preference is stored like the theme: in localStorage (through `store`,
// so it is per account) for this device — instant, and applied as a class on
// <html> by the blocking snippet in index.html so the grid never flashes the
// wrong way — and mirrored to /api/me/preferences so the choice follows the
// account to other browsers. A device that has already chosen keeps its
// setting; a fresh browser inherits what was set elsewhere (syncDown).

import { useSyncExternalStore } from 'react';
import { API } from './api';
import { store } from './storage';

type Watcher<T> = (value: T) => void;

export interface BoolPref {
    readonly KEY: string;
    readonly PREF: string;
    readonly CLASS: string;
    readonly DEFAULT: boolean;
    get(): boolean;
    set(on: boolean, o?: { fromServer?: boolean }): void;
    toggle(): boolean;
    apply(): void;
    /** Re-run `fn` whenever the value changes (including when the account copy lands). */
    subscribe(fn: Watcher<boolean>): () => void;
    syncUp(on: boolean): void;
    syncDown(): void;
}

export interface ChoicePref<T extends string = string> {
    readonly KEY: string;
    readonly PREF: string;
    readonly CLASS: string;
    readonly OPTIONS: readonly T[];
    readonly DEFAULT: T;
    readonly LEGACY: { key: string; pref: string; value: T } | null;
    get(): T;
    set(v: T, o?: { fromServer?: boolean }): void;
    apply(): void;
    subscribe(fn: Watcher<T>): () => void;
    syncUp(v: T): void;
    syncDown(): void;
}

const root = () => (typeof document !== 'undefined' ? document.documentElement : null);

/** An on/off preference: '1' / '0' in storage, a class on <html> while on. */
export function bookGridPref(opts: { key: string; pref: string; cls: string; default?: boolean }): BoolPref {
    const watchers = new Set<Watcher<boolean>>();
    const pref: BoolPref = {
        KEY: opts.key,
        PREF: opts.pref,
        CLASS: opts.cls,
        DEFAULT: !!opts.default,
        get() {
            const v = store.get(this.KEY);
            return v === null ? this.DEFAULT : v === '1';
        },
        set(on, o) {
            store.set(this.KEY, on ? '1' : '0');
            this.apply();
            if (!o || !o.fromServer) this.syncUp(on);
        },
        toggle() {
            this.set(!this.get());
            return this.get();
        },
        apply() {
            const on = this.get();
            root()?.classList.toggle(this.CLASS, on);
            watchers.forEach((fn) => fn(on));
        },
        subscribe(fn) {
            watchers.add(fn);
            return () => {
                watchers.delete(fn);
            };
        },
        // Push to the account. Offline / read-only accounts fail quietly.
        syncUp(on) {
            API.savePreferences({ [this.PREF]: !!on }).catch(() => undefined);
        },
        // Pull the account copy once per page — only when this device has no value.
        syncDown() {
            if (store.get(this.KEY) !== null) return;
            API.getPreferences()
                .then((prefs) => {
                    if (!prefs || typeof prefs[this.PREF] !== 'boolean') return;
                    this.set(prefs[this.PREF] as boolean, { fromServer: true });
                })
                .catch(() => undefined);
        },
    };
    return pref;
}

/**
 * The same machinery for a preference that is one of several values rather
 * than on/off. Stores the value verbatim and puts `<cls>-<value>` on <html>.
 * `legacy` reads the old boolean key this choice replaced.
 */
export function bookGridChoice<T extends string>(opts: {
    key: string;
    pref: string;
    cls: string;
    options: readonly T[];
    default: T;
    legacy?: { key: string; pref: string; value: T };
}): ChoicePref<T> {
    const watchers = new Set<Watcher<T>>();
    const pref: ChoicePref<T> = {
        KEY: opts.key,
        PREF: opts.pref,
        CLASS: opts.cls,
        OPTIONS: opts.options,
        DEFAULT: opts.default,
        LEGACY: opts.legacy || null,
        get() {
            const v = store.get(this.KEY) as T | null;
            if (v !== null && this.OPTIONS.includes(v)) return v;
            if (this.LEGACY && store.get(this.LEGACY.key) === '1') return this.LEGACY.value;
            return this.DEFAULT;
        },
        set(v, o) {
            if (!this.OPTIONS.includes(v)) return;
            store.set(this.KEY, v);
            this.apply();
            if (!o || !o.fromServer) this.syncUp(v);
        },
        apply() {
            const on = this.get();
            const el = root();
            this.OPTIONS.forEach((v) => el?.classList.toggle(`${this.CLASS}-${v}`, v === on));
            watchers.forEach((fn) => fn(on));
        },
        subscribe(fn) {
            watchers.add(fn);
            return () => {
                watchers.delete(fn);
            };
        },
        syncUp(v) {
            API.savePreferences({ [this.PREF]: v }).catch(() => undefined);
        },
        syncDown() {
            if (store.get(this.KEY) !== null) return;
            API.getPreferences()
                .then((prefs) => {
                    if (!prefs) return;
                    const v = prefs[this.PREF] as T;
                    if (this.OPTIONS.includes(v)) this.set(v, { fromServer: true });
                    else if (this.LEGACY && prefs[this.LEGACY.pref] === true) this.set(this.LEGACY.value, { fromServer: true });
                })
                .catch(() => undefined);
        },
    };
    return pref;
}

// ---- the registered preferences --------------------------------------------
// Keep this table in step with the pre-paint snippet in index.html.

/** Lite view: cards lose their border and gap so covers tile edge to edge. */
export const LiteBooks = bookGridPref({ key: 'books-lite', pref: 'liteBooks', cls: 'lite-books' });
/** Fill covers: scale each cover to fill its tile instead of letterboxing. */
export const FillCovers = bookGridPref({ key: 'books-fill-covers', pref: 'fillCovers', cls: 'fill-covers', default: true });
/** Hover preview: resting on a card opens a corner flyout with the big cover. */
export const HoverPreview = bookGridPref({ key: 'books-hover-preview', pref: 'hoverPreview', cls: 'hover-preview', default: true });
/** A “+ collection” pill (and a chip per collection) on every library card. */
export const CollectionPills = bookGridPref({ key: 'books-coll-pills', pref: 'collectionPills', cls: 'coll-pills' });

/** Shelf view: the library drawn as spines standing on shelves. */
export const ShelfView = bookGridPref({ key: 'library-shelf-view', pref: 'shelfView', cls: 'shelf-mode' });
/** What a spine is drawn with. */
export const SpineArt = bookGridChoice({
    key: 'shelf-spine-art',
    pref: 'spineArt',
    cls: 'spine-art',
    options: ['cloth', 'cover', 'strip', 'tile'] as const,
    default: 'cloth',
    legacy: { key: 'shelf-spine-covers', pref: 'spineCovers', value: 'cover' },
});
export const SpineOutline = bookGridPref({ key: 'shelf-spine-outline', pref: 'spineOutline', cls: 'spine-outline', default: true });
export const SpineShadow = bookGridPref({ key: 'shelf-spine-shadow', pref: 'spineShadow', cls: 'spine-shadow', default: true });
export const SpineLean = bookGridPref({ key: 'shelf-spine-lean', pref: 'spineLean', cls: 'spine-lean', default: true });
export const SpineGaps = bookGridPref({ key: 'shelf-spine-gaps', pref: 'spineGaps', cls: 'spine-gaps', default: true });
export const SpineBlend = bookGridChoice({
    key: 'shelf-spine-blend',
    pref: 'spineBlend',
    cls: 'spine-blend',
    options: ['none', 'multiply', 'screen', 'overlay', 'difference', 'luminosity'] as const,
    default: 'none',
});
export const ShelfCalmHover = bookGridPref({ key: 'shelf-calm-hover', pref: 'shelfCalmHover', cls: 'shelf-calm-hover', default: true });
export const ShelfPlain = bookGridPref({ key: 'shelf-plain', pref: 'shelfPlain', cls: 'shelf-plain' });
export const ShelfNoLabels = bookGridPref({ key: 'shelf-no-labels', pref: 'shelfNoLabels', cls: 'shelf-no-labels' });
export const ShelfHighlights = bookGridPref({ key: 'shelf-highlights', pref: 'shelfHighlights', cls: 'shelf-highlights', default: true });
export const ShelfLibraryPins = bookGridPref({ key: 'shelf-library-pins', pref: 'shelfLibraryPins', cls: 'shelf-library-pins', default: true });

// Reader shelf flyout view options (Strips and Columns exclude each other).
export const ShelfShort = bookGridPref({ key: 'shelf-flyout-short', pref: 'shelfFlyoutShort', cls: 'shelf-short' });
export const ShelfGlass = bookGridPref({ key: 'shelf-flyout-glass', pref: 'shelfFlyoutGlass', cls: 'shelf-glass' });
export const ShelfStrips = bookGridPref({ key: 'shelf-flyout-strips', pref: 'shelfFlyoutStrips', cls: 'shelf-strips' });
export const ShelfColumns = bookGridPref({ key: 'shelf-flyout-columns', pref: 'shelfFlyoutColumns', cls: 'shelf-columns' });
// The reader's library flyout.
export const LibraryShort = bookGridPref({ key: 'library-flyout-short', pref: 'libraryFlyoutShort', cls: 'lib-short' });
export const LibraryGlass = bookGridPref({ key: 'library-flyout-glass', pref: 'libraryFlyoutGlass', cls: 'lib-glass' });
// The Files flyout.
export const BrowseShort = bookGridPref({ key: 'browse-flyout-short', pref: 'browseFlyoutShort', cls: 'browse-short' });
export const BrowseGlass = bookGridPref({ key: 'browse-flyout-glass', pref: 'browseFlyoutGlass', cls: 'browse-glass' });
// The Books flyout.
export const BooksGlass = bookGridPref({ key: 'books-flyout-glass', pref: 'booksFlyoutGlass', cls: 'books-glass' });
// The Chapters flyout.
export const ChaptersShort = bookGridPref({ key: 'chapters-flyout-short', pref: 'chaptersFlyoutShort', cls: 'chapters-short' });
export const ChaptersGlass = bookGridPref({ key: 'chapters-flyout-glass', pref: 'chaptersFlyoutGlass', cls: 'chapters-glass' });

export const BOOK_GRID_PREFS: (BoolPref | ChoicePref)[] = [
    LiteBooks, FillCovers, HoverPreview, CollectionPills,
    ShelfView, SpineArt, SpineOutline, SpineShadow, SpineLean, SpineGaps, SpineBlend,
    ShelfCalmHover, ShelfPlain, ShelfNoLabels, ShelfHighlights, ShelfLibraryPins,
    ShelfShort, ShelfGlass, ShelfStrips, ShelfColumns,
    LibraryShort, LibraryGlass, BrowseShort, BrowseGlass, BooksGlass, ChaptersShort, ChaptersGlass,
];

/**
 * Strips and Columns exclude each other; a browser that stored both (set
 * before the exclusion existed, or on another device) keeps Columns.
 */
export function enforceExclusiveShelfLayout() {
    if (ShelfStrips.get() && ShelfColumns.get()) ShelfStrips.set(false);
}

// Turning one on turns the other off, so the pair never both end up stored.
// Only a change to "on" counts: apply() also notifies, and a page that loads
// with both stored must let Columns win (above), not whichever applied first.
function excludeWhenTurnedOn(a: BoolPref, b: BoolPref) {
    let prev = a.get();
    a.subscribe((on) => {
        if (on && !prev && b.get()) b.set(false);
        prev = on;
    });
}
excludeWhenTurnedOn(ShelfStrips, ShelfColumns);
excludeWhenTurnedOn(ShelfColumns, ShelfStrips);

let started = false;
/** Apply every preference to <html> and pull the account copies once per page. */
export function initPrefs() {
    if (started) return;
    started = true;
    BOOK_GRID_PREFS.forEach((p) => p.apply());
    enforceExclusiveShelfLayout();
    BOOK_GRID_PREFS.forEach((p) => p.syncDown());
}

// ---- React binding -----------------------------------------------------------

/** The live value of a preference, re-rendering when it changes (including when the account copy lands). */
export function usePref(pref: BoolPref): boolean;
export function usePref<T extends string>(pref: ChoicePref<T>): T;
export function usePref(pref: BoolPref | ChoicePref): boolean | string {
    return useSyncExternalStore(
        (cb) => pref.subscribe(() => cb()),
        () => pref.get(),
        () => pref.DEFAULT,
    );
}
