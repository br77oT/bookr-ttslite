/**
 * Structure panel — a second contents list, on the right rail (port of
 * #structureSidebar in reader.html / reader-structure.js).
 *
 * The TOC on the left is the book's own: the titles it printed, pointing at
 * the anchors the converter guessed. This one is where the book's parts
 * actually are: the page the contents is on, the first page of real content,
 * and each chapter resolved to a real page, with the printed page beside it.
 * A PDF's scraped TOC lists *printed* page numbers, which are not the pages
 * the viewer counts — that disagreement is the reason this panel exists.
 */

import { LearnRailButton } from './LearnRail';
import type { StructureController } from '../../hooks/useStructure';
import type { BookStructure } from '../../lib/types';
import PanelClose from './PanelClose';
import { PANEL_ICON } from './panelIcons';

/** "page 20" / "section 4" — the unit this book is addressed in. */
const label = (d: BookStructure, at: number) => (d.unit === 'page' ? `page ${at}` : `section ${at + 1}`);
/** The short form for the badge column. */
const badge = (d: BookStructure, at: number) => (d.unit === 'page' ? String(at) : String(at + 1));

export default function StructureSidebar({ open, structure, onClose }: { open: boolean; structure: StructureController; onClose: () => void }) {
    const d = structure.data;
    const chapters = d?.chapters || [];

    return (
        <aside id="structureSidebar" className={`structure-sidebar${open ? '' : ' hidden'}`} aria-label="Book structure">
            <div className="sidebar-header">
                <PanelClose />
                <span>{PANEL_ICON.structure} Structure</span>
                <span id="structureCount" className="sidebar-count">
                    {d ? `(${chapters.length})` : ''}
                </span>
                <button id="structureCloseBtn" className="toc-close-btn" type="button" title="Close" aria-label="Close structure panel" onClick={onClose}>
                    <svg className="ico" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m6 6 12 12" />
                        <path d="m18 6-12 12" />
                    </svg>
                </button>
            </div>
            <div id="structureSummary" className="structure-summary">
                {d && <Summary d={d} go={structure.go} />}
            </div>
            <div id="structureList" className="structure-list">
                {d && chapters.length > 0 && (
                    <>
                        <div className="structure-section-head">{d.unit === 'page' ? 'Chapters by page' : 'Chapters by section'}</div>
                        {chapters.map((c, i) => {
                            // The heading was found on the page the entry claims; anything
                            // else is a best reading of an anchor nobody verified.
                            const verified = /verified/.test(c.source || '');
                            const printed = c.printedPage != null ? `, printed ${c.printedPage}` : '';
                            const cls = [
                                'structure-row',
                                (c.level ?? 0) > 0 ? 'structure-sub' : '',
                                // Everything above the body is front matter — dimmed rather than
                                // dropped, because "where does the preface sit" is a fair question.
                                c.at < d.contentStart ? 'structure-front' : '',
                                verified ? 'structure-verified' : '',
                            ]
                                .filter(Boolean)
                                .join(' ');
                            return (
                                <button
                                    key={`${c.at}-${i}`}
                                    type="button"
                                    className={cls}
                                    title={`Go to ${label(d, c.at)}${printed} — ${verified ? 'heading found on this page' : c.source || ''}`}
                                    onClick={() => structure.go(c.at)}
                                >
                                    <span className="structure-at">{badge(d, c.at)}</span>
                                    <span className="structure-title">{c.title}</span>
                                    {c.printedPage != null && (
                                        <span className="structure-printed" title="The page number printed on that page">
                                            p{c.printedPage}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </>
                )}
            </div>
            <p id="noStructure" className={`toc-empty${structure.loaded && !d ? '' : ' hidden'}`}>
                Nothing detected for this book — the format has no pages to find, or detection has not run since it was imported.
            </p>
        </aside>
    );
}

function Summary({ d, go }: { d: BookStructure; go: (at: number) => void }) {
    const rows: { name: string; at: number; badge: string; note: string }[] = [];
    if (d.tocAt && d.tocAt.length) {
        const span = d.tocAt.length > 1 ? `${badge(d, d.tocAt[0])}–${badge(d, d.tocAt[d.tocAt.length - 1])}` : badge(d, d.tocAt[0]);
        rows.push({ name: 'Contents', at: d.tocAt[0], badge: span, note: d.tocAt.length > 1 ? `${d.tocAt.length} pages` : '' });
    }
    rows.push({ name: 'Book starts', at: d.contentStart, badge: badge(d, d.contentStart), note: d.contentStartSource || '' });

    return (
        <>
            {rows.map((r) => (
                <button key={r.name} type="button" className="structure-row structure-lead" title={`Go to ${label(d, r.at)}${r.note ? ` — ${r.note}` : ''}`} onClick={() => go(r.at)}>
                    <span className="structure-at">{r.badge}</span>
                    <span className="structure-title">{r.name}</span>
                </button>
            ))}
            {/* Printed vs physical: the one fact that explains why this list and
                the book's own contents page disagree. */}
            {d.unit === 'page' && d.pageOffset != null && (
                <p className="structure-note">
                    {d.pageOffset === 0
                        ? 'Printed page numbers match the PDF’s pages.'
                        : `Printed page 1 is page ${1 + d.pageOffset} — every printed number is ${d.pageOffset} lower than the page it is on.`}
                </p>
            )}
            {d.readerPages ? (
                <p className="structure-note structure-warn">
                    The conversion produced {d.readerPages} of the PDF’s {d.total} pages, so pages past {d.readerPages} cannot be opened here.
                </p>
            ) : null}
        </>
    );
}

/** The right-rail button (#railStructureBtn) that opens the panel. */
export function StructureRailButton({ active, onClick }: { active: boolean; onClick: () => void }) {
    return (
        <LearnRailButton
            id="railStructureBtn"
            active={active}
            title="Structure — where the contents page is, where the book actually starts, and the page each chapter begins on"
            ariaLabel="Book structure"
            label="Structure"
            onClick={onClick}
        >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 5h9" />
                <path d="M4 12h9" />
                <path d="M4 19h9" />
                <path d="M18 3v8l2.5-2 2.5 2V3z" transform="translate(-2 1)" />
            </svg>
        </LearnRailButton>
    );
}
