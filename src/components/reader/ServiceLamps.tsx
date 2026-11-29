import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../../lib/api';
import { tts } from '../../lib/config';
import { appToast } from '../../lib/toast';

type Service = 'tts' | 'kokoro';
type Compute = 'gpu' | 'cpu';
type Lamp = 'up' | 'down' | 'busy' | 'unknown';

interface Health {
    tts: Lamp;
    /** null: Kokoro is not enabled on this TTS server, so no lamp. */
    kokoro: Lamp | null;
}

const POLL_MS = 20000;
/** How long a restart may take before the lamp gives up waiting (Kokoro loads its model in ~15 s). */
const RESTART_WAIT_MS = 45000;

async function probe(): Promise<Health> {
    try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 4000);
        const res = await fetch(tts('/api/health?probe=1'), { signal: ctl.signal });
        clearTimeout(t);
        if (!res.ok) return { tts: 'down', kokoro: null };
        const info = (await res.json()) as { engines?: { id: string; enabled: boolean; up?: boolean }[] };
        const k = info.engines?.find((e) => e.id === 'kokoro');
        return { tts: 'up', kokoro: k?.enabled ? (k.up === false ? 'down' : 'up') : null };
    } catch {
        // TTS server unreachable: Kokoro's state is unknown, keep its lamp but dim.
        return { tts: 'down', kokoro: 'unknown' };
    }
}

const LABEL: Record<Service, string> = { tts: 'TTS server', kokoro: 'Kokoro voices' };

/**
 * Two small status lamps in the transport bar: the TTS server and the Kokoro
 * voice engine behind it. Polled every 20 s while the tab is visible; clicking
 * a lamp restarts (or starts) that service. Beside them a GPU / CPU switch
 * picks which Kokoro container runs (CPU mode shuts the video-card one down).
 * Localhost only, like the endpoints.
 */
export default function ServiceLamps() {
    const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    const [health, setHealth] = useState<Health>({ tts: 'unknown', kokoro: null });
    const [busy, setBusy] = useState<Service | null>(null);
    const busyRef = useRef<Service | null>(null);
    /** Which Kokoro container is (or will be) running: the video card's or the CPU one. */
    const [compute, setCompute] = useState<Compute | null>(null);

    const refresh = useCallback(async () => {
        if (busyRef.current) return;
        const [h, c] = await Promise.all([probe(), API.getKokoroCompute().catch(() => null)]);
        setHealth(h);
        setCompute(c?.mode ?? null);
    }, []);

    useEffect(() => {
        if (!local) return;
        void refresh();
        const id = setInterval(() => {
            if (document.visibilityState === 'visible') void refresh();
        }, POLL_MS);
        const onVis = () => document.visibilityState === 'visible' && void refresh();
        document.addEventListener('visibilitychange', onVis);
        return () => {
            clearInterval(id);
            document.removeEventListener('visibilitychange', onVis);
        };
    }, [local, refresh]);

    if (!local) return null;

    const restart = (service: Service) => {
        const state = service === 'tts' ? health.tts : health.kokoro;
        if (state === 'up' && !window.confirm(`Restart the ${LABEL[service]}? Playback stops for a few seconds.`)) return;
        void runAndWait(service, () => API.restartSpeechService(service));
    };

    const switchCompute = () => {
        const to: Compute = compute === 'cpu' ? 'gpu' : 'cpu';
        const msg =
            to === 'cpu'
                ? 'Switch Kokoro voices to the CPU? This shuts down the video-card engine and frees the card. Same voices, slower to render.'
                : 'Switch Kokoro voices to the video card? This stops the CPU engine.';
        if (!window.confirm(msg)) return;
        void runAndWait('kokoro', async () => {
            await API.setKokoroCompute(to);
            setCompute(to);
        });
    };

    /** Run a start/restart action, then poll until the service answers (or time runs out). */
    const runAndWait = async (service: Service, action: () => Promise<unknown>) => {
        if (busyRef.current) return;
        busyRef.current = service;
        setBusy(service);
        try {
            await action();
            // Let the old process go before polling, or the first probe sees it still up.
            await new Promise((r) => setTimeout(r, 1500));
            const deadline = Date.now() + RESTART_WAIT_MS;
            let h = await probe();
            while ((service === 'tts' ? h.tts : h.kokoro) !== 'up' && Date.now() < deadline) {
                await new Promise((r) => setTimeout(r, 1000));
                h = await probe();
            }
            setHealth(h);
            const ok = (service === 'tts' ? h.tts : h.kokoro) === 'up';
            appToast(ok ? `${LABEL[service]} is up` : `${LABEL[service]} did not come back — see tts.log`);
        } catch (err) {
            appToast((err as Error).message);
            setHealth(await probe());
        } finally {
            busyRef.current = null;
            setBusy(null);
        }
    };

    const lamp = (service: Service, state: Lamp) => {
        const shown: Lamp = busy === service ? 'busy' : state;
        const word = { up: 'running', down: 'not running', busy: 'restarting…', unknown: 'unknown' }[shown];
        const action = shown === 'busy' ? '' : shown === 'up' ? ' — click to restart' : ' — click to start';
        return (
            <button
                key={service}
                type="button"
                className={`service-lamp lamp-${shown}`}
                title={`${LABEL[service]}: ${word}${action}`}
                aria-label={`${LABEL[service]}: ${word}`}
                disabled={!!busy}
                onClick={(e) => {
                    e.stopPropagation();
                    e.currentTarget.blur();
                    restart(service);
                }}
            >
                <i className="lamp-dot" aria-hidden="true" />
            </button>
        );
    };

    return (
        <span className="service-lamps">
            {lamp('tts', health.tts)}
            {health.kokoro && lamp('kokoro', health.kokoro)}
            {health.kokoro && compute && (
                <button
                    type="button"
                    className={`compute-toggle compute-${compute}`}
                    title={
                        compute === 'gpu'
                            ? 'Kokoro voices run on the video card — click to switch to the CPU (shuts down the video-card engine)'
                            : 'Kokoro voices run on the CPU — click to switch to the video card'
                    }
                    disabled={!!busy}
                    onClick={(e) => {
                        e.stopPropagation();
                        e.currentTarget.blur();
                        switchCompute();
                    }}
                >
                    {compute.toUpperCase()}
                </button>
            )}
        </span>
    );
}
