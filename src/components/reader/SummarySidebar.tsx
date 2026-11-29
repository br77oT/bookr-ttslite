/**
 * The Summary sidebar (#summarySidebar) — the current section's AI summary,
 * with generate / redo / copy / delete, and the list of every summarised
 * section below it. Markup and ids follow reader.html so the stylesheet's
 * rules apply unchanged. State lives in hooks/useSummaries.ts.
 */

import { useMemo, type ReactNode } from 'react';
import type { SummariesController, SummaryStyle } from '../../hooks/useSummaries';
import { summaryExcerpt, summaryMetaLine } from '../../lib/aiText';
import { renderMiniMarkdown } from '../../lib/markdown';
import AiStatusPill from './AiStatusPill';
import PanelClose from './PanelClose';

interface Props {
    open: boolean;
    summaries: SummariesController;
    chapterIndex: number;
    getChapterTitle: (idx: number) => string;
    /** Go to a summarised section (from the "All summaries" list). */
    onNavigate: (chapterIndex: number) => void;
}

const SUMMARY_ICON = (
    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3.2 13.7 9l5.8 1.7L13.7 12.5 12 18.3 10.3 12.5 4.5 10.7 10.3 9z" />
        <path d="M18.5 3.5v3" />
        <path d="M20 5h-3" />
    </svg>
);

export default function SummarySidebar({ open, summaries, chapterIndex, getChapterTitle, onNavigate }: Props) {
    const { current: entry, view, busy, status } = summaries;

    const list = useMemo(
        () =>
            Object.entries(summaries.summaries)
                .map(([idx, s]) => ({ index: parseInt(idx, 10), ...s }))
                .filter((s) => Number.isInteger(s.index))
                .sort((a, b) => a.index - b.index),
        [summaries.summaries],
    );
    const count = Object.keys(summaries.summaries).length;

    let body: ReactNode;
    if (view?.kind === 'socket-down') {
        body = (
            <>
                <p className="summary-error">
                    <strong>The AI server is not running.</strong>
                </p>
                <p className="summary-error">
                    Use <strong>Start it</strong> at the top of this panel, then summarise again. To start it by hand:
                </p>
                <pre className="summary-error-cmd">cd ClaudeInBrowserSocket &amp;&amp; node server.js</pre>
            </>
        );
    } else if (view?.kind === 'streaming') {
        body = <div dangerouslySetInnerHTML={{ __html: renderMiniMarkdown(view.text) }} />;
    } else if (entry) {
        body = <div dangerouslySetInnerHTML={{ __html: renderMiniMarkdown(entry.text) }} />;
    } else {
        body = <p className="summary-placeholder">No summary for this section yet.</p>;
    }

    const meta = view ? '' : entry ? summaryMetaLine(entry) : '';

    return (
        <aside id="summarySidebar" className={`summary-sidebar${open ? '' : ' hidden'}${busy ? ' working' : ''}`}>
            <div className="sidebar-header">
                <PanelClose />
                <span>{SUMMARY_ICON} Summary</span>
                <span id="summaryCount" className="sidebar-count">
                    {count ? `(${count})` : ''}
                </span>
                <AiStatusPill id="summaryAiState" />
            </div>
            <div className="summary-current">
                <div id="summaryTitle" className="summary-title">
                    {getChapterTitle(chapterIndex)}
                </div>
                <div className="summary-actions">
                    <button id="summaryGenerateBtn" className={`summary-btn-primary${entry ? ' hidden' : ''}`} type="button" disabled={busy} onClick={() => void summaries.generate(false)}>
                        Summarise this section
                    </button>
                    <button id="summaryRegenerateBtn" className={`summary-btn${entry ? '' : ' hidden'}`} type="button" title="Generate a fresh summary" disabled={busy} onClick={() => void summaries.generate(true)}>
                        ↻ Redo
                    </button>
                    <button id="summaryCopyBtn" className={`summary-btn${entry ? '' : ' hidden'}`} type="button" title="Copy the summary" onClick={() => void summaries.copy()}>
                        Copy
                    </button>
                    <button id="summaryDeleteBtn" className={`summary-btn${entry ? '' : ' hidden'}`} type="button" title="Delete this summary" disabled={busy} onClick={() => void summaries.remove()}>
                        Delete
                    </button>
                    <select
                        id="summaryStyle"
                        className="speed-select"
                        title="How much detail to generate"
                        value={summaries.style}
                        disabled={busy}
                        onChange={(e) => summaries.setStyle(e.target.value as SummaryStyle)}
                    >
                        <option value="full">Detailed</option>
                        <option value="brief">Brief</option>
                    </select>
                </div>
                <div id="summaryStatus" className={`summary-status${status.kind ? ` ${status.kind}` : ''}`}>
                    {status.text}
                </div>
                <div id="summaryMeta" className="summary-meta">
                    {meta}
                </div>
                <div id="summaryBody" className="summary-body">
                    {body}
                </div>
            </div>
            <div className="sidebar-subheader">All summaries</div>
            <div id="summaryList" className="summary-list">
                {list.map((s) => (
                    <div
                        key={s.index}
                        className={`summary-item${s.index === chapterIndex ? ' active' : ''}`}
                        onClick={() => {
                            if (s.index !== chapterIndex) onNavigate(s.index);
                        }}
                    >
                        <div className="summary-item-title">{s.chapterTitle || getChapterTitle(s.index)}</div>
                        <div className="summary-item-excerpt">{summaryExcerpt(s.text)}</div>
                    </div>
                ))}
            </div>
            <p id="noSummaries" className={`toc-empty${list.length ? ' hidden' : ''}`}>
                No summaries yet. Open a section and press “Summarise this section”.
            </p>
        </aside>
    );
}
