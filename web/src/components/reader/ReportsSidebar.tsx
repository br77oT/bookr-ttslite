/**
 * The Reports sidebar (#reportsSidebar): the chapter cut up and summarised
 * piece by piece, every item pinned to the sentence range it came from. Three
 * kinds as tabs; generate streams batch by batch with a timer and a Cancel.
 * Markup and ids follow reader.html so the stylesheet applies unchanged.
 * State lives in hooks/useReports.ts.
 */

import type { ReportsController } from '../../hooks/useReports';
import { REPORT_GROUP_SIZES, REPORT_KINDS, reportCostLine, reportItemWhere, reportKindMeta, reportMetaLine } from '../../lib/aiText';
import type { ReportItem, ReportKind } from '../../lib/types';
import AiStatusPill from './AiStatusPill';
import PanelClose from './PanelClose';

interface Props {
    open: boolean;
    reports: ReportsController;
    chapterIndex: number;
    getChapterTitle: (idx: number) => string;
    /** Jump to a sentence (data-sentence id) in a chapter. */
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
}

const REPORTS_ICON = (
    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 3.5h8a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z" />
        <line x1="9.5" y1="8" x2="14.5" y2="8" />
        <line x1="9.5" y1="11.5" x2="14.5" y2="11.5" />
        <line x1="9.5" y1="15" x2="12.5" y2="15" />
    </svg>
);

function ReportItems({ items, kind, chapterIndex, onNavigate }: { items: ReportItem[]; kind: ReportKind; chapterIndex: number; onNavigate: Props['onNavigate'] }) {
    return (
        <>
            {items.map((it, i) => {
                const anchored = Number.isInteger(it.startSentence);
                const cls = ['report-item', kind === 'outline' && it.level ? `level-${it.level}` : '', anchored ? '' : 'orphan'].filter(Boolean).join(' ');
                return (
                    <button
                        key={`${it.startSentence ?? 'x'}-${i}`}
                        type="button"
                        className={cls}
                        title={anchored ? undefined : 'This point could not be tied to a line in the text'}
                        onClick={anchored ? () => onNavigate(chapterIndex, it.startSentence as number) : undefined}
                    >
                        <div className="report-item-title">{it.title || it.label || '—'}</div>
                        {it.summary && <div className="report-item-text">{it.summary}</div>}
                        <div className="report-item-where">{reportItemWhere(it)}</div>
                    </button>
                );
            })}
        </>
    );
}

export default function ReportsSidebar({ open, reports, chapterIndex, getChapterTitle, onNavigate }: Props) {
    const { current: entry, kind, busy, live, status, cost } = reports;
    const meta = reportKindMeta(kind);
    const count = Object.keys(reports.chapterReports).length;

    // The cost line only matters before anything exists for this kind.
    const costText = entry || busy ? '' : reportCostLine(cost);

    let metaText = '';
    if (live) metaText = live.note;
    else if (entry) metaText = reportMetaLine(entry);

    return (
        <aside id="reportsSidebar" className={`reports-sidebar${open ? '' : ' hidden'}${busy ? ' working' : ''}`} aria-label="Chapter reports">
            <div className="sidebar-header">
                <PanelClose />
                <span>{REPORTS_ICON} Reports</span>
                <span id="reportsCount" className="sidebar-count">
                    {count ? `(${count})` : ''}
                </span>
                <AiStatusPill id="reportsAiState" />
            </div>
            {/* Which report. The tab you last used is remembered, and a tab
                whose report already exists for this chapter is dotted. */}
            <div id="reportTabs" className={`report-tabs${busy ? ' locked' : ''}`} role="tablist">
                {REPORT_KINDS.map((k) => (
                    <button
                        key={k.key}
                        type="button"
                        className={`report-tab${k.key === kind ? ' active' : ''}${reports.chapterReports[k.key] ? ' has-report' : ''}`}
                        data-kind={k.key}
                        role="tab"
                        aria-selected={k.key === kind}
                        onClick={() => reports.selectKind(k.key)}
                    >
                        {k.tab}
                    </button>
                ))}
            </div>
            <div className="report-head">
                <div id="reportTitle" className="summary-title">
                    {getChapterTitle(chapterIndex)}
                </div>
                <p id="reportBlurb" className="report-blurb">
                    {meta.blurb}
                </p>
                <div className="report-controls">
                    <label id="reportGroupWrap" className={`report-group${kind === 'paragraphs' ? '' : ' hidden'}`}>
                        every{' '}
                        <select
                            id="reportGroupSize"
                            className="speed-select"
                            title="Paragraphs per summary"
                            value={String(reports.groupSize)}
                            disabled={busy}
                            onChange={(e) => reports.setGroupSize(parseInt(e.target.value, 10))}
                        >
                            {REPORT_GROUP_SIZES.map((n) => (
                                <option key={n} value={String(n)}>
                                    {n}
                                </option>
                            ))}
                        </select>{' '}
                        paragraphs
                    </label>
                    <label className="report-margin" title="Draw this report down the margin, level with the paragraphs each item describes">
                        <input type="checkbox" id="reportMarginToggle" checked={reports.marginOn} onChange={(e) => reports.setMarginOn(e.target.checked)} />
                        <span>Show in margin</span>
                    </label>
                </div>
                <div className="summary-actions">
                    <button id="reportGenerateBtn" className={`summary-btn-primary${entry ? ' hidden' : ''}`} type="button" disabled={busy} onClick={() => void reports.generate(false)}>
                        {entry ? 'Regenerate' : `Generate ${meta.tab.toLowerCase()}`}
                    </button>
                    <button id="reportRedoBtn" className={`summary-btn${entry ? '' : ' hidden'}`} type="button" title="Generate this report again" disabled={busy} onClick={() => void reports.generate(true)}>
                        ↻ Redo
                    </button>
                    <button id="reportCancelBtn" className={`summary-btn${busy ? '' : ' hidden'}`} type="button" title="Stop after the current job" onClick={reports.cancel}>
                        Cancel
                    </button>
                    <button id="reportCopyBtn" className={`summary-btn${entry ? '' : ' hidden'}`} type="button" title="Copy this report as text" onClick={() => void reports.copy()}>
                        Copy
                    </button>
                    <button id="reportDeleteBtn" className={`summary-btn${entry ? '' : ' hidden'}`} type="button" title="Delete this report" disabled={busy} onClick={() => void reports.remove()}>
                        Delete
                    </button>
                </div>
                <div id="reportCost" className="report-cost">
                    {costText}
                </div>
                <div id="reportStatus" className={`summary-status${status.kind ? ` ${status.kind}` : ''}`}>
                    {status.text}
                </div>
                <div id="reportMeta" className="summary-meta">
                    {metaText}
                </div>
            </div>
            <div id="reportItems" className="report-items">
                {live ? (
                    <ReportItems items={live.items} kind={live.kind} chapterIndex={chapterIndex} onNavigate={onNavigate} />
                ) : entry ? (
                    <ReportItems items={entry.items || []} kind={entry.kind} chapterIndex={chapterIndex} onNavigate={onNavigate} />
                ) : (
                    <p className="summary-placeholder">Nothing generated for this chapter yet.</p>
                )}
            </div>
        </aside>
    );
}
