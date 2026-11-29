/**
 * The margin column's markup (reader.html #marginNotes, #marginLeaders) and
 * the rail button that opens it. The elements are static shells: useMargin's
 * controller fills, places and hides them imperatively, so nothing here is
 * re-rendered by React once mounted — the ids and classes are what the copied
 * CSS binds to.
 */

import type { MarginHandle } from '../../hooks/useMargin';
import { LearnRailButton } from './LearnRail';
import PanelClose from './PanelClose';

export function MarginColumn({ margin }: { margin: MarginHandle }) {
    return (
        <>
            {/* The margin: notes drawn level with the sentences they were
                written about, and blank space that writes a new one where you
                click it. Cards are positioned against the same viewport band
                the text scrolls through. */}
            <aside id="marginNotes" className="margin-notes hidden" aria-label="Margin notes" ref={margin.columnRef as React.RefObject<HTMLElement>}>
                <PanelClose onClose={margin.toggle} label="Hide the margin notes" />
                {/* Every sentence's proper nouns, level with the sentence, in
                    light grey behind the cards (Settings → "Names beside the text"). */}
                <div id="marginNouns" className="margin-nouns hidden" aria-hidden="true" ref={margin.nounsRef} />
                {/* What this column is, twice over and quietly: a small label at
                    the head, and the word again down the foot in the background. */}
                <span className="margin-notes-label" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <line x1="15" y1="3" x2="15" y2="21" />
                        <line x1="6" y1="8" x2="12" y2="8" />
                        <line x1="6" y1="12" x2="12" y2="12" />
                        <line x1="6" y1="16" x2="10" y2="16" />
                    </svg>
                    <span className="margin-notes-label-text">Notes</span>
                </span>
                <span className="margin-notes-watermark" aria-hidden="true">
                    notes
                </span>
                <p id="marginNotesEmpty" className="margin-notes-empty" ref={margin.emptyRef}>
                    Click anywhere in this margin to write a note beside the line next to it.
                </p>
            </aside>
            {/* Leader arrows from each margin card to the column's edge, level
                with the line it was written about (Settings → "Arrows from
                margin notes"). An overlay: it never scrolls and never takes a click. */}
            <svg id="marginLeaders" className="margin-leaders hidden" aria-hidden="true" ref={margin.leaderRef}>
                <defs>
                    <marker id="marginLeaderHead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                        <path d="M0 0 L10 5 L0 10 z" />
                    </marker>
                </defs>
            </svg>
        </>
    );
}

/** The rail toggle (reader.html #railMarginBtn): lit only while notes are writable here. */
export function MarginRailButton({ margin }: { margin: MarginHandle }) {
    return (
        <LearnRailButton id="railMarginBtn" title="Margin — your notes beside the lines they were written about" ariaLabel="Margin notes" label="Notes" active={margin.enabled} onClick={margin.toggle}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <line x1="15" y1="3" x2="15" y2="21" />
                <line x1="6" y1="8" x2="12" y2="8" />
                <line x1="6" y1="12" x2="12" y2="12" />
                <line x1="6" y1="16" x2="10" y2="16" />
            </svg>
        </LearnRailButton>
    );
}

export default MarginColumn;
