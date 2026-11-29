/**
 * useReader — the reader's engine.
 *
 * This is the React shape of what `reader.js` did in one 5,000-line closure:
 * load a book, render a chapter's HTML, wire its `.sentence[data-sentence]`
 * spans to the TTSPlayer, and keep position, progress and decorations in step.
 *
 * Two rules it exists to enforce:
 *  1. Chapter content is imperative DOM. React renders the HTML string once;
 *     highlighting, decorations and sentence↔player mapping then work on the
 *     live nodes. Re-rendering a chapter through React on every highlight would
 *     re-parse thousands of spans 20× a minute.
 *  2. The player is the source of truth for playback. Component state only
 *     mirrors what its callbacks report.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../lib/api';
import { AvatarStyle } from '../lib/config';
import {
    applyAttributionHighlight,
    applyCodeHighlighting,
    applyPosDecoration,
    applySentenceColorClasses,
    detectProperNouns,
    ensureNlp,
    fixImagePaths,
    speakerColor,
    stripEmbeddedStyles,
    tagCodeSentences,
    unwrapIndexTerms,
    wrapNounRuns,
    wrapQuoteRuns,
    type SentenceElement,
} from '../lib/decorations';
import { buildSection, pinStylesheets, takeNodes, unpinStylesheets, type PreparedSection } from '../lib/sectionCache';
import { currentNav, navIsCurrent } from '../lib/nav';
import { clearSpeakerLegend, renderSpeakerLegend } from '../lib/speakerLegend';
import { store } from '../lib/storage';
import { TTSPlayer, type SentenceChangeReason } from '../lib/ttsPlayer';
import { tocHasHref, tocHrefChapterIndex } from './useToc';
import { pageBadgeLabel, usePageNav, usePdfView, type PdfViewController } from './usePdfView';
import type { Book, Chapter, ProperNounsPayload, Sentence, TocItem } from '../lib/types';

export interface ReaderPosition {
    chapterIndex: number;
    sentenceIndex: number;
}

export interface DisplayToggles {
    underlineQuotes: boolean;
    underlineNouns: boolean;
    doubleUnderlineNouns: boolean;
    highlightVerbs: boolean;
    lookaheadNouns: boolean;
    softHighlight: boolean;
    h1Chime: boolean;
    showSpeakers: boolean;
    quoteAvatars: boolean;
    highlightAttributions: boolean;
    debugHighlightCode: boolean;
    debugSentenceColors: boolean;
    keepBookStyles: boolean;
}

const DISPLAY_KEYS: Record<keyof DisplayToggles, string> = {
    underlineQuotes: 'underline-quotes',
    underlineNouns: 'underline-nouns',
    doubleUnderlineNouns: 'double-underline-nouns',
    highlightVerbs: 'highlight-verbs',
    lookaheadNouns: 'lookahead-nouns',
    softHighlight: 'soft-highlight',
    h1Chime: 'h1-chime',
    showSpeakers: 'reader-show-speakers',
    quoteAvatars: 'reader-quote-avatars',
    highlightAttributions: 'reader-highlight-attributions',
    debugHighlightCode: 'reader-debug-code',
    debugSentenceColors: 'reader-debug-sentence-colors',
    keepBookStyles: 'keepBookStyles',
};

function readDisplayToggles(): DisplayToggles {
    const out = {} as DisplayToggles;
    for (const k of Object.keys(DISPLAY_KEYS) as (keyof DisplayToggles)[]) {
        const raw = store.get(DISPLAY_KEYS[k]);
        out[k] = raw === '1' || raw === 'true';
    }
    return out;
}

/** Blocks the look-ahead window stops at — it never crosses into the next block. */
const LOOKAHEAD_BLOCK = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, td, dd, figcaption';

const NAV_HISTORY_LIMIT = 3;

/** Teleprompter mode: the fraction of the viewer height the read sentence is pinned at. */
const TELEPROMPTER_FOCUS = 0.38;

/**
 * Keep a pane scrolled to its foot while its content settles — page images
 * and a late refit grow it after the landing scroll. Lets go at the reader's
 * first wheel, key or touch, or after a couple of seconds. Returns the release.
 */
function pinToFoot(area: HTMLElement, content: HTMLElement): () => void {
    const ro = new ResizeObserver(() => {
        area.scrollTop = area.scrollHeight;
    });
    ro.observe(content);
    const onInput = (e: Event) => {
        // A wheel the reader page swallowed (section-change momentum) isn't the reader moving.
        if (!e.defaultPrevented) release();
    };
    const release = () => {
        ro.disconnect();
        clearTimeout(timer);
        for (const ev of RELEASE_EVENTS) area.removeEventListener(ev, onInput);
        document.removeEventListener('keydown', release);
    };
    const timer = setTimeout(release, 2000);
    for (const ev of RELEASE_EVENTS) area.addEventListener(ev, onInput, { passive: true });
    document.addEventListener('keydown', release);
    return release;
}
const RELEASE_EVENTS = ['wheel', 'touchstart', 'pointerdown'] as const;

export function useReader(bookId: string) {
    // --- refs into the live DOM ---------------------------------------------
    const contentViewerRef = useRef<HTMLDivElement>(null);
    const contentAreaRef = useRef<HTMLElement>(null);
    const sentenceElementsRef = useRef<SentenceElement[]>([]);
    const playerRef = useRef<TTSPlayer | null>(null);
    /** The Do-not-read list's verdict pass (useNoRead); runs before the player gets each chapter. */
    const noReadApplyRef = useRef<((sentences: Sentence[], els: SentenceElement[]) => void) | null>(null);
    /** Photoreading (usePhotoreadMode): while set, skimming must not move the saved position or chase the read sentence. */
    const photoreadActiveRef = useRef(false);

    // --- book state ----------------------------------------------------------
    const [book, setBook] = useState<Book | null>(null);
    const [chapters, setChapters] = useState<Chapter[]>([]);
    const [toc, setToc] = useState<TocItem[]>([]);
    const [currentChapterIndex, setCurrentChapterIndex] = useState(0);
    const [loadingChapter, setLoadingChapter] = useState(true);
    const [fatalError, setFatalError] = useState<string | null>(null);
    const [serverError, setServerError] = useState<string | null>(null);

    // --- playback mirrors ----------------------------------------------------
    const [isPlaying, setIsPlaying] = useState(false);
    const [current, setCurrent] = useState(0);
    const [total, setTotal] = useState(0);
    const [settingsTick, setSettingsTick] = useState(0);
    const bumpSettings = useCallback(() => setSettingsTick((t) => t + 1), []);

    // --- modes ---------------------------------------------------------------
    const [useMp3Audio, setUseMp3AudioState] = useState(() => store.get('reader-use-mp3') !== 'false');
    const [useMultivoiceAudio, setUseMultivoiceAudio] = useState(false);
    const [hasMultivoiceForChapter, setHasMultivoiceForChapter] = useState(false);
    const [mp3Active, setMp3Active] = useState(false);

    const [autoAdvance, setAutoAdvanceState] = useState(() => store.get('reader-auto-advance') !== 'false');
    const [followScroll, setFollowScrollState] = useState(() => store.get('reader-follow-scroll') !== 'false');
    const [keyboardNav, setKeyboardNavState] = useState(() => store.get('keyboardNav') !== '0');
    const [display, setDisplayState] = useState<DisplayToggles>(readDisplayToggles);

    // --- extras --------------------------------------------------------------
    const [nouns, setNouns] = useState<ProperNounsPayload | null>(null);
    const [lookahead, setLookahead] = useState<string[]>([]);
    const [speakingSpeaker, setSpeakingSpeaker] = useState<string | null>(null);
    const [navState, setNavState] = useState({ back: 0, forward: 0 });
    const [pageBadge, setPageBadge] = useState<string | null>(null);
    const totalBookSentences = book?.totalSentences ?? 0;
    const totalBookPages = useMemo(
        () => chapters.reduce((max, ch) => (ch.endPage && ch.endPage > max ? ch.endPage : max), 0),
        [chapters],
    );

    // Mutable mirrors, so callbacks defined once still see fresh values.
    const chaptersRef = useRef<Chapter[]>([]);
    chaptersRef.current = chapters;
    const chapterIndexRef = useRef(0);
    chapterIndexRef.current = currentChapterIndex;
    const followScrollRef = useRef(followScroll);
    followScrollRef.current = followScroll;
    const displayRef = useRef(display);
    displayRef.current = display;
    const nounsRef = useRef<ProperNounsPayload | null>(null);
    nounsRef.current = nouns;
    const bookRef = useRef<Book | null>(null);
    bookRef.current = book;
    /** Fold a saved change (rename, author, tagline, cover) into the book record: header, TOC and title follow. */
    const setBookPatch = useCallback((patch: Partial<Book>) => {
        setBook((prev) => (prev ? { ...prev, ...patch } : prev));
    }, []);
    /** The phone-remote bridge (useRemoteBridge) hears every sentence / play-state change here, with why. */
    const remoteNotifyRef = useRef<((reason: 'seek' | 'sentence' | 'state' | 'play' | 'pause') => void) | null>(null);
    const useMp3Ref = useRef(useMp3Audio);
    useMp3Ref.current = useMp3Audio;
    const useMultivoiceRef = useRef(useMultivoiceAudio);
    useMultivoiceRef.current = useMultivoiceAudio;

    const navBack = useRef<ReaderPosition[]>([]);
    const navForward = useRef<ReaderPosition[]>([]);
    const chapterAdvanceInProgress = useRef(false);
    /** Section a finished one handed over to: read on once it has landed. */
    const playOnLanding = useRef<number | null>(null);
    const positionServerTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const smoothRaf = useRef<number | null>(null);
    const chimeCtx = useRef<AudioContext | null>(null);
    const lastChimedHeading = useRef<Element | null>(null);
    const posCancelRef = useRef<(() => void)[]>([]);
    const updatePageFloatRef = useRef<() => void>(() => {});
    // Fixed-layout page view (usePdfView); reached through a ref by the
    // callbacks defined before the hook is called.
    const pdfViewRef = useRef<PdfViewController | null>(null);

    // Set by loadChapter so the effect below knows what to paint; kept out of
    // React state because the HTML string is large and never re-renders.
    const pendingChapter = useRef<{
        index: number;
        html: string;
        sentences: Sentence[];
        initial: number | null;
        toBottom: boolean;
        section?: PreparedSection;
    } | null>(null);
    // The sections either side of the open one, fetched and built ahead of
    // time (lib/sectionCache), keyed by chapter index.
    const sectionCache = useRef(new Map<number, Promise<PreparedSection>>());
    const [chapterEpoch, setChapterEpoch] = useState(0);

    // ------------------------------------------------------------------------
    // Position persistence
    // ------------------------------------------------------------------------

    const savePosition = useCallback(
        (chapterIndex: number, sentenceIndex: number) => {
            if (!bookId) return;
            if (photoreadActiveRef.current) return; // skimming never moves the book's progress
            history.replaceState(null, '', `${location.pathname}${location.search}#ch=${chapterIndex}&s=${sentenceIndex}`);

            const chapterStart = chaptersRef.current[chapterIndex]?.startSentence || 0;
            const absolutePosition = chapterStart + sentenceIndex;
            const totalSentences = bookRef.current?.totalSentences || 0;
            const progressPercent = totalSentences > 0 ? Math.round((absolutePosition / totalSentences) * 100) : 0;

            store.setJSON(`reader-position-${bookId}`, {
                chapterIndex,
                sentenceIndex,
                absolutePosition,
                totalSentences,
                progressPercent,
                timestamp: Date.now(),
            });

            // Mirror to the account (throttled) so progress follows the user
            // across browsers and shows in the library flyout.
            clearTimeout(positionServerTimer.current);
            positionServerTimer.current = setTimeout(() => {
                void API.savePosition(bookId, { chapterIndex, sentenceIndex, percent: progressPercent });
            }, 1500);
        },
        [bookId],
    );

    const loadSavedPosition = useCallback((): ReaderPosition | null => {
        // Explicit query params win, so a shared deep link always lands where it
        // points — ahead of the hash and any saved position.
        const qs = new URLSearchParams(location.search);
        const qCh = parseInt(qs.get('chapter') ?? qs.get('ch') ?? '');
        const qS = parseInt(qs.get('sentenceIndex') ?? qs.get('s') ?? '');
        if (!isNaN(qCh) || !isNaN(qS)) {
            return { chapterIndex: isNaN(qCh) ? 0 : qCh, sentenceIndex: isNaN(qS) ? 0 : qS };
        }

        const hash = location.hash.slice(1);
        if (hash) {
            const params = new URLSearchParams(hash);
            const ch = parseInt(params.get('ch') ?? '');
            const s = parseInt(params.get('s') ?? '');
            if (!isNaN(ch)) return { chapterIndex: ch, sentenceIndex: isNaN(s) ? 0 : s };
        }

        const data = store.getJSON<{ chapterIndex?: number; sentenceIndex?: number } | null>(
            `reader-position-${bookId}`,
            null,
        );
        if (data && typeof data.chapterIndex === 'number') {
            return { chapterIndex: data.chapterIndex, sentenceIndex: data.sentenceIndex || 0 };
        }
        return null;
    }, [bookId]);

    // ------------------------------------------------------------------------
    // Highlight & scroll
    // ------------------------------------------------------------------------

    /**
     * Keep the sentence being read within a comfortable middle band, scrolling
     * only when it drifts outside. Re-centering on every sentence is what makes
     * playback feel jerky — this lets several read in place before easing along.
     */
    const scrollSentenceIntoView = useCallback((el: HTMLElement | null, force = false) => {
        const area = contentAreaRef.current;
        if (!el || !area) return;
        // Photoreading owns the viewport — playback must not yank it back.
        if (photoreadActiveRef.current) return;
        if (!followScrollRef.current && !force) return;
        // One-page PDF mode: the sentence may be on a page that isn't showing.
        pdfViewRef.current?.reveal(el);
        const areaRect = area.getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        // Teleprompter mode inverts the band trade deliberately: the read
        // sentence is pinned to one line and the text moves under it on every
        // sentence, so your eyes never track down the page. Top-aligned, not
        // centred: a sentence that wraps to several lines would otherwise sit
        // higher or lower depending on how long it is. (PlaybackBar persists
        // the key and body.teleprompter; it is read here at scroll time.)
        if (store.get('reader-teleprompter') === 'true') {
            const delta = rect.top - (areaRect.top + areaRect.height * TELEPROMPTER_FOCUS);
            if (Math.abs(delta) < 1) return; // already on the line
            area.scrollTo({ top: area.scrollTop + delta, behavior: force ? 'auto' : 'smooth' });
            return;
        }
        const bandTop = areaRect.top + areaRect.height * 0.3;
        const bandBottom = areaRect.top + areaRect.height * 0.7;
        if (rect.top >= bandTop && rect.bottom <= bandBottom) return;
        const elCenter = rect.top + rect.height / 2;
        const areaCenter = areaRect.top + areaRect.height / 2;
        area.scrollTo({ top: area.scrollTop + (elCenter - areaCenter), behavior: 'smooth' });
    }, []);

    const highlightSentence = useCallback(
        (index: number, forceScroll = false) => {
            const els = sentenceElementsRef.current;
            els.forEach((s) => s.classList.remove('current', 'highlight'));

            const sentenceData = playerRef.current?.sentences[index];
            let targetEl: HTMLElement | null = null;
            if (sentenceData) {
                // A merged sentence can span several elements — light them all.
                const matching = els.filter((el) => parseInt(el.dataset.sentence ?? '') === sentenceData.index);
                matching.forEach((el) => el.classList.add('current'));
                targetEl = matching[0] ?? null;
            } else if (els[index]) {
                els[index].classList.add('current');
                targetEl = els[index];
            }
            scrollSentenceIntoView(targetEl, forceScroll);
        },
        [scrollSentenceIntoView],
    );

    // ------------------------------------------------------------------------
    // Heading chime — a short two-tone bell synthesized with WebAudio, to nudge
    // listeners who've drifted off at an H1/H2.
    // ------------------------------------------------------------------------

    const playChime = useCallback(() => {
        try {
            const vol = playerRef.current?.masterVolume ?? 1;
            if (vol <= 0) return;
            const ctx = (chimeCtx.current = chimeCtx.current || new AudioContext());
            if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
            const now = ctx.currentTime;

            // A gentle lowpass rolls off the highs that made plain sines sound
            // hard, then a master gain.
            const master = ctx.createGain();
            master.gain.value = 0.85 * vol;
            const lp = ctx.createBiquadFilter();
            lp.type = 'lowpass';
            lp.frequency.value = 3200;
            lp.Q.value = 0.4;
            master.connect(lp).connect(ctx.destination);

            // A soft rising major third (C6 -> E6). Each note is a small additive
            // stack so it reads as a bell rather than a bare tone.
            const notes = [
                { f: 1046.5, t: 0 },
                { f: 1318.5, t: 0.16 },
            ];
            const partials = [
                { mult: 1, g: 1 },
                { mult: 2, g: 0.3 },
                { mult: 3, g: 0.1 },
            ];
            notes.forEach(({ f, t }) => {
                const start = now + t;
                const env = ctx.createGain();
                env.gain.setValueAtTime(0, start);
                env.gain.linearRampToValueAtTime(0.2, start + 0.03); // click-free attack
                env.gain.exponentialRampToValueAtTime(0.0008, start + 1.7); // long ring-out
                env.connect(master);
                partials.forEach(({ mult, g }) => {
                    const osc = ctx.createOscillator();
                    osc.type = 'sine';
                    osc.frequency.value = f * mult;
                    const pg = ctx.createGain();
                    pg.gain.value = g;
                    osc.connect(pg).connect(env);
                    osc.start(start);
                    osc.stop(start + 1.8);
                });
            });
        } catch (err) {
            console.warn('Chime failed:', (err as Error).message);
        }
    }, []);

    const maybeChimeForHeading = useCallback(
        (index: number) => {
            if (!displayRef.current.h1Chime || !playerRef.current?.isPlaying) return;
            const el = sentenceElementsRef.current[index];
            const heading = el?.closest('h1, h2') ?? null;
            if (heading && heading !== lastChimedHeading.current) {
                lastChimedHeading.current = heading;
                playChime();
            }
        },
        [playChime],
    );

    // ------------------------------------------------------------------------
    // Look-ahead proper-noun bar
    // ------------------------------------------------------------------------

    const updateLookahead = useCallback(async (currentIndex: number) => {
        if (!displayRef.current.lookaheadNouns) {
            setLookahead([]);
            return;
        }
        // The tagger is loaded on demand; without it the capitalisation
        // heuristic in detectProperNouns still yields useful names.
        await ensureNlp();
        const els = sentenceElementsRef.current;
        const sents = playerRef.current?.sentences ?? [];
        const curData = sents[currentIndex];

        // Gather text from the current sentence through the end of its block.
        let text = '';
        const startPos = curData ? els.findIndex((el) => parseInt(el.dataset.sentence ?? '') === curData.index) : -1;
        const blockOf = (el: HTMLElement) => el.closest(LOOKAHEAD_BLOCK);
        const curBlock = startPos >= 0 ? blockOf(els[startPos]) : null;

        if (startPos >= 0 && curBlock) {
            for (let i = startPos; i < els.length; i++) {
                if (blockOf(els[i]) !== curBlock) break; // end of paragraph
                text += ' ' + els[i].textContent;
            }
        } else {
            // No block info — fall back to the current sentence plus the next.
            for (let k = 0; k <= 1; k++) {
                const s = sents[currentIndex + k];
                if (s?.text) text += ' ' + s.text;
            }
        }
        setLookahead(detectProperNouns(text).slice(0, 12));
    }, []);

    // ------------------------------------------------------------------------
    // Smooth progress: interpolate within the current sentence from the audio
    // position, instead of jumping once per sentence.
    // ------------------------------------------------------------------------

    const [smoothProgress, setSmoothProgress] = useState<{ chapter: number; book: number } | null>(null);

    const startSmoothProgress = useCallback(() => {
        if (smoothRaf.current !== null) return;
        const tick = () => {
            const player = playerRef.current;
            if (!player?.isPlaying) {
                smoothRaf.current = null;
                setSmoothProgress(null);
                return;
            }
            const totalSentences = player.sentences.length;
            if (totalSentences > 0) {
                const cur = Math.min(totalSentences, player.currentIndex + player.getSentenceProgress());
                const bookTotal = bookRef.current?.totalSentences || 0;
                const start = chaptersRef.current[chapterIndexRef.current]?.startSentence || 0;
                setSmoothProgress({
                    chapter: (cur / totalSentences) * 100,
                    book: bookTotal > 0 ? ((start + cur) / bookTotal) * 100 : (cur / totalSentences) * 100,
                });
            }
            smoothRaf.current = requestAnimationFrame(tick);
        };
        smoothRaf.current = requestAnimationFrame(tick);
    }, []);

    // ------------------------------------------------------------------------
    // Player construction
    // ------------------------------------------------------------------------

    // The player is built once and never re-created — the callbacks read
    // through refs so they always see current state.
    const cbRef = useRef({
        highlightSentence,
        maybeChimeForHeading,
        updateLookahead,
        savePosition,
        startSmoothProgress,
    });
    cbRef.current = { highlightSentence, maybeChimeForHeading, updateLookahead, savePosition, startSmoothProgress };

    const loadChapterRef = useRef<(index: number, initial?: number | null, toBottom?: boolean) => Promise<void>>(
        async () => {},
    );

    // Slide-show mode (useSlideshow) sits in front of the player's sentence
    // changes: it may switch slides, or park the voice at a section edge — in
    // which case nothing downstream (highlight, avatar, lookahead) has
    // anything to say. It also brings the slide holding an element on screen
    // before a page jump scrolls to it.
    const sentenceGateRef = useRef<((index: number, reason: SentenceChangeReason) => boolean) | null>(null);
    const revealElementRef = useRef<(el: Element) => void>(() => {});

    useEffect(() => {
        const player = new TTSPlayer({
            onSentenceChange: (index, sentence, reason) => {
                // Tell the phone remote first: a slide edge stops the rest of
                // this handler, but the remote still needs to show where the book is.
                remoteNotifyRef.current?.(reason === 'jump' ? 'seek' : player.isPlaying ? 'sentence' : 'state');
                if (sentenceGateRef.current?.(index, reason)) return;
                cbRef.current.highlightSentence(index);
                cbRef.current.maybeChimeForHeading(index);
                setSpeakingSpeaker(sentence?.speaker ?? null);
                void cbRef.current.updateLookahead(index);
                cbRef.current.savePosition(chapterIndexRef.current, index);
            },
            onPlayStateChange: (playing) => {
                remoteNotifyRef.current?.(playing ? 'play' : 'pause');
                setIsPlaying(playing);
                if (playing) cbRef.current.startSmoothProgress();
                else setSpeakingSpeaker(null);
            },
            onProgressUpdate: (cur, tot) => {
                setCurrent(cur);
                setTotal(tot);
            },
            onChapterEnd: (wasPlaying) => {
                // The guard prevents a double advance when MP3 mode fires both
                // its timeupdate-end check and the audio 'ended' event.
                if (chapterAdvanceInProgress.current) return;
                const idx = chapterIndexRef.current;
                if (idx >= chaptersRef.current.length - 1) return;
                chapterAdvanceInProgress.current = true;
                // The sentence wiring below starts the reading: play() here
                // would still find the finished section's list and stop again.
                playOnLanding.current = wasPlaying ? idx + 1 : null;
                // Start the next section from its top — restoring its old saved
                // position mid-flow would jump the listener around.
                void loadChapterRef.current(idx + 1, 0)
                    .finally(() => {
                        chapterAdvanceInProgress.current = false;
                    });
            },
            onError: (err) => console.error('TTS error:', err),
            onServerError: (msg) => setServerError(msg),
        });
        playerRef.current = player;
        bumpSettings();
        return () => {
            player.destroy();
            playerRef.current = null;
            if (smoothRaf.current !== null) cancelAnimationFrame(smoothRaf.current);
            smoothRaf.current = null;
        };
    }, [bumpSettings]);

    // ------------------------------------------------------------------------
    // Chapter loading
    // ------------------------------------------------------------------------

    /** A section's prepared nodes: the prefetched copy when there is one, else fetched now. */
    const getSection = useCallback(
        (index: number): Promise<PreparedSection> => {
            const cached = sectionCache.current.get(index);
            if (cached) return cached;
            const p = API.getChapter(bookId, index).then((data) =>
                buildSection(fixImagePaths(data.content, bookRef.current?.id || bookId), data.sentences ?? [], displayRef.current.keepBookStyles),
            );
            sectionCache.current.set(index, p);
            p.catch(() => sectionCache.current.delete(index));
            return p;
        },
        [bookId],
    );

    // A new book starts with an empty cache and none of the last one's stylesheets.
    useEffect(() => {
        const cache = sectionCache.current;
        return () => {
            cache.clear();
            unpinStylesheets();
        };
    }, [bookId]);

    const loadChapter = useCallback(
        async (index: number, initialSentenceIndex: number | null = null, scrollToBottom = false) => {
            const chs = chaptersRef.current;
            if (index < 0 || (chs.length > 0 && index >= chs.length)) return;

            playerRef.current?.pause();
            setLoadingChapter(true);
            setCurrentChapterIndex(index);
            chapterIndexRef.current = index;

            try {
                if (chs.length === 0) {
                    const content = (await API.getBookContent(bookId)).content;
                    pendingChapter.current = {
                        index,
                        html: fixImagePaths(content, bookRef.current?.id || bookId),
                        sentences: [],
                        initial: initialSentenceIndex,
                        toBottom: scrollToBottom,
                    };
                } else {
                    const section = await getSection(index);
                    // Its nodes are about to move into the viewer; a later
                    // visit builds afresh.
                    sectionCache.current.delete(index);
                    pendingChapter.current = { index, html: section.html, sentences: section.sentences, initial: initialSentenceIndex, toBottom: scrollToBottom, section };
                }
                setChapterEpoch((e) => e + 1);
            } catch (err) {
                console.error('Error loading chapter:', err);
                pendingChapter.current = {
                    index,
                    html: `<p style="color:var(--danger-ink,red);padding:2rem;">Error loading chapter: ${(err as Error).message}</p>`,
                    sentences: [],
                    initial: null,
                    toBottom: false,
                };
                setChapterEpoch((e) => e + 1);
            }
        },
        [bookId, getSection],
    );
    loadChapterRef.current = loadChapter;

    /** Load an adjacent section for auto-advance/retreat. */
    const autoAdvancePending = useRef(false);
    const autoJumpToChapter = useCallback(
        (targetIndex: number, toBottom: boolean) => {
            autoAdvancePending.current = true;
            void loadChapter(targetIndex, null, toBottom).finally(() => {
                // Re-arm only once the landing position has been applied.
                setTimeout(() => {
                    autoAdvancePending.current = false;
                }, 400);
            });
        },
        [loadChapter],
    );

    // --- Fixed-layout PDF view modes + content zoom ---------------------------
    const pdfView = usePdfView({
        contentViewerRef,
        contentAreaRef,
        chaptersRef,
        chapterIndexRef,
        autoJumpToChapter,
        updatePageFloat: () => updatePageFloatRef.current(),
    });
    pdfViewRef.current = pdfView;

    // --- MP3 audio for a chapter --------------------------------------------

    const loadChapterAudio = useCallback(
        async (chapterIndex: number): Promise<boolean> => {
            const player = playerRef.current;
            if (!player) return false;
            if (!bookRef.current?.hasAudio || !useMp3Ref.current) {
                player.disableMp3Mode();
                setHasMultivoiceForChapter(false);
                setMp3Active(false);
                return false;
            }
            try {
                let audioData = await API.getChapterAudio(bookId, chapterIndex, useMultivoiceRef.current);
                // Multivoice requested but not available — fall back to single voice.
                if (!audioData && useMultivoiceRef.current) {
                    audioData = await API.getChapterAudio(bookId, chapterIndex, false);
                }
                if (audioData) {
                    setHasMultivoiceForChapter(!!audioData.hasMultivoice);
                    if (audioData.available && audioData.mp3Url && audioData.timestamps) {
                        player.enableMp3Mode(audioData.mp3Url, audioData.timestamps);
                        setMp3Active(true);
                        return true;
                    }
                }
            } catch (err) {
                console.warn('Could not load chapter audio:', err);
            }
            player.disableMp3Mode();
            setHasMultivoiceForChapter(false);
            setMp3Active(false);
            return false;
        },
        [bookId],
    );

    // --- Sentence wiring, run after the chapter HTML lands in the DOM --------

    const [chapterReadyTick, setChapterReadyTick] = useState(0);

    useEffect(() => {
        const pending = pendingChapter.current;
        const viewer = contentViewerRef.current;
        const player = playerRef.current;
        if (!pending || !viewer || !player) return;

        const keepStyles = displayRef.current.keepBookStyles;
        const nodes = pending.section ? takeNodes(pending.section, keepStyles) : null;
        if (nodes) {
            viewer.replaceChildren(...nodes);
        } else {
            viewer.innerHTML = stripEmbeddedStyles(pending.html, keepStyles);
            unwrapIndexTerms(viewer);
            pinStylesheets(viewer);
        }

        const bk = bookRef.current;
        // Fixed-layout PDFs with rendered page images: the raster is the visible
        // layer, so the (transparent) HTML text must not ghost over it.
        viewer.classList.toggle('page-image', !!bk?.pageImageMode);

        if (bk?.type === 'pdf' && bk.originalFilename) {
            viewer.querySelectorAll<HTMLElement>('.page-marker').forEach((m) => {
                m.title = 'Double-click to open this page in the source PDF';
            });
        }

        // Mark the end of the section, with a click target for the next one.
        if (chaptersRef.current.length > 0) {
            const sectionEnd = document.createElement('div');
            sectionEnd.className = 'section-end';
            const endLabel = document.createElement('div');
            endLabel.textContent = 'End of the section';
            sectionEnd.appendChild(endLabel);
            if (pending.index < chaptersRef.current.length - 1) {
                const nextBtn = document.createElement('button');
                nextBtn.className = 'section-next-btn';
                const nextTitle = chaptersRef.current[pending.index + 1]?.title;
                nextBtn.textContent = nextTitle ? `Next: ${nextTitle} ▸` : 'Next section ▸';
                nextBtn.onclick = () => autoJumpToChapter(pending.index + 1, false);
                sectionEnd.appendChild(nextBtn);
            }
            viewer.appendChild(sectionEnd);
        }

        // Page books: fit / spreads / one-page view, before the landing scroll
        // below so the saved sentence's page is the one showing.
        pdfViewRef.current?.onSectionLoaded(pending.toBottom);

        // Land at the section's edge now, before the first paint, so the new
        // section never flashes its top on the way to its foot. Arriving from
        // the section after, the foot stays pinned while late layout (images,
        // a refit) grows the page, until the reader moves it themselves.
        const landArea = contentAreaRef.current;
        let unpinFoot = () => {};
        if (landArea && (pending.initial === null || pending.initial <= 0)) {
            landArea.scrollTop = pending.toBottom ? landArea.scrollHeight : 0;
            if (pending.toBottom) unpinFoot = pinToFoot(landArea, viewer);
        }

        player.setBookInfo(bookId, pending.index);

        // --- initSentences ---------------------------------------------------
        const els = Array.from(viewer.querySelectorAll<SentenceElement>('[data-sentence]')).sort(
            (a, b) => parseInt(a.dataset.sentence ?? '') - parseInt(b.dataset.sentence ?? ''),
        );
        sentenceElementsRef.current = els;

        let sentencesData = pending.sentences;
        if (!sentencesData.length) {
            sentencesData = els.map((el, idx) => ({
                index: parseInt(el.dataset.sentence ?? '') || idx,
                text: (el.textContent ?? '').trim(),
            }));
        }

        const sentenceDataMap = new Map<number, Sentence>();
        const sentenceToPlayerIndex = new Map<number, number>();
        sentencesData.forEach((s, i) => {
            sentenceDataMap.set(s.index, s);
            sentenceToPlayerIndex.set(s.index, i);
        });

        const chapterStart = chaptersRef.current[pending.index]?.startSentence || 0;
        for (const el of els) {
            const dsIndex = parseInt(el.dataset.sentence ?? '');
            const playerIdx = sentenceToPlayerIndex.get(dsIndex) ?? -1;
            el._arrayIndex = playerIdx;
            el._sentenceData = sentenceDataMap.get(dsIndex);
            el.dataset.globalSentence = playerIdx >= 0 ? String(chapterStart + playerIdx) : '';
            // Double-click moves the play position; the handler is delegated on
            // the viewer, so here we only need the affordance.
            el.style.cursor = 'pointer';
        }

        // Detect code-snippet sentences so they can be skipped/dimmed. Embedded
        // fonts may not be ready on the first pass — re-measure once they are.
        tagCodeSentences(els);
        applySentenceColorClasses(viewer);
        void document.fonts?.ready
            .then(() => {
                if (sentenceElementsRef.current === els) {
                    tagCodeSentences(els);
                    applySentenceColorClasses(viewer);
                }
            })
            .catch(() => {});

        // Silenced lines are decided on these same objects before the player
        // reads them, so the first sentence it picks already honours the list.
        noReadApplyRef.current?.(sentencesData, els);
        player.setSentences(sentencesData, els);

        setLoadingChapter(false);
        setChapterReadyTick((t) => t + 1);

        // Landing position, after layout has settled. Skipped when a jump made
        // since this section was asked for owns the view now (see takeNav).
        const landingTicket = currentNav();
        const timer = setTimeout(() => {
            if (!navIsCurrent(landingTicket)) return;
            const area = contentAreaRef.current;
            if (pending.initial !== null && pending.initial > 0 && pending.initial < sentencesData.length) {
                // Force the scroll so opening at a saved spot lands there even
                // when "Follow along" is off.
                player.goTo(pending.initial);
                highlightSentence(pending.initial, true);
            } else if (pending.toBottom) {
                if (area) area.scrollTop = area.scrollHeight;
            } else if (area) {
                area.scrollTop = 0;
            }
        }, 100);

        // Build the neighbours while the reader is still on this one; drop
        // anything further away.
        const prefetch = setTimeout(() => {
            if (chapterIndexRef.current !== pending.index) return;
            const keep = [pending.index + 1, pending.index - 1].filter((i) => i >= 0 && i < chaptersRef.current.length);
            for (const i of sectionCache.current.keys()) if (!keep.includes(i)) sectionCache.current.delete(i);
            keep.forEach((i) => void getSection(i).catch(() => {}));
        }, 300);

        // Any other section landing first cancels the hand-over.
        const readOn = playOnLanding.current === pending.index;
        playOnLanding.current = null;
        if (readOn && player.getCurrentIndex() !== 0) player.goTo(0);
        // MP3 mode needs the section's audio before it can play.
        void loadChapterAudio(pending.index).then(() => {
            if (readOn && chapterIndexRef.current === pending.index && !player.isPlaying) void player.play();
        });
        savePosition(pending.index, pending.initial ?? 0);

        // Refresh the floating page badge once the new content has laid out.
        requestAnimationFrame(() => updatePageFloatRef.current());

        return () => {
            clearTimeout(timer);
            clearTimeout(prefetch);
            unpinFoot();
        };
        // chapterEpoch is the trigger; everything else is read through refs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chapterEpoch]);

    // ------------------------------------------------------------------------
    // Decorations, re-applied whenever the chapter or a toggle changes
    // ------------------------------------------------------------------------

    useEffect(() => {
        const viewer = contentViewerRef.current;
        if (!viewer || loadingChapter) return;

        document.body.classList.toggle('underline-quotes', display.underlineQuotes);
        document.body.classList.toggle('underline-nouns', display.underlineNouns);
        if (display.underlineQuotes) wrapQuoteRuns(viewer);
        if (display.underlineNouns) {
            const names = (nounsRef.current?.nouns || []).map((n) => n.name);
            // Proper nouns load async — retry once if they weren't ready yet.
            if (!wrapNounRuns(viewer, names)) {
                const t = setTimeout(() => {
                    if (displayRef.current.underlineNouns && contentViewerRef.current) {
                        wrapNounRuns(contentViewerRef.current, (nounsRef.current?.nouns || []).map((n) => n.name));
                    }
                }, 2000);
                return () => clearTimeout(t);
            }
        }
    }, [chapterReadyTick, loadingChapter, display.underlineQuotes, display.underlineNouns, nouns]);

    useEffect(() => {
        document.body.classList.toggle('highlight-verbs', display.highlightVerbs);
        document.body.classList.toggle('double-underline-nouns', display.doubleUnderlineNouns);
        if (!display.highlightVerbs && !display.doubleUnderlineNouns) return;
        let cancelled = false;
        void ensureNlp().then(() => {
            if (cancelled) return;
            posCancelRef.current.forEach((fn) => fn());
            posCancelRef.current = [];
            const els = sentenceElementsRef.current;
            if (display.highlightVerbs) posCancelRef.current.push(applyPosDecoration(els, 'verb'));
            if (display.doubleUnderlineNouns) posCancelRef.current.push(applyPosDecoration(els, 'noun'));
        });
        return () => {
            cancelled = true;
            posCancelRef.current.forEach((fn) => fn());
            posCancelRef.current = [];
        };
    }, [chapterReadyTick, display.highlightVerbs, display.doubleUnderlineNouns]);

    useEffect(() => {
        if (contentViewerRef.current && !loadingChapter) applyCodeHighlighting(contentViewerRef.current);
    }, [chapterReadyTick, loadingChapter]);

    // How many sentences got a citation mark — zero lets the toggle say
    // "No citations/attributions found in this chapter".
    const [attributionCount, setAttributionCount] = useState(0);
    useEffect(() => {
        if (!loadingChapter) setAttributionCount(applyAttributionHighlight(sentenceElementsRef.current, display.highlightAttributions));
    }, [chapterReadyTick, loadingChapter, display.highlightAttributions]);

    // Body classes the stylesheet keys off.
    useEffect(() => {
        document.body.classList.toggle('soft-highlight', display.softHighlight);
        document.body.classList.toggle('debug-highlight-code', display.debugHighlightCode);
        document.body.classList.toggle('debug-sentence-colors', display.debugSentenceColors);
    }, [display.softHighlight, display.debugHighlightCode, display.debugSentenceColors]);

    // --- Speaker labels & quote avatars (async, per chapter) ------------------

    useEffect(() => {
        const viewer = contentViewerRef.current;
        if (!viewer || loadingChapter) return;
        viewer.querySelectorAll('.speaker-label').forEach((e) => e.remove());
        clearSpeakerLegend(viewer);
        if (!display.showSpeakers) return;

        let cancelled = false;
        void API.getSpeakers(bookId, currentChapterIndex).then((data) => {
            if (cancelled || !data) return;
            const map = new Map(data.speakers.map((x) => [x.index, x]));
            for (const el of sentenceElementsRef.current) {
                const info = map.get(parseInt(el.dataset.sentence ?? ''));
                // A quoted string in a listing is not a line of dialogue.
                if (!info || el.closest('pre, code')) continue;
                const badge = document.createElement('span');
                badge.className = 'speaker-label';
                badge.textContent = info.speaker;
                badge.style.background = speakerColor(info.speaker);
                const bits: string[] = [];
                if (info.voiceId) bits.push(`voice: ${info.voiceId}`);
                if (info.isDialogue) bits.push(`dialogue${info.confidence ? ' · ' + info.confidence : ''}`);
                badge.title = bits.join(' · ');
                el.parentNode?.insertBefore(badge, el);
                el.parentNode?.insertBefore(document.createTextNode(' '), el);
            }
            // The legend of every speaker in the chapter, with count and voice,
            // at the head of the text (sticky, see .speaker-legend).
            renderSpeakerLegend(viewer, data.distinct ?? [], !!data.hasAssignments, speakerColor);
        });
        return () => {
            cancelled = true;
        };
    }, [bookId, currentChapterIndex, chapterReadyTick, loadingChapter, display.showSpeakers]);

    useEffect(() => {
        const viewer = contentViewerRef.current;
        if (!viewer || loadingChapter) return;
        viewer.querySelectorAll('.quote-avatar').forEach((e) => e.remove());
        if (!display.quoteAvatars) return;

        let cancelled = false;
        void Promise.all([API.getCharacterAvatars(bookId), API.getSpeakers(bookId, currentChapterIndex)]).then(
            ([avatars, data]) => {
                if (cancelled || !data) return;
                const map = new Map(data.speakers.map((x) => [x.index, x]));
                // One avatar per run of consecutive sentences from the same
                // speaker, so a quotation split over several spans gets one.
                let runSpeaker: string | null = null;
                for (const el of sentenceElementsRef.current) {
                    const info = map.get(parseInt(el.dataset.sentence ?? ''));
                    // The speaker guesser takes a quoted string in a listing
                    // ('"/home"', '"<h1>Welcome…"') for a line of dialogue;
                    // nobody speaks in a code block.
                    const isQuote = info?.isDialogue && info.speaker && info.speaker !== 'Narrator' && !el.closest('pre, code');
                    if (!isQuote) {
                        runSpeaker = null;
                        continue;
                    }
                    if (info!.speaker === runSpeaker) continue;
                    runSpeaker = info!.speaker;

                    const wrap = document.createElement('span');
                    wrap.className = 'quote-avatar';
                    wrap.title = info!.speaker;
                    const img = document.createElement('img');
                    img.src = avatars[info!.speaker] || AvatarStyle.url(bookId, info!.speaker);
                    img.alt = info!.speaker;
                    wrap.appendChild(img);
                    el.parentNode?.insertBefore(wrap, el);
                }
            },
        );
        return () => {
            cancelled = true;
        };
    }, [bookId, currentChapterIndex, chapterReadyTick, loadingChapter, display.quoteAvatars]);

    // --- Multivoice: tag sentences with speakers, hand the map to the player --

    useEffect(() => {
        if (loadingChapter) return;
        let cancelled = false;
        void (async () => {
            const player = playerRef.current;
            if (!player) return;
            const mv = await API.getMultivoice(bookId);
            if (cancelled || !player) return;
            const hasAny = mv?.enabled && mv.voiceAssignments && Object.keys(mv.voiceAssignments).length;
            if (!hasAny) {
                player.setVoiceAssignments({});
                return;
            }
            const data = await API.getSpeakers(bookId, currentChapterIndex);
            if (cancelled || !data) return;
            const byIndex = new Map(data.speakers.map((s) => [s.index, s]));
            for (const s of player.sentences) {
                const t = byIndex.get(s.index);
                if (t?.isDialogue && t.speaker) s.speaker = t.speaker;
            }
            const map: Record<string, string> = {};
            for (const [name, a] of Object.entries(mv!.voiceAssignments!)) {
                if (a?.voiceId) map[name] = a.voiceId;
            }
            player.setVoiceAssignments(map);
        })();
        return () => {
            cancelled = true;
        };
    }, [bookId, currentChapterIndex, chapterReadyTick, loadingChapter]);

    // ------------------------------------------------------------------------
    // Book load
    // ------------------------------------------------------------------------

    useEffect(() => {
        if (!bookId) {
            setFatalError('No book ID provided');
            return;
        }
        let cancelled = false;
        void (async () => {
            try {
                const b = await API.getBook(bookId);
                if (cancelled) return;
                bookRef.current = b;
                setBook(b);
                setToc(b.toc || []);
                const chs = b.chapters || [];
                chaptersRef.current = chs;
                setChapters(chs);

                // URL hash / query > this browser's localStorage > the account.
                let savedPos = loadSavedPosition();
                if (!savedPos) {
                    const sp = await API.getServerPosition(bookId);
                    if (sp && typeof sp.chapterIndex === 'number') {
                        savedPos = { chapterIndex: sp.chapterIndex, sentenceIndex: sp.sentenceIndex || 0 };
                    }
                }
                if (cancelled) return;
                // A chapter link (?toc=<TOC href>, from "Copy link to this
                // chapter" or the to-read list) lands on that entry ahead of
                // any saved position; useTocNavigation then puts its anchor
                // at the top. ?ch= in the same link is the fallback when the
                // entry is gone (a reprocess changed the hrefs).
                const tocParam = new URLSearchParams(window.location.search).get('toc');
                const tocChapter =
                    tocParam !== null && chs.length > 0 && tocHasHref(b.toc || [], chs, tocParam)
                        ? Math.max(0, tocHrefChapterIndex(tocParam, chs))
                        : -1;
                if (tocChapter >= 0) {
                    await loadChapter(tocChapter, 0);
                } else if (savedPos && savedPos.chapterIndex < Math.max(chs.length, 1)) {
                    await loadChapter(savedPos.chapterIndex, savedPos.sentenceIndex);
                } else {
                    await loadChapter(0);
                }
            } catch (err) {
                if (!cancelled) setFatalError((err as Error).message);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [bookId, loadChapter, loadSavedPosition]);

    // Proper nouns for the sidebar and the underline decoration.
    useEffect(() => {
        if (!bookId) return;
        void API.getProperNouns(bookId).then(setNouns);
    }, [bookId]);

    // Browser back/forward through the position hash.
    useEffect(() => {
        const onHashChange = () => {
            const pos = loadSavedPosition();
            if (pos && pos.chapterIndex !== chapterIndexRef.current) {
                void loadChapter(pos.chapterIndex, pos.sentenceIndex);
            }
        };
        window.addEventListener('hashchange', onHashChange);
        return () => window.removeEventListener('hashchange', onHashChange);
    }, [loadChapter, loadSavedPosition]);

    // ------------------------------------------------------------------------
    // Navigation helpers
    // ------------------------------------------------------------------------

    /**
     * Resolve a sentence element to its index in the player's array. Prefers the
     * cached _arrayIndex, but falls back to a data-sentence lookup, so it still
     * works if a later pass handed us an element whose cache is stale.
     */
    const resolvePlayerIndex = useCallback((el: SentenceElement | null): number => {
        if (!el) return -1;
        const cached = el._arrayIndex;
        if (typeof cached === 'number' && cached >= 0) return cached;
        const dsIndex = parseInt(el.dataset.sentence ?? '');
        if (isNaN(dsIndex)) return -1;
        return playerRef.current?.sentences.findIndex((s) => s.index === dsIndex) ?? -1;
    }, []);

    /** Move the play position to an element, optionally starting playback. */
    const movePlayPositionTo = useCallback(
        (el: SentenceElement | null, { play = false } = {}) => {
            const playerIdx = resolvePlayerIndex(el);
            if (playerIdx < 0) return false;
            window.getSelection()?.removeAllRanges();
            playerRef.current?.goTo(playerIdx);
            if (play && !playerRef.current?.isPlaying) void playerRef.current?.play();
            savePosition(chapterIndexRef.current, playerIdx);
            return true;
        },
        [resolvePlayerIndex, savePosition],
    );

    /**
     * Jump N sentences within the chapter, clamped to its bounds. ±N counts
     * only sentences that will actually be read: with skip-code or do-not-read
     * on, a whole skipped run counts as one step, and a backward jump lands
     * before the run — the player's _speak only ever walks a run forwards, so
     * landing inside one put the reading back after the snippet the listener
     * was trying to get behind. With nothing skipped this is a plain ±delta.
     */
    const jumpSentences = useCallback(
        (delta: number) => {
            const player = playerRef.current;
            if (!player) return;
            const total = player.getTotalCount();
            if (total === 0) return;
            const dir = delta < 0 ? -1 : 1;
            let target = player.getCurrentIndex();
            for (let steps = Math.abs(delta); steps > 0; steps--) {
                let next = target + dir;
                while (next >= 0 && next < total && player.isSkipped(next)) next += dir;
                if (next < 0 || next >= total) {
                    target = dir < 0 ? 0 : total - 1; // ran off the end mid-run
                    break;
                }
                target = next;
            }
            player.goTo(target);
            savePosition(chapterIndexRef.current, player.getCurrentIndex());
        },
        [savePosition],
    );

    const prevSentence = useCallback(() => {
        const player = playerRef.current;
        if (!player) return;
        if (player.getCurrentIndex() === 0 && chapterIndexRef.current > 0) {
            void loadChapter(chapterIndexRef.current - 1);
        } else {
            player.prev();
            savePosition(chapterIndexRef.current, player.getCurrentIndex());
        }
    }, [loadChapter, savePosition]);

    const nextSentence = useCallback(() => {
        const player = playerRef.current;
        if (!player) return;
        if (player.getCurrentIndex() >= player.getTotalCount() - 1 && chapterIndexRef.current < chaptersRef.current.length - 1) {
            void loadChapter(chapterIndexRef.current + 1);
        } else {
            player.next();
            savePosition(chapterIndexRef.current, player.getCurrentIndex());
        }
    }, [loadChapter, savePosition]);

    // Position history — a browser-style back/forward so an accidental TOC or
    // page jump can be undone.
    const pushCapped = (stack: ReaderPosition[], pos: ReaderPosition) => {
        stack.push(pos);
        if (stack.length > NAV_HISTORY_LIMIT) stack.shift();
    };
    const currentPosition = useCallback(
        (): ReaderPosition => ({
            chapterIndex: chapterIndexRef.current,
            sentenceIndex: playerRef.current?.getCurrentIndex() ?? 0,
        }),
        [],
    );
    const syncNav = () => setNavState({ back: navBack.current.length, forward: navForward.current.length });

    /** Call right before a deliberate jump so Back can return here. */
    const recordJump = useCallback(() => {
        pushCapped(navBack.current, currentPosition());
        navForward.current.length = 0;
        syncNav();
    }, [currentPosition]);

    const navigateBack = useCallback(() => {
        if (!navBack.current.length) return;
        pushCapped(navForward.current, currentPosition());
        const pos = navBack.current.pop()!;
        void loadChapter(pos.chapterIndex, pos.sentenceIndex);
        syncNav();
    }, [currentPosition, loadChapter]);

    const navigateForward = useCallback(() => {
        if (!navForward.current.length) return;
        pushCapped(navBack.current, currentPosition());
        const pos = navForward.current.pop()!;
        void loadChapter(pos.chapterIndex, pos.sentenceIndex);
        syncNav();
    }, [currentPosition, loadChapter]);

    // Page-wise jumps that also move the play position: Alt+PgDn/PgUp, the
    // modified sentence buttons, "say that again".
    const pageNav = usePageNav({
        pdfView,
        playerRef,
        sentenceElementsRef,
        contentViewerRef,
        chaptersRef,
        chapterIndexRef,
        autoAdvancePending,
        resolvePlayerIndex,
        movePlayPositionTo,
        loadChapter,
        jumpSentences,
        savePosition,
        recordJump,
    });

    /** Seek within the whole book: find the chapter holding an absolute index. */
    const seekBook = useCallback(
        (targetIndex: number) => {
            let accum = 0;
            for (let i = 0; i < chaptersRef.current.length; i++) {
                const count = chaptersRef.current[i].sentenceCount || 0;
                if (accum + count > targetIndex) {
                    const sentenceInChapter = targetIndex - accum;
                    if (i !== chapterIndexRef.current) void loadChapter(i, sentenceInChapter);
                    else {
                        playerRef.current?.goTo(sentenceInChapter);
                        savePosition(i, sentenceInChapter);
                    }
                    return;
                }
                accum += count;
            }
        },
        [loadChapter, savePosition],
    );

    /** Jump to a physical page: load the chapter covering it, then scroll. */
    const goToPage = useCallback(
        async (pageNum: number) => {
            if (!Number.isFinite(pageNum)) return;
            const scrollToPage = () =>
                setTimeout(() => {
                    const target = contentViewerRef.current?.querySelector(
                        `#page-${pageNum}, .page-container[data-page="${pageNum}"]`,
                    );
                    if (target) {
                        // In slide mode the page may be on a slide that isn't
                        // showing — switch to it before trying to scroll to it.
                        revealElementRef.current(target);
                        target.scrollIntoView({ behavior: 'smooth' });
                    } else console.warn('Page', pageNum, 'not found in loaded content');
                }, 100);

            const chapterIdx = chaptersRef.current.findIndex(
                (ch) => ch.startPage && ch.endPage && pageNum >= ch.startPage && pageNum <= ch.endPage,
            );
            if (chapterIdx === -1 || chapterIdx === chapterIndexRef.current) {
                scrollToPage();
                return;
            }
            recordJump();
            await loadChapter(chapterIdx);
            scrollToPage();
        },
        [loadChapter, recordJump],
    );

    // ------------------------------------------------------------------------
    // Setting mutators (persisted)
    // ------------------------------------------------------------------------

    const setUseMp3Audio = useCallback(
        (on: boolean) => {
            setUseMp3AudioState(on);
            useMp3Ref.current = on;
            store.set('reader-use-mp3', on);
            if (on) void loadChapterAudio(chapterIndexRef.current);
            else {
                playerRef.current?.disableMp3Mode();
                setMp3Active(false);
            }
        },
        [loadChapterAudio],
    );

    const toggleMultivoiceAudio = useCallback(() => {
        const next = !useMultivoiceRef.current;
        useMultivoiceRef.current = next;
        setUseMultivoiceAudio(next);
        void loadChapterAudio(chapterIndexRef.current);
    }, [loadChapterAudio]);

    const setAutoAdvance = useCallback((v: boolean) => {
        setAutoAdvanceState(v);
        store.set('reader-auto-advance', v);
    }, []);

    const setFollowScroll = useCallback(
        (v: boolean) => {
            setFollowScrollState(v);
            followScrollRef.current = v;
            store.set('reader-follow-scroll', v);
            // Turning it back on snaps to the current sentence right away.
            if (v) highlightSentence(playerRef.current?.getCurrentIndex() ?? 0, true);
        },
        [highlightSentence],
    );

    const setKeyboardNav = useCallback((v: boolean) => {
        setKeyboardNavState(v);
        store.set('keyboardNav', v ? '1' : '0');
    }, []);

    const setDisplay = useCallback(<K extends keyof DisplayToggles>(key: K, value: boolean) => {
        setDisplayState((prev) => {
            const next = { ...prev, [key]: value };
            store.set(DISPLAY_KEYS[key], value ? '1' : '0');
            return next;
        });
    }, []);

    // Re-render the current content when the "keep book styles" escape hatch
    // flips — the stripping happens at inject time.
    const keepStylesRef = useRef(display.keepBookStyles);
    useEffect(() => {
        if (keepStylesRef.current === display.keepBookStyles) return;
        keepStylesRef.current = display.keepBookStyles;
        void loadChapter(chapterIndexRef.current, playerRef.current?.getCurrentIndex() ?? 0);
    }, [display.keepBookStyles, loadChapter]);

    // ------------------------------------------------------------------------
    // Floating "page X / Y" badge — the page container crossing the middle of
    // the viewport.
    // ------------------------------------------------------------------------

    const updatePageFloat = useCallback(() => {
        const viewer = contentViewerRef.current;
        const area = contentAreaRef.current;
        if (!viewer || !area) return;
        const containers = viewer.querySelectorAll<HTMLElement>('.page-container[data-page]');
        if (!totalBookPages || !containers.length) {
            setPageBadge(null);
            return;
        }
        const rect = area.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        // Pages hidden by the one-page view (no offsetParent) don't count;
        // side-by-side spreads name both pages.
        const probes = Array.from(containers, (pc) => ({
            page: pc.getAttribute('data-page') ?? '',
            visible: !!pc.offsetParent,
            top: pc.getBoundingClientRect().top,
        }));
        setPageBadge(pageBadgeLabel(probes, midY, totalBookPages, viewer.classList.contains('pdf-two-up')));
    }, [totalBookPages]);

    // The chapter-ready effect runs off a single trigger, so it reaches the
    // latest updatePageFloat through a ref rather than a dependency.
    updatePageFloatRef.current = updatePageFloat;

    /** Physical page of the sentence at a player index (PDF books). */
    const currentPageForIndex = useCallback((index: number): number | null => {
        const sd = playerRef.current?.sentences[index];
        const els = sentenceElementsRef.current;
        const el = sd ? els.find((e) => parseInt(e.dataset.sentence ?? '') === sd.index) : els[index];
        const pc = el?.closest('.page-container[data-page]');
        if (!pc) return null;
        const p = parseInt(pc.getAttribute('data-page') ?? '', 10);
        return isNaN(p) ? null : p;
    }, []);

    /**
     * Sentences after `index` in this chapter that won't be spoken: code
     * (never worth timing — skipped, or read far faster than prose) and any
     * the player passes over. The time estimates leave these out. Only the
     * loaded chapter is tagged, so later chapters still count in full.
     */
    const unspokenAfter = useCallback((index: number): number => {
        const p = playerRef.current;
        if (!p) return 0;
        let n = 0;
        for (let i = index + 1; i < p.sentences.length; i++) if (p.sentences[i].isCode || p.isSkipped(i)) n++;
        return n;
    }, []);

    return {
        // refs
        contentViewerRef,
        contentAreaRef,
        sentenceElementsRef,
        playerRef,
        noReadApplyRef,
        photoreadActiveRef,
        sentenceGateRef,
        revealElementRef,
        player: playerRef.current,

        // book
        book,
        setBookPatch,
        remoteNotifyRef,
        chapters,
        toc,
        currentChapterIndex,
        totalBookSentences,
        totalBookPages,
        loadingChapter,
        fatalError,
        serverError,
        setServerError,
        nouns,

        // playback mirrors
        isPlaying,
        current,
        total,
        settingsTick,
        bumpSettings,
        smoothProgress,
        speakingSpeaker,

        // modes
        useMp3Audio,
        setUseMp3Audio,
        useMultivoiceAudio,
        toggleMultivoiceAudio,
        hasMultivoiceForChapter,
        mp3Active,
        autoAdvance,
        setAutoAdvance,
        autoAdvancePending,
        followScroll,
        setFollowScroll,
        keyboardNav,
        setKeyboardNav,
        display,
        setDisplay,
        attributionCount,

        // navigation
        loadChapter,
        autoJumpToChapter,
        recordJump,
        navigateBack,
        navigateForward,
        navState,
        prevSentence,
        nextSentence,
        jumpSentences,
        seekBook,
        goToPage,
        movePlayPositionTo,
        resolvePlayerIndex,
        savePosition,
        highlightSentence,
        currentPageForIndex,
        unspokenAfter,
        updatePageFloat,
        pageBadge,
        lookahead,
        playChime,

        // fixed-layout page view + content zoom
        pdfView,
        zoom: pdfView.zoom,
        setZoom: pdfView.setZoom,
        zoomToFit: pdfView.zoomToFit,
        headerFit: pdfView.headerFit,

        // page-wise jumps
        playFromElement: pageNav.playFromElement,
        pageJumpAndPlay: pageNav.pageJumpAndPlay,
        boundedJump: pageNav.boundedJump,
        sectionJump: pageNav.sectionJump,
        replaySentences: pageNav.replaySentences,
    };
}

export type ReaderController = ReturnType<typeof useReader>;
