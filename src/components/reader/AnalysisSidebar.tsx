/**
 * Analysis panel — an extended structural analysis of the book, on the right
 * rail. One row per chapter: words, pages, reading time, sections, code
 * listings and pictures, then a Total and an Average row.
 *
 * Words and pages come with the book; code, pictures and (where the contents
 * doesn't cover a chapter) sections are counted from each chapter's HTML,
 * fetched once per book the first time the panel opens.
 */

import { useEffect, useMemo, useState } from 'react';
import { API } from '../../lib/api';
import { store } from '../../lib/storage';
import {
    ANALYSIS_FIELDS,
    averages,
    buildRows,
    countChapterHtml,
    fmtMinutes,
    mainChapters,
    READING_WPM,
    totals,
    WORDS_PER_PAGE,
    type AnalysisField,
    type ChapterCounts,
} from '../../lib/bookAnalysis';
import type { Book } from '../../lib/types';
import { LearnRailButton } from './LearnRail';
import PanelClose from './PanelClose';

const ICON = (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="16" rx="1.5" />
        <path d="M3 9h18" />
        <path d="M9 9v11" />
        <path d="M15 9v11" />
    </svg>
);

const HEAD: Record<AnalysisField, string> = { words: 'Words', pages: 'Pages', minutes: 'Read', sections: 'Sections', paragraphs: 'Paras', code: 'Code', pictures: 'Pictures' };

/** Counts per book id, so reopening the panel (or the book) doesn't refetch. */
const cache = new Map<string, Map<number, ChapterCounts>>();

function fmt(field: AnalysisField, v: number, decimals = 0): string {
    if (field === 'minutes') return fmtMinutes(v);
    return v.toLocaleString('en-US', { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
}

export default function AnalysisSidebar({ open, book, onNavigate }: { open: boolean; book: Book | null; onNavigate: (chapterIndex: number, sentenceIndex: number) => void }) {
    const bookId = book?.id || '';
    const chapters = useMemo(() => book?.chapters || [], [book]);
    const [counts, setCounts] = useState<Map<number, ChapterCounts> | null>(() => cache.get(bookId) ?? null);
    const [progress, setProgress] = useState(0);
    const [error, setError] = useState('');
    const [onlyMain, setOnlyMain] = useState(() => store.get('analysis-main-only') !== '0');

    useEffect(() => {
        if (!open || !bookId || !chapters.length) return;
        const hit = cache.get(bookId);
        if (hit) {
            setCounts(hit);
            return;
        }
        let cancelled = false;
        setCounts(null);
        setError('');
        setProgress(0);
        const todo = chapters.filter((c) => (c.wordCount ?? 0) > 0).map((c) => c.index);
        const out = new Map<number, ChapterCounts>();
        let done = 0;
        (async () => {
            // A few at a time: a book is tens of chapters of a few hundred KB each
            const queue = [...todo];
            const worker = async () => {
                while (queue.length && !cancelled) {
                    const i = queue.shift()!;
                    try {
                        const ch = await API.getChapter(bookId, i);
                        out.set(i, countChapterHtml(ch.content || ''));
                    } catch {
                        out.set(i, { paragraphs: 0, code: 0, pictures: 0, headings: 0 });
                    }
                    done++;
                    if (!cancelled) setProgress(done / todo.length);
                }
            };
            await Promise.all([worker(), worker(), worker(), worker()]);
            if (cancelled) return;
            cache.set(bookId, out);
            setCounts(out);
        })().catch((e) => !cancelled && setError(String((e as Error)?.message || e)));
        return () => {
            cancelled = true;
        };
    }, [open, bookId, chapters]);

    const allRows = useMemo(() => (counts ? buildRows(chapters, book?.toc, counts) : []), [counts, chapters, book?.toc]);
    const rows = useMemo(() => (onlyMain ? mainChapters(allRows) : allRows), [allRows, onlyMain]);
    const sum = useMemo(() => totals(rows), [rows]);
    const avg = useMemo(() => averages(rows), [rows]);
    const estimated = rows.some((r) => r.pagesEstimated);

    return (
        <aside id="analysisSidebar" className={`analysis-sidebar${open ? '' : ' hidden'}`} aria-label="Book analysis">
            <div className="sidebar-header">
                <PanelClose />
                <span className="analysis-title">
                    {ICON} Analysis
                </span>
                <label className="analysis-main-toggle" title="Leave out front and back matter (praise, title page, index, colophon) so the averages are about the chapters themselves">
                    <input
                        type="checkbox"
                        checked={onlyMain}
                        onChange={(e) => {
                            setOnlyMain(e.target.checked);
                            store.set('analysis-main-only', e.target.checked ? '1' : '0');
                        }}
                    />
                    Chapters only
                </label>
                <span className="sidebar-count">{rows.length ? `(${rows.length} of ${allRows.length})` : ''}</span>
            </div>
            <div className="analysis-body">
                {error && <p className="analysis-note is-bad">Couldn't analyse this book: {error}</p>}
                {!counts && !error && <p className="analysis-note">Reading the chapters… {Math.round(progress * 100)}%</p>}
                {counts && rows.length === 0 && <p className="analysis-note">No chapters with text in this book.</p>}
                {counts && rows.length > 0 && (
                    <table className="analysis-table">
                        <thead>
                            <tr>
                                <th className="col-num">#</th>
                                <th className="col-title">Chapter</th>
                                {ANALYSIS_FIELDS.map((f) => (
                                    <th key={f}>
                                        {HEAD[f]}
                                        {f === 'pages' && estimated ? '*' : ''}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r, i) => (
                                <tr key={r.index} onClick={() => onNavigate(r.index, 0)} title={`Go to ${r.title}`}>
                                    <td className="col-num">{i + 1}</td>
                                    <td className="col-title">{r.title}</td>
                                    {ANALYSIS_FIELDS.map((f) => (
                                        <td key={f} className={r[f] === 0 && f !== 'minutes' ? 'is-zero' : ''}>
                                            {fmt(f, r[f])}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                        <tfoot>
                            <tr className="analysis-total">
                                <td />
                                <td className="col-title">Total</td>
                                {ANALYSIS_FIELDS.map((f) => (
                                    <td key={f}>{fmt(f, sum[f])}</td>
                                ))}
                            </tr>
                            <tr className="analysis-avg">
                                <td />
                                <td className="col-title">Avg</td>
                                {ANALYSIS_FIELDS.map((f) => (
                                    <td key={f}>{fmt(f, avg[f], f === 'minutes' || f === 'words' || f === 'pages' ? 0 : 1)}</td>
                                ))}
                            </tr>
                        </tfoot>
                    </table>
                )}
                {counts && rows.length > 0 && sum.sections > 0 && (
                    <dl className="analysis-ratios">
                        {(
                            [
                                ['Avg words/section', sum.words / sum.sections, 0],
                                ['Avg minutes/section', sum.minutes / sum.sections, 1],
                                ['Avg pages/section', sum.pages / sum.sections, 1],
                                ['Avg paragraphs/section', sum.paragraphs / sum.sections, 1],
                            ] as const
                        ).map(([k, v, d]) => (
                            <div key={k} style={{ display: 'contents' }}>
                                <dt>{k}</dt>
                                <dd>{v.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d })}</dd>
                            </div>
                        ))}
                    </dl>
                )}
                {counts && rows.length > 0 && (
                    <p className="analysis-foot">
                        Read = words at {READING_WPM} wpm.
                        {estimated ? ` *Pages estimated at ${WORDS_PER_PAGE} words a page — this book has no printed pages.` : ''} Sections are the
                        book's own contents entries inside each chapter. Paras = body paragraphs (not captions, lists or tables). Code = listings; pictures = images and figures. Click a row to go there.
                    </p>
                )}
            </div>
        </aside>
    );
}

export function AnalysisRailButton({ active, onClick }: { active: boolean; onClick: () => void }) {
    return (
        <LearnRailButton
            id="railAnalysisBtn"
            active={active}
            title="Analysis — every chapter's length, pages, reading time, sections, code and pictures, with totals and averages"
            ariaLabel="Book analysis"
            label="Analysis"
            onClick={onClick}
        >
            {ICON}
        </LearnRailButton>
    );
}
