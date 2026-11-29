// Tracking import jobs by id, ported from the `ImportJobs.track()` half of
// pojo's js/import-jobs.js. The floating panel (ImportJobsPanel) does its own
// listing; this store exists for pages that start an import and want to know
// when the job exposes a book, finishes or fails:
//
//   ImportJobs.track(jobId, { onUpdate, onBook, onDone, onFail })
//
// onBook fires the first time the job exposes a book — for fast-open imports
// that is while conversion is still running. The store polls /api/jobs every
// 2 s while a tracked job is active (15 s otherwise, until nothing is
// tracked), so it costs nothing when no page is waiting on an import.

import { useSyncExternalStore } from 'react';
import { API } from '../lib/api';
import type { ImportJob } from '../lib/types';

export type { ImportJob };

export interface ImportJobHandlers {
    onUpdate?: (job: ImportJob) => void;
    onBook?: (job: ImportJob) => void;
    onDone?: (job: ImportJob) => void;
    onFail?: (job: ImportJob) => void;
}

const POLL_ACTIVE_MS = 2000;
const POLL_IDLE_MS = 15000;

export const isActiveJob = (j: ImportJob) => j.status === 'queued' || j.status === 'running';

export function jobStateText(j: ImportJob): string {
    if (j.status === 'queued') return j.queuePosition && j.queuePosition > 1 ? `Queued — #${j.queuePosition} in line` : 'Queued';
    if (j.status === 'running') {
        if (j.partial && j.book) return j.step ? `Further processing — ${j.step}` : 'Further processing…';
        return j.step || 'Converting…';
    }
    if (j.status === 'done') return 'Done';
    if (j.status === 'failed') return j.error ? `Failed: ${j.error}` : 'Failed';
    if (j.status === 'timeout') return 'Timed out';
    if (j.status === 'cancelled') return 'Cancelled';
    return j.status;
}

const tracked = new Map<string, ImportJobHandlers>();
const bookNotified = new Set<string>();
const listeners = new Set<() => void>();
let jobs: ImportJob[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let polling = false;

function notify() {
    for (const fn of listeners) fn();
}

function dispatch() {
    for (const j of jobs) {
        const cbs = tracked.get(j.id);
        if (!cbs) continue;
        try {
            cbs.onUpdate?.(j);
            if (j.book && !bookNotified.has(j.id)) {
                bookNotified.add(j.id);
                cbs.onBook?.(j);
            }
            if (j.status === 'done') {
                tracked.delete(j.id);
                cbs.onDone?.(j);
            } else if (!isActiveJob(j)) {
                tracked.delete(j.id);
                cbs.onFail?.(j);
            }
        } catch (e) {
            console.error('import-jobs callback:', e);
        }
    }
}

async function refresh() {
    try {
        const data = await API.getImportJobs();
        jobs = data.jobs || [];
        dispatch();
        notify();
    } catch {
        /* transient — keep the last view */
    }
}

async function poll() {
    if (timer) clearTimeout(timer);
    timer = null;
    polling = true;
    await refresh();
    if (tracked.size === 0) {
        polling = false;
        return;
    }
    const anyActive = jobs.some((j) => tracked.has(j.id) && isActiveJob(j));
    timer = setTimeout(poll, anyActive ? POLL_ACTIVE_MS : POLL_IDLE_MS);
}

export const ImportJobs = {
    /** Follow a job: handlers fire as the poll sees it change. */
    track(jobId: string, callbacks: ImportJobHandlers = {}) {
        tracked.set(jobId, callbacks);
        poll();
    },
    untrack(jobId: string) {
        tracked.delete(jobId);
    },
    /** Poll now rather than waiting for the next tick. */
    refresh() {
        return polling ? poll() : refresh();
    },
    /** The last list the store saw. */
    jobs: () => jobs,
};

function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
}

/** The jobs the store last saw; re-renders on every poll while something is tracked. */
export function useImportJobs(): ImportJob[] {
    return useSyncExternalStore(subscribe, () => jobs, () => jobs);
}
