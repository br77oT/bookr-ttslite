// Export / import of every reader setting as one JSON file. The original
// (reader-settings.js) walks a catalogue of DOM controls; this port has no
// such catalogue, so the registry is the per-account localStorage namespace
// itself: every key under the `store` prefix is a setting. Import validates
// the `app` field, writes the keys back and reloads, so every module reads
// its new value the way it does on any page load.

import { store } from './storage';

export const SETTINGS_APP = 'ttslite-reader-settings';

export interface SettingsFile {
    app: typeof SETTINGS_APP;
    version: 1;
    exportedAt: string;
    settings: Record<string, string>;
}

const OTHER_USER = /^u[A-Za-z0-9_-]+:/;

/** Every key in this account's namespace, as logical (prefix-stripped) keys. */
export function listSettingKeys(): string[] {
    const prefix = store.rawKey('');
    const keys: string[] = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k === null) continue;
            if (prefix) {
                if (k.startsWith(prefix)) keys.push(k.slice(prefix.length));
                // User 1 reads through to the pre-accounts bare keys.
                else if (prefix === 'u1:' && !OTHER_USER.test(k) && localStorage.getItem(prefix + k) === null) keys.push(k);
            } else if (!OTHER_USER.test(k)) {
                keys.push(k);
            }
        }
    } catch {
        /* private mode */
    }
    return keys.sort();
}

export function buildSettingsExport(): SettingsFile {
    const settings: Record<string, string> = {};
    for (const k of listSettingKeys()) {
        const v = store.get(k);
        if (v !== null) settings[k] = v;
    }
    return { app: SETTINGS_APP, version: 1, exportedAt: new Date().toISOString(), settings };
}

/** Trigger a download of the current settings; returns how many were written. */
export function exportSettings(): number {
    const payload = buildSettingsExport();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ttslite-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    return Object.keys(payload.settings).length;
}

/** Validate a parsed file; returns null when it is not one of ours. */
export function parseSettingsFile(data: unknown): SettingsFile | null {
    if (!data || typeof data !== 'object') return null;
    const d = data as Partial<SettingsFile>;
    if (d.app !== SETTINGS_APP || !d.settings || typeof d.settings !== 'object') return null;
    return d as SettingsFile;
}

/** Write the file's settings into this account's namespace; returns how many changed. */
export function applySettingsFile(file: SettingsFile): { applied: number; skipped: number } {
    let applied = 0;
    let skipped = 0;
    for (const [k, raw] of Object.entries(file.settings)) {
        const v = typeof raw === 'string' ? raw : JSON.stringify(raw);
        try {
            if (store.get(k) !== v) {
                store.set(k, v);
                applied++;
            }
        } catch {
            skipped++;
        }
    }
    return { applied, skipped };
}
