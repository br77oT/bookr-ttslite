/**
 * One dialog over every setting in the reader — port of
 * js/reader-settings-search.js (`ReaderSettingsSearch`) on the
 * settingsRegistry catalogue. Ids and classes are the original's
 * (reader.html #settingsSearchModal) so the copied stylesheet applies.
 *
 * Each row is a remote control for the setting's real owner: changing it
 * here changes it there. The rows read their values on every render and the
 * dialog re-renders on every `bkr:setting` / feature event, so a change made
 * in a panel while the dialog is open shows here too.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ENTRIES, groupSettings, optionsOf, primeImportConverter, searchSettings, SETTING_EVENT, type SettingEntry } from '../../lib/settingsRegistry';
import { GLANCE_EVENT } from '../../hooks/useGlance';
import { LEARN_RAIL_EVENT } from '../../hooks/useLearn';
import { FORMAT_CODE_EVENT } from '../../hooks/useCodeFormat';
import { onThemeChange } from '../../lib/theme';
import { openSettingsSearch, takePendingSettingsQuery } from '../../hooks/useSettingsSearch';

function SearchIcon({ size, className }: { size: number; className?: string }) {
    return (
        <svg className={className ?? 'ico'} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
    );
}

/**
 * The opener in the settings flyout's head (reader.html #settingsSearchBtn).
 * It is a real text field, focused when the flyout opens, so typing straight
 * away searches: the first keystroke opens the dialog with that text in it.
 * Being an input also keeps the reader's letter shortcuts out of the way.
 */
export function SettingsSearchButton() {
    const ref = useRef<HTMLInputElement>(null);
    useEffect(() => {
        ref.current?.focus({ preventScroll: true });
    }, []);
    return (
        <label className="settings-search-open" title="Search every setting in the reader (Ctrl+K)">
            <SearchIcon size={15} />
            <input
                id="settingsSearchBtn"
                ref={ref}
                type="text"
                placeholder="Search all settings"
                aria-label="Search all settings"
                autoComplete="off"
                spellCheck={false}
                value=""
                onChange={(e) => {
                    const typed = e.target.value;
                    if (!typed) return;
                    const box = document.getElementById('settingsSearchInput') as HTMLInputElement | null;
                    if (!box) return openSettingsSearch(typed);
                    // Already open (typing outran the focus hand-over): append there.
                    box.focus();
                    document.execCommand('insertText', false, typed);
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') openSettingsSearch();
                }}
            />
        </label>
    );
}

function Control({ entry, onChanged }: { entry: SettingEntry; onChanged: () => void }) {
    const value = entry.get();
    const apply = (v: string | number | boolean) => {
        entry.set(v);
        onChanged();
    };

    if (entry.kind === 'switch') {
        return (
            <label className="settings-search-switch">
                <input type="checkbox" checked={!!value} onChange={(e) => apply(e.target.checked)} />
                <span />
            </label>
        );
    }

    if (entry.kind === 'select') {
        const options = optionsOf(entry);
        const current = String(value);
        return (
            <select className="settings-search-select" value={options.some((o) => o.value === current) ? current : (options[0]?.value ?? '')} onChange={(e) => apply(e.target.value)}>
                {options.map((o) => (
                    <option key={o.value} value={o.value}>
                        {o.text}
                    </option>
                ))}
            </select>
        );
    }

    if (entry.kind === 'range') {
        return (
            <span className="settings-search-range">
                <input type="range" min={entry.min ?? 0} max={entry.max ?? 100} step={entry.step ?? 1} value={Number(value)} onChange={(e) => apply(parseFloat(e.target.value))} />
                <span className="settings-search-value">{String(value)}</span>
            </span>
        );
    }

    if (entry.kind === 'number') {
        // Carry the real control's bounds across, so the dialog cannot set a
        // value the panel itself would refuse.
        return (
            <input
                type="number"
                className="settings-search-input"
                min={entry.min}
                max={entry.max}
                step={entry.step}
                value={Number(value)}
                onChange={(e) => {
                    const n = parseFloat(e.target.value);
                    if (Number.isFinite(n)) apply(n);
                }}
            />
        );
    }

    return <input type={entry.kind === 'color' ? 'color' : 'text'} className="settings-search-input" value={String(value)} onChange={(e) => apply(e.target.value)} />;
}

function Row({ entry, onChanged }: { entry: SettingEntry; onChanged: () => void }) {
    return (
        <div className="settings-search-row">
            <div className="settings-search-text">
                <div className="settings-search-label">
                    {entry.label}
                    <span className="settings-search-where">{entry.group}</span>
                </div>
                <div className="settings-search-hint">{entry.hint}</div>
            </div>
            <div className="settings-search-control">
                <Control entry={entry} onChanged={onChanged} />
            </div>
        </div>
    );
}

export default function SettingsSearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [query, setQuery] = useState('');
    const [, bump] = useState(0);
    const rerender = () => bump((n) => n + 1);
    const inputRef = useRef<HTMLInputElement>(null);

    // Opening: the opener's query (usually empty), cursor in the box, account prefs primed.
    // A layout effect, so the handed-over text is in the box before the next
    // keystroke can arrive — a passive effect let fast typing overwrite it.
    useLayoutEffect(() => {
        if (!open) return;
        setQuery(takePendingSettingsQuery());
        void primeImportConverter().then(rerender);
        // Focus now, not a frame later: the flyout's field hands over on the
        // first keystroke and the next ones must land here, not there.
        inputRef.current?.focus();
        const id = requestAnimationFrame(() => inputRef.current?.focus());
        return () => cancelAnimationFrame(id);
    }, [open]);

    // Values are read live, so any announcement of a change is a re-render.
    useEffect(() => {
        if (!open) return;
        const onAny = () => rerender();
        document.addEventListener(SETTING_EVENT, onAny);
        window.addEventListener(GLANCE_EVENT, onAny);
        window.addEventListener(LEARN_RAIL_EVENT, onAny);
        window.addEventListener(FORMAT_CODE_EVENT, onAny);
        const offTheme = onThemeChange(onAny);
        return () => {
            document.removeEventListener(SETTING_EVENT, onAny);
            window.removeEventListener(GLANCE_EVENT, onAny);
            window.removeEventListener(LEARN_RAIL_EVENT, onAny);
            window.removeEventListener(FORMAT_CODE_EVENT, onAny);
            offTheme();
        };
    }, [open]);

    if (!open) return null;

    const rows = searchSettings(ENTRIES, query);
    const trimmed = query.trim();
    const count = rows.length ? `${rows.length} setting${rows.length === 1 ? '' : 's'}` : 'nothing matches';

    return (
        <div id="settingsSearchModal" className="modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal-content settings-search">
                <div className="settings-search-head">
                    <SearchIcon size={16} className="ico settings-search-icon" />
                    <input
                        id="settingsSearchInput"
                        ref={inputRef}
                        className="settings-search-field"
                        type="text"
                        placeholder="Search every setting — “code”, “volume”, “dark”…"
                        autoComplete="off"
                        spellCheck={false}
                        aria-label="Search settings"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                    />
                    <span id="settingsSearchCount" className="settings-search-count">
                        {count}
                    </span>
                    <button id="settingsSearchClose" className="settings-search-close" type="button" aria-label="Close" onClick={onClose}>
                        <svg className="ico" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="m6 6 12 12" />
                            <path d="m18 6-12 12" />
                        </svg>
                    </button>
                </div>
                <div id="settingsSearchList" className="settings-search-list">
                    {/* Unsearched, the list is the whole catalogue in its usual
                        order. Searched, best match first and the grouping
                        goes — the order *is* the answer. */}
                    {trimmed
                        ? rows.map((r) => <Row key={r.key} entry={r} onChanged={rerender} />)
                        : groupSettings(rows).map(({ group, rows: inGroup }) => (
                              <div key={group} style={{ display: 'contents' }}>
                                  <div className="settings-search-group">{group}</div>
                                  {inGroup.map((r) => (
                                      <Row key={r.key} entry={r} onChanged={rerender} />
                                  ))}
                              </div>
                          ))}
                </div>
                <p className="settings-search-foot">
                    Each row is the same control as in its own panel — changing it here changes it there. <kbd>Ctrl</kbd>+<kbd>K</kbd> opens this from anywhere.
                </p>
            </div>
        </div>
    );
}
