/**
 * Phone-remote relay indicator (port of public/js/reader-remote-status.js).
 *
 * The relay (the Bookr_AndroidAppToControlPC project, its own server on :17674) is
 * optional and separate, so when it is down the phone simply stops working
 * with nothing on screen to say why. This puts a light in the reader header:
 * green when the relay answers /health, red when it does not, and a click
 * away from being restarted.
 *
 * The library backend does the checking and the restarting
 * (/api/remote-control/*). Those routes are localhost-only, so this indicator
 * only appears on the desktop — a reader opened from the phone over the LAN
 * does not get one. Hidden until the first answer says the relay is installed.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../../lib/api';
import { isLocalhost } from '../../lib/config';
import { RELAY_PORT } from '../../hooks/useRemoteBridge';

const POLL_MS = 20000;
const TOAST_MS = 4000;
const DEFAULT_PORT = RELAY_PORT;

interface RemoteState {
    installed: boolean;
    up: boolean | null;
    port: number | null;
    readers: number | null;
    busy: boolean;
}

const DOT_STYLE: React.CSSProperties = {
    display: 'inline-block',
    width: 8,
    height: 8,
    borderRadius: '50%',
    marginRight: 6,
    verticalAlign: 'middle',
    transition: 'background .2s',
};

const TOAST_STYLE: React.CSSProperties = {
    position: 'fixed',
    top: 56,
    right: 16,
    zIndex: 9999,
    maxWidth: 'min(380px, 80vw)',
    padding: '10px 13px',
    borderRadius: 10,
    font: '13px/1.45 system-ui, sans-serif',
    whiteSpace: 'pre-wrap',
    background: '#1b1e26',
    color: '#e8eaf0',
    border: '1px solid #2c313d',
    boxShadow: '0 6px 20px rgba(0,0,0,.35)',
};

export default function RemoteStatusButton() {
    const local = isLocalhost();
    const [state, setState] = useState<RemoteState>({ installed: false, up: null, port: null, readers: null, busy: false });
    const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);
    const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const stateRef = useRef(state);
    stateRef.current = state;

    const refresh = useCallback(async () => {
        try {
            const data = await API.getRemoteControlStatus();
            if (!data.installed) return; // no relay project on this machine
            setState((s) => ({ ...s, installed: true, up: !!data.up, port: data.port ?? null, readers: data.health?.readers ?? null }));
        } catch {
            /* not localhost, no route, or the backend is down: stay quiet */
        }
    }, []);

    useEffect(() => {
        if (!local) return;
        void refresh();
        const timer = setInterval(() => {
            if (document.visibilityState === 'visible') void refresh();
        }, POLL_MS);
        const onVis = () => {
            if (document.visibilityState === 'visible') void refresh();
        };
        document.addEventListener('visibilitychange', onVis);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onVis);
            clearTimeout(toastTimer.current);
        };
    }, [local, refresh]);

    const showToast = (text: string, ok: boolean) => {
        setToast({ text, ok });
        clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
    };

    const restart = async () => {
        if (stateRef.current.busy) return;
        setState((s) => ({ ...s, installed: true, busy: true }));
        let message = '';
        let up = false;
        try {
            const data = await API.restartRemoteControl();
            up = !!data.up;
            setState((s) => ({ ...s, up, port: data.port || s.port, readers: data.health?.readers ?? null, busy: false }));
            message = up ? `Phone remote is up on :${data.port}` : data.detail || data.error || 'the relay did not come up';
        } catch (err) {
            setState((s) => ({ ...s, up: false, busy: false }));
            message = String((err as Error)?.message || err);
        }
        showToast(message, up);
    };

    if (!local) return null;

    const where = state.port ? ` on :${state.port}` : '';
    const title = state.busy
        ? 'Restarting the phone remote relay…'
        : state.up
          ? `Phone remote${where} is up${Number.isFinite(state.readers) ? ` — ${state.readers} reader tab${state.readers === 1 ? '' : 's'} connected` : ''}.\nClick to open the remote page, Ctrl+click to restart the relay.`
          : `Phone remote${where} is DOWN — click to start it.`;
    const dot = state.busy ? '#e0a33e' : state.up ? '#3ecf8e' : state.up === null ? '#888' : '#e2555a';

    return (
        <>
            <button
                id="remoteStatusBtn"
                type="button"
                className="toc-toggle"
                style={{ display: state.installed ? undefined : 'none' }}
                title={title}
                onClick={(e) => {
                    if (state.up && !e.ctrlKey && !e.metaKey) {
                        window.open(`${location.protocol}//${location.hostname}:${state.port || DEFAULT_PORT}/`, '_blank', 'noopener');
                        return;
                    }
                    void restart();
                }}
            >
                <span style={{ ...DOT_STYLE, background: dot }} />
                <span>Remote</span>
            </button>
            {toast && (
                <div style={{ ...TOAST_STYLE, borderColor: toast.ok ? '#3ecf8e' : '#e2555a' }} role="status">
                    {toast.text}
                </div>
            )}
        </>
    );
}
