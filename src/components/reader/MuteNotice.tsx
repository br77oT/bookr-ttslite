/**
 * Standing notice at the foot of the screen while muted (#muteNotice) — the
 * transport button alone is easy to miss, and silence then reads as a broken
 * player. Tap to unmute. Port of the mute block in reader.js (744–770).
 *
 * The flag lives on the player; the page re-renders on its settings tick
 * (the mute button and the M key both bump it), and a slow poll catches a
 * change made by anything that does not (the phone remote).
 */

import { useEffect, useState } from 'react';
import type { ReaderController } from '../../hooks/useReader';

export default function MuteNotice({ reader }: { reader: ReaderController }) {
    const { playerRef, settingsTick } = reader;
    const [muted, setMuted] = useState(() => !!playerRef.current?.muted);
    useEffect(() => {
        setMuted(!!playerRef.current?.muted);
    }, [playerRef, settingsTick, reader.isPlaying]);
    useEffect(() => {
        const t = setInterval(() => setMuted(!!playerRef.current?.muted), 1000);
        return () => clearInterval(t);
    }, [playerRef]);

    return (
        <button
            type="button"
            id="muteNotice"
            className={`mute-notice${muted ? '' : ' hidden'}`}
            title="Audio is muted — tap to unmute (M)"
            onClick={() => {
                playerRef.current?.setMuted(false);
                setMuted(false);
                reader.bumpSettings();
            }}
        >
            <span className="mute-notice-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M11 5 6 9H2v6h4l5 4z" />
                    <line x1="22" y1="9" x2="16" y2="15" />
                    <line x1="16" y1="9" x2="22" y2="15" />
                </svg>
            </span>
            <span className="mute-notice-text">
                Audio is muted <span className="mute-notice-hint">Tap to unmute</span>
            </span>
        </button>
    );
}
