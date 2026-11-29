/**
 * "Is the AI server up?" — one piece of state, shown in every place that
 * needs it. Port of public/js/ai-status.js.
 *
 * Summaries, Reports, the Learn pass and the Ask box all run through the same
 * ClaudeInBrowserSocket server, so when it is down they all fail together and
 * for the same reason. Rather than each feature discovering that on its own,
 * they mount <AiStatusPill> (components/reader/AiStatusPill.tsx), which reads
 * this module-level store through useSyncExternalStore.
 *
 * The state is shared: starting the server from the Ask dialog turns the
 * Summary sidebar's pill green too, and a job that dies with `socket-down`
 * marks it down everywhere without waiting for a poll.
 */

import { useSyncExternalStore } from 'react';
import { API } from './api';

export interface AiState {
    /** null until first asked — "Checking…" rather than a wrong "offline". */
    up: boolean | null;
    canStart: boolean;
    url: string;
    dir: string;
    error: string | null;
    starting: boolean;
}

/** How long a status answer is trusted before another fetch is worth it. */
export const AI_STATUS_FRESH_MS = 15_000;

let state: AiState = { up: null, canStart: true, url: '', dir: '', error: null, starting: false };
let inFlight: Promise<AiState> | null = null;
let checkedAt = 0;
const listeners = new Set<() => void>();

function set(patch: Partial<AiState>) {
    state = { ...state, ...patch };
    for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
}

export function getAiState(): AiState {
    return state;
}

/** Ask the server now (cached for AI_STATUS_FRESH_MS unless forced). */
export async function refreshAiStatus(force = false): Promise<AiState> {
    if (!force && Date.now() - checkedAt < AI_STATUS_FRESH_MS && state.up !== null) return state;
    if (inFlight) return inFlight;
    inFlight = (async () => {
        try {
            const data = await API.getAiStatus();
            checkedAt = Date.now();
            set({
                up: !!data.up,
                canStart: data.canStart !== false,
                url: data.url ?? '',
                dir: data.dir ?? '',
                error: null,
            });
        } catch {
            // The reader's own host is unreachable — say nothing rather than
            // blaming the AI server for it.
            set({ up: null });
        } finally {
            inFlight = null;
        }
        return state;
    })();
    return inFlight;
}

export async function startAi(): Promise<AiState> {
    if (state.starting) return state;
    set({ starting: true });
    try {
        const data = await API.startAi();
        checkedAt = Date.now();
        set({
            up: !!data.up,
            canStart: data.canStart !== false,
            url: data.url ?? state.url,
            dir: data.dir ?? state.dir,
            error: data.error ?? null,
        });
    } catch (err) {
        set({ up: false, error: (err as Error).message || 'Could not reach this app to start it.' });
    } finally {
        set({ starting: false });
    }
    return state;
}

/** A job just failed with code 'socket-down' — no need to poll to know. */
export function markAiDown(error?: string | null) {
    checkedAt = Date.now();
    set({ up: false, error: error || state.error });
}

export function markAiUp() {
    checkedAt = Date.now();
    set({ up: true, error: null });
}

/** The shared state, live. Does not fetch — the pill does that on mount. */
export function useAiStatus(): AiState {
    return useSyncExternalStore(subscribe, getAiState, getAiState);
}

/** The pill's class suffix, label and tooltip for a state — pure, for tests. */
export function describeAiState(s: AiState): { cls: 'up' | 'down' | 'unknown' | 'starting'; label: string; title: string; canStart: boolean } {
    const cls = s.starting ? 'starting' : s.up === null ? 'unknown' : s.up ? 'up' : 'down';
    const label = s.starting ? 'Starting…' : s.up === null ? 'Checking…' : s.up ? 'AI online' : 'AI offline';
    const title =
        s.up === false && s.dir
            ? s.error || `Nothing is listening on ${s.url}. Start it with: cd ${s.dir} && node server.js`
            : s.up
              ? `The AI server is running at ${s.url}`
              : 'Checking the AI server…';
    return { cls, label, title, canStart: s.up === false && !s.starting && s.canStart };
}

/** Test seam: put the store back to its initial state. */
export function _resetAiStatusForTests() {
    state = { up: null, canStart: true, url: '', dir: '', error: null, starting: false };
    inFlight = null;
    checkedAt = 0;
}
