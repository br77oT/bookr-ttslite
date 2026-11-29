import { useCallback, useEffect, useRef, useState } from 'react';
import type { TTSPlayer } from '../lib/ttsPlayer';

const SLEEP_FADE_MS = 5000; // how long the fade-out takes
const SLEEP_POPUP_MS = 45000; // auto-dismiss the prompt after this

export function formatSleepClock(ms: number) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Sleep timer: when the chosen duration elapses the audio fades out and pauses,
 * and a "still listening?" prompt appears. Tapping the prompt (or re-selecting
 * the same duration) resets the timer and resumes.
 *
 * performance.now() rather than Date.now() so a wall-clock change can't move
 * the deadline mid-countdown.
 */
export function useSleepTimer(playerRef: React.RefObject<TTSPlayer | null>, onVolumeChange?: () => void, onSilentEnd?: () => void) {
    const [minutes, setMinutes] = useState(0);
    const [remaining, setRemaining] = useState('');
    const [popupOpen, setPopupOpen] = useState(false);

    const durationMs = useRef(0);
    const deadline = useRef(0);
    const tickIv = useRef<ReturnType<typeof setInterval> | null>(null);
    const fadeIv = useRef<ReturnType<typeof setInterval> | null>(null);
    const popupTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
    const fired = useRef(false);

    const clearIntervals = () => {
        if (tickIv.current) {
            clearInterval(tickIv.current);
            tickIv.current = null;
        }
        if (fadeIv.current) {
            clearInterval(fadeIv.current);
            fadeIv.current = null;
        }
    };

    const hidePopup = useCallback(() => {
        if (popupTimeout.current) {
            clearTimeout(popupTimeout.current);
            popupTimeout.current = null;
        }
        setPopupOpen(false);
    }, []);

    const showPopup = useCallback(() => {
        setPopupOpen(true);
        // Auto-dismiss if the listener really is asleep.
        popupTimeout.current = setTimeout(() => setPopupOpen(false), SLEEP_POPUP_MS);
    }, []);

    const stop = useCallback(() => {
        clearIntervals();
        durationMs.current = 0;
        deadline.current = 0;
        fired.current = false;
        setRemaining('');
        setMinutes(0);
    }, []);

    const fire = useCallback(() => {
        if (tickIv.current) {
            clearInterval(tickIv.current);
            tickIv.current = null;
        }
        setRemaining('');
        const player = playerRef.current;
        if (!player) return;

        const restore = player.masterVolume;
        // Nothing playing — skip the fade and go straight to the prompt. The
        // fade is what says "time's up" to a listener; a reader needs a sound.
        if (!player.isPlaying) {
            onSilentEnd?.();
            showPopup();
            return;
        }
        const steps = 20;
        let i = 0;
        fadeIv.current = setInterval(() => {
            i++;
            // Transient so a faded-to-zero volume is never persisted.
            player.setMasterVolumeTransient(restore * (1 - i / steps));
            onVolumeChange?.();
            if (i >= steps) {
                clearInterval(fadeIv.current!);
                fadeIv.current = null;
                player.pause();
                player.setMasterVolumeTransient(restore); // ready for next time
                onVolumeChange?.();
                showPopup();
            }
        }, SLEEP_FADE_MS / steps);
    }, [onSilentEnd, onVolumeChange, playerRef, showPopup]);

    const start = useCallback(
        (mins: number) => {
            clearIntervals();
            hidePopup();
            fired.current = false;
            if (!mins || mins <= 0) {
                stop();
                return;
            }
            durationMs.current = mins * 60 * 1000;
            deadline.current = performance.now() + durationMs.current;
            setMinutes(mins);
            setRemaining(formatSleepClock(durationMs.current));

            tickIv.current = setInterval(() => {
                const left = deadline.current - performance.now();
                setRemaining(formatSleepClock(left));
                if (left <= 0 && !fired.current) {
                    fired.current = true;
                    fire();
                }
            }, 1000);
        },
        [fire, hidePopup, stop],
    );

    const keepListening = useCallback(() => {
        hidePopup();
        const mins = durationMs.current / 60000;
        if (mins > 0) start(mins); // reset to the same duration
        if (!playerRef.current?.isPlaying) void playerRef.current?.play();
    }, [hidePopup, playerRef, start]);

    useEffect(() => () => clearIntervals(), []);

    return { minutes, remaining, popupOpen, start, stop, keepListening, hidePopup };
}
