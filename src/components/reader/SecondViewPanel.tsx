/**
 * Second view — a second, independent window onto the same book, in a
 * right-rail panel. It has its own scroll position, its own section and its
 * own TTS player, none of them tied to the main reader: you can scan ahead (or
 * back) here while the main player keeps reading, or have this view read to
 * you as well — both voices play at once.
 *
 * Its player reads the saved playback settings (speeds, skips, volumes) like
 * the main one but never writes them back (`persist: false`), so nothing done
 * here moves the main player. The one setting of its own is the voice.
 *
 * "Page by page" stops reading at the end of the page it started on: a PDF
 * sheet for fixed-layout books, one screenful of the panel otherwise. Play
 * again reads the next page.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../../lib/api';
import { buildSection, takeNodes } from '../../lib/sectionCache';
import { fixImagePaths, applySentenceColorClasses } from '../../lib/decorations';
import { runCodeTagging, type SentenceElement } from '../../lib/codeDetect';
import { TTSPlayer } from '../../lib/ttsPlayer';
import { store } from '../../lib/storage';
import { useVoices, VoiceOptions } from '../../hooks/useVoices';
import type { Book, Chapter, Sentence } from '../../lib/types';
import { LearnRailButton } from './LearnRail';
import PanelClose from './PanelClose';

const WIDTH_KEY = 'second-view-width';
const VOICE_KEY = 'second-view-voice';
const PAGE_MODE_KEY = 'second-view-page-mode';
const posKey = (bookId: string) => `second-view-pos-${bookId}`;

const MIN_W = 320;
const DEFAULT_W = 520;

export const SECOND_VIEW_ICON = (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.5" y="4" width="11" height="16" rx="1.5" />
        <rect x="15.5" y="4" width="6" height="16" rx="1.2" />
        <path d="M5.5 8.5h5" />
        <path d="M5.5 12h5" />
        <path d="M5.5 15.5h3" />
        <path d="m17.6 10.5 2 1.5-2 1.5z" fill="currentColor" />
    </svg>
);

interface Props {
    open: boolean;
    bookId: string;
    book: Book | null;
    chapters: Chapter[];
    /** The main reader's section — where the view opens the first time. */
    mainChapter: number;
}

export default function SecondViewPanel({ open, bookId, book, chapters, mainChapter }: Props) {
    const voices = useVoices();
    const asideRef = useRef<HTMLElement>(null);
    const areaRef = useRef<HTMLDivElement>(null);
    const viewerRef = useRef<HTMLDivElement>(null);
    const playerRef = useRef<TTSPlayer | null>(null);
    const elsRef = useRef<SentenceElement[]>([]);
    const bySentence = useRef(new Map<number, SentenceElement[]>());
    const loadEpoch = useRef(0);
    const pageStart = useRef<Element | null>(null);

    const [chapter, setChapter] = useState<number | null>(null);
    const chapterRef = useRef<number | null>(null);
    chapterRef.current = chapter;
    const chaptersRef = useRef(chapters);
    chaptersRef.current = chapters;

    const [playing, setPlaying] = useState(false);
    const [cursor, setCursor] = useState(0);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(false);
    const [voice, setVoice] = useState(() => store.get(VOICE_KEY) ?? '');
    const [pageMode, setPageMode] = useState(() => store.getBool(PAGE_MODE_KEY, false));
    const pageModeRef = useRef(pageMode);
    pageModeRef.current = pageMode;
    const [width, setWidth] = useState(() => Math.max(MIN_W, store.getNum(WIDTH_KEY, DEFAULT_W)));

    // ---- elements for a player index --------------------------------------
    const elsFor = useCallback((i: number): SentenceElement[] => {
        const s = playerRef.current?.sentences[i];
        return s ? (bySentence.current.get(s.index) ?? []) : [];
    }, []);

    /** Scroll the area so `el` sits at `where` ('top' | 'center'), within the panel only. */
    const scrollTo = useCallback((el: Element, where: 'top' | 'center') => {
        const area = areaRef.current;
        if (!area) return;
        const a = area.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const delta = where === 'top' ? r.top - a.top - 12 : r.top + r.height / 2 - (a.top + a.height / 2);
        area.scrollTo({ top: area.scrollTop + delta, behavior: 'smooth' });
    }, []);

    const inView = useCallback((el: Element) => {
        const area = areaRef.current;
        if (!area) return false;
        const a = area.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return r.bottom > a.top && r.top < a.bottom;
    }, []);

    const highlight = useCallback(
        (i: number, follow: boolean) => {
            elsRef.current.forEach((el) => el.classList.remove('current'));
            const els = elsFor(i);
            els.forEach((el) => el.classList.add('current'));
            if (follow && els[0] && !inView(els[0])) scrollTo(els[0], 'center');
        },
        [elsFor, inView, scrollTo],
    );

    /** First sentence showing at the top of the panel, as a player index. */
    const firstVisible = useCallback((): number | null => {
        const area = areaRef.current;
        const player = playerRef.current;
        if (!area || !player) return null;
        const top = area.getBoundingClientRect().top;
        for (let i = 0; i < player.sentences.length; i++) {
            const el = elsFor(i)[0];
            if (el && el.getBoundingClientRect().bottom > top + 2) return i;
        }
        return null;
    }, [elsFor]);

    // ---- page by page ------------------------------------------------------
    const stopBefore = useCallback(
        (i: number): boolean => {
            if (!pageModeRef.current) return false;
            const el = elsFor(i)[0];
            const area = areaRef.current;
            if (!el || !area) return false;
            const sheet = el.closest('.pf');
            let crossed: boolean;
            if (pageStart.current) crossed = sheet !== pageStart.current;
            else crossed = el.getBoundingClientRect().bottom > area.getBoundingClientRect().bottom + 2;
            if (!crossed) return false;
            // Parked on the next page's first sentence: show that page.
            highlight(i, false);
            scrollTo(sheet ?? el, 'top');
            return true;
        },
        [elsFor, highlight, scrollTo],
    );
    const stopBeforeRef = useRef(stopBefore);
    stopBeforeRef.current = stopBefore;

    // ---- fit fixed-layout pages to the panel's width ------------------------
    const fit = useCallback(() => {
        const viewer = viewerRef.current;
        const area = areaRef.current;
        if (!viewer || !area) return;
        const sheet = viewer.querySelector<HTMLElement>('.pf');
        if (!sheet) {
            viewer.style.zoom = '';
            return;
        }
        viewer.style.zoom = '1';
        const w = sheet.offsetWidth;
        if (w > 0) viewer.style.zoom = String(Math.min(3, (area.clientWidth - 24) / w));
    }, []);

    // ---- load a section ----------------------------------------------------
    const loadChapter = useCallback(
        async (index: number, opts: { autoplay?: boolean; scrollTop?: number } = {}) => {
            const viewer = viewerRef.current;
            const player = playerRef.current;
            if (!viewer || !player || index < 0 || index >= chaptersRef.current.length) return;
            const epoch = ++loadEpoch.current;
            player.pause();
            setLoading(true);
            setChapter(index);
            try {
                const data = await API.getChapter(bookId, index);
                if (epoch !== loadEpoch.current) return;
                const section = buildSection(fixImagePaths(data.content, bookId), data.sentences ?? [], false);
                viewer.replaceChildren(...(takeNodes(section, false) ?? []));
                viewer.classList.toggle('page-image', !!book?.pageImageMode);
                fit();

                const els = Array.from(viewer.querySelectorAll<SentenceElement>('[data-sentence]')).sort(
                    (a, b) => parseInt(a.dataset.sentence ?? '') - parseInt(b.dataset.sentence ?? ''),
                );
                let sentences: Sentence[] = data.sentences ?? [];
                if (!sentences.length) {
                    sentences = els.map((el, idx) => ({ index: parseInt(el.dataset.sentence ?? '') || idx, text: (el.textContent ?? '').trim() }));
                }
                const byIndex = new Map(sentences.map((s) => [s.index, s]));
                const map = new Map<number, SentenceElement[]>();
                for (const el of els) {
                    const n = parseInt(el.dataset.sentence ?? '');
                    el._sentenceData = byIndex.get(n);
                    el.style.cursor = 'pointer';
                    if (!map.has(n)) map.set(n, []);
                    map.get(n)!.push(el);
                }
                elsRef.current = els;
                bySentence.current = map;
                // Code lines flagged the same way the main reader does it (so
                // "skip code" holds here too) — without its document event,
                // which would make the main reader's code tools re-index.
                runCodeTagging(els);
                applySentenceColorClasses(viewer);

                player.setBookInfo(`second-${bookId}`, index);
                player.setSentences(sentences, els);
                const area = areaRef.current;
                if (area) area.scrollTop = opts.scrollTop ?? 0;
                highlight(0, false);
                if (opts.autoplay) void playRef.current();
            } catch (err) {
                if (epoch === loadEpoch.current) viewer.textContent = `Could not load this section: ${(err as Error).message}`;
            } finally {
                if (epoch === loadEpoch.current) setLoading(false);
            }
        },
        // play is stable via playRef below
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [bookId, book?.pageImageMode, fit, highlight],
    );
    const loadChapterRef = useRef(loadChapter);
    loadChapterRef.current = loadChapter;

    // ---- the player --------------------------------------------------------
    useEffect(() => {
        const player = new TTSPlayer({
            persist: false,
            onSentenceChange: (i, _s, reason) => highlight(i, reason === 'playback' && !pageModeRef.current),
            onPlayStateChange: setPlaying,
            onProgressUpdate: (cur, tot) => {
                setCursor(cur);
                setTotal(tot);
            },
            onChapterEnd: (wasPlaying) => {
                const ch = chapterRef.current;
                if (wasPlaying && ch !== null && ch < chaptersRef.current.length - 1) {
                    void loadChapterRef.current(ch + 1, { autoplay: !pageModeRef.current });
                }
            },
            stopBefore: (i) => stopBeforeRef.current(i),
        });
        // Always the TTS server: the browser voice is one shared speech queue,
        // and this view cancelling it would cut the main reader off.
        player.setBrowserVoice(false);
        playerRef.current = player;
        return () => {
            player.destroy();
            playerRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // The voice: this view's own pick, else whatever the main reader uses.
    useEffect(() => {
        playerRef.current?.setDefaultVoice(voice || store.get('tts-voice') || null);
    }, [voice]);

    /** Play from the cursor — or, when the cursor has been scrolled away, from the top of the panel. */
    const play = useCallback(async () => {
        const player = playerRef.current;
        if (!player || !player.getTotalCount()) return;
        // Same speeds as the main reader, as they stand right now.
        player.setServerSpeed(store.getNum('tts-server-speed', player.getSettings().serverSpeed));
        player.setPlaybackSpeed(store.getNum('tts-playback-speed', player.getSettings().playbackSpeed));
        player.setDefaultVoice(voice || store.get('tts-voice') || null);

        const curEl = elsFor(player.getCurrentIndex())[0];
        if (!curEl || !inView(curEl)) {
            const top = firstVisible();
            if (top !== null) player.goTo(top);
        }
        const startEl = elsFor(player.getCurrentIndex())[0];
        pageStart.current = startEl?.closest('.pf') ?? null;
        await player.play();
    }, [elsFor, firstVisible, inView, voice]);
    const playRef = useRef(play);
    playRef.current = play;

    const toggle = useCallback(() => {
        const player = playerRef.current;
        if (!player) return;
        if (player.isPlaying) player.pause();
        else void playRef.current();
    }, []);

    // ---- open / close / book change ----------------------------------------
    useEffect(() => {
        chapterRef.current = null;
        setChapter(null);
        playerRef.current?.pause();
    }, [bookId]);

    useEffect(() => {
        if (!open) {
            playerRef.current?.pause();
            return;
        }
        if (chapterRef.current !== null || !chapters.length) return;
        const saved = store.getJSON<{ chapter?: number; scrollTop?: number } | null>(posKey(bookId), null);
        const start = saved?.chapter ?? mainChapter;
        void loadChapter(Math.min(Math.max(0, start), chapters.length - 1), { scrollTop: saved?.chapter !== undefined ? saved.scrollTop : 0 });
    }, [open, chapters.length, bookId, mainChapter, loadChapter]);

    // Remember where the view was, per book.
    useEffect(() => {
        const area = areaRef.current;
        if (!area) return;
        let t = 0;
        const save = () => {
            clearTimeout(t);
            t = window.setTimeout(() => {
                if (chapterRef.current === null) return;
                store.setJSON(posKey(bookId), { chapter: chapterRef.current, scrollTop: Math.round(area.scrollTop) });
            }, 300);
        };
        area.addEventListener('scroll', save, { passive: true });
        return () => {
            clearTimeout(t);
            area.removeEventListener('scroll', save);
        };
    }, [bookId]);

    useEffect(() => {
        const area = areaRef.current;
        if (!area || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => fit());
        ro.observe(area);
        return () => ro.disconnect();
    }, [fit]);

    // ---- clicks and keys -----------------------------------------------------
    /** Click a sentence: the cursor moves there (and reading follows, if on). */
    const onViewerClick = (e: React.MouseEvent) => {
        const el = (e.target as HTMLElement).closest<HTMLElement>('[data-sentence]');
        const player = playerRef.current;
        if (!el || !player) return;
        const n = parseInt(el.dataset.sentence ?? '');
        const i = player.sentences.findIndex((s) => s.index === n);
        if (i < 0) return;
        player.goTo(i);
        pageStart.current = el.closest('.pf');
    };

    /** Keys inside the panel drive this view, not the main reader. */
    const onKeyDown = (e: React.KeyboardEvent) => {
        const t = e.target as HTMLElement;
        if (t.closest('select, input, textarea')) return;
        const player = playerRef.current;
        if (e.key === ' ') {
            e.preventDefault();
            toggle();
        } else if (e.key === 'ArrowRight' && player) {
            e.preventDefault();
            player.goTo(player.getCurrentIndex() + 1);
        } else if (e.key === 'ArrowLeft' && player) {
            e.preventDefault();
            player.goTo(player.getCurrentIndex() - 1);
        } else if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) {
            return;
        }
        // Scroll keys keep their default (scrolling this panel) but stop here.
        e.stopPropagation();
    };

    // ---- resize ----------------------------------------------------------------
    const startResize = (e: React.PointerEvent) => {
        e.preventDefault();
        const x0 = e.clientX;
        const w0 = width;
        const move = (ev: PointerEvent) => setWidth(Math.max(MIN_W, Math.min(window.innerWidth * 0.7, w0 + (x0 - ev.clientX))));
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            document.body.classList.remove('second-view-resizing');
        };
        document.body.classList.add('second-view-resizing');
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };
    useEffect(() => {
        store.set(WIDTH_KEY, Math.round(width));
    }, [width]);

    const ch = chapter ?? -1;
    const sectionTitle = (c: Chapter, i: number) => c.title || `Section ${i + 1}`;

    return (
        <aside
            ref={asideRef}
            id="secondViewSidebar"
            className={`second-view-sidebar${open ? '' : ' hidden'}`}
            style={{ width }}
            aria-label="Second view of the book"
            onKeyDown={onKeyDown}
        >
            <div className="second-view-resizer" onPointerDown={startResize} title="Drag to resize" />
            <div className="sidebar-header">
                <PanelClose />
                <span className="second-view-title">
                    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="2.5" y="4" width="11" height="16" rx="1.5" />
                        <rect x="15.5" y="4" width="6" height="16" rx="1.2" />
                    </svg>{' '}
                    Second view
                </span>
                <select
                    className="second-view-section"
                    value={ch}
                    title="Section shown in this view"
                    onChange={(e) => void loadChapter(Number(e.target.value))}
                >
                    {ch < 0 && <option value={-1}>…</option>}
                    {chapters.map((c, i) => (
                        <option key={i} value={i}>
                            {sectionTitle(c, i)}
                        </option>
                    ))}
                </select>
            </div>

            <div ref={areaRef} className={`second-view-area${loading ? ' loading' : ''}`} tabIndex={0}>
                <div ref={viewerRef} className="content-viewer second-viewer" onClick={onViewerClick} />
                {!chapters.length && <p className="toc-empty">This book has no sections to open here.</p>}
            </div>

            <div className="second-view-transport">
                <button type="button" className="sv-btn" title="Previous section" disabled={ch <= 0} onClick={() => void loadChapter(ch - 1)}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeLinejoin="round">
                        <polygon points="19 20 9 12 19 4 19 20" />
                        <line x1="5" y1="19" x2="5" y2="5" strokeLinecap="round" />
                    </svg>
                </button>
                <button type="button" className="sv-btn" title="Previous sentence (←)" onClick={() => playerRef.current?.goTo(cursor - 1)}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <polygon points="11.5 18 3 12 11.5 6" />
                        <polygon points="21 18 12.5 12 21 6" />
                    </svg>
                </button>
                <button type="button" className={`sv-btn sv-play${playing ? ' playing' : ''}`} title="Play / pause this view (Space)" onClick={toggle}>
                    {playing ? (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                            <rect x="5" y="4" width="4.5" height="16" rx="1.2" />
                            <rect x="14.5" y="4" width="4.5" height="16" rx="1.2" />
                        </svg>
                    ) : (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                            <polygon points="7 4 20 12 7 20 7 4" />
                        </svg>
                    )}
                </button>
                <button type="button" className="sv-btn" title="Next sentence (→)" onClick={() => playerRef.current?.goTo(cursor + 1)}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <polygon points="3 18 11.5 12 3 6" />
                        <polygon points="12.5 18 21 12 12.5 6" />
                    </svg>
                </button>
                <button type="button" className="sv-btn" title="Next section" disabled={ch < 0 || ch >= chapters.length - 1} onClick={() => void loadChapter(ch + 1)}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeLinejoin="round">
                        <polygon points="5 4 15 12 5 20 5 4" />
                        <line x1="19" y1="5" x2="19" y2="19" strokeLinecap="round" />
                    </svg>
                </button>
                <button
                    type="button"
                    className={`sv-toggle${pageMode ? ' active' : ''}`}
                    aria-pressed={pageMode}
                    title="Page by page — stop at the end of each page; Play reads the next one"
                    onClick={() => {
                        setPageMode(!pageMode);
                        store.set(PAGE_MODE_KEY, !pageMode);
                    }}
                >
                    Page by page
                </button>
                <span className="sv-count">{total ? `${Math.min(cursor + 1, total)} / ${total}` : ''}</span>
                <select
                    className="sv-voice"
                    value={voice}
                    title="Voice for this view only"
                    onChange={(e) => {
                        setVoice(e.target.value);
                        store.set(VOICE_KEY, e.target.value);
                    }}
                >
                    <option value="">Same voice as main</option>
                    <VoiceOptions byEngine={voices.byEngine} />
                </select>
            </div>
        </aside>
    );
}

/** The right-rail button (#railSecondViewBtn) that opens the panel. */
export function SecondViewRailButton({ active, onClick }: { active: boolean; onClick: () => void }) {
    return (
        <LearnRailButton
            id="railSecondViewBtn"
            active={active}
            title="Second view — the same book in its own window, with its own scroll and its own player: scan another section, or have it read to you, while the main reader carries on"
            ariaLabel="Second view"
            label="2nd view"
            onClick={onClick}
        >
            {SECOND_VIEW_ICON}
        </LearnRailButton>
    );
}
