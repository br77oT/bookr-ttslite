/**
 * Key Terms (port of reader-terms.js + the term highlighting in reader.js).
 *
 * Loads the book's capitalized-terms scan, runs a fresh scan on request, and
 * owns the "Highlight key terms" text mark: whenever the setting is on
 * (`highlight-terms` in the store, announced by PlaybackBar through a
 * `bkr:setting` document event) and a chapter's DOM is ready, the terms are
 * wrapped in `.term-hl`. The data arriving later re-applies the marks, the
 * way the original re-applied on its `terms-loaded` window event (which is
 * still dispatched, for anything else listening).
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { API } from '../lib/api';
import { CODE_TAGGED_EVENT } from '../lib/codeDetect';
import { wrapTermRuns } from '../lib/decorations';
import { store } from '../lib/storage';
import { nextOccurrence, sentencesContaining, termList } from '../lib/terms';
import type { CapitalizedTerms } from '../lib/types';

export const TERMS_LOADED_EVENT = 'terms-loaded';
const HIGHLIGHT_KEY = 'highlight-terms';

interface Args {
    bookId: string;
    viewerRef: RefObject<HTMLElement | null>;
    /** True while a chapter is being fetched; decorations wait for the DOM. */
    loadingChapter: boolean;
    /** One-page PDF view: turn to the page an element is on before scrolling. */
    reveal?: (el: Element) => void;
}

export function useTerms({ bookId, viewerRef, loadingChapter, reveal }: Args) {
    const [data, setData] = useState<CapitalizedTerms | null>(null);
    const [scanning, setScanning] = useState(false);
    const [status, setStatus] = useState('');
    const findState = useRef<Record<string, number>>({});
    const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const announce = (d: CapitalizedTerms) => {
        setData(d);
        window.dispatchEvent(new CustomEvent(TERMS_LOADED_EVENT));
    };

    useEffect(() => {
        if (!bookId) return;
        let cancelled = false;
        setData(null);
        findState.current = {};
        API.getCapitalizedTerms(bookId)
            .then((d) => {
                if (!cancelled) announce(d);
            })
            .catch((err) => console.warn('Could not load capitalized terms:', err));
        return () => {
            cancelled = true;
        };
    }, [bookId]);

    const scan = useCallback(async () => {
        setScanning(true);
        setStatus('Scanning…');
        try {
            const d = await API.scanCapitalizedTerms(bookId);
            setStatus('');
            announce(d);
        } catch (err) {
            setStatus('Scan failed');
            console.error('Terms scan failed:', err);
        } finally {
            setScanning(false);
        }
    }, [bookId]);

    /**
     * Scroll to the next sentence in the open section containing the term,
     * cycling through occurrences on repeated clicks.
     */
    const findNext = useCallback(
        (term: string) => {
            const viewer = viewerRef.current;
            if (!viewer) return;
            const needle = term.toLowerCase();
            const els = sentencesContaining(viewer, needle);
            if (!els.length) {
                setStatus('Not in this section');
                if (statusTimer.current) clearTimeout(statusTimer.current);
                statusTimer.current = setTimeout(() => setStatus((s) => (s === 'Not in this section' ? '' : s)), 1500);
                return;
            }
            const i = nextOccurrence(findState.current[needle], els.length);
            findState.current[needle] = i;
            const el = els[i];
            reveal?.(el);
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.classList.add('terms-flash');
            setTimeout(() => el.classList.remove('terms-flash'), 1600);
        },
        [viewerRef, reveal],
    );

    // --- the "Highlight key terms" text mark ---------------------------------
    const dataRef = useRef(data);
    dataRef.current = data;
    const apply = useCallback(() => {
        const viewer = viewerRef.current;
        if (!viewer || !store.getBool(HIGHLIGHT_KEY)) return;
        wrapTermRuns(viewer, termList(dataRef.current));
    }, [viewerRef]);

    // Chapter ready (the reader tags code sentences right after each load),
    // setting switched on, or the terms arriving after the chapter did.
    useEffect(() => {
        if (loadingChapter) return;
        apply();
    }, [apply, loadingChapter, data]);
    useEffect(() => {
        const onTagged = () => apply();
        const onSetting = (e: Event) => {
            const d = (e as CustomEvent<{ key: string; value: unknown }>).detail;
            if (d?.key === HIGHLIGHT_KEY && (d.value === true || d.value === '1' || d.value === 'true')) apply();
        };
        document.addEventListener(CODE_TAGGED_EVENT, onTagged);
        document.addEventListener('bkr:setting', onSetting);
        return () => {
            document.removeEventListener(CODE_TAGGED_EVENT, onTagged);
            document.removeEventListener('bkr:setting', onSetting);
        };
    }, [apply]);

    return { data, scanning, status, scan, findNext, termList: () => termList(data) };
}

export type TermsController = ReturnType<typeof useTerms>;
