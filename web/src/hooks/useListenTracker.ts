import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../lib/api';
import { store } from '../lib/storage';
import type { TTSPlayer } from '../lib/ttsPlayer';

const p2 = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DDTHH' in the listener's local time, so hour buckets match their clock. */
function localHour(offsetHours = 0) {
    const d = new Date();
    if (offsetHours) d.setHours(d.getHours() + offsetHours);
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}`;
}

/** Human total like "3h 14m" / "9m" / "45s". */
export function fmtHuman(s: number) {
    s = Math.round(s);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m`;
    return `${s}s`;
}

export interface ListenChart {
    buckets: number[];
    total: number;
    opens: number;
    day: number;
}

/**
 * Listen-time tracking.
 *
 * A 1s ticker counts only real playback (playing and not muted), batching
 * seconds to the account every 20s, on pause, and on tab-hide/close via
 * sendBeacon — so a closed tab never loses its tail. The client sends its own
 * local hour bucket, so the by-hour chart matches the listener's clock.
 */
export function useListenTracker(bookId: string, playerRef: React.RefObject<TTSPlayer | null>) {
    const [totalSeconds, setTotalSeconds] = useState(0);
    const [daySeconds, setDaySeconds] = useState(0);
    const [hidden, setHidden] = useState(() => store.getBool('hide-listen-timer'));

    const baseSeconds = useRef(0); // confirmed total already persisted server-side
    const dayBase = useRef(0); // last 24h across every book, as of the last fetch
    const pending = useRef(0); // counted locally, not yet flushed
    const dayFetchedHour = useRef<string | null>(null);
    const wasPlaying = useRef(false);

    const render = useCallback(() => {
        // Seconds counted since the last flush are inside the 24h window too,
        // so both faces add them to their own confirmed base.
        setTotalSeconds(baseSeconds.current + pending.current);
        setDaySeconds(dayBase.current + pending.current);
    }, []);

    const flush = useCallback(
        (useBeacon: boolean) => {
            if (pending.current <= 0 || !bookId) return;
            const seconds = pending.current;
            pending.current = 0;
            baseSeconds.current += seconds; // optimistic; server accumulates the same
            dayBase.current += seconds;
            API.postListen(bookId, seconds, localHour(), useBeacon);
        },
        [bookId],
    );

    // The 24h window is the current hour bucket plus the 23 before it, so the
    // client (which owns the timezone) hands the server the boundary.
    const refreshDay = useCallback(async () => {
        if (!bookId) return;
        try {
            const d = await API.getListenSince(bookId, localHour(-23));
            dayBase.current = d.totalSeconds || 0;
            dayFetchedHour.current = localHour();
            render();
        } catch {
            /* keep the last known figure */
        }
    }, [bookId, render]);

    useEffect(() => {
        if (!bookId) return;
        let stopped = false;
        void (async () => {
            try {
                const d = await API.getListen(bookId);
                if (!stopped) baseSeconds.current = d.totalSeconds || 0;
            } catch {
                /* offline */
            }
            render();
            void refreshDay();
        })();

        const ticker = setInterval(() => {
            // On the hour, the oldest bucket leaves the window — re-read it
            if (dayFetchedHour.current && dayFetchedHour.current !== localHour()) void refreshDay();
            const player = playerRef.current;
            const playing = !!player && player.isPlaying && !player.muted;
            if (playing) {
                pending.current += 1;
                render();
                if (pending.current >= 20) flush(false);
            } else if (wasPlaying.current) {
                flush(false); // just stopped — persist the tail promptly
            }
            wasPlaying.current = playing;
        }, 1000);

        const onVisibility = () => {
            if (document.hidden) flush(true);
        };
        const onPageHide = () => flush(true);
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('pagehide', onPageHide);

        return () => {
            stopped = true;
            clearInterval(ticker);
            document.removeEventListener('visibilitychange', onVisibility);
            window.removeEventListener('pagehide', onPageHide);
            flush(true);
        };
    }, [bookId, flush, playerRef, refreshDay, render]);

    const setHiddenPref = useCallback((v: boolean) => {
        setHidden(v);
        store.set('hide-listen-timer', v);
    }, []);

    /** Fold absolute hour buckets into 24 hour-of-day slots for the chart. */
    const loadChart = useCallback(async (): Promise<ListenChart> => {
        const buckets = new Array(24).fill(0);
        let total = 0;
        let opens = 0;
        try {
            const d = await API.getListen(bookId);
            for (const row of d.byHour || []) {
                const hod = parseInt(String(row.hour).slice(11, 13), 10);
                if (hod >= 0 && hod < 24) {
                    buckets[hod] += row.seconds;
                    total += row.seconds;
                }
            }
            opens = d.opens?.opens || 0;
            baseSeconds.current = Math.max(baseSeconds.current, (d.totalSeconds || 0) + pending.current);
        } catch {
            /* offline: an empty chart is the honest result */
        }
        await refreshDay();
        return { buckets, total, opens, day: dayBase.current + pending.current };
    }, [bookId, refreshDay]);

    return { totalSeconds, daySeconds, hidden, setHidden: setHiddenPref, loadChart };
}
