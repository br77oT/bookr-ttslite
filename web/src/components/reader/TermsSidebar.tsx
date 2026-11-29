/**
 * Key Terms rail (port of #termsSidebar in reader.html / reader-terms.js):
 * the book's top capitalized words, acronyms and phrases with their counts.
 * "Scan book" runs the server scan; clicking a term cycles through its
 * occurrences in the open section.
 */

import type { TermsController } from '../../hooks/useTerms';
import { termCount, termSections } from '../../lib/terms';
import PanelClose from './PanelClose';
import { PANEL_ICON } from './panelIcons';

export default function TermsSidebar({ open, terms }: { open: boolean; terms: TermsController }) {
    const { data } = terms;
    const scanned = !!data?.scanned;
    const total = termCount(data);

    return (
        <aside id="termsSidebar" className={`terms-sidebar${open ? '' : ' hidden'}`}>
            <div className="sidebar-header">
                <PanelClose />
                <span>{PANEL_ICON.terms} Key Terms</span>
                <span id="termsCount" className="sidebar-count">
                    {scanned ? `(${total})` : ''}
                </span>
            </div>
            <div className="terms-scan-row">
                <button id="termsScanBtn" type="button" className="code-scan-btn" disabled={terms.scanning} onClick={() => void terms.scan()}>
                    Scan book
                </button>
                <span id="termsScanStatus" className="code-scan-status">
                    {terms.status}
                </span>
            </div>
            <div id="termsList" className="terms-list">
                {termSections(data).map((section) => (
                    <TermsSection key={section.title} title={section.title} entries={section.entries} onPick={terms.findNext} />
                ))}
            </div>
            <p id="noTerms" className={`toc-empty${scanned ? ' hidden' : ''}`}>
                Not scanned yet. Click “Scan book” to find the top capitalized words, acronyms and phrases.
            </p>
        </aside>
    );
}

function TermsSection({ title, entries, onPick }: { title: string; entries: { term: string; count: number }[]; onPick: (term: string) => void }) {
    return (
        <>
            <div className="terms-section-head">{title}</div>
            {entries.map((entry) => (
                <div key={entry.term} className="terms-item" title="Find in this section" onClick={() => onPick(entry.term)}>
                    <span className="terms-name">{entry.term}</span>
                    <span className="terms-count">{entry.count}×</span>
                </div>
            ))}
        </>
    );
}
