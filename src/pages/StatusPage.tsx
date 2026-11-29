import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusApi, type StatusBook } from '../lib/apiPages';
import { lib } from '../lib/config';
import { coverAt } from '../lib/covers';
import { Icon } from '../lib/icons';
import { usePageClass } from '../hooks/usePageClass';
import { confirmDialog } from '../lib/dialog';
import { appToast } from '../lib/toast';

// Library status: every book folder on disk with its size, source file,
// offline-audio coverage and whether the index knows about it. Port of
// public/status.html. Orphans (a folder without an index entry) can be
// removed from here.

type Row = StatusBook & { audioPct: number };
type SortKey = keyof Row;

const fmtBytes = (b?: number) => {
    if (!b) return '—';
    if (b >= 1024 * 1024 * 1024) return (b / 1024 ** 3).toFixed(2) + ' GB';
    if (b >= 1024 * 1024) return (b / 1024 ** 2).toFixed(1) + ' MB';
    if (b >= 1024) return (b / 1024).toFixed(0) + ' KB';
    return b + ' B';
};

const COLUMNS: { key: SortKey; label: string; num?: boolean }[] = [
    { key: 'title', label: 'Book' },
    { key: 'type', label: 'Type' },
    { key: 'pageCount', label: 'Pages', num: true },
    { key: 'audioPct', label: 'Offline audio' },
    { key: 'audioBytes', label: 'Audio size', num: true },
    { key: 'originalBytes', label: 'Source file', num: true },
    { key: 'totalBytes', label: 'Total size', num: true },
];

const SvgCheck = () => (
    <svg
        className="ico"
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="m4 12.5 5.2 5.5L20 6.5" />
    </svg>
);

function AudioCell({ b }: { b: Row }) {
    const a = b.audio || { status: 'none', total: 0, withAudio: 0 };
    const mv = a.multivoice ? (
        <span className="badge mv" title="Multi-voice audio present">
            MV
        </span>
    ) : null;
    if (a.status === 'full')
        return (
            <>
                <span className="badge full">
                    <SvgCheck /> full
                </span>
                {mv}
            </>
        );
    if (a.status === 'partial') {
        const needed = a.needed || a.total;
        const pct = needed ? Math.round((a.withAudio / needed) * 100) : 0;
        return (
            <>
                <span className="badge partial">
                    {a.withAudio} / {needed} ch ({pct}%)
                </span>
                {mv}
            </>
        );
    }
    return (
        <>
            <span className="badge none">—</span>
            {mv}
        </>
    );
}

function StateBadges({ b }: { b: Row }) {
    if (b.trashed)
        return (
            <>
                {' '}
                <span className="badge trashed" title="In trash">
                    trash
                </span>
            </>
        );
    if (!b.inLibrary)
        return (
            <>
                {' '}
                <span className="badge orphan" title="Folder on disk but not in the library index">
                    orphan
                </span>
            </>
        );
    return null;
}

export default function StatusPage() {
    usePageClass('status');
    const [books, setBooks] = useState<Row[]>([]);
    const [totalBytes, setTotalBytes] = useState(0);
    const [loaded, setLoaded] = useState(false);
    const [sortKey, setSortKey] = useState<SortKey>('totalBytes');
    const [sortDir, setSortDir] = useState<1 | -1>(-1);
    const [removing, setRemoving] = useState(false);

    const load = useCallback(async () => {
        const data = await StatusApi.load();
        setTotalBytes(data.totalBytes);
        setBooks(
            data.books.map((b) => ({
                ...b,
                audioPct: b.audio && b.audio.needed ? b.audio.withAudio / b.audio.needed : b.audio && b.audio.status === 'full' ? 1 : 0,
            })),
        );
        setLoaded(true);
    }, []);

    useEffect(() => {
        document.title = 'Library Status - Bkr2';
        void load();
    }, [load]);

    const sorted = useMemo(
        () =>
            [...books].sort((a, b) => {
                const va = a[sortKey];
                const vb = b[sortKey];
                if (typeof va === 'string') return sortDir * va.localeCompare(String(vb ?? ''));
                return sortDir * ((Number(va) || 0) - (Number(vb) || 0));
            }),
        [books, sortKey, sortDir],
    );

    const sortBy = (key: SortKey) => {
        if (sortKey === key) setSortDir((d) => (d === 1 ? -1 : 1));
        else {
            setSortKey(key);
            setSortDir(key === 'title' || key === 'type' ? 1 : -1);
        }
    };

    const orphans = books.filter((b) => !b.inLibrary && !b.trashed);
    const orphanBytes = orphans.reduce((s, b) => s + b.totalBytes, 0);
    const maxBytes = Math.max(...books.map((b) => b.totalBytes), 1);
    const audioTotal = books.reduce((s, b) => s + (b.audioBytes || 0), 0);
    const originalTotal = books.reduce((s, b) => s + (b.originalBytes || 0), 0);

    const removeOrphans = async () => {
        const names = orphans.map((b) => `  • ${b.title} (${fmtBytes(b.totalBytes)})`).join('\n');
        if (!await confirmDialog(`Permanently delete ${orphans.length} orphaned folder(s)?\n\n${names}\n\nThis cannot be undone.`)) return;
        setRemoving(true);
        try {
            const result = await StatusApi.removeOrphans();
            appToast(`Removed ${result.removed.length} folder(s), freed ${fmtBytes(result.freedBytes)}.`);
        } catch (err) {
            appToast('Failed: ' + (err as Error).message);
        }
        setRemoving(false);
        void load();
    };

    return (
        <div className="wrap">
            <div className="top">
                <h1>
                    <svg
                        className="ico"
                        width="22"
                        height="22"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                    >
                        <path d="M4 5v14" />
                        <path d="M8 4v16" />
                        <rect x="11" y="4" width="4" height="16" rx="1" />
                        <path d="m17.5 5.2 3 14.4" />
                    </svg>{' '}
                    Library Status
                </h1>
                <Link to="/library">← Library</Link>
                <Link to="/upload">+ Upload</Link>
                <span id="summary" className="summary">
                    {loaded && `${books.length} folders · ${fmtBytes(totalBytes)} on disk${orphans.length ? ` · ${orphans.length} orphaned` : ''}`}
                </span>
                {orphans.length > 0 && (
                    <button id="removeOrphansBtn" className="danger-btn" disabled={removing} onClick={removeOrphans}>
                        <Icon name="trash" size={15} /> Remove {orphans.length} orphan
                        {orphans.length === 1 ? '' : 's'} ({fmtBytes(orphanBytes)})
                    </button>
                )}
            </div>
            {!loaded ? (
                <div id="content" className="loading">
                    Loading…
                </div>
            ) : (
                <div id="content">
                    <table>
                        <thead>
                            <tr>
                                {COLUMNS.map((c) => (
                                    <th key={c.key} className={c.num ? 'num' : ''} data-key={c.key} onClick={() => sortBy(c.key)}>
                                        {c.label} <span className="arrow">{sortKey === c.key ? (sortDir < 0 ? '▼' : '▲') : ''}</span>
                                    </th>
                                ))}
                                <th>Share</th>
                                <th></th>
                            </tr>
                        </thead>
                        <tbody>
                            {sorted.map((b) => (
                                <tr key={b.id}>
                                    <td className="title">
                                        <div className="book-cell">
                                            <img
                                                className="cover"
                                                loading="lazy"
                                                alt=""
                                                src={coverAt(lib(`/library/${encodeURIComponent(b.id)}/cover.jpg`), 34) || ''}
                                                onError={(e) => {
                                                    (e.currentTarget as HTMLImageElement).style.visibility = 'hidden';
                                                }}
                                            />
                                            <div>
                                                <Link to={`/reader/${encodeURIComponent(b.id)}`}>{b.title}</Link>
                                                <StateBadges b={b} />
                                                <div className="author">{b.author || ''}</div>
                                            </div>
                                        </div>
                                    </td>
                                    <td>{b.type ? b.type.toUpperCase() : <span className="muted">?</span>}</td>
                                    <td className="num">{b.pageCount || <span className="muted">—</span>}</td>
                                    <td>
                                        <AudioCell b={b} />
                                    </td>
                                    <td className="num">{fmtBytes(b.audioBytes)}</td>
                                    <td className="num">{fmtBytes(b.originalBytes)}</td>
                                    <td className="num">{fmtBytes(b.totalBytes)}</td>
                                    <td>
                                        <div className="bar">
                                            <div
                                                style={{
                                                    width: `${Math.round((100 * b.totalBytes) / maxBytes)}%`,
                                                }}
                                            ></div>
                                        </div>
                                    </td>
                                    <td>
                                        <button
                                            className="open-btn"
                                            data-id={encodeURIComponent(b.id)}
                                            title="Open folder in file explorer"
                                            onClick={() => void StatusApi.openFolder(b.id).catch(() => {})}
                                        >
                                            <Icon name="folder" size={15} />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                        <tfoot>
                            <tr>
                                <td>{books.length} book folders</td>
                                <td></td>
                                <td></td>
                                <td>{books.filter((b) => b.audio && b.audio.status === 'full').length} with full audio</td>
                                <td className="num">{fmtBytes(audioTotal)}</td>
                                <td className="num">{fmtBytes(originalTotal)}</td>
                                <td className="num">{fmtBytes(totalBytes)}</td>
                                <td></td>
                                <td></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            )}
        </div>
    );
}
