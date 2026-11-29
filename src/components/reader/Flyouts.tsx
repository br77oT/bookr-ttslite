import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API } from '../../lib/api';
import { Icon } from '../../lib/icons';
import { AvatarStyle } from '../../lib/config';
import { store } from '../../lib/storage';
import { libraryFlyoutList } from '../../lib/flyoutLists';
import { LibraryGlass, LibraryShort, SKINS, Skin, SkinOwnsFont, UI_FONTS, UiFont, usePref } from '../../lib/prefs';
import { setSkinRef, useSkinRef } from '../../lib/skinRef';
import type { BottomShelfChange } from '../../lib/linkClicks';
import BookTile, { FlyoutAllLink } from './flyouts/BookTile';
import PrefButton, { GLASS_TITLE, SHORT_TITLE } from './flyouts/PrefButton';
import type { BookSummary, ImageSearchResult, MultivoiceCharacter } from '../../lib/types';
import { fmtHuman, type ListenChart } from '../../hooks/useListenTracker';
import CodeToolsSettings from './CodeToolsSettings';
import MarginSettings from './MarginSettings';
import DisplaySettings, { TextSpacingSettings } from './DisplaySettings';
import FontsFlyout from './FontsFlyout';
import {
    PRESETS,
    contrast,
    current as currentTheme,
    isHex,
    onThemeChange,
    reset as resetTheme,
    setBase,
    setColors,
    setInvert,
    setPreset,
    setSkinOwnsPage,
    setRecolor,
    setTableRules,
    setTableRulesForce,
    setTrack,
    type ResolvedTheme,
} from '../../lib/theme';
import { applySettingsFile, exportSettings, parseSettingsFile } from '../../lib/settingsTransfer';
import { SettingsSearchButton } from './SettingsSearchModal';
import { appToast } from '../../lib/toast';

/**
 * Flyouts anchor beside the rail, from the header's bottom edge to the top of
 * the bottom band — measured rather than hard-coded so they follow the reader
 * chrome at any zoom or mobile layout (port of anchorFlyout). `--shelf-avail`
 * is the full height available, for the 60% ("Short") option to take a share
 * of in CSS — toggling it while open then needs no re-anchor.
 */
export function useFlyoutAnchor(deps: unknown[] = []) {
    const [style, setStyle] = useState<React.CSSProperties>({});
    useEffect(() => {
        const measure = () => {
            const rail = document.querySelector('.side-rail')?.getBoundingClientRect();
            const header = document.querySelector('.reader-header')?.getBoundingClientRect();
            const bars = (document.querySelector('.reader-bottom') || document.querySelector('.progress-bars'))?.getBoundingClientRect();
            const top = header ? header.bottom : undefined;
            const bottom = bars ? window.innerHeight - bars.top : undefined;
            setStyle({
                left: rail ? rail.right : undefined,
                top,
                bottom,
                ...(top !== undefined && bottom !== undefined ? ({ '--shelf-avail': `${window.innerHeight - top - bottom}px` } as React.CSSProperties) : {}),
            });
        };
        measure();
        window.addEventListener('resize', measure);
        // The bottom band changes height on its own — progress bars or the
        // info line hidden, the options rows opened — and the header with it:
        // follow both, so a bottom-anchored flyout (the bottom shelf) sits on
        // the band's actual top edge rather than where it was.
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        for (const sel of ['.reader-bottom', '.reader-header']) {
            const el = document.querySelector(sel);
            if (el && ro) ro.observe(el);
        }
        return () => {
            window.removeEventListener('resize', measure);
            ro?.disconnect();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
    return style;
}

/**
 * The full-width flyouts (shelf, files, chapters, bottom shelf) stretch to
 * the learning-tools rail on the right, or the window edge when that rail is
 * hidden (mobile): a `right` to spread over the anchor style.
 */
export function useLearnRailClear(deps: unknown[] = []) {
    const [style, setStyle] = useState<React.CSSProperties>({ right: 0 });
    useEffect(() => {
        const measure = () => {
            const learnRail = document.querySelector<HTMLElement>('.learn-rail');
            const lr = learnRail && learnRail.offsetParent ? learnRail.getBoundingClientRect() : null;
            setStyle({ right: lr && lr.width > 0 ? Math.max(0, window.innerWidth - lr.left) : 0 });
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
    return style;
}

export function LibraryFlyout({
    books,
    loading,
    currentBookId,
    style,
    onBoard,
}: {
    books: BookSummary[] | null;
    loading: boolean;
    currentBookId: string;
    style: React.CSSProperties;
    onBoard: (b: BookSummary, on: boolean) => void;
}) {
    const [filter, setFilter] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const navigate = useNavigate();
    useEffect(() => inputRef.current?.focus(), []);

    const shown = useMemo(() => libraryFlyoutList(books || [], filter), [books, filter]);

    return (
        <div id="libraryFlyout" className="library-flyout" aria-label="Library" style={style}>
            <div className="library-flyout-head">
                <input
                    ref={inputRef}
                    type="text"
                    id="libraryFlyoutFilter"
                    className="search-input"
                    placeholder="Filter books…"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    onKeyDown={(e) => {
                        // Esc clears a query first; a second Esc closes the flyout.
                        if (e.key === 'Escape' && filter) {
                            e.stopPropagation();
                            setFilter('');
                        } else if (e.key === 'Enter' && shown[0]) {
                            // Enter opens the first match
                            e.preventDefault();
                            navigate(`/reader/${encodeURIComponent(shown[0].slug || shown[0].id)}`);
                        }
                    }}
                />
                <span className="shelf-view-opts" role="group" aria-label="Library view">
                    <PrefButton id="libraryShortBtn" pref={LibraryShort} title={SHORT_TITLE}>
                        60%
                    </PrefButton>
                    <PrefButton id="libraryGlassBtn" pref={LibraryGlass} title={GLASS_TITLE}>
                        Glass
                    </PrefButton>
                </span>
                <FlyoutAllLink to="/library" title="Open the full library page" />
            </div>
            <div id="libraryFlyoutList" className="library-flyout-list">
                {loading && <div className="library-flyout-empty">Loading…</div>}
                {!loading && shown.length === 0 && <div className="library-flyout-empty">No matching books</div>}
                {shown.map((b) => (
                    <BookTile key={b.id} b={b} currentBookId={currentBookId} mode="toggle" onBoard={onBoard} />
                ))}
            </div>
        </div>
    );
}

/** The shelf (pinned books, recent reads, notes…) now lives in flyouts/ShelfFlyout; the old name stays importable. */
export { default as BoardFlyout } from './flyouts/ShelfFlyout';

const HOUR_LABEL = (h: number) => {
    const ap = h < 12 ? 'am' : 'pm';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}${ap}`;
};

/** Listening by hour of day: absolute hour buckets folded into 24 slots. */
export function StatsFlyout({ loadChart, style }: { loadChart: () => Promise<ListenChart>; style: React.CSSProperties }) {
    const [chart, setChart] = useState<ListenChart | null>(null);
    useEffect(() => {
        void loadChart().then(setChart);
    }, [loadChart]);

    const peak = chart ? Math.max(1, ...chart.buckets) : 1;

    return (
        <div className="library-flyout stats-flyout" aria-label="Listening stats" style={{ ...style, bottom: 'auto' }}>
            <div className="library-flyout-head">
                <span className="board-flyout-title">Listening by hour of day</span>
            </div>
            <div className="stats-flyout-body">
                {chart && chart.total === 0 ? (
                    <div className="listen-chart-plot" style={{ display: 'block' }}>
                        <div className="listen-chart-empty">
                            No listening recorded yet.
                            <br />
                            Press play and it&rsquo;ll show up here.
                        </div>
                    </div>
                ) : (
                    <div className="listen-chart-plot" style={{ display: 'grid' }}>
                        {(chart?.buckets ?? new Array(24).fill(0)).map((secs, h) => (
                            <div
                                key={h}
                                className={`listen-bar${secs > 0 ? '' : ' empty'}`}
                                // Cap the tallest bar at 88% so its hover tooltip
                                // has headroom inside the flyout.
                                style={{ height: `${secs > 0 ? Math.max(6, Math.round((secs / peak) * 88)) : 2}%` }}
                                data-label={`${HOUR_LABEL(h)} · ${secs > 0 ? fmtHuman(secs) : '—'}`}
                                data-tick={h % 6 === 0 ? HOUR_LABEL(h) : undefined}
                            />
                        ))}
                    </div>
                )}
                <div className="listen-chart-summary">
                    {chart && (
                        <>
                            Total <strong>{fmtHuman(chart.total)}</strong>
                            {chart.opens ? (
                                <>
                                    {' '}
                                    · opened <strong>{chart.opens}</strong> time{chart.opens === 1 ? '' : 's'}
                                </>
                            ) : null}
                            <br />
                            Last 24h <strong>{fmtHuman(chart.day)}</strong> across all books
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

/**
 * Settings: the full appearance picker (presets, custom reading colors with a
 * live WCAG readout) plus the account's default PDF import converter.
 */
/**
 * Typed hex: only applied once it is a complete valid color, so the field
 * stays editable mid-typing instead of fighting the user. A leading '#' is
 * optional; invalid input is marked; blur re-renders from the theme.
 */
function HexField({ id, label, value, onApply }: { id: string; label: string; value: string; onApply: (hex: string) => void }) {
    const [text, setText] = useState(value);
    const [focused, setFocused] = useState(false);
    useEffect(() => {
        if (!focused) setText(value);
    }, [value, focused]);
    const normalised = text.trim() && text.trim()[0] !== '#' ? '#' + text.trim() : text.trim();
    const invalid = !!text && !isHex(normalised);
    return (
        <input
            type="text"
            id={id}
            className={`theme-hex${invalid ? ' invalid' : ''}`}
            spellCheck={false}
            maxLength={7}
            aria-label={label}
            value={text}
            onFocus={() => setFocused(true)}
            onBlur={() => {
                setFocused(false);
                setText(value);
            }}
            onChange={(e) => {
                const raw = e.target.value;
                setText(raw);
                let v = raw.trim();
                if (v && v[0] !== '#') v = '#' + v;
                if (isHex(v)) onApply(v);
            }}
        />
    );
}

export function SettingsFlyout({ style }: { style: React.CSSProperties }) {
    const [theme, setTheme] = useState<ResolvedTheme>(() => currentTheme());
    const [converter, setConverter] = useState('pdftohtml');
    const [savedNote, setSavedNote] = useState('');
    const [transferNote, setTransferNote] = useState('');
    const importFile = useRef<HTMLInputElement>(null);
    const showTransferNote = (msg: string) => {
        setTransferNote(msg);
        setTimeout(() => setTransferNote(''), 2500);
    };

    // Settings → Font → "All fonts" opens every font beside this flyout
    const [fontsOpen, setFontsOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const toggle = () => setFontsOpen((v) => !v);
        document.addEventListener('reader-open-fonts', toggle);
        return () => document.removeEventListener('reader-open-fonts', toggle);
    }, []);

    useEffect(() => onThemeChange(setTheme), []);
    useEffect(() => {
        void API.getPreferences().then((prefs) => {
            const pref = (prefs as { importConverter?: string }).importConverter;
            if (pref) setConverter(pref);
        });
    }, []);

    const ratio = contrast(theme.readBg, theme.readTx);
    // WCAG thresholds, phrased for someone choosing reading colors rather
    // than auditing a page.
    const [contrastLevel, verdict] =
        ratio >= 7
            ? ['', 'Easy to read']
            : ratio >= 4.5
              ? ['', 'Comfortable']
              : ratio >= 3
                ? ['warn', 'Low contrast — tiring over long reads']
                : ['bad', 'Too low — text will be hard to make out'];

    return (
        <>
        <div className="library-flyout settings-flyout" id="settingsFlyout" aria-label="Settings" style={style} ref={box}>
            <div className="library-flyout-head">
                <span className="board-flyout-title">Settings</span>
                {/* Everything, from one place — this panel holds appearance only. */}
                <SettingsSearchButton />
            </div>
            <div className="settings-flyout-body">
                <fieldset className="settings-group">
                    <legend>Appearance</legend>
                    <p className="settings-hint">
                        Night mode dims the whole app. The colors below repaint the page you read on — the surrounding controls follow the theme.
                    </p>

                    <SkinPicker theme={theme} />

                    {([false, true] as const).map((vanity) => (
                        <div
                            key={String(vanity)}
                            className={`theme-presets${vanity ? ' theme-presets-vanity' : ''}`}
                            id={vanity ? 'themePresetsVanity' : 'themePresets'}
                            role="group"
                            aria-label={vanity ? 'Vanity theme presets' : 'Theme presets'}
                        >
                            {Object.entries(PRESETS)
                                .filter(([, p]) => !!p.vanity === vanity)
                                .map(([key, p]) => (
                                    <button
                                        key={key}
                                        type="button"
                                        className={`theme-preset${theme.preset === key ? ' active' : ''}`}
                                        data-preset={key}
                                        // Preset chips paint themselves in the colors they apply, so the row doubles as a legend.
                                        style={{ '--preset-bg': p.bg, '--preset-tx': p.tx } as React.CSSProperties}
                                        onClick={() => setPreset(key)}
                                    >
                                        <span className="theme-preset-aa">Aa</span>
                                        {p.label}
                                    </button>
                                ))}
                        </div>
                    ))}

                    <div className="theme-colors">
                        <label className="theme-color-field">
                            Background
                            <span className="theme-color-row">
                                <input
                                    type="color"
                                    id="themeBgPicker"
                                    aria-label="Reading background color"
                                    value={theme.readBg}
                                    onChange={(e) => setColors(e.target.value, undefined)}
                                />
                                <HexField id="themeBgHex" label="Reading background hex" value={theme.readBg} onApply={(v) => setColors(v, undefined)} />
                            </span>
                        </label>
                        <label className="theme-color-field">
                            Text
                            <span className="theme-color-row">
                                <input
                                    type="color"
                                    id="themeTxPicker"
                                    aria-label="Reading text color"
                                    value={theme.readTx}
                                    onChange={(e) => setColors(undefined, e.target.value)}
                                />
                                <HexField id="themeTxHex" label="Reading text hex" value={theme.readTx} onApply={(v) => setColors(undefined, v)} />
                            </span>
                        </label>
                    </div>

                    <div className="theme-sample" id="themeSample" style={{ '--sample-bg': theme.readBg, '--sample-tx': theme.readTx } as React.CSSProperties}>
                        Aa — the quick brown fox <span className="theme-sample-current">jumps over the lazy dog.</span>
                    </div>

                    <div className={`theme-contrast${contrastLevel ? ` ${contrastLevel}` : ''}`} id="themeContrast">
                        <span className="theme-contrast-dot" />
                        <span id="themeContrastText">
                            {verdict} · {ratio.toFixed(1)}:1
                        </span>
                        <button type="button" className="theme-reset" id="themeReset" onClick={() => resetTheme()}>
                            Reset
                        </button>
                    </div>

                    <TextSpacingSettings />

                    <label className="settings-radio" style={{ marginTop: 8 }}>
                        <input type="checkbox" id="themeRecolor" checked={theme.recolor} onChange={(e) => setRecolor(e.target.checked)} />
                        <span>
                            <strong>Recolor book text</strong> — override colors baked into the book so they stay readable on a dark page
                        </span>
                    </label>
                    <label className="settings-radio">
                        <input type="checkbox" id="themeInvert" checked={theme.invert} onChange={(e) => setInvert(e.target.checked)} />
                        <span>
                            <strong>Invert PDF pages</strong> — scanned and fixed-layout pages are images, so inverting is the only way to darken them
                        </span>
                    </label>
                    <CodeToolsSettings />
                    <label className="settings-radio">
                        <input type="checkbox" id="themeTableRules" checked={theme.tableRules} onChange={(e) => setTableRules(e.target.checked)} />
                        <span>
                            <strong>Table borders</strong> — rule the cells of data tables that came without borders
                        </span>
                    </label>
                    {/* Forcing borders is a stronger form of ruling them, so it is only reachable once the base option is on. */}
                    <label className={`settings-radio settings-radio-sub${theme.tableRules ? '' : ' disabled'}`}>
                        <input
                            type="checkbox"
                            id="themeTableForce"
                            checked={theme.tableRulesForce}
                            disabled={!theme.tableRules}
                            onChange={(e) => setTableRulesForce(e.target.checked)}
                        />
                        <span>
                            <strong>Force borders on every table</strong> — including single-column layout tables and ones the book styles as borderless
                        </span>
                    </label>
                    <label className="settings-radio">
                        <input type="checkbox" id="themeTrack" checked={theme.track} onChange={(e) => setTrack(e.target.checked)} />
                        <span>
                            <strong>Scrollbar track</strong> — show the groove behind scrollbars; off leaves just the thumb
                        </span>
                    </label>
                    <label className="settings-radio">
                        <input
                            type="checkbox"
                            id="themeAuto"
                            checked={theme.base === 'auto'}
                            onChange={(e) => setBase(e.target.checked ? 'auto' : theme.effectiveBase)}
                        />
                        <span>
                            <strong>Follow system</strong> — switch with your device's light/dark setting
                        </span>
                    </label>
                    <DisplaySettings />
                </fieldset>

                <MarginSettings />

                <fieldset className="settings-group" style={{ marginTop: 12 }}>
                    <legend>PDF import converter</legend>
                    <p className="settings-hint">
                        How dropped PDFs are converted. Reflow gives selectable, flowing text; Fixed keeps the exact page layout.
                    </p>
                    {[
                        { value: 'pdftohtml', label: 'Reflow', sub: '(pdftohtml) — selectable text' },
                        { value: 'pdf2htmlex', label: 'Fixed layout', sub: '(pdf2htmlEX) — exact page image' },
                    ].map((opt) => (
                        <label className="settings-radio" key={opt.value}>
                            <input
                                type="radio"
                                name="importConverter"
                                value={opt.value}
                                checked={converter === opt.value}
                                onChange={() => {
                                    setConverter(opt.value);
                                    void API.savePreferences({ importConverter: opt.value }).then(() => {
                                        setSavedNote('Saved');
                                        setTimeout(() => setSavedNote(''), 2000);
                                    });
                                }}
                            />
                            <span>
                                <strong>{opt.label}</strong> {opt.sub}
                            </span>
                        </label>
                    ))}
                    <span className="settings-saved-note" id="settingsSavedNote">{savedNote}</span>
                </fieldset>

                <fieldset className="settings-group" style={{ marginTop: 12 }}>
                    <legend>Backup &amp; overview</legend>
                    <p className="settings-hint">
                        Export saves every reader setting to a JSON file; Import applies a saved file — each setting is set exactly as if you had
                        clicked it.
                    </p>
                    <div className="settings-transfer-row">
                        <button
                            type="button"
                            id="settingsExportBtn"
                            className="theme-reset"
                            onClick={() => showTransferNote(`Exported ${exportSettings()} settings`)}
                        >
                            Export settings
                        </button>
                        <button type="button" id="settingsImportBtn" className="theme-reset" onClick={() => importFile.current?.click()}>
                            Import settings…
                        </button>
                        <input
                            type="file"
                            id="settingsImportFile"
                            ref={importFile}
                            accept="application/json,.json"
                            hidden
                            onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                let data: unknown;
                                try {
                                    data = JSON.parse(await file.text());
                                } catch {
                                    showTransferNote('Not a valid JSON file');
                                    return;
                                }
                                const parsed = parseSettingsFile(data);
                                if (!parsed) {
                                    showTransferNote('Not a TTSLite settings file');
                                    return;
                                }
                                const { applied, skipped } = applySettingsFile(parsed);
                                showTransferNote(`Applied ${applied} setting${applied === 1 ? '' : 's'}${skipped ? `, ${skipped} failed` : ''} — reloading…`);
                                // Every module reads its settings on load, so a reload is
                                // what makes the imported values take effect everywhere.
                                setTimeout(() => location.reload(), 900);
                            }}
                        />
                    </div>
                    <span className={`settings-saved-note${transferNote ? ' show' : ''}`} id="settingsTransferNote">
                        {transferNote}
                    </span>
                    <p className="settings-hint" style={{ marginTop: 8 }}>
                        <a href="/settings" target="_blank" rel="noopener">
                            All settings on one page →
                        </a>
                    </p>
                </fieldset>
            </div>
        </div>
        {fontsOpen && <FontsFlyout anchor={box} onClose={() => setFontsOpen(false)} />}
        </>
    );
}

/**
 * All dialogue speakers in the book (aggregated across chapters), with
 * per-character avatars. The avatar circle is the upload target: click it to
 * pick a file, or drop an image on it. The magnifier searches the web for a
 * portrait; a chosen result is saved through the Library backend's from-url
 * route. Port of reader-characters.js.
 */
export function CharactersFlyout({
    bookId,
    bookTitle = '',
    style,
    onAvatarsChanged,
}: {
    bookId: string;
    /** Seeds the web image search query alongside the character name. */
    bookTitle?: string;
    style: React.CSSProperties;
    onAvatarsChanged: () => void;
}) {
    const [characters, setCharacters] = useState<MultivoiceCharacter[] | null>(null);
    const [loadError, setLoadError] = useState(false);
    const [filter, setFilter] = useState('');
    const [avatarStyle, setAvatarStyle] = useState(AvatarStyle.get());
    const [busy, setBusy] = useState<string | null>(null);
    const [searchFor, setSearchFor] = useState<string | null>(null);
    const [dragOver, setDragOver] = useState<string | null>(null);
    const fileFor = useRef<string | null>(null);
    const fileInput = useRef<HTMLInputElement>(null);

    const load = async (refresh = false) => {
        setCharacters(null);
        setLoadError(false);
        try {
            // c.avatar comes merged into GET /characters, with voiceId, gender and ageBand.
            setCharacters(await API.getCharacters(bookId, refresh));
        } catch (err) {
            console.warn('Could not load characters:', err);
            setLoadError(true);
        }
    };

    useEffect(() => {
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bookId]);

    const needle = filter.trim().toLowerCase();
    const shown = (characters || []).filter((c) => !needle || c.name.toLowerCase().includes(needle));

    /** Fold a changed avatar into the list without a reload, then tell the quotes panel / HUD. */
    const setAvatar = (name: string, avatar: string | null) => {
        setCharacters((list) => (list ? list.map((c) => (c.name === name ? { ...c, avatar } : c)) : list));
        onAvatarsChanged();
    };

    async function uploadAvatar(name: string, file: File) {
        setBusy(name);
        try {
            const data = await API.uploadAvatar(bookId, name, file);
            setAvatar(name, data.avatar);
        } catch (err) {
            appToast(`Could not save avatar: ${(err as Error).message}`);
        } finally {
            setBusy(null);
        }
    }

    async function removeAvatar(name: string) {
        setBusy(name);
        try {
            await API.deleteAvatar(bookId, name);
            setAvatar(name, null);
        } catch (err) {
            console.warn('Could not remove avatar:', err);
        } finally {
            setBusy(null);
        }
    }

    const emptyText = loadError
        ? 'Could not load characters'
        : !characters
          ? 'Finding characters… this can take a moment for long books.'
          : shown.length === 0
            ? needle
                ? 'No matching characters'
                : 'No dialogue speakers detected in this book'
            : null;

    return (
        <div
            className="characters-flyout"
            aria-label="Characters"
            style={style}
            // If a drop misses an avatar, swallow it so the browser doesn't
            // navigate away from the reader to display the dropped image.
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => e.preventDefault()}
        >
            <div className="library-flyout-head">
                <input type="text" className="search-input" placeholder="Filter characters…" value={filter} onChange={(e) => setFilter(e.target.value)} />
                <button className="library-flyout-all" type="button" title="Re-scan the book for characters" onClick={() => void load(true)}>
                    ↻
                </button>
            </div>
            <label className="characters-style-row" title="Drawing style for characters with no uploaded image">
                Generated style
                <select
                    className="speed-select"
                    value={avatarStyle}
                    onChange={(e) => {
                        AvatarStyle.set(e.target.value);
                        setAvatarStyle(e.target.value);
                        onAvatarsChanged();
                    }}
                >
                    {AvatarStyle.OPTIONS.map((o) => (
                        <option key={o.id} value={o.id}>
                            {o.label}
                        </option>
                    ))}
                </select>
            </label>

            <div className="characters-flyout-list">
                {emptyText && <div className="characters-flyout-empty">{emptyText}</div>}
                {shown.map((c) => (
                    <div key={c.name} className="character-row">
                        <button
                            className={`character-avatar${dragOver === c.name ? ' drag-over' : ''}`}
                            type="button"
                            title={c.avatar ? 'Click or drop an image here to replace the avatar' : 'Click or drop an image here to add an avatar'}
                            disabled={busy === c.name}
                            onClick={() => {
                                fileFor.current = c.name;
                                fileInput.current?.click();
                            }}
                            onDragOver={(e) => {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'copy';
                                setDragOver(c.name);
                            }}
                            onDragLeave={() => setDragOver(null)}
                            onDrop={(e) => {
                                e.preventDefault();
                                setDragOver(null);
                                const file = e.dataTransfer.files?.[0];
                                if (!file) return;
                                if (!file.type.startsWith('image/')) {
                                    appToast('Please drop an image file (png, jpg, webp or gif).');
                                    return;
                                }
                                void uploadAvatar(c.name, file);
                            }}
                        >
                            {/* The generated-avatar URL is keyed by style, so a
                                style change re-points every img without a reload. */}
                            <img src={c.avatar || `${AvatarStyle.url(bookId, c.name)}&s=${avatarStyle}`} alt={c.name} />
                        </button>
                        <div className="character-info">
                            <div className="character-name">{c.name}</div>
                            <div className="character-meta">
                                {`${c.quoteCount ?? 0} quote${c.quoteCount === 1 ? '' : 's'} · ${c.chapterCount ?? 0} section${c.chapterCount === 1 ? '' : 's'}`}
                                {c.voiceId ? ` · ${c.voiceId}` : ''}
                            </div>
                        </div>
                        <button
                            className="character-avatar-find"
                            type="button"
                            title={`Search the web for a picture of ${c.name}`}
                            disabled={busy === c.name}
                            onClick={(e) => {
                                e.stopPropagation();
                                setSearchFor(c.name);
                            }}
                        >
                            <Icon name="search" size={15} />
                        </button>
                        <button
                            className="character-avatar-find"
                            type="button"
                            title="Generate a new avatar"
                            disabled={busy === c.name}
                            onClick={async () => {
                                setBusy(c.name);
                                try {
                                    const data = await API.generateAvatar(bookId, c.name, c.gender, c.ageBand, AvatarStyle.get());
                                    setAvatar(c.name, data.avatar ? `${data.avatar}?t=${Date.now()}` : null);
                                } catch (err) {
                                    appToast((err as Error).message);
                                } finally {
                                    setBusy(null);
                                }
                            }}
                        >
                            <Icon name="dice" size={15} />
                        </button>
                        {c.avatar && (
                            <button className="character-avatar-remove" type="button" title="Remove avatar" disabled={busy === c.name} onClick={() => void removeAvatar(c.name)}>
                                ×
                            </button>
                        )}
                    </div>
                ))}
            </div>

            {/* One hidden file input shared by all rows. It lives inside the
                flyout so its synthetic click doesn't trip the outside-click
                handler and close the flyout behind the file dialog. */}
            <input
                ref={fileInput}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.gif"
                hidden
                onChange={(e) => {
                    const file = e.target.files?.[0];
                    const name = fileFor.current;
                    e.target.value = '';
                    if (file && name) void uploadAvatar(name, file);
                }}
            />

            {searchFor && (
                <AvatarSearchModal
                    bookId={bookId}
                    name={searchFor}
                    bookTitle={bookTitle}
                    onPicked={(avatar) => {
                        setAvatar(searchFor, `${avatar}?t=${Date.now()}`); // bust the cache
                        setSearchFor(null);
                    }}
                    onClose={() => setSearchFor(null)}
                />
            )}
        </div>
    );
}

/**
 * Web image search for a character's avatar (#avatarSearchModal): the query
 * starts as book title + name, which is what usually finds a usable portrait;
 * clicking a result saves it through the from-url route.
 */
function AvatarSearchModal({
    bookId,
    name,
    bookTitle,
    onPicked,
    onClose,
}: {
    bookId: string;
    name: string;
    bookTitle: string;
    onPicked: (avatar: string) => void;
    onClose: () => void;
}) {
    const [query, setQuery] = useState(() => [bookTitle, name].filter(Boolean).join(' '));
    const [status, setStatus] = useState('');
    const [results, setResults] = useState<ImageSearchResult[]>([]);
    const [saving, setSaving] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const seq = useRef(0);

    const run = async (q: string) => {
        const text = q.trim();
        if (!text) return;
        const mine = ++seq.current;
        setStatus('Searching…');
        setResults([]);
        try {
            const data = await API.imageSearch(text);
            if (mine !== seq.current) return;
            const images = data.images || [];
            if (!images.length) {
                setStatus('No images found. Try different terms.');
                return;
            }
            setStatus(`${images.length} results — click one to use it.`);
            setResults(images);
        } catch (err) {
            if (mine !== seq.current) return;
            setStatus(`Search failed: ${(err as Error).message}`);
        }
    };

    useEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
        void run(query);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const use = async (url: string) => {
        setSaving(url);
        setStatus('Saving…');
        try {
            const data = await API.avatarFromUrl(bookId, name, url);
            onPicked(data.avatar);
        } catch (err) {
            setSaving(null);
            setStatus(`Could not use that image: ${(err as Error).message}`);
        }
    };

    return (
        <div id="avatarSearchModal" className="modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal-content avatar-search-modal">
                <h2 className="avatar-search-title">
                    Find an image for <span id="avatarSearchWho">{name}</span>
                </h2>
                <div className="avatar-search-bar">
                    <input
                        ref={inputRef}
                        type="text"
                        id="avatarSearchQuery"
                        className="search-input"
                        placeholder="Search terms…"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                void run(query);
                            }
                            if (e.key === 'Escape') onClose();
                        }}
                    />
                    <button id="avatarSearchGo" className="btn" type="button" onClick={() => void run(query)}>
                        Search
                    </button>
                </div>
                <p className="avatar-search-note">
                    Searches the web for pictures. Click a result to save it as this character's avatar. Images belong to their original owners — fine for private
                    reading, not for redistribution.
                </p>
                <p id="avatarSearchStatus" className="avatar-search-status">
                    {status}
                </p>
                <div id="avatarSearchResults" className="avatar-search-grid">
                    {results.map((r, i) => (
                        <button key={`${r.image}-${i}`} className={`avatar-search-cell${saving === r.image ? ' saving' : ''}`} type="button" title={`${r.title || ''}\n${r.source || ''}`} onClick={() => void use(r.image)}>
                            {/* Proxied: many hosts refuse hotlinked requests from the page */}
                            <img src={API.imageProxyUrl(r.thumbnail)} alt={r.title || ''} loading="lazy" />
                        </button>
                    ))}
                </div>
                <div className="modal-actions">
                    <button id="avatarSearchClose" className="btn btn-secondary" type="button" onClick={onClose}>
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}

/**
 * The shared library list every rail flyout reads from, loaded once per
 * reader session (port of ensureLibraryBooks). `refresh` fetches it again —
 * the Books flyout wants a fresh list each open, since lastOpened moves every
 * time a book is read. Bottom-shelf pins made anywhere on the page come back
 * through the `bottom-shelf-change` event (linkClicks.ts).
 */
export function useLibraryBooks() {
    const [books, setBooks] = useState<BookSummary[] | null>(null);
    const [loading, setLoading] = useState(false);
    const inflight = useRef<Promise<void> | null>(null);

    const refresh = () => {
        if (inflight.current) return inflight.current;
        setLoading(true);
        inflight.current = API.getLibrary()
            .then((list) => setBooks(list))
            .catch(() => setBooks((prev) => prev || []))
            .finally(() => {
                inflight.current = null;
                setLoading(false);
            });
        return inflight.current;
    };

    const ensure = async () => {
        if (books || loading) return;
        await refresh();
    };

    // Prime it so the rail's dots and "add this book" state are right on
    // load, without waiting for a flyout to be opened.
    useEffect(() => {
        void ensure();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const onChange = (e: Event) => {
            const { bookId, bottomShelfAt } = (e as CustomEvent<BottomShelfChange>).detail || {};
            if (!bookId) return;
            setBooks((prev) => (prev || []).map((x) => (x.id === bookId ? { ...x, bottomShelfAt } : x)));
        };
        document.addEventListener('bottom-shelf-change', onChange);
        return () => document.removeEventListener('bottom-shelf-change', onChange);
    }, []);

    const setBoard = async (b: BookSummary, on: boolean) => {
        try {
            const result = await API.setBookBoard(b.id, on);
            setBooks((prev) => (prev || []).map((x) => (x.id === b.id ? { ...x, boardAt: result.boardAt } : x)));
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    };

    const setBoardNote = async (b: BookSummary, note: string) => {
        try {
            const r = await API.setBookBoardNote(b.id, note);
            setBooks((prev) => (prev || []).map((x) => (x.id === b.id ? { ...x, boardNote: r.boardNote } : x)));
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    };

    return {
        books,
        loading,
        ensure,
        refresh,
        setBoard,
        setBoardNote,
        hasBoardItems: (books || []).some((b) => b.boardAt),
        hasBottomShelfItems: (books || []).some((b) => b.bottomShelfAt),
    };
}

/** Restores the reader's own persisted panel state, shared by several toggles. */
export function usePersistedFlag(key: string, fallback: boolean) {
    const [value, setValue] = useState(() => {
        const raw = store.get(key);
        return raw === null ? fallback : raw === '1';
    });
    return [
        value,
        (v: boolean) => {
            setValue(v);
            store.set(key, v ? '1' : '0');
        },
    ] as const;
}

/** Skin: a whole-app restyle (chrome, type, frames). Sits above the reading-colour presets it overrides. */
function SkinPicker({ theme }: { theme: ResolvedTheme }) {
    const skin = usePref(Skin);
    const skinFont = usePref(SkinOwnsFont);
    const uiFont = usePref(UiFont);
    const entry = SKINS.find((k) => k.value === skin);
    const hint = entry?.hint;
    const ref = useSkinRef();
    return (
        <div className="skin-picker" id="skinPicker" role="group" aria-label="Skin">
            <span className="skin-picker-label">Skin</span>
            <div className="skin-picker-chips">
                {SKINS.map((k) => (
                    <button
                        key={k.value}
                        type="button"
                        className={`skin-chip skin-chip-${k.value}${skin === k.value ? ' active' : ''}`}
                        aria-pressed={skin === k.value}
                        title={k.hint}
                        onClick={() => Skin.set(k.value)}
                    >
                        {k.label}
                    </button>
                ))}
            </div>
            {hint && <span className="skin-picker-hint">{hint}</span>}
            <label className="settings-radio ui-font-pick">
                <span>
                    <strong>Interface font</strong> — buttons, labels and panels; the book text has its own Font, below
                </span>
                <select
                    id="uiFontSelect"
                    value={uiFont}
                    onChange={(e) => UiFont.set(e.target.value as ReturnType<typeof UiFont.get>)}
                    style={{ fontFamily: UI_FONTS.find((f) => f.value === uiFont)?.family }}
                >
                    {UI_FONTS.map((f) => (
                        <option key={f.value} value={f.value} style={{ fontFamily: f.family }}>
                            {f.label}
                        </option>
                    ))}
                </select>
            </label>
            {entry?.ref && (
                <label className="settings-radio">
                    <input type="checkbox" id="skinRefToggle" checked={ref.open} onChange={(e) => setSkinRef({ open: e.target.checked })} />
                    <span>
                        <strong>Show original</strong> — float the image this skin was based on, to compare
                    </span>
                </label>
            )}
            <label className="settings-radio">
                <input type="checkbox" id="themeSkinOwnsPage" checked={theme.skinOwnsPage} onChange={(e) => setSkinOwnsPage(e.target.checked)} />
                <span>
                    <strong>Skin owns the page</strong> — the skin keeps its own page and text colours; every preset below, vanity and custom colours included, gives way to it
                </span>
            </label>
            <label className="settings-radio">
                <input type="checkbox" id="skinOwnsFont" checked={skinFont} onChange={(e) => SkinOwnsFont.set(e.target.checked)} />
                <span>
                    <strong>Skin owns the font</strong> — the skin's own typeface for the book text; the Font choice below is set aside while a skin is on
                </span>
            </label>
        </div>
    );
}
