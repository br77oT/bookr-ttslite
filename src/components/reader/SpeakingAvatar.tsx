import { useEffect, useRef, useState } from 'react';
import { API } from '../../lib/api';
import { AvatarStyle } from '../../lib/config';
import { store } from '../../lib/storage';

export type SpeakingAvatarMode = 'off' | 'float' | 'stack';

const SPEAKING_STACK_DEPTH = 4;

/**
 * "Who's speaking" HUD during multivoice playback.
 *
 *  - 'float': the current speaker's avatar floats at the bottom, hidden on
 *    narrator sentences;
 *  - 'stack': the last few speakers as a row of cards, newest on the right.
 *
 * The deck is reconciled rather than rebuilt: a speaker already on it keeps its
 * card (merely re-ordered), so the row doesn't blink on every sentence.
 */
export function useSpeakingAvatar(bookId: string, speaker: string | null, playing: boolean, multivoiceOn: boolean) {
    const [mode, setModeState] = useState<SpeakingAvatarMode>(() => {
        // Migrate the old boolean setting: 'true' meant the float was on.
        const stored = store.get('reader-speaking-avatar-mode');
        if (stored === 'float' || stored === 'stack' || stored === 'off') return stored;
        return store.getBool('reader-speaking-avatar') ? 'float' : 'off';
    });
    const [large, setLarge] = useState(() => store.getBool('reader-speaking-avatar-large'));
    const [avatars, setAvatars] = useState<Record<string, string>>({});
    const [stack, setStack] = useState<string[]>([]);
    const [preview, setPreview] = useState<{ name: string; seed: number }[]>([]);
    const loaded = useRef(false);

    useEffect(() => {
        if (loaded.current || mode === 'off') return;
        loaded.current = true;
        void API.getCharacterAvatars(bookId).then(setAvatars);
    }, [bookId, mode]);

    // A new speaker pushes in at the right end; a returning speaker moves back
    // there. Narrator sentences leave the deck as-is but drop the highlight.
    useEffect(() => {
        if (mode !== 'stack') return;
        const isDialogue = !!speaker && speaker !== 'Narrator';
        if (!isDialogue) return;
        setStack((prev) => {
            if (prev[0] === speaker) return prev;
            const next = prev.filter((n) => n !== speaker);
            next.unshift(speaker!);
            return next.slice(0, SPEAKING_STACK_DEPTH);
        });
    }, [speaker, mode]);

    const setMode = (m: SpeakingAvatarMode) => {
        setModeState(m);
        store.set('reader-speaking-avatar-mode', m);
        if (m === 'stack') setStack([]);
        setPreview([]);
    };

    const cycle = () => setMode(mode === 'off' ? 'float' : mode === 'float' ? 'stack' : 'off');

    const toggleSize = () => {
        const next = !large;
        setLarge(next);
        store.set('reader-speaking-avatar-large', next);
    };

    const srcFor = (name: string) => avatars[name] || AvatarStyle.url(bookId, name);

    const refreshAvatars = () => void API.getCharacterAvatars(bookId).then(setAvatars);

    // Debug preview: each click adds one random speaker (1 → 4), then clears.
    // Names are random per run so the generated avatars differ each cycle.
    const FIRST = ['Ada', 'Bram', 'Cleo', 'Dmitri', 'Esme', 'Frida', 'Gus', 'Hana', 'Ivo', 'Juno', 'Kiro', 'Lena', 'Mira', 'Nils', 'Otto', 'Pia'];
    const LAST = ['Vance', 'Okoro', 'Reyes', 'Lindqvist', 'Bello', 'Ashworth', 'Ferrara', 'Nakamura', 'Duval', 'Sorenson'];
    const previewDeck = () => {
        if (preview.length >= SPEAKING_STACK_DEPTH) {
            setPreview([]);
            return;
        }
        const pick = () => `${FIRST[Math.floor(Math.random() * FIRST.length)]} ${LAST[Math.floor(Math.random() * LAST.length)]}`;
        let name = pick();
        while (preview.some((c) => c.name === name)) name = pick();
        setPreview([{ name, seed: Math.floor(Math.random() * 1e6) }, ...preview]);
    };

    const visible = multivoiceOn && playing && mode !== 'off';

    return { mode, cycle, large, toggleSize, stack, preview, previewDeck, srcFor, visible, speaker, refreshAvatars };
}

export default function SpeakingAvatar({ hud }: { hud: ReturnType<typeof useSpeakingAvatar> }) {
    const { mode, large, stack, preview, srcFor, visible, speaker, toggleSize } = hud;

    // The preview deck is deliberately independent of playback — it's a debug
    // affordance, so it shows whenever cards have been added.
    if (preview.length) {
        return (
            <div className={`speaking-avatar-stack${large ? ' large' : ''}`} title="Click to switch between small and large" onClick={toggleSize}>
                {preview.map((c, idx) => (
                    <div key={c.name} className={`speaking-card${idx === 0 ? ' speaking' : ''}`} data-speaker={c.name}>
                        <img src={`${AvatarStyle.url('', `${c.name} ${c.seed}`)}`} alt={c.name} />
                        <span className="speaking-card-name">{c.name}</span>
                    </div>
                ))}
            </div>
        );
    }

    if (!visible) return null;

    if (mode === 'stack') {
        if (!stack.length) return null;
        const isDialogue = !!speaker && speaker !== 'Narrator';
        return (
            <div className={`speaking-avatar-stack${large ? ' large' : ''}`} title="Click to switch between small and large" onClick={toggleSize}>
                {stack.map((name, idx) => (
                    <div key={name} className={`speaking-card${idx === 0 && isDialogue ? ' speaking' : ''}`} data-speaker={name}>
                        <img src={srcFor(name)} alt={name} />
                        <span className="speaking-card-name">{name}</span>
                    </div>
                ))}
            </div>
        );
    }

    if (!speaker || speaker === 'Narrator') return null;
    return (
        <div className={`speaking-avatar-float${large ? ' large' : ''}`} title="Click to switch between small and large" onClick={toggleSize}>
            <span className="speaking-avatar-img">
                <img src={srcFor(speaker)} alt={speaker} />
            </span>
            <span className="speaking-avatar-name">{speaker}</span>
        </div>
    );
}
