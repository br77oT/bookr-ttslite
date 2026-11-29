// Theme engine — night mode + user-chosen reading colors.
//
// Deliberately NOT a component concern. The theme is a side effect on <html>;
// index.html carries a small blocking script that applies the stored value
// before first paint (otherwise every navigation flashes white, which is the
// exact thing night mode exists to prevent). This module is the full engine
// that script defers to: presets, custom colors, contrast maths, cross-tab
// sync and account mirroring.
//
// Stored under `bkr2.theme` — through `store`, so it is per account (the
// pre-paint script replicates the same `u<uid>:` prefix):
//   base  — 'light' | 'dark' | 'auto', drives the UI chrome via html[data-theme]
//   bg/tx — optional reading colors, written as inline --read-bg / --read-tx.
//           Everything else on the reading surface is color-mixed from these
//           two in CSS, so any pair stays coherent.
//   recolor / invert — tri-state: null means "follow the theme".
//   track / tableRules / tableRulesForce — structural reading preferences,
//           independent of the preset (switching theme never resets them).

import { API } from './api';
import { Skin } from './prefs';
import { store } from './storage';

const KEY = 'bkr2.theme';

export interface ThemeState {
    preset: string;
    base: 'light' | 'dark' | 'auto';
    bg: string | null;
    tx: string | null;
    recolor: boolean | null;
    invert: boolean | null;
    /** Scrollbar groove shown (html.no-scrollbar-track when off). */
    track: boolean;
    /** Rule the cells of data tables that came without borders (body.table-rules). */
    tableRules: boolean;
    /** Borders on every table, overriding the book's own styling (body.table-rules-force). */
    tableRulesForce: boolean;
    /** A skin keeps its own page and ink over every preset and custom colour. Off: the chosen colours repaint it. */
    skinOwnsPage: boolean;
}

const DEFAULT: ThemeState = {
    preset: 'day',
    base: 'light',
    bg: null,
    tx: null,
    recolor: null,
    invert: null,
    track: true,
    tableRules: true,
    tableRulesForce: false,
    skinOwnsPage: false,
};

/** `vanity` presets are for fun rather than long reading; Settings shows them in their own row. */
export const PRESETS: Record<string, { label: string; base: 'light' | 'dark'; bg: string; tx: string; vanity?: boolean }> = {
    day: { label: 'Day', base: 'light', bg: '#FAFAF7', tx: '#17191C' },
    sepia: { label: 'Sepia', base: 'light', bg: '#F4ECD8', tx: '#4A3B27' },
    grey: { label: 'Grey', base: 'light', bg: '#CFCFCB', tx: '#20242A' },
    night: { label: 'Night', base: 'dark', bg: '#15191E', tx: '#C7CED7' },
    black: { label: 'Black', base: 'dark', bg: '#000000', tx: '#B4BBC4' },
    // Vanity: old phosphor terminals and friends.
    terminal: { label: 'Terminal', base: 'dark', bg: '#050A05', tx: '#33FF66', vanity: true },
    amber: { label: 'Amber', base: 'dark', bg: '#1C1C1C', tx: '#FFA62B', vanity: true },
    dos: { label: 'DOS', base: 'dark', bg: '#0000AA', tx: '#E0E0E0', vanity: true },
    ice: { label: 'Ice', base: 'dark', bg: '#0B1220', tx: '#7FE7FF', vanity: true },
    synth: { label: 'Synth', base: 'dark', bg: '#1A1030', tx: '#FF7AD9', vanity: true },
};

let state: ThemeState = read();
const listeners = new Set<(t: ResolvedTheme) => void>();

// ---- storage ---------------------------------------------------------------

function normalise(v: Partial<ThemeState> | null | undefined): ThemeState {
    if (!v) return { ...DEFAULT };
    return {
        preset: v.preset || 'day',
        base: v.base === 'dark' || v.base === 'auto' ? v.base : 'light',
        bg: isHex(v.bg) ? v.bg : null,
        tx: isHex(v.tx) ? v.tx : null,
        recolor: typeof v.recolor === 'boolean' ? v.recolor : null,
        invert: typeof v.invert === 'boolean' ? v.invert : null,
        // Unlike recolor/invert these have no "follow the theme" state: they
        // show unless the user turns them off.
        track: v.track !== false,
        tableRules: v.tableRules !== false,
        // The opposite default: forcing borders onto every table also boxes
        // the layout tables EPUBs use as wrappers, so it is only ever on
        // because someone asked for it.
        tableRulesForce: v.tableRulesForce === true,
        // Replaces presetsOverSkin: turning that off was the nearest thing to
        // letting the skin keep its page, so it carries over as on.
        skinOwnsPage: v.skinOwnsPage === true || (v.skinOwnsPage === undefined && (v as { presetsOverSkin?: boolean }).presetsOverSkin === false),
    };
}

function read(): ThemeState {
    try {
        const raw = store.get(KEY);
        if (!raw) return { ...DEFAULT };
        return normalise(JSON.parse(raw));
    } catch {
        return { ...DEFAULT };
    }
}

function write() {
    store.setJSON(KEY, state);
}

// ---- color helpers ---------------------------------------------------------

export function isHex(v: unknown): v is string {
    return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}

function rgb(hex: string) {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** WCAG relative luminance. */
function luminance(hex: string) {
    const c = rgb(hex).map((v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function contrast(a: string, b: string) {
    const l1 = luminance(a);
    const l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function isDarkColor(hex: string) {
    return luminance(hex) < 0.2;
}

// ---- resolution ------------------------------------------------------------

function prefersDark() {
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function effectiveBase(): 'light' | 'dark' {
    // Zine is day-only paper; its night-mode button is hidden (skins.css).
    if (Skin.get() === 'zine' || Skin.get() === 'spec-sheet') return 'light';
    // Rice is night-only terminal panes, the mirror case.
    if (Skin.get() === 'rice') return 'dark';
    return state.base === 'auto' ? (prefersDark() ? 'dark' : 'light') : state.base;
}

/** Skins paint a page of their own, whatever the preset says: null = no skin, follow the theme. */
function skinIsDark(): boolean | null {
    const s = Skin.get();
    return s === 'none' ? null : s === 'console' || s === 'rice';
}

/**
 * Whether the chosen reading colours beat a skin's own page. By default every
 * preset and custom colour does; with skinOwnsPage on, a skin keeps its own
 * page and ink whatever is chosen — vanity and custom colours included.
 * Skins pin --read-bg/--read-tx with !important, so these are written inline
 * with !important too (the pre-paint script in index.html mirrors this rule).
 */
function ownColors() {
    if (!state.bg) return false;
    return !(state.skinOwnsPage && Skin.get() !== 'none');
}

/** True when the page the book sits on is dark. */
function readingSurfaceIsDark() {
    if (ownColors() && state.bg) return isDarkColor(state.bg);
    const skinDark = skinIsDark();
    if (skinDark !== null) return skinDark;
    return state.bg ? isDarkColor(state.bg) : effectiveBase() === 'dark';
}

/** Publisher colors are neutralised when the page under them is dark. */
function recolorOn() {
    return typeof state.recolor === 'boolean' ? state.recolor : readingSurfaceIsDark();
}

/**
 * Fixed-layout PDFs are page rasters — nothing can recolor their text, so
 * inverting the image is the only way to stop a white sheet glaring.
 */
function invertOn() {
    return typeof state.invert === 'boolean' ? state.invert : readingSurfaceIsDark();
}

// ---- apply -----------------------------------------------------------------

export interface ResolvedTheme {
    preset: string;
    base: ThemeState['base'];
    effectiveBase: 'light' | 'dark';
    bg: string | null;
    tx: string | null;
    readBg: string;
    readTx: string;
    recolor: boolean;
    invert: boolean;
    track: boolean;
    tableRules: boolean;
    tableRulesForce: boolean;
    skinOwnsPage: boolean;
}

export function current(): ResolvedTheme {
    const eff = effectiveBase();
    return {
        preset: state.preset,
        base: state.base,
        effectiveBase: eff,
        bg: state.bg,
        tx: state.tx,
        readBg: state.bg || (eff === 'dark' ? '#15191E' : '#FAFAF7'),
        readTx: state.tx || (eff === 'dark' ? '#C7CED7' : '#17191C'),
        recolor: recolorOn(),
        invert: invertOn(),
        track: state.track !== false,
        tableRules: state.tableRules !== false,
        tableRulesForce: state.tableRulesForce === true,
        skinOwnsPage: state.skinOwnsPage === true,
    };
}

function apply() {
    const root = document.documentElement;
    root.setAttribute('data-theme', effectiveBase());

    const own = ownColors();
    const prio = own ? 'important' : '';
    if (state.bg) root.style.setProperty('--read-bg', state.bg, prio);
    else root.style.removeProperty('--read-bg');
    if (state.tx) root.style.setProperty('--read-tx', state.tx, prio);
    else root.style.removeProperty('--read-tx');
    root.classList.toggle('read-own', own);

    // The scrollbar flag goes on <html>, not <body>: the document's own
    // scrollbar is painted from the root element, so a class on <body> leaves
    // the page-level bar with its groove still showing.
    root.classList.toggle('no-scrollbar-track', !state.track);

    const body = document.body;
    if (body) {
        body.classList.toggle('recolor-content', recolorOn());
        body.classList.toggle('invert-pages', invertOn());
        body.classList.toggle('table-rules', state.tableRules !== false);
        body.classList.toggle('table-rules-force', state.tableRules !== false && state.tableRulesForce === true);
    }

    paintBrowserChrome();
    const resolved = current();
    listeners.forEach((fn) => fn(resolved));
    // Also a DOM event, for code outside React's tree (and the original's listeners).
    window.dispatchEvent(new CustomEvent<ResolvedTheme>('themechange', { detail: resolved }));
}

/** Mobile browsers paint the URL bar from <meta theme-color>. */
function paintBrowserChrome() {
    const skin = Skin.get();
    const color = skin === 'console' ? '#0E0805' : skin === 'zine' ? '#ECEAE4' : skin === 'rice' ? '#1D2021' : skin === 'spec-sheet' ? '#E3E3E1' : effectiveBase() === 'dark' ? '#0C1014' : '#E9EFF6';
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute('name', 'theme-color');
        (document.head || document.documentElement).appendChild(meta);
    }
    meta.setAttribute('content', color);
}

// ---- mutations -------------------------------------------------------------

function commit() {
    write();
    apply();
    syncUp();
}

/** Fields are edited in place: track / tableRules deliberately survive a preset change. */
export function setPreset(name: string) {
    const p = PRESETS[name];
    if (!p) return;
    state.preset = name;
    state.base = p.base;
    state.bg = p.bg;
    state.tx = p.tx;
    state.recolor = null; // back to "follow the theme"
    state.invert = null;
    commit();
}

/**
 * A custom color moves the preset to 'custom' but keeps the current base, so
 * picking a dark background doesn't also flip the chrome unless asked.
 */
export function setColors(bg?: string | null, tx?: string | null) {
    if (bg !== undefined) state.bg = isHex(bg) ? bg.toUpperCase() : null;
    if (tx !== undefined) state.tx = isHex(tx) ? tx.toUpperCase() : null;
    state.preset = matchPreset() || 'custom';
    state.recolor = null;
    state.invert = null;
    commit();
}

export function setBase(base: ThemeState['base']) {
    state.base = base === 'dark' || base === 'auto' ? base : 'light';
    state.preset = matchPreset() || (state.bg ? 'custom' : state.base);
    commit();
}

export function setRecolor(on: boolean) {
    state.recolor = !!on;
    commit();
}

export function setInvert(on: boolean) {
    state.invert = !!on;
    commit();
}

/** Scrollbar groove on/off. Independent of the preset. */
export function setTrack(on: boolean) {
    state.track = !!on;
    commit();
}

/** Ruled table cells. Also preset-independent — a structural preference, not a colour one. */
export function setTableRules(on: boolean) {
    state.tableRules = !!on;
    commit();
}

/**
 * Borders on *every* table, overriding the book's own borderless styling.
 * The plain rule skips single-column layout tables and loses to inline
 * styles; this one does neither. It is the stronger form, so it implies
 * tableRules.
 */
export function setTableRulesForce(on: boolean) {
    state.tableRulesForce = !!on;
    if (state.tableRulesForce) state.tableRules = true;
    commit();
}

/** A skin keeps its own page and ink (on), or the chosen reading colours repaint it (off). */
export function setSkinOwnsPage(on: boolean) {
    state.skinOwnsPage = !!on;
    commit();
}

export function toggle() {
    setPreset(effectiveBase() === 'dark' ? 'day' : 'night');
}

export function reset() {
    state = { ...DEFAULT };
    commit();
}

/** Keeps preset chips lit when someone hand-types a preset's exact colors. */
function matchPreset(): string | null {
    for (const k of Object.keys(PRESETS)) {
        const p = PRESETS[k];
        if (p.base === state.base && p.bg === state.bg && p.tx === state.tx) return k;
    }
    return null;
}

// ---- account sync ----------------------------------------------------------

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncBlocked = false; // read-only account (the demo) — stop retrying
function syncUp() {
    if (syncBlocked) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
        API.savePreferences({ theme: state }).catch(() => {
            // Offline is fine and transient; a read-only account is not, and
            // retrying it just fills the console with 403s.
            syncBlocked = true;
        });
    }, 600);
}

/**
 * Pull the account copy once per session. localStorage wins for this device if
 * it already has a choice — otherwise a fresh browser inherits the theme the
 * user set elsewhere.
 */
async function syncDown() {
    if (store.get(KEY)) return;
    try {
        const prefs = await API.getPreferences();
        const t = (prefs as { theme?: Partial<ThemeState> }).theme;
        if (!t) return;
        state = normalise({ ...DEFAULT, ...t });
        write();
        apply();
    } catch {
        /* not signed in */
    }
}

// ---- wiring ----------------------------------------------------------------

export function onThemeChange(fn: (t: ResolvedTheme) => void) {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
}

let started = false;
export function initTheme() {
    if (started) return;
    started = true;
    apply();
    void syncDown();
    // A skin changes what the page under the book is, so recolor/invert follow it.
    Skin.subscribe(() => apply());

    // Another tab changed the theme — follow it. User 1 may still be reading
    // the pre-accounts bare key, so both spellings count.
    window.addEventListener('storage', (e) => {
        if (e.key !== store.rawKey(KEY) && e.key !== KEY) return;
        state = read();
        apply();
    });

    // Only meaningful while base is 'auto'.
    if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onChange = () => {
            if (state.base === 'auto') apply();
        };
        if (mq.addEventListener) mq.addEventListener('change', onChange);
        else if ((mq as MediaQueryList).addListener) (mq as MediaQueryList).addListener(onChange);
    }
}
