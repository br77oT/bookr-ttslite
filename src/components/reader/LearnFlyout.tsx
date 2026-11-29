/**
 * The Learn flyout — code samples and definitions pulled out of the text, in a
 * right-edge panel with its own icon rail (port of reader.html #learnFlyout +
 * the DOM half of reader-learn.js).
 *
 * Three states, one place: closed (rail only, or nothing), open floating, open
 * docked. Docked, the panel is a grid column of .reader-layout and the reader
 * narrows around it (body.learn-docked); floating, it hangs between the header
 * and the bottom bars, anchored by measurement (reader.js anchorLearnFlyout).
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { LearnController } from '../../hooks/useLearn';
import { lib } from '../../lib/config';
import { highlightTokens, kindLabel, pageOf, whereText, PREVIEW_LINES, type CodeItem, type DefinitionItem } from '../../lib/learn';
import { store } from '../../lib/storage';
import LearnRail from './LearnRail';

interface Props {
    learn: LearnController;
    currentChapter: number;
    contentAreaRef: React.RefObject<HTMLElement | null>;
    viewerRef: React.RefObject<HTMLElement | null>;
    /** Extra rail buttons (Beside, margin, Ask, …), after the separator. */
    railExtras?: ReactNode;
    /** Buttons above the Learn views, at the top of the rail (Notes, Ask, Beside). */
    railLeading?: ReactNode;
}

const MIN_WIDTH = 320;

export default function LearnFlyout({ learn, currentChapter, contentAreaRef, viewerRef, railExtras, railLeading }: Props) {
    const flyoutRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [mobile, setMobile] = useState(() => document.body.classList.contains('mobile-mode'));

    // A phone has no width for a permanent rail, and the panel is an overlay
    // there anyway. Watch the body class the page toggles.
    useEffect(() => {
        const mo = new MutationObserver(() => setMobile(document.body.classList.contains('mobile-mode')));
        mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        return () => mo.disconnect();
    }, []);

    const railOnly = !learn.open && learn.railAlways && !mobile;
    const hidden = !learn.open && !railOnly;
    const docked = learn.docked && (learn.open || railOnly);

    useEffect(() => {
        document.body.classList.toggle('learn-docked', docked);
        return () => document.body.classList.remove('learn-docked');
    }, [docked]);

    // Floating geometry: the same band as the rail flyouts (below the header,
    // above the progress bars), hanging off the right edge. Docked, the grid
    // places it and inline geometry must come off.
    const anchor = useCallback(() => {
        const el = flyoutRef.current;
        if (!el) return;
        if (docked) {
            el.style.top = '';
            el.style.bottom = '';
            el.style.right = '';
            return;
        }
        el.style.right = '0px';
        if (railOnly) {
            el.style.top = '';
            el.style.bottom = '';
            return;
        }
        const header = document.querySelector('.reader-header')?.getBoundingClientRect();
        const bars = document.querySelector('.reader-bottom')?.getBoundingClientRect();
        el.style.top = header ? `${header.bottom}px` : '';
        el.style.bottom = bars ? `${window.innerHeight - bars.top}px` : '';
    }, [docked, railOnly]);

    useEffect(() => {
        anchor();
        window.addEventListener('resize', anchor);
        return () => window.removeEventListener('resize', anchor);
    }, [anchor, learn.open]);

    // ---- width -------------------------------------------------------------

    const setWidth = useCallback((px: number) => {
        const panel = panelRef.current;
        if (!panel) return;
        if (!Number.isFinite(px)) {
            panel.style.removeProperty('width'); // back to the stylesheet default
            return;
        }
        const max = Math.max(MIN_WIDTH, window.innerWidth - 140);
        panel.style.width = `${Math.min(Math.max(px, MIN_WIDTH), max)}px`;
    }, []);

    useEffect(() => {
        setWidth(parseInt(store.get('learn-width') ?? '', 10));
    }, [setWidth, hidden]);

    const onGripDown = (e: React.PointerEvent) => {
        const panel = panelRef.current;
        if (!panel) return;
        e.preventDefault();
        const startX = e.clientX;
        const startW = panel.getBoundingClientRect().width;
        document.body.classList.add('learn-resizing');
        const move = (ev: PointerEvent) => setWidth(startW + (startX - ev.clientX));
        const up = () => {
            document.removeEventListener('pointermove', move);
            document.removeEventListener('pointerup', up);
            document.body.classList.remove('learn-resizing');
            store.set('learn-width', String(panel.getBoundingClientRect().width | 0));
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
    };

    // ---- position readout --------------------------------------------------

    const [pos, setPos] = useState<{ text: string; title: string }>({ text: '', title: '' });
    const { locate } = learn; // stable: memoised on book + chapters, unlike the controller object
    const marks = useRef<HTMLElement[]>([]);
    useEffect(() => {
        marks.current = []; // the old chapter's sentences are gone
    }, [currentChapter]);

    const updatePosition = useCallback(() => {
        const area = contentAreaRef.current;
        const viewer = viewerRef.current;
        if (!area || !viewer) return;
        if (!marks.current.length || !marks.current[0].isConnected) {
            marks.current = [...viewer.querySelectorAll<HTMLElement>('[data-sentence]')];
        }
        const list = marks.current;
        if (!list.length) {
            setPos({ text: '', title: '' });
            return;
        }
        // First sentence not yet scrolled off the top, by binary search — this
        // runs on every scroll frame.
        const top = area.getBoundingClientRect().top + 4;
        let lo = 0;
        let hi = list.length - 1;
        let best = list[0];
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (list[mid].getBoundingClientRect().bottom >= top) {
                best = list[mid];
                hi = mid - 1;
            } else lo = mid + 1;
        }
        const at = locate({ chapter: currentChapter, sentence: parseInt(best.dataset.sentence ?? '', 10), page: pageOf(best) });
        setPos({
            text: whereText(at),
            title: at.pages ? `You are at page ${at.page} of about ${at.pages}` : 'Where you are in the book',
        });
    }, [contentAreaRef, currentChapter, locate, viewerRef]);

    useEffect(() => {
        const area = contentAreaRef.current;
        if (!area) return;
        let queued = false;
        const onScroll = () => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => {
                queued = false;
                updatePosition();
            });
        };
        area.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll);
        const t = setTimeout(updatePosition, 500); // after the chapter lands
        return () => {
            area.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', onScroll);
            clearTimeout(t);
        };
    }, [contentAreaRef, updatePosition, learn.open]);

    // ---- the Ask doorway at the foot ---------------------------------------
    // The same control as under the text; the conversation itself belongs to
    // the Ask module, so a question is handed on as an event.
    const [ask, setAsk] = useState('');

    const groupHeadings = learn.scope === 'book';
    let lastChapter: number | null = null;

    return (
        <div
            id="learnFlyout"
            ref={flyoutRef}
            className={`learn-flyout learn-view-${learn.view}${hidden ? ' hidden' : ''}${railOnly ? ' learn-collapsed' : ''}`}
            aria-label="Learning tools"
        >
            <div
                id="learnResizer"
                className="learn-resizer"
                role="separator"
                aria-orientation="vertical"
                title="Drag to resize · double-click to reset"
                onPointerDown={onGripDown}
                onDoubleClick={() => {
                    store.remove('learn-width');
                    setWidth(NaN);
                }}
            />
            <div className="learn-panel" ref={panelRef}>
                <div className="learn-head">
                    <span className="learn-title">
                        <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="m2.5 8.5 9.5-4.5 9.5 4.5L12 13z" />
                            <path d="M6.5 10.5V16c0 1.7 2.5 3 5.5 3s5.5-1.3 5.5-3v-5.5" />
                            <path d="M21.5 8.5V14" />
                        </svg>{' '}
                        Learn
                        <span id="learnViewName" className="learn-title-view">
                            {learn.view === 'code' ? ' — Code' : ' — Definitions'}
                        </span>
                    </span>
                    <span id="learnCount" className="sidebar-count">
                        {learn.visibleItems.length ? String(learn.visibleItems.length) : ''}
                    </span>
                    <span id="learnPos" className="learn-where learn-pos" title={pos.title || 'Where you are in the book'}>
                        {pos.text}
                    </span>
                    <button
                        id="learnDockBtn"
                        className={`learn-open${learn.docked ? ' active' : ''}`}
                        type="button"
                        aria-pressed={learn.docked}
                        title={
                            learn.docked
                                ? 'Docked — the reader narrows to make room. Click to float the panel over the page.'
                                : 'Floating over the page. Click to dock it so the reader narrows instead.'
                        }
                        onClick={() => learn.setDocked(!learn.docked)}
                    >
                        {learn.docked ? 'Dock' : 'Float'}
                    </button>
                    <button id="learnOpenBtn" className="learn-open" type="button" title="Open the whole list as a page in a new tab — readable, searchable, printable" onClick={learn.openIndexPage}>
                        Open
                    </button>
                    <button id="learnCloseBtn" className="learn-close" type="button" title="Close" aria-label="Close learning tools" onClick={learn.hide}>
                        <svg className="ico" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="m6 6 12 12" />
                            <path d="m18 6-12 12" />
                        </svg>
                    </button>
                </div>

                <div className="learn-controls">
                    <span className="learn-seg" id="learnScope" role="group" aria-label="Scope">
                        <button className={`learn-seg-btn${learn.scope === 'chapter' ? ' active' : ''}`} data-scope="chapter" type="button" title="Only the section you're reading" onClick={() => learn.setScope('chapter')}>
                            This section
                        </button>
                        <button className={`learn-seg-btn${learn.scope === 'book' ? ' active' : ''}`} data-scope="book" type="button" title="Sweep every section — slower, and the index you can browse" onClick={() => learn.setScope('book')}>
                            Whole book
                        </button>
                    </span>
                    <span className="learn-seg" id="learnEngine" role="group" aria-label="Engine">
                        <button className={`learn-seg-btn${learn.engine === 'nlp' ? ' active' : ''}`} data-engine="nlp" type="button" title="Markup + language patterns, in the browser. Instant." onClick={() => learn.setEngine('nlp')}>
                            NLP
                        </button>
                        <button
                            className={`learn-seg-btn${learn.engine === 'llm' ? ' active' : ''}`}
                            data-engine="llm"
                            type="button"
                            title="Ask Claude what each sample demonstrates, and what the text defines. With Whole book it runs section by section, skipping ones already cached — it asks first and Rescan stops it."
                            onClick={() => learn.setEngine('llm')}
                        >
                            AI
                        </button>
                    </span>
                    <button id="learnScanBtn" className="learn-scan" type="button" title="Scan again" onClick={() => (learn.scanning ? learn.stop() : void learn.scan(true))}>
                        {learn.scanning ? 'Stop' : 'Rescan'}
                    </button>
                    {/* Only while the AI engine is selected — the NLP pass runs
                        in the browser and needs no server. */}
                    <AiStatePlaceholder hidden={learn.engine !== 'llm'} />
                </div>

                <div className="learn-filters">
                    <input
                        type="text"
                        id="learnFilter"
                        className="search-input learn-filter"
                        placeholder={learn.view === 'code' ? 'Filter code samples…' : 'Filter definitions…'}
                        value={learn.filterText}
                        onChange={(e) => learn.setFilterText(e.target.value)}
                    />
                    <select
                        id="learnKind"
                        className={`learn-kind${learn.view === 'code' ? '' : ' hidden'}`}
                        title="Show only one kind of sample"
                        value={learn.kindFilter}
                        onChange={(e) => learn.setKindFilter(e.target.value)}
                    >
                        <option value="">All types ({learn.items.code.length})</option>
                        {learn.kinds.map((k) => (
                            <option key={k.key} value={k.key}>
                                {kindLabel(k.key)} ({k.count})
                            </option>
                        ))}
                    </select>
                </div>

                <div id="learnStatus" className={`learn-status${learn.status.kind ? ` learn-status-${learn.status.kind}` : ''}`}>
                    {learn.status.text}
                </div>

                <div id="learnBody" className="learn-body">
                    {learn.visibleItems.map((item, i) => {
                        const head =
                            groupHeadings && item.chapter !== lastChapter ? (
                                <div className="learn-group" key={`g${item.chapter}`}>
                                    {learn.chapterTitle(item.chapter)}
                                </div>
                            ) : null;
                        lastChapter = item.chapter;
                        return (
                            <div key={`${item.chapter}:${i}`} style={{ display: 'contents' }}>
                                {head}
                                {item.kind === 'code' ? (
                                    <CodeCard item={item} learn={learn} />
                                ) : (
                                    <DefinitionCard item={item} learn={learn} />
                                )}
                            </div>
                        );
                    })}
                </div>
                <p id="learnEmpty" className={`toc-empty${learn.visibleItems.length ? ' hidden' : ''}`}>
                    {learn.emptyMessage}
                </p>

                <div className="learn-foot">
                    <input
                        type="text"
                        id="learnAskInput"
                        className="reader-ask-input"
                        placeholder="Ask or Comment …"
                        autoComplete="off"
                        aria-label="Ask a question about this section"
                        value={ask}
                        onChange={(e) => setAsk(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key !== 'Enter' || !ask.trim()) return;
                            document.dispatchEvent(new CustomEvent('learn-ask', { detail: { question: ask.trim(), chapter: currentChapter } }));
                            setAsk('');
                        }}
                    />
                </div>
            </div>

            <LearnRail
                leading={railLeading}
                view={learn.open ? learn.view : null}
                onView={(v) => {
                    // A click on the button that is already lit closes the panel
                    if (learn.open && learn.view === v) {
                        learn.hide();
                        return;
                    }
                    learn.setView(v);
                    // With the panel closed the rail is the only thing showing,
                    // so a click on it is a request to open that list.
                    if (!learn.open) learn.show();
                }}
            >
                {railExtras}
            </LearnRail>
        </div>
    );
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

const WHAT_TITLES: Record<string, string> = {
    caption: "From the sample's own caption",
    text: 'From the paragraph that introduces it',
    heading: 'The section it sits in',
    ai: 'Written by Claude from the section text',
};

function Highlighted({ text, lang }: { text: string; lang: string }) {
    return (
        <>
            {highlightTokens(text, lang).map((t, i) => (t.cls ? <span key={i} className={t.cls}>{t.text}</span> : t.text))}
        </>
    );
}

function CodeCard({ item, learn }: { item: CodeItem; learn: LearnController }) {
    const [full, setFull] = useState(false);
    const at = learn.locate(item);
    const where = whereText(at);
    const preview = item.code.split('\n').slice(0, PREVIEW_LINES).join('\n');
    return (
        <div className="learn-item">
            <div className="learn-item-head">
                <span className="learn-badge">{item.label}</span>
                {item.lang && <span className="learn-lang">{item.lang}</span>}
                {item.file && <span className="learn-file">{item.file}</span>}
                <span className="learn-meta">
                    {item.lines} line{item.lines === 1 ? '' : 's'}
                </span>
                {where && (
                    <span
                        className="learn-where"
                        title={at.estimated ? `About page ${at.page} of ${at.pages} (400 words a page — this book has no printed page numbers)` : `Page ${at.page} of the source PDF`}
                    >
                        {where}
                    </span>
                )}
                {item.concept && <span className="learn-concept">{item.concept}</span>}
            </div>
            {item.what && (
                <div className={`learn-what${item.whatSource === 'ai' ? ' learn-what-ai' : ''}`} title={WHAT_TITLES[item.whatSource] || ''}>
                    {item.what}
                </div>
            )}
            <pre
                className={`learn-code${item.lines > PREVIEW_LINES ? ' learn-code-clipped' : ''}${full ? ' learn-code-full' : ''}`}
                title="Click to show the whole sample"
                onClick={() => setFull((v) => !v)}
            >
                <Highlighted text={full ? item.code : preview} lang={item.lang} />
            </pre>
            <div className="learn-actions">
                <button type="button" className="learn-action" title="Scroll the reader to this sample" onClick={() => void learn.jumpTo(item)}>
                    Jump
                </button>
                <button type="button" className="learn-action" title="Copy the code" onClick={() => void navigator.clipboard?.writeText(item.code)}>
                    Copy
                </button>
            </div>
        </div>
    );
}

const SOURCE_LABELS: Record<string, string> = { list: 'defined list', pattern: 'from prose', ai: 'AI' };

function DefinitionCard({ item, learn }: { item: DefinitionItem; learn: LearnController }) {
    return (
        <div className="learn-item">
            <div className="learn-item-head">
                <span className="learn-term">{item.term}</span>
                <span className={`learn-src learn-src-${item.source}`}>{SOURCE_LABELS[item.source] || item.source}</span>
            </div>
            <div className="learn-def">{item.definition}</div>
            <div className="learn-actions">
                {item.anchor && (
                    <button type="button" className="learn-action" title="Find this in the text" onClick={() => void learn.jumpTo(item)}>
                        Jump
                    </button>
                )}
                <button type="button" className="learn-action" title="Copy term and definition" onClick={() => void navigator.clipboard?.writeText(`${item.term} — ${item.definition}`)}>
                    Copy
                </button>
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------
// AI status — a minimal stand-in until <AiStatusPill> lands: reads
// /api/ai/status once and paints the same classes.
// ---------------------------------------------------------------------------

function AiStatePlaceholder({ hidden }: { hidden: boolean }) {
    const [up, setUp] = useState<boolean | null>(null);
    useEffect(() => {
        if (hidden || up !== null) return;
        let cancelled = false;
        fetch(lib('/api/ai/status'))
            .then((r) => r.json())
            .then((d: { up?: boolean }) => {
                if (!cancelled) setUp(d.up === true);
            })
            .catch(() => {
                if (!cancelled) setUp(null);
            });
        return () => {
            cancelled = true;
        };
    }, [hidden, up]);
    const cls = up === null ? 'unknown' : up ? 'up' : 'down';
    const label = up === null ? 'Checking…' : up ? 'AI online' : 'AI offline';
    return (
        <span id="learnAiState" className={`ai-state ai-state-${cls}${hidden ? ' hidden' : ''}`}>
            <span className="ai-dot" aria-hidden="true" />
            <span className="ai-label">{label}</span>
        </span>
    );
}
