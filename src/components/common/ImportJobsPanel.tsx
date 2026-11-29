import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { API } from '../../lib/api';
import { store } from '../../lib/storage';
import type { ImportJob } from '../../lib/types';
import { confirmDialog } from '../../lib/dialog';

// Floating import-jobs panel. Port of public/js/import-jobs.js. Include on
// any page; it polls /api/jobs and shows every queued/running import with
// the step it is on, so an upload is never an indefinite wait. Finished jobs
// stay listed until dismissed if they were seen active by this page (old
// history is not resurfaced).

const POLL_ACTIVE_MS = 2000;
const POLL_IDLE_MS = 15000;

const isActive = (j: ImportJob) => j.status === 'queued' || j.status === 'running';

export function importJobStateText(j: ImportJob): string {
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

export default function ImportJobsPanel({ watch = [] }: { watch?: string[] }) {
    const [jobs, setJobs] = useState<ImportJob[]>([]);
    const [collapsed, setCollapsed] = useState(() => store.get('import-jobs-collapsed') === '1');
    const [, bump] = useState(0);
    const seen = useRef(new Set<string>());
    const dismissed = useRef(new Set<string>());
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const refresh = useCallback(async () => {
        try {
            const data = await API.getImportJobs();
            const list = data.jobs || [];
            for (const j of list) if (isActive(j) || watch.includes(j.id)) seen.current.add(j.id);
            setJobs(list);
            return list;
        } catch {
            return null; // transient — keep the last view
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [watch.join(',')]);

    useEffect(() => {
        let alive = true;
        const poll = async () => {
            const list = await refresh();
            if (!alive) return;
            const anyActive = (list || []).some(isActive) || watch.length > 0;
            timer.current = setTimeout(poll, anyActive ? POLL_ACTIVE_MS : POLL_IDLE_MS);
        };
        void poll();
        return () => {
            alive = false;
            if (timer.current) clearTimeout(timer.current);
        };
    }, [refresh, watch.length]);

    const shown = jobs.filter((j) => !dismissed.current.has(j.id) && (isActive(j) || seen.current.has(j.id)));
    if (!shown.length) return null;
    const active = shown.filter(isActive).length;

    return (
        <div className="impjobs">
            <div
                className="impjobs-head"
                onClick={() => {
                    const next = !collapsed;
                    setCollapsed(next);
                    store.set('import-jobs-collapsed', next ? '1' : '0');
                }}
            >
                {active > 0 && <span className="impjobs-spin" />}
                <span className="impjobs-title">{active ? `Imports (${active} running)` : 'Imports'}</span>
                <span className="impjobs-chevron">{collapsed ? '▸' : '▾'}</span>
            </div>
            {!collapsed && (
                <div className="impjobs-list">
                    {shown.map((j, i) => {
                        const text = importJobStateText(j);
                        return (
                            <div key={j.id} className="impjobs-row">
                                <span className="impjobs-num">{i + 1}</span>
                                <div className="impjobs-info">
                                    <div className="impjobs-name" title={j.label}>
                                        {j.label}
                                    </div>
                                    <div
                                        className={`impjobs-state${j.status === 'done' ? ' ok' : ''}${j.status === 'failed' || j.status === 'timeout' ? ' err' : ''}`}
                                        title={text}
                                    >
                                        {text}
                                    </div>
                                </div>
                                {j.book && (
                                    <Link className="impjobs-open" to={`/reader/${j.book.slug || encodeURIComponent(j.book.id)}`}>
                                        Open
                                    </Link>
                                )}
                                {isActive(j) ? (
                                    <button
                                        type="button"
                                        className="impjobs-x"
                                        title="Cancel this import"
                                        onClick={async () => {
                                            if (!await confirmDialog(`Cancel importing "${j.label}"?`)) return;
                                            await API.cancelImport(j.id).catch(() => undefined);
                                            void refresh();
                                        }}
                                    >
                                        ×
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="impjobs-x"
                                        title="Dismiss"
                                        onClick={() => {
                                            dismissed.current.add(j.id);
                                            bump((n) => n + 1);
                                        }}
                                    >
                                        ×
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
