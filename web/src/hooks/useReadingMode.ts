/**
 * Reading mode takes the whole screen; leaving it gives it back. Port of
 * setReadingMode and the fullscreenchange sync in public/js/reader.js
 * (4694–4716). requestFullscreen can be refused (no user gesture, iframe) —
 * reading mode still works without it. Esc while fullscreen is eaten by the
 * browser (it only exits fullscreen, the page never sees the key), so that
 * is folded back into leaving reading mode.
 */

import { useEffect } from 'react';

export function useFullscreenReadingMode(readingMode: boolean, setReadingMode: (on: boolean) => void) {
    useEffect(() => {
        if (readingMode) document.documentElement.requestFullscreen?.()?.catch(() => {});
        else if (document.fullscreenElement) document.exitFullscreen?.()?.catch(() => {});
    }, [readingMode]);

    useEffect(() => {
        if (!readingMode) return;
        const onChange = () => {
            if (!document.fullscreenElement) setReadingMode(false);
        };
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, [readingMode, setReadingMode]);
}
