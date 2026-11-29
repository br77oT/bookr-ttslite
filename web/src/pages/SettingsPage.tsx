import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { PinApi, type PinInfo } from '../lib/apiPages';
import { setPageTitle } from '../lib/config';
import { usePageClass } from '../hooks/usePageClass';
import TopNav from '../components/common/TopNav';
// The catalogue lives in the same module the reader's Ctrl+K search uses, so
// this page can never drift from what the reader actually has.
import { ENTRIES, groupSettings, searchSettings, WHERE } from '../lib/settingsRegistry';
import { confirmDialog } from '../lib/dialog';

/** /settings: the Network PIN card (admins only) and where the reader's settings live. */
export default function SettingsPage() {
    usePageClass('settings');
    const [filter, setFilter] = useState('');
    const groups = groupSettings(searchSettings(ENTRIES, filter));
    const [pin, setPin] = useState<PinInfo | null>(null);
    const [pinValue, setPinValue] = useState('');
    const [msg, setMsg] = useState<{ text: string; cls: 'ok' | 'bad' | '' }>({ text: '', cls: '' });
    const [saving, setSaving] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => setPageTitle('All settings'), []);

    const loadPin = useCallback(async () => {
        try {
            setPin(await PinApi.get());
        } catch {
            setPin(null);
        }
    }, []);
    useEffect(() => {
        loadPin();
    }, [loadPin]);

    async function savePin(value: string) {
        setMsg({ text: '', cls: '' });
        setSaving(true);
        try {
            await PinApi.set(value);
            setPinValue('');
            setMsg({ text: value ? 'PIN saved.' : 'PIN removed.', cls: 'ok' });
            await loadPin();
        } catch (err) {
            setMsg({ text: (err as Error).message, cls: 'bad' });
        } finally {
            setSaving(false);
        }
    }

    function onSave() {
        const value = pinValue.trim();
        if (!/^\d{4,8}$/.test(value)) {
            setMsg({ text: 'Enter 4 to 8 digits.', cls: 'bad' });
            return;
        }
        savePin(value);
    }

    async function onClear() {
        if (await confirmDialog('Remove the network PIN? Anyone on your network will be able to sign in as Local with one click.')) savePin('');
    }

    const pinStatus = !pin
        ? ''
        : !pin.set
          ? 'No PIN set — anyone on your local network can click “Continue as Local” and get in as an administrator. Set a 4-8 digit code to require it.'
          : pin.isDefault
            ? 'Still the PIN this app ships with, which is no secret — anyone who has seen the source knows it. Set your own 4-8 digit code.'
            : `A PIN is set${pin.updatedAt ? ` (last changed ${new Date(pin.updatedAt).toLocaleDateString()})` : ''}. Anyone on your local network must type it to use “Continue as Local” on the sign-in page.`;

    return (
        <>
            <TopNav />
            <div className="page">
                <h1>All settings</h1>
                <p className="lede">
                    Every setting in the reader lives in the reader itself — in the panel each badge below names, or from anywhere with{' '}
                    <strong>Ctrl+K</strong> (search all settings). Your settings can be saved to a file and restored with{' '}
                    <strong>Export / Import</strong> in the reader&rsquo;s Settings panel (the gear in the left rail).
                </p>

                {pin?.canManage && (
                    <section className="pin-card" id="pinCard">
                        <h2>Network sign-in</h2>
                        <p className={`pin-status${pin.isDefault ? ' bad' : ''}`} id="pinStatus">
                            {pinStatus}
                        </p>
                        <div className="pin-row">
                            <input
                                id="pinInput"
                                ref={inputRef}
                                inputMode="numeric"
                                pattern="[0-9]*"
                                maxLength={8}
                                autoComplete="off"
                                placeholder="••••"
                                aria-label="New network PIN"
                                value={pinValue}
                                onChange={(e) => setPinValue(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        onSave();
                                    }
                                }}
                            />
                            <button type="button" className="primary" id="pinSave" disabled={saving} onClick={onSave}>
                                {pin.set ? 'Change PIN' : 'Save PIN'}
                            </button>
                            {pin.set && (
                                <button type="button" id="pinClear" disabled={saving} onClick={onClear}>
                                    Remove PIN
                                </button>
                            )}
                        </div>
                        <div className={`pin-msg${msg.cls ? ' ' + msg.cls : ''}`} id="pinMsg">
                            {msg.text}
                        </div>
                    </section>
                )}

                <input
                    type="search"
                    id="filter"
                    className="filter"
                    placeholder="Filter settings…"
                    autoComplete="off"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                />
                <div id="list">
                    {groups.map(({ group, rows }) => (
                        <div key={group}>
                            <h2>{group}</h2>
                            {rows.map((e) => (
                                <div key={e.key} className="setting">
                                    <div className="setting-name">
                                        {e.label}
                                        <span className="setting-where">{WHERE[e.group] || e.group}</span>
                                    </div>
                                    <div className="setting-hint">{e.hint}</div>
                                </div>
                            ))}
                        </div>
                    ))}
                </div>
                <p id="empty" className="empty" hidden={groups.length > 0}>
                    Nothing matches.
                </p>
                <p className="lede" style={{ marginTop: '1.5rem' }}>
                    Open a book from the <Link to="/library">library</Link> to change any of them, or read <Link to="/help">how the reader works</Link>.
                </p>
            </div>
        </>
    );
}
