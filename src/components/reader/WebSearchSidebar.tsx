/**
 * Web Search sidebar (port of #webSearchSidebar in reader.html): a results
 * list with an in-panel iframe viewer.
 */

import type { WebSearchController } from '../../hooks/useWebSearch';
import PanelClose from './PanelClose';

const STATUS_TEXT: Record<string, string> = {
    searching: 'Searching…',
    none: 'No results',
    failed: 'Search failed. Try again.',
};

export default function WebSearchSidebar({ open, webSearch }: { open: boolean; webSearch: WebSearchController }) {
    const { viewing } = webSearch;
    const showEmpty = webSearch.status === 'idle' && !viewing;

    return (
        <aside id="webSearchSidebar" className={`websearch-sidebar${open ? '' : ' hidden'}${viewing ? ' viewing' : ''}`}>
            <div className="search-header">
                <PanelClose />
                <input
                    ref={webSearch.inputRef}
                    type="text"
                    id="webSearchInput"
                    className="search-input"
                    placeholder="Search DuckDuckGo…"
                    value={webSearch.query}
                    onChange={(e) => webSearch.setQuery(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') void webSearch.search(webSearch.query);
                    }}
                />
                <button id="webSearchBtn" className="websearch-go" title="Search" onClick={() => void webSearch.search(webSearch.query)}>
                    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="10.5" cy="10.5" r="6.5" />
                        <path d="m20 20-4.8-4.8" />
                    </svg>
                </button>
            </div>
            <div id="webSearchResults" className={`websearch-results${viewing ? ' hidden' : ''}`}>
                {STATUS_TEXT[webSearch.status] && <div className="websearch-status">{STATUS_TEXT[webSearch.status]}</div>}
                {webSearch.status === 'results' &&
                    webSearch.results.map((result, i) => (
                        <div key={`${result.url}-${i}`} className="websearch-result">
                            <div className="websearch-result-head">
                                {/* Title opens the page in the panel's iframe viewer */}
                                <a
                                    className="websearch-result-title"
                                    href={result.url}
                                    onClick={(e) => {
                                        e.preventDefault();
                                        webSearch.openInFrame(result);
                                    }}
                                >
                                    {result.title}
                                </a>
                                {/* Escape hatch: open in a real browser tab */}
                                <a className="websearch-result-ext" href={result.url} target="_blank" rel="noopener noreferrer" title="Open in a browser tab">
                                    ↗
                                </a>
                            </div>
                            <div className="websearch-result-url">{result.url}</div>
                            {result.snippet && <div className="websearch-result-snippet">{result.snippet}</div>}
                        </div>
                    ))}
            </div>
            <p id="webSearchEmpty" className={`toc-empty${showEmpty ? '' : ' hidden'}`}>
                Search the web without leaving the reader. Results open right here in the panel.
            </p>
            <div id="webSearchViewer" className={`websearch-viewer${viewing ? '' : ' hidden'}`}>
                <div className="websearch-viewer-bar">
                    <button id="webSearchBackBtn" className="websearch-back" type="button" onClick={webSearch.closeFrame}>
                        ‹ Results
                    </button>
                    <span id="webSearchViewerUrl" className="websearch-viewer-url" title={viewing?.url}>
                        {viewing?.url.replace(/^https?:\/\//, '')}
                    </span>
                    <a id="webSearchViewerOpen" className="websearch-open" href={viewing?.url} target="_blank" rel="noopener noreferrer" title="Open in a browser tab">
                        ↗
                    </a>
                </div>
                <iframe
                    id="webSearchFrame"
                    className="websearch-frame"
                    src={viewing?.url ?? 'about:blank'}
                    sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                    referrerPolicy="no-referrer"
                    title="Web page viewer"
                />
                <p className="websearch-frame-note">Blank page? That site refuses to be embedded — use ↗ to open it in a tab.</p>
            </div>
        </aside>
    );
}
