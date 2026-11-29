/**
 * Web search panel (port of reader-websearch.js): DuckDuckGo through the
 * Library backend's /api/websearch proxy. Results open inside the panel's
 * iframe viewer (the panel widens while viewing); the ↗ link is the way out
 * for sites that refuse to be embedded.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../lib/api';
import type { WebSearchResult } from '../lib/types';

export type WebSearchStatus = 'idle' | 'searching' | 'none' | 'failed' | 'results';

interface Args {
    open: boolean;
    /** Open the panel (with the page's panel exclusivity). */
    show: () => void;
}

export function useWebSearch({ open, show }: Args) {
    const [query, setQuery] = useState('');
    const [status, setStatus] = useState<WebSearchStatus>('idle');
    const [results, setResults] = useState<WebSearchResult[]>([]);
    const [viewing, setViewing] = useState<WebSearchResult | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const lastQuery = useRef('');

    const closeFrame = useCallback(() => setViewing(null), []);
    const openInFrame = useCallback((result: WebSearchResult) => setViewing(result), []);

    const search = useCallback(
        async (text: string) => {
            const q = text.trim();
            if (!q || q === lastQuery.current) return;
            lastQuery.current = q;

            setViewing(null); // a new search returns to the results list
            setStatus('searching');
            setResults([]);
            try {
                const data = await API.webSearch(q);
                const list = data.results || [];
                setResults(list);
                setStatus(list.length ? 'results' : 'none');
            } catch (err) {
                console.error('Web search error:', err);
                lastQuery.current = '';
                setStatus('failed');
            }
        },
        [],
    );

    /** Programmatic search (context menu, header button): fill the box, force a fresh query, run it, open the panel. */
    const searchFor = useCallback(
        (text: string) => {
            if (!text) return;
            show();
            setQuery(text);
            lastQuery.current = '';
            void search(text);
        },
        [show, search],
    );

    // Opening the panel pre-fills it from any text selected in the book, then focuses.
    const wasOpen = useRef(false);
    useEffect(() => {
        if (open && !wasOpen.current) {
            const selection = (window.getSelection()?.toString() || '').trim();
            setQuery((q) => (selection && !q ? selection.substring(0, 200) : q));
            setTimeout(() => {
                inputRef.current?.focus();
                inputRef.current?.select();
            }, 0);
        }
        wasOpen.current = open;
    }, [open]);

    return { query, setQuery, status, results, viewing, inputRef, search, searchFor, openInFrame, closeFrame };
}

export type WebSearchController = ReturnType<typeof useWebSearch>;
