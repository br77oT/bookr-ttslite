/**
 * Code sidebar — every code snippet in the book, grouped by chapter after a
 * whole-book scan (port of reader-code.js + reader.html #codeSidebar).
 */

import { useCodePanel } from '../../hooks/useCodePanel';
import type { CodeSnippet } from '../../lib/codeDetect';
import type { Chapter } from '../../lib/types';
import type { RefObject } from 'react';
import PanelClose from './PanelClose';
import { PANEL_ICON } from './panelIcons';

interface Props {
    open: boolean;
    bookId: string;
    chapters: Chapter[];
    chapterIndex: number;
    viewerRef: RefObject<HTMLElement | null>;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
}

export default function CodeSidebar({ open, bookId, chapters, chapterIndex, viewerRef, onNavigate }: Props) {
    const panel = useCodePanel(bookId, chapters, chapterIndex, viewerRef, open);
    const total = panel.groups.reduce((n, g) => n + g.snippets.length, 0);

    return (
        <aside id="codeSidebar" className={`code-sidebar${open ? '' : ' hidden'}`}>
            <div className="sidebar-header">
                <PanelClose />
                <span>{PANEL_ICON.code} Code</span>
                <span id="codeCount" className="sidebar-count">
                    {total ? String(total) : ''}
                </span>
            </div>
            <div className="code-scan-row">
                <button id="codeScanBtn" type="button" className="code-scan-btn" disabled={panel.scanning} onClick={() => void panel.scanBook()}>
                    Scan whole book
                </button>
                <span id="codeScanStatus" className="code-scan-status">
                    {panel.status}
                </span>
            </div>
            <div id="codeList" className="code-list">
                {panel.groups.map((g) =>
                    g.snippets.length ? (
                        <div key={g.chapterIndex}>
                            {panel.scanned && (
                                <div className="code-group-label">{chapters[g.chapterIndex]?.title || `Chapter ${g.chapterIndex + 1}`}</div>
                            )}
                            {g.snippets.map((s, i) => (
                                <SnippetCard key={`${g.chapterIndex}:${s.sentenceIndex}:${i}`} snippet={s} onClick={() => onNavigate(g.chapterIndex, s.sentenceIndex)} />
                            ))}
                        </div>
                    ) : null,
                )}
            </div>
            <p id="noCode" className={`toc-empty${total ? ' hidden' : ''}`}>
                {panel.scanned ? 'No code snippets found in this book.' : 'No code in this section. Use “Scan whole book” to search the rest.'}
            </p>
        </aside>
    );
}

function SnippetCard({ snippet, onClick }: { snippet: CodeSnippet; onClick: () => void }) {
    return (
        <button type="button" className="code-snippet" onClick={onClick}>
            <div className="code-snippet-head">
                <span className="code-snippet-lang">{snippet.lang}</span>
                <span className="code-snippet-lines">{snippet.lines.length} lines</span>
            </div>
            <div className="code-snippet-title">{snippet.title}</div>
            {/* Four lines is enough to recognise a listing without turning the
                panel into a second copy of the book. */}
            <pre className="code-snippet-preview">{snippet.lines.slice(0, 4).join('\n')}</pre>
        </button>
    );
}
