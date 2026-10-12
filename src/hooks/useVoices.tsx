import { useEffect, useMemo, useState } from 'react';
import { API } from '../lib/api';
import type { Voice } from '../lib/types';

export interface VoiceGroups {
    voices: Voice[];
    byEngine: [string, Voice[]][];
    serverDefault: string | null;
    loaded: boolean;
}

/**
 * The TTS backend's voice list, grouped by engine (Piper / Kokoro), plus the
 * server's configured default. Every voice picker in the app renders from this.
 * A missing TTS server is not an error here — the pickers just stay at
 * "Server default".
 */
export function useVoices(): VoiceGroups {
    const [voices, setVoices] = useState<Voice[]>([]);
    const [serverDefault, setServerDefault] = useState<string | null>(null);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const [list, config] = await Promise.all([API.getVoices(), API.getTtsConfig()]);
                if (cancelled) return;
                setVoices(list);
                setServerDefault(config?.defaultVoice ?? null);
            } catch (err) {
                console.warn('Could not load voices:', (err as Error).message);
            } finally {
                if (!cancelled) setLoaded(true);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    const byEngine = useMemo(() => {
        const map = new Map<string, Voice[]>();
        for (const v of voices) {
            const eng = v.engine || 'piper';
            if (!map.has(eng)) map.set(eng, []);
            map.get(eng)!.push(v);
        }
        return [...map.entries()];
    }, [voices]);

    return { voices, byEngine, serverDefault, loaded };
}

export function voiceLabel(v: Voice) {
    return v.gender && v.gender !== 'unknown' ? `${v.name || v.id} (${v.gender})` : v.name || v.id;
}

/** <optgroup> options shared by every voice picker. */
export function VoiceOptions({ byEngine }: { byEngine: [string, Voice[]][] }) {
    return (
        <>
            {byEngine.map(([engine, list]) => (
                <optgroup key={engine} label={engine}>
                    {list.map((v) => (
                        <option key={v.id} value={v.id}>
                            {voiceLabel(v)}
                        </option>
                    ))}
                </optgroup>
            ))}
        </>
    );
}
