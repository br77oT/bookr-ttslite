/**
 * Chapter reports — many small summaries, each pinned to the text it
 * describes. Port of public/js/reader-reports.js (ChapterReports).
 *
 * The Summary sidebar answers "what is this section about" in one paragraph.
 * This answers "what is in it, and where" — the chapter cut up and summarised
 * piece by piece:
 *
 *   Sections    one or two sentences per heading in the chapter
 *   Paragraphs  one or two sentences per N paragraphs (3 by default)
 *   Outline     the contents page the chapter never had
 *
 * Every item carries the `data-sentence` range it was made from, so clicking
 * one jumps to that line and — with "Show in margin" on — the whole report is
 * drawn down the margin level with the paragraphs it describes (the drawing is
 * useMargin's job; this hook only supplies the cards' contents).
 *
 * Generation is several Claude jobs run back to back, so it streams over SSE
 * and the items appear batch by batch. A run that dies halfway keeps what it
 * had: the server saves the partial report and says so.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../lib/api';
import { markAiDown, markAiUp } from '../lib/aiStatus';
import { formatElapsed, REPORT_KINDS, reportCopyText, reportKindMeta, reportPhaseText, statusWithElapsed } from '../lib/aiText';
import { SseError } from '../lib/sse';
import { store } from '../lib/storage';
import type { Report, ReportItem, ReportKind, ReportUnits } from '../lib/types';
import type { MarginReportItem, MarginReports } from './useMargin';
import { confirmDialog } from '../lib/dialog';

export const REPORT_KIND_KEY = 'report-kind';
export const REPORT_GROUP_SIZE_KEY = 'report-group-size';
export const REPORT_MARGIN_KEY = 'report-margin';

export interface ReportStatus {
    text: string;
    kind?: 'ok' | 'bad';
}

interface Args {
    bookId: string;
    chapterIndex: number;
    getChapterTitle: (idx: number) => string;
    /** The panel is on screen — the cost preview is only fetched then. */
    visible: boolean;
}

export function useReports({ bookId, chapterIndex, getChapterTitle, visible }: Args) {
    const [reports, setReports] = useState<Record<string, Record<string, Report>>>({});
    const [kind, setKindState] = useState<ReportKind>(() => {
        const saved = store.get(REPORT_KIND_KEY);
        return REPORT_KINDS.some((k) => k.key === saved) ? (saved as ReportKind) : 'sections';
    });
    const [groupSize, setGroupSizeState] = useState<number>(() => parseInt(store.get(REPORT_GROUP_SIZE_KEY) ?? '', 10) || 3);
    const [marginOn, setMarginOnState] = useState<boolean>(() => store.get(REPORT_MARGIN_KEY) === '1');

    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<ReportStatus>({ text: '' });
    const [base, setBase] = useState('');
    const [started, setStarted] = useState<number | null>(null);
    const [elapsed, setElapsed] = useState('');
    /** The last units preview, so the panel can say what a run will cost. */
    const [cost, setCost] = useState<ReportUnits | null>(null);
    /** Items as they land during a run, so a long run shows its work. */
    const [live, setLive] = useState<{ index: number; kind: ReportKind; items: ReportItem[]; note: string } | null>(null);

    const abortRef = useRef<AbortController | null>(null);
    const statusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const chapterRef = useRef(chapterIndex);
    chapterRef.current = chapterIndex;
    const titleRef = useRef(getChapterTitle);
    titleRef.current = getChapterTitle;

    // ---- data ---------------------------------------------------------------

    const loadAll = useCallback(async () => {
        if (!bookId) return;
        try {
            const data = await API.getReports(bookId);
            setReports(data.reports || {});
        } catch (err) {
            console.error('Loading reports failed:', err);
        }
    }, [bookId]);

    useEffect(() => {
        setReports({});
        void loadAll();
    }, [loadAll]);

    const forChapter = useCallback((index: number) => reports[String(index)] || {}, [reports]);
    const chapterReports = forChapter(chapterIndex);
    const current: Report | null = chapterReports[kind] || null;

    /** Chapter indexes holding at least one report — the TOC marker source. */
    const reportedIndexes = useMemo(
        () =>
            Object.keys(reports)
                .filter((k) => Object.keys(reports[k] || {}).length)
                .map((k) => parseInt(k, 10))
                .filter(Number.isInteger)
                .sort((a, b) => a - b),
        [reports],
    );

    // ---- cost preview -------------------------------------------------------
    //
    // What a run would cost, asked of the server before anything is spent. The
    // paragraph report on a long chapter is eighty-odd units and several
    // minutes of Claude jobs; the only fair place to say so is here.

    useEffect(() => {
        setCost(null);
        if (!visible || !bookId) return;
        let cancelled = false;
        void API.getReportUnits(bookId, chapterIndex, kind, groupSize)
            .then((data) => {
                // The panel may have moved on while this was in flight.
                if (!cancelled) setCost(data);
            })
            .catch(() => {
                /* the cost line is optional; the buttons still work */
            });
        return () => {
            cancelled = true;
        };
    }, [visible, bookId, chapterIndex, kind, groupSize]);

    // ---- timer --------------------------------------------------------------

    useEffect(() => {
        if (started === null) {
            setElapsed('');
            return;
        }
        const tick = () => setElapsed(formatElapsed(Date.now() - started));
        tick();
        const t = setInterval(tick, 1000);
        return () => clearInterval(t);
    }, [started]);

    useEffect(() => () => clearTimeout(statusTimer.current), []);

    const flash = useCallback((text: string, kind: ReportStatus['kind'], clearAfter: number | null) => {
        clearTimeout(statusTimer.current);
        setStatus({ text, kind });
        if (clearAfter !== null) statusTimer.current = setTimeout(() => setStatus({ text: '' }), clearAfter);
    }, []);

    // ---- generate -----------------------------------------------------------

    const generate = useCallback(
        async (force: boolean) => {
            if (busy || !bookId) return;
            const index = chapterRef.current;
            const runKind = kind;
            const abort = new AbortController();
            abortRef.current = abort;
            clearTimeout(statusTimer.current);
            setBusy(true);
            setStatus({ text: '' });
            setBase('Working…');
            setStarted(Date.now());
            const items: ReportItem[] = [];
            let note = '';
            setLive({ index, kind: runKind, items: [], note });

            try {
                await API.generateReport(
                    bookId,
                    index,
                    runKind,
                    { groupSize, force },
                    {
                        status: (d: { phase?: string; note?: string; batch?: number }) => {
                            const text = reportPhaseText(d);
                            if (text) setBase(text);
                            if (d.phase === 'starting' && d.note) {
                                note = d.note;
                                setLive({ index, kind: runKind, items: [...items], note });
                            }
                            if (d.phase === 'empty-batch') console.warn(`Report batch ${d.batch} returned nothing usable.`);
                        },
                        items: (d: { items?: ReportItem[]; done?: number; total?: number }) => {
                            items.push(...(d.items || []));
                            setLive({ index, kind: runKind, items: [...items], note });
                            setBase(`${d.done} of ${d.total} done…`);
                        },
                        done: (d: { report: Report; cached?: boolean }) => {
                            markAiUp();
                            setReports((prev) => ({ ...prev, [String(index)]: { ...(prev[String(index)] || {}), [runKind]: d.report } }));
                            setLive(null);
                            setStarted(null);
                            flash(d.cached ? 'Loaded from cache.' : 'Done.', 'ok', d.cached ? 2500 : null);
                        },
                    },
                    abort.signal,
                );
            } catch (err) {
                const e = err as Error & { code?: string };
                setStarted(null);
                setLive(null);
                if (e.name === 'AbortError') {
                    // The server keeps whatever batches finished before the
                    // cancel, so the panel reloads rather than clearing the screen.
                    setStatus({ text: 'Cancelled — the part that finished was saved.' });
                    void loadAll();
                } else if (e instanceof SseError && e.code === 'socket-down') {
                    markAiDown(e.message);
                    setStatus({ text: 'The AI server is not running — use “Start it” above.', kind: 'bad' });
                } else {
                    setStatus({ text: e.message || 'Generating failed.', kind: 'bad' });
                }
            } finally {
                setBusy(false);
                setStarted(null);
                setBase('');
                abortRef.current = null;
            }
        },
        [bookId, busy, flash, groupSize, kind, loadAll],
    );

    const cancel = useCallback(() => abortRef.current?.abort(), []);

    // ---- copy / delete ------------------------------------------------------

    const remove = useCallback(async () => {
        const index = chapterRef.current;
        const entry = (reports[String(index)] || {})[kind];
        if (!entry || !bookId) return;
        if (!await confirmDialog(`Delete the ${reportKindMeta(kind).tab.toLowerCase()} report for "${titleRef.current(index)}"?`)) return;
        try {
            await API.deleteReport(bookId, index, kind);
            setReports((prev) => {
                const chapter = { ...(prev[String(index)] || {}) };
                delete chapter[kind];
                return { ...prev, [String(index)]: chapter };
            });
        } catch {
            setStatus({ text: 'Could not delete.', kind: 'bad' });
        }
    }, [bookId, kind, reports]);

    const copy = useCallback(async () => {
        const index = chapterRef.current;
        const entry = (reports[String(index)] || {})[kind];
        if (!entry) return;
        const head = `${titleRef.current(index)} — ${reportKindMeta(kind).title}`;
        try {
            await navigator.clipboard.writeText(reportCopyText(head, entry.items || []));
            flash('Copied.', 'ok', 1800);
        } catch {
            setStatus({ text: 'Copy failed.', kind: 'bad' });
        }
    }, [flash, kind, reports]);

    // ---- settings -----------------------------------------------------------

    const selectKind = useCallback(
        (next: ReportKind) => {
            if (!REPORT_KINDS.some((k) => k.key === next) || next === kind) return;
            setKindState(next);
            store.set(REPORT_KIND_KEY, next);
            clearTimeout(statusTimer.current);
            setStatus({ text: '' });
        },
        [kind],
    );

    const setGroupSize = useCallback((n: number) => {
        const size = parseInt(String(n), 10) || 3;
        setGroupSizeState(size);
        store.set(REPORT_GROUP_SIZE_KEY, String(size));
    }, []);

    const setMarginOn = useCallback((on: boolean) => {
        setMarginOnState(!!on);
        store.set(REPORT_MARGIN_KEY, on ? '1' : '0');
    }, []);

    // The chapter changed: the status line belongs to the one it was about.
    useEffect(() => {
        clearTimeout(statusTimer.current);
        setStatus({ text: '' });
    }, [chapterIndex]);

    // ---- the margin ---------------------------------------------------------

    /**
     * The cards the margin should draw for a chapter: the selected report's
     * items, anchored. An item whose anchor never made it (an outline entry
     * citing a unit the server dropped) has no place in the margin.
     */
    const marginItems = useCallback(
        (index: number): MarginReportItem[] => {
            if (!marginOn) return [];
            const entry = (reports[String(index)] || {})[kind];
            if (!entry) return [];
            return (entry.items || [])
                .filter((it): it is ReportItem & { startSentence: number } => Number.isInteger(it.startSentence))
                .map((it) => ({ ...it, kind: entry.kind }));
        },
        [kind, marginOn, reports],
    );

    /** What useMargin takes as its `reports` provider. */
    const margin: MarginReports = useMemo(() => ({ marginOn, marginItems }), [marginOn, marginItems]);

    /** The status line as shown: the timer's phrase while running, else the last message. */
    const statusLine: ReportStatus = busy ? { text: statusWithElapsed(base, elapsed) } : status;

    return {
        reports,
        chapterReports,
        current,
        reportedIndexes,
        kind,
        selectKind,
        groupSize,
        setGroupSize,
        marginOn,
        setMarginOn,
        margin,
        marginItems,
        cost,
        busy,
        status: statusLine,
        /** The run in progress, for this chapter and kind only. */
        live: live && live.index === chapterIndex && live.kind === kind ? live : null,
        generate,
        cancel,
        remove,
        copy,
        reload: loadAll,
    };
}

export type ReportsController = ReturnType<typeof useReports>;
