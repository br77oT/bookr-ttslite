/**
 * Open/close state for the Ctrl+K settings search (SettingsSearchModal).
 * Ctrl/Cmd+K toggles it from anywhere; Escape closes it (and is swallowed
 * so the reader's own Escape handling doesn't also close a panel). The
 * settings flyout's "Search all settings" button asks for it through the
 * `bkr:open-settings-search` document event, so it needs no prop plumbing.
 */

import { useCallback, useEffect, useState } from 'react';

export const OPEN_SETTINGS_SEARCH_EVENT = 'bkr:open-settings-search';

// Text typed before the dialog opened (the flyout's search field), handed
// over once so the dialog starts with it instead of an empty box.
let pendingQuery = '';

/** Open the settings search, optionally with `query` already typed in. */
export function openSettingsSearch(query = '') {
    pendingQuery = query;
    document.dispatchEvent(new Event(OPEN_SETTINGS_SEARCH_EVENT));
}

/** The query the opener handed over, cleared once read. */
export function takePendingSettingsQuery(): string {
    const q = pendingQuery;
    pendingQuery = '';
    return q;
}

export function useSettingsSearch() {
    const [open, setOpen] = useState(false);
    const show = useCallback(() => setOpen(true), []);
    const close = useCallback(() => setOpen(false), []);
    const toggle = useCallback(() => setOpen((v) => !v), []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) {
                e.preventDefault();
                e.stopPropagation();
                toggle();
                return;
            }
            if (e.key === 'Escape' && open) {
                e.preventDefault();
                e.stopPropagation();
                close();
            }
        };
        // Capture phase: this runs before the reader page's bubbling handlers.
        document.addEventListener('keydown', onKey, true);
        document.addEventListener(OPEN_SETTINGS_SEARCH_EVENT, show);
        return () => {
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener(OPEN_SETTINGS_SEARCH_EVENT, show);
        };
    }, [open, show, close, toggle]);

    return { open, show, close, toggle };
}
