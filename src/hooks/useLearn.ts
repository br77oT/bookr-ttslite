/**
 * useLearn — state and jobs behind the Learn flyout (port of the instance half
 * of reader-learn.js). The extraction itself is in lib/learn.ts.
 *
 * Scope is the open section or the whole book; engine is NLP (in the browser)
 * or AI (POST /api/books/:id/learn/:index, answered about the code blocks by
 * number so descriptions attach to the elements the NLP pass found). Rescan
 * doubles as Stop while a job runs.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { API } from '../lib/api';
import { ensureNlp } from '../lib/decorations';
import {
    applyAiCode,
    blocksFor,
    buildIndexPage,
    chapterStart as chapterStartOf,
    dedupeDefinitions,
    emptyItems,
    extract,
    filterItems,
    findTextIn,
    kindCounts,
    locate as locateItem,
    socketDown,
    whereText,
    type CodeItem,
    type DefinitionItem,
    type LearnAiResponse,
    type LearnEngine,
    type LearnItem,
    type LearnItems,
    type LearnScope,
    type LearnView,
} from '../lib/learn';
import { store } from '../lib/storage';
import type { Book, Chapter } from '../lib/types';
import { confirmDialog } from '../lib/dialog';

export const LEARN_RAIL_EVENT = 'learn-rail-change';
export const LEARN_RAIL_KEY = 'learn-rail';

export function readLearnRail(): boolean {
    return store.get(LEARN_RAIL_KEY) !== 'off';
}

/** Settings ▸ Appearance owns the "keep the rail visible" preference. */
export function setLearnRailSetting(on: boolean) {
    store.set(LEARN_RAIL_KEY, on ? 'on' : 'off');
    window.dispatchEvent(new CustomEvent(LEARN_RAIL_EVENT, { detail: { on } }));
}

export type StatusKind = '' | 'warn' | 'error';

export interface UseLearnOptions {
    bookId: string;
    book: Book | null;
    chapters: Chapter[];
    currentChapter: number;
    viewerRef: RefObject<HTMLElement | null>;
    /** Load another section (recording the jump); resolves once it has landed. */
    onNavigate: (chapterIndex: number) => Promise<void>;
    /** One-page PDF view, if the reader has one: turn to the element's page. */
    reveal?: (el: Element) => void;
    /** Hook for the AI status pill: a job just hit the socket, up or down. */
    onAiUp?: () => void;
    onAiDown?: (message?: string) => void;
}

export function useLearn(opts: UseLearnOptions) {
    const { bookId, book, chapters, currentChapter, viewerRef, onNavigate, reveal } = opts;

    const [open, setOpen] = useState(false);
    const [view, setViewState] = useState<LearnView>(() => (store.get('learn-view') as LearnView) || 'code');
    const [docked, setDockedState] = useState(() => store.get('learn-dock') !== 'float');
    const [railAlways, setRailAlways] = useState(readLearnRail);
    const [scope, setScopeState] = useState<LearnScope>(() => (store.get('learn-scope') as LearnScope) || 'chapter');
    const [engine, setEngineState] = useState<LearnEngine>('nlp');
    const [kindFilter, setKindFilter] = useState('');
    const [filterText, setFilterText] = useState('');
    const [items, setItemsState] = useState<LearnItems>(emptyItems);
    const [status, setStatusState] = useState<{ text: string; kind: StatusKind }>({ text: '', kind: '' });
    const [scanning, setScanning] = useState(false);
    const [scanLabel, setScanLabel] = useState('');

    // Mutable mirrors for the async jobs.
    const itemsRef = useRef(items);
    const cancelled = useRef(false);
    const scanningRef = useRef(false);
    const scannedChapter = useRef<number | null>(null);
    const bookSections = useRef<{ index: number; code: CodeItem[] }[] | null>(null);
    const engineRef = useRef(engine);
    engineRef.current = engine;
    const scopeRef = useRef(scope);
    scopeRef.current = scope;
    const chaptersRef = useRef(chapters);
    chaptersRef.current = chapters;
    const currentRef = useRef(currentChapter);
    currentRef.current = currentChapter;
    const openRef = useRef(open);
    openRef.current = open;

    const setItems = useCallback((next: LearnItems) => {
        itemsRef.current = next;
        setItemsState({ code: next.code.slice(), definitions: next.definitions.slice() });
    }, []);
    const setStatus = useCallback((text: string, kind: StatusKind = '') => setStatusState({ text, kind }), []);

    const chapterTitle = useCallback((index: number) => chaptersRef.current[index]?.title || `Section ${index + 1}`, []);

    // Rail preference from the settings box.
    useEffect(() => {
        const onChange = () => setRailAlways(readLearnRail());
        window.addEventListener(LEARN_RAIL_EVENT, onChange);
        return () => window.removeEventListener(LEARN_RAIL_EVENT, onChange);
    }, []);

    // ---------------------------------------------------------------- scanning

    const hasResultsForScope = useCallback(() => {
        const it = itemsRef.current;
        if (!it.code.length && !it.definitions.length) return false;
        return scopeRef.current !== 'chapter' || scannedChapter.current === currentRef.current;
    }, []);

    /** One section's AI round-trip. */
    const askChapter = useCallback(
        async (index: number, codeItems: CodeItem[], force: boolean): Promise<LearnAiResponse> => {
            const data = await API.postLearn(bookId, index, blocksFor(codeItems), force);
            applyAiCode(codeItems, data.result);
            return data;
        },
        [bookId],
    );

    /** Book-wide: fold in the section's AI definitions without losing the rest. */
    const addAiDefinitions = useCallback(
        (result: LearnAiResponse['result'], index: number) => {
            const defs = itemsRef.current.definitions.slice();
            const seen = new Set(defs.map((d) => d.term.toLowerCase()));
            for (const d of result?.definitions || []) {
                if (seen.has(d.term.toLowerCase())) continue;
                seen.add(d.term.toLowerCase());
                defs.push({ kind: 'def', chapter: index, term: d.term, definition: d.definition, source: 'ai', confidence: 0.9, anchor: d.term });
            }
            setItems({ code: itemsRef.current.code, definitions: defs });
        },
        [setItems],
    );

    /** Section scope: the AI list replaces the pattern guesses, keeps <dl> ones. */
    const mergeAiDefinitions = useCallback(
        (result: LearnAiResponse['result'], index: number) => {
            const fromMarkup = itemsRef.current.definitions.filter((d) => d.source === 'list');
            const seen = new Set(fromMarkup.map((d) => d.term.toLowerCase()));
            const viewer = viewerRef.current;
            const aiDefs: DefinitionItem[] = (result?.definitions || [])
                .filter((d) => !seen.has(d.term.toLowerCase()))
                .map((d) => ({
                    kind: 'def',
                    chapter: index,
                    term: d.term,
                    definition: d.definition,
                    source: 'ai',
                    confidence: 0.9,
                    anchor: viewer && findTextIn(viewer, d.term) ? d.term : null,
                }));
            setItems({ code: itemsRef.current.code, definitions: [...fromMarkup, ...aiDefs] });
        },
        [setItems, viewerRef],
    );

    const runAiPass = useCallback(
        async (index: number, force: boolean) => {
            setStatus('Asking Claude about this section… (this can take a minute)');
            try {
                const data = await askChapter(index, itemsRef.current.code, force);
                opts.onAiUp?.();
                mergeAiDefinitions(data.result, index);
                setItems({ ...itemsRef.current });
                setStatus(`${itemsRef.current.code.length} code · ${itemsRef.current.definitions.length} definitions · AI${data.cached ? ' (cached)' : ''}`);
            } catch (err) {
                const down = socketDown(err);
                if (down) opts.onAiDown?.((err as Error).message);
                setStatus(
                    down
                        ? 'The Claude socket server is not running — showing the NLP results. Use “Start it” above, then Rescan.'
                        : `AI pass failed: ${(err as Error).message}. Showing the NLP results.`,
                    'error',
                );
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [askChapter, mergeAiDefinitions, setItems, setStatus],
    );

    const runAiPassBook = useCallback(
        async (bySection: { index: number; code: CodeItem[] }[], force = false) => {
            if (!bySection.length) {
                setStatus('No code samples to describe — nothing to ask Claude about.', 'warn');
                return;
            }
            let cached: Record<string, unknown> = {};
            try {
                cached = (await API.getLearn(bookId)).chapters || {};
            } catch {
                /* no cache index — treat every section as fresh */
            }
            const answered = bySection.length - bySection.filter((s) => !cached[String(s.index)]).length;
            let regenerate = false;
            if (force && answered) {
                regenerate = await confirmDialog(
                    `Re-ask Claude about the ${answered} section${answered === 1 ? '' : 's'} already answered?\n\n` +
                        `OK = regenerate everything (${bySection.length} sections, about a minute each).\n` +
                        `Cancel = keep the cached answers and only fill in the rest.`,
                );
            }
            const toGenerate = regenerate ? bySection.length : bySection.length - answered;
            if (toGenerate) {
                const ok = await confirmDialog(
                    `Describe ${bySection.length} section${bySection.length === 1 ? '' : 's'} of code with Claude?\n\n` +
                        `${bySection.length - toGenerate} already answered (instant unless the text has changed), ` +
                        `${toGenerate} to generate — roughly a minute each.\n\n` +
                        `Rescan becomes Stop; anything already described is kept.`,
                );
                if (!ok) {
                    setStatus('AI pass cancelled — showing the NLP results.', 'warn');
                    return;
                }
            }

            let done = 0;
            let described = 0;
            let failed = 0;
            for (const section of bySection) {
                if (cancelled.current) break;
                done++;
                setStatus(`Claude ${done}/${bySection.length} — ${chapterTitle(section.index)}…` + (described ? ` (${described} samples described)` : ''));
                try {
                    const data = await askChapter(section.index, section.code, regenerate);
                    opts.onAiUp?.();
                    described += (data.result?.code || []).filter((c) => c.represents).length;
                    addAiDefinitions(data.result, section.index);
                } catch (err) {
                    failed++;
                    if (socketDown(err)) {
                        opts.onAiDown?.((err as Error).message);
                        setStatus('The Claude socket server is not running — stopping the AI pass. Use “Start it” above, then Rescan.', 'error');
                        return;
                    }
                }
                setItems({ ...itemsRef.current });
            }
            const stopped = cancelled.current ? `Stopped after ${done} of ${bySection.length} sections. ` : '';
            setStatus(
                `${stopped}${described} of ${itemsRef.current.code.length} samples described by Claude` +
                    (failed ? ` · ${failed} section${failed === 1 ? '' : 's'} failed` : ''),
                failed ? 'warn' : '',
            );
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [addAiDefinitions, askChapter, bookId, chapterTitle, setItems, setStatus],
    );

    const scanChapter = useCallback(
        async (force: boolean) => {
            const index = currentRef.current;
            const viewer = viewerRef.current;
            if (!viewer) return;
            await ensureNlp();
            const found = extract(viewer, index);
            setItems(found);
            scannedChapter.current = index;
            setScanLabel(chapterTitle(index));
            setStatus(`${found.code.length} code · ${found.definitions.length} definitions in this section`);
            if (engineRef.current === 'llm') await runAiPass(index, force);
        },
        [chapterTitle, runAiPass, setItems, setStatus, viewerRef],
    );

    const scanBook = useCallback(
        async (force: boolean) => {
            const chs = chaptersRef.current;
            const all: LearnItems = emptyItems();
            const currentIndex = currentRef.current;
            const viewer = viewerRef.current;
            const bySection: { index: number; code: CodeItem[] }[] = [];
            await ensureNlp();

            for (let i = 0; i < chs.length; i++) {
                if (cancelled.current) {
                    setStatus(`Stopped after ${i} of ${chs.length} sections.`, 'warn');
                    break;
                }
                setStatus(`Scanning section ${i + 1} of ${chs.length}…`);
                let root: ParentNode | null = null;
                if (i === currentIndex && viewer) root = viewer;
                else {
                    try {
                        const data = await API.getChapter(bookId, i);
                        root = new DOMParser().parseFromString(data.content || '', 'text/html').body;
                    } catch {
                        continue; // a missing section shouldn't stop the sweep
                    }
                }
                const found = extract(root, i);
                all.code.push(...found.code);
                all.definitions.push(...found.definitions);
                if (found.code.length) bySection.push({ index: i, code: found.code });
                // Show the index filling up rather than freezing until the end.
                if (i % 3 === 0 || i === chs.length - 1) {
                    setItems(all);
                    await new Promise((r) => setTimeout(r, 0));
                }
            }

            setItems(dedupeDefinitions(all));
            bookSections.current = bySection;
            setScanLabel('whole book');
            scannedChapter.current = null;
            if (!cancelled.current) {
                setStatus(`${itemsRef.current.code.length} code samples · ${itemsRef.current.definitions.length} definitions across ${chs.length} sections`);
            }
            if (engineRef.current === 'llm' && !cancelled.current) await runAiPassBook(bySection, force);
        },
        [bookId, runAiPassBook, setItems, setStatus, viewerRef],
    );

    /** One scanning job at a time, with Rescan doubling as its Stop button. */
    const runScan = useCallback(
        async (job: () => Promise<void>) => {
            if (scanningRef.current) return;
            scanningRef.current = true;
            cancelled.current = false;
            setScanning(true);
            try {
                await job();
            } catch (err) {
                console.error('Learn scan failed:', err);
                setStatus((err as Error).message || 'Scan failed.', 'error');
            } finally {
                scanningRef.current = false;
                setScanning(false);
            }
        },
        [setStatus],
    );

    const scan = useCallback(
        (force = false) => runScan(() => (scopeRef.current === 'book' ? scanBook(force) : scanChapter(force))),
        [runScan, scanBook, scanChapter],
    );

    const stop = useCallback(() => {
        cancelled.current = true;
        // An AI section already in flight has to come back before the loop
        // can end, so say so rather than looking ignored.
        if (engineRef.current === 'llm') setStatus('Stopping after this section…', 'warn');
    }, [setStatus]);

    // ---------------------------------------------------------------- controls

    const show = useCallback(() => {
        setOpen(true);
        openRef.current = true;
        if (!hasResultsForScope()) void scan();
    }, [hasResultsForScope, scan]);

    const hide = useCallback(() => {
        cancelled.current = true;
        setOpen(false);
        openRef.current = false;
    }, []);

    const toggle = useCallback(() => (openRef.current ? hide() : show()), [hide, show]);

    const setView = useCallback((v: LearnView) => {
        setViewState(v);
        store.set('learn-view', v);
    }, []);

    const setDocked = useCallback((on: boolean) => {
        setDockedState(on);
        store.set('learn-dock', on ? 'dock' : 'float');
        // Floating again needs the geometry the flyout applies on open.
        if (!on) requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }, []);

    const setScope = useCallback(
        (s: LearnScope) => {
            if (s === scopeRef.current) return;
            scopeRef.current = s;
            setScopeState(s);
            store.set('learn-scope', s);
            setItems(emptyItems());
            bookSections.current = null;
            scannedChapter.current = null;
            void scan();
        },
        [scan, setItems],
    );

    const setEngine = useCallback(
        (e: LearnEngine) => {
            if (e === engineRef.current) return;
            engineRef.current = e;
            setEngineState(e);
            // A book-wide sweep is a minute of fetching on its own. Switching
            // it to AI afterwards describes the list already on screen.
            if (e === 'llm' && scopeRef.current === 'book' && bookSections.current?.length) {
                const sections = bookSections.current;
                void runScan(() => runAiPassBook(sections));
                return;
            }
            void scan(e === 'llm');
        },
        [runAiPassBook, runScan, scan],
    );

    // The reader moved to another section.
    const lastChapter = useRef(currentChapter);
    useEffect(() => {
        if (lastChapter.current === currentChapter) return;
        lastChapter.current = currentChapter;
        if (scopeRef.current !== 'chapter') return;
        if (currentChapter === scannedChapter.current) return;
        setItems(emptyItems());
        scannedChapter.current = null;
        if (openRef.current) void scan();
    }, [currentChapter, scan, setItems]);

    // ---------------------------------------------------------------- derived

    const locate = useCallback(
        (item: { chapter: number; sentence: number | null; page: number | null }) => locateItem(item, book, chapters),
        [book, chapters],
    );

    const whereLabel = useCallback(
        (item: CodeItem) => {
            const t = whereText(locate(item));
            return t ? ` · ${t}` : '';
        },
        [locate],
    );

    const kinds = useMemo(() => kindCounts(items.code), [items.code]);
    const effectiveKind = kinds.some((k) => k.key === kindFilter) ? kindFilter : '';

    const visibleItems = useMemo<LearnItem[]>(() => {
        const list: LearnItem[] = view === 'code' ? items.code : items.definitions;
        return filterItems(list, { kind: view === 'code' ? effectiveKind : '', text: filterText, sortByChapter: scope === 'book' });
    }, [effectiveKind, filterText, items, scope, view]);

    const emptyMessage = useMemo(() => {
        if (scanning) return 'Scanning…';
        if (filterText || effectiveKind) return 'Nothing matches that filter.';
        if (view === 'code') {
            return 'No code samples found here. EPUBs are read from their <pre> markup; PDF imports have none, so those fall back to the line detector — which finds nothing in a book that has no listings.';
        }
        return 'No definitions found here. Try the AI engine, or a section that introduces terminology.';
    }, [effectiveKind, filterText, scanning, view]);

    // ---------------------------------------------------------------- jump

    const flash = useCallback(
        (el: Element) => {
            reveal?.(el); // one-page PDF view: turn to its page
            el.scrollIntoView({ block: 'center', behavior: 'smooth' });
            el.classList.add('learn-flash');
            setTimeout(() => el.classList.remove('learn-flash'), 1600);
        },
        [reveal],
    );

    const jumpTo = useCallback(
        async (item: LearnItem) => {
            if (item.kind === 'code' && item.el && document.contains(item.el)) return flash(item.el);
            await onNavigate(item.chapter);
            const viewer = viewerRef.current;
            if (!viewer) return;
            // The chapter renders asynchronously — give it a moment to land.
            for (let attempt = 0; attempt < 20; attempt++) {
                const target =
                    item.kind === 'code' && item.found !== 'detected'
                        ? viewer.querySelectorAll('pre')[item.ordinal] || findTextIn(viewer, item.anchor)
                        : findTextIn(viewer, item.anchor);
                if (target) return flash(target);
                await new Promise((r) => setTimeout(r, 100));
            }
            setStatus('Could not find that in the text — it may have moved.', 'warn');
        },
        [flash, onNavigate, setStatus, viewerRef],
    );

    // ---------------------------------------------------------------- open page

    const openIndexPage = useCallback(() => {
        if (!visibleItems.length) {
            setStatus('Nothing to open — scan first.', 'warn');
            return;
        }
        const html = buildIndexPage({
            bookTitle: (book?.title || 'This book').trim(),
            view,
            items: visibleItems,
            chapterTitle,
            whereLabel,
            scanLabel,
            engine,
        });
        const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
        const win = window.open(url, '_blank');
        if (!win) setStatus('The browser blocked the new tab — allow pop-ups for this site.', 'warn');
        // Revoking immediately would race the tab's own load on some browsers.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }, [book?.title, chapterTitle, engine, scanLabel, setStatus, view, visibleItems, whereLabel]);

    return {
        open,
        show,
        hide,
        toggle,
        view,
        setView,
        docked,
        setDocked,
        railAlways,
        scope,
        setScope,
        engine,
        setEngine,
        kinds,
        kindFilter: effectiveKind,
        setKindFilter,
        filterText,
        setFilterText,
        items,
        visibleItems,
        emptyMessage,
        status,
        scanning,
        scan,
        stop,
        chapterTitle,
        chapterStart: (index: number) => chapterStartOf(chapters, index),
        locate,
        jumpTo,
        openIndexPage,
    };
}

export type LearnController = ReturnType<typeof useLearn>;
