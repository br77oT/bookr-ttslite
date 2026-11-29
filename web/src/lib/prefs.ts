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
    /** Old stored values and what they are called now; read as the new name, rewritten on first read. */
    renamed?: Record<string, T>;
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
            const raw = store.get(this.KEY);
            const moved = raw !== null ? opts.renamed?.[raw] : undefined;
            if (moved) {
                store.set(this.KEY, moved);
                this.syncUp(moved);
                return moved;
            }
            const v = raw as T | null;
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
                    const got = prefs[this.PREF] as string;
                    const v = (opts.renamed?.[got] ?? got) as T;
                    if (this.OPTIONS.includes(v)) this.set(v, { fromServer: got === v });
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
/** Line spacing of the reading column (.content-viewer). */
export const ReaderLineHeight = bookGridChoice({
    key: 'reader-line-height',
    pref: 'readerLineHeight',
    cls: 'read-lh',
    options: ['packed', 'dense', 'compact', 'tight', 'snug', 'normal', 'loose'] as const,
    default: 'tight',
});
/** Letter spacing (tracking) of the reading column. */
export const ReaderLetterSpacing = bookGridChoice({
    key: 'reader-letter-spacing',
    pref: 'readerLetterSpacing',
    cls: 'read-ls',
    options: ['tightest', 'tighter', 'tight', 'normal', 'wide', 'wider'] as const,
    default: 'normal',
});
/** Typeface of the reading column; Book leaves the EPUB's own fonts alone. */
export const ReaderFont = bookGridChoice({
    key: 'reader-font',
    pref: 'readerFont',
    cls: 'read-font',
    options: ['book', 'app', 'literata', 'source-serif', 'atkinson', 'lexend', 'georgia', 'gloock', 'mincho', 'cal-sans', 'special-elite', 'homemade-apple', 'press-start', 'jetbrains-mono'] as const,
    default: 'book',
});
/**
 * Skin: a whole-app restyle on top of the theme — chrome, type, borders and the
 * reading page. 'none' is the app's own look. Styles live in public/css/skins.css.
 */
export const Skin = bookGridChoice({
    key: 'ui-skin',
    pref: 'uiSkin',
    cls: 'skin',
    options: ['none', 'console', 'zine', 'rice', 'spec-sheet'] as const,
    default: 'none',
    // Spec Sheet was briefly stored as 'reel'.
    renamed: { reel: 'spec-sheet' },
});
/**
 * Interface font: the typeface of the app's own chrome (buttons, labels,
 * panels) — not the book, which ReaderFont sets. 'default' keeps whatever the
 * skin or the app uses; anything else overrides --font-ui (and the skins' own
 * chrome-font variables) in styles.css.
 */
export const UiFont = bookGridChoice({
    key: 'ui-font',
    pref: 'uiFont',
    cls: 'ui-font',
    options: ['default', 'plus-jakarta', 'system', 'atkinson', 'lexend', 'literata', 'source-serif', 'georgia', 'jetbrains-mono', 'share-tech-mono', 'cal-sans', 'special-elite'] as const,
    default: 'default',
});
export const UI_FONTS: { value: ReturnType<typeof UiFont.get>; label: string; family: string }[] = [
    { value: 'default', label: 'Skin default', family: 'inherit' },
    { value: 'plus-jakarta', label: 'Plus Jakarta Sans', family: "'Plus Jakarta Sans', system-ui, sans-serif" },
    { value: 'system', label: 'System', family: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
    { value: 'atkinson', label: 'Atkinson Hyperlegible', family: "'Atkinson Hyperlegible Next', system-ui, sans-serif" },
    { value: 'lexend', label: 'Lexend', family: "'Lexend', system-ui, sans-serif" },
    { value: 'literata', label: 'Literata', family: "'Literata', Georgia, serif" },
    { value: 'source-serif', label: 'Source Serif', family: "'Source Serif 4', Georgia, serif" },
    { value: 'georgia', label: 'Georgia', family: "Georgia, 'Times New Roman', serif" },
    { value: 'jetbrains-mono', label: 'JetBrains Mono', family: "'JetBrains Mono', 'DejaVu Sans Mono', ui-monospace, monospace" },
    { value: 'share-tech-mono', label: 'Share Tech Mono', family: "'Share Tech Mono', 'DejaVu Sans Mono', ui-monospace, monospace" },
    { value: 'cal-sans', label: 'Cal Sans', family: "'Cal Sans', system-ui, sans-serif" },
    { value: 'special-elite', label: 'Special Elite', family: "'Special Elite', 'Courier New', monospace" },
];
/** `ref`: the image the skin was modelled on (public/skins), shown by the Settings "Show original" toggle. */
export const SKINS: { value: ReturnType<typeof Skin.get>; label: string; hint: string; ref?: string }[] = [
    { value: 'none', label: 'Standard', hint: 'The app as designed; follows your theme.' },
    { value: 'console', label: 'Console', hint: 'Amber sci-fi telemetry screen: square frames, monospace caps, scanlines.', ref: '/skins/console.jpg' },
    { value: 'zine', label: 'Zine', hint: 'Black-and-white newsprint zine: heavy ink frames, black label bars, halftone dots, greyscale pictures.', ref: '/skins/zine.jpg' },
    { value: 'rice', label: 'Rice', hint: 'Tiling-WM terminal rice: warm Gruvbox panes, tan frames, pastel powerline chips, monospace.', ref: '/skins/rice.jpg' },
    { value: 'spec-sheet', label: 'Spec Sheet', hint: 'Industrial spec sheet: grainy off-white paper, thin black rules, monospace caps labels, heavy grotesk headlines, safety-orange rail.', ref: '/skins/spec-sheet.png' },
];
/**
 * Under a skin, the skin's own book typeface beats the Font override. The
 * working flag is html.skin-font — on only while a skin is actually chosen
 * (syncSkinFont below; index.html sets it before first paint).
 */
export const SkinOwnsFont = bookGridPref({ key: 'skin-owns-font', pref: 'skinOwnsFont', cls: 'skin-owns-font' });
function syncSkinFont() {
    root()?.classList.toggle('skin-font', SkinOwnsFont.get() && Skin.get() !== 'none');
}
SkinOwnsFont.subscribe(syncSkinFont);
Skin.subscribe(syncSkinFont);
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
    LibraryShort, LibraryGlass, BrowseShort, BrowseGlass, BooksGlass, ChaptersShort, ChaptersGlass, ReaderLineHeight,
    ReaderLetterSpacing, ReaderFont, Skin, SkinOwnsFont, UiFont,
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
