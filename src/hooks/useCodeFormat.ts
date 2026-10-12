/**
 * useCodeFormat — drives lib/codeFormat's CodeFormatter against the injected
 * chapter DOM. It re-runs on every `code-sentences-tagged` (on chapter load,
 * and again once embedded fonts are ready and the detector re-measures), and
 * the "Format code listings" setting (`format-code`, on by default) turns it
 * on or off live.
 *
 * Call this hook *before* useGlance: both listen to the same event, and the
 * Beside column has to index the <pre> blocks this has just built. (Glance
 * also defers its scan a frame, so the order is belt and braces.)
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { CODE_TAGGED_EVENT } from '../lib/codeDetect';
import { CodeFormatter } from '../lib/codeFormat';
import { applyCodeHighlighting } from '../lib/decorations';
import { store } from '../lib/storage';

export const FORMAT_CODE_KEY = 'format-code';
export const FORMAT_CODE_EVENT = 'format-code-change';

export function readFormatCode(): boolean {
    return store.get(FORMAT_CODE_KEY) !== '0';
}

/** Persist and announce; every listener (hook, settings box) follows the store. */
export function setFormatCodeSetting(on: boolean) {
    store.set(FORMAT_CODE_KEY, on ? '1' : '0');
    window.dispatchEvent(new CustomEvent(FORMAT_CODE_EVENT, { detail: { on } }));
}

export function useCodeFormat(viewerRef: RefObject<HTMLElement | null>) {
    const [enabled, setEnabledState] = useState(readFormatCode);
    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;
    const formatterRef = useRef<CodeFormatter | null>(null);

    const formatter = useCallback(() => {
        const viewer = viewerRef.current;
        if (!viewer) return null;
        if (!formatterRef.current) {
            // A block it just built is a <pre> like any other, so the existing
            // tokenizer can colour it.
            formatterRef.current = new CodeFormatter(viewer, () => applyCodeHighlighting(viewer));
        }
        return formatterRef.current;
    }, [viewerRef]);

    // Re-run whenever the detector reaches a verdict.
    useEffect(() => {
        const onTagged = () => formatter()?.apply(enabledRef.current);
        document.addEventListener(CODE_TAGGED_EVENT, onTagged);
        return () => document.removeEventListener(CODE_TAGGED_EVENT, onTagged);
    }, [formatter]);

    // The setting, from this hook or from the settings box.
    useEffect(() => {
        const onChange = () => setEnabledState(readFormatCode());
        window.addEventListener(FORMAT_CODE_EVENT, onChange);
        return () => window.removeEventListener(FORMAT_CODE_EVENT, onChange);
    }, []);

    const applied = useRef<boolean | null>(null);
    useEffect(() => {
        if (applied.current === enabled) return;
        const first = applied.current === null;
        applied.current = enabled;
        if (first) return; // the tagged event covers the first pass
        const f = formatter();
        if (!f) return;
        if (enabled) f.apply(true);
        else f.revertAll();
    }, [enabled, formatter]);

    const setEnabled = useCallback((on: boolean) => {
        setEnabledState(on);
        setFormatCodeSetting(on);
    }, []);

    return { enabled, setEnabled, reset: () => formatterRef.current?.reset() };
}
