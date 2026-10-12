/**
 * Photoreading mode — port of the mode bar in reader.js (4992–5214): skim by
 * auto-advancing one viewer page every few seconds, with a page scrubber and
 * a whole-book scrubber. A "page" is a viewport-height step, which works the
 * same for PDFs and reflowed EPUBs.
 *
 * Entering remembers where the reader was; leaving puts it back. While the
 * mode is on `reader.photoreadActiveRef` is set, which gates savePosition and
 * the playback follow-scroll in useReader, so nothing done here touches the
 * book's saved progress. The flag stays up until the reader is back where it
 * started, so the restore itself cannot overwrite the saved position.
 *
 * The mode is mirrored into the URL (?pr=1) and into `body.photoread-mode`.
 * The left rail's button toggles it by dispatching `bkr:photoread-toggle` on
 * the document; the hook answers with `bkr:photoread-state` {active}.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
    INTERVAL_KEY,
    PR_BOOK_RES,
    bookFraction,
    bookLabel,
    bookPreviewLabel,
    bookTarget,
    hasPrFlag,
    pageAt,
    pageCount,
    pageLabel,
    pageStep,
    readInterval,
    scrollable,
    withPrFlag,
    type ScrollMetrics,
} from '../lib/photoread';
import { store } from '../lib/storage';
import type { ReaderController } from './useReader';

export interface PhotoreadView {
    pages: number;
    page: number;
    pageLabel: string;
    /** Whole-book scrubber: hidden for single-section books, where it would duplicate the page row. */
    bookRow: boolean;
    bookValue: number;
    bookLabel: string;
}

interface Args {
    reader: ReaderController;
    /** The current wizard step (usePhotoread), read at the moment the mode opens. */
    getStep: () => string | null;
}

const isTyping = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    const tag = (el?.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!el?.isContentEditable;
};

const metricsOf = (area: HTMLElement): ScrollMetrics => ({ scrollTop: area.scrollTop, scrollHeight: area.scrollHeight, clientHeight: area.clientHeight });

export function usePhotoreadMode({ reader, getStep }: Args) {
    const [active, setActive] = useState(false);
    const [running, setRunning] = useState(false);
    const [interval, setIntervalState] = useState(() => readInterval(store.get(INTERVAL_KEY)));
    const [view, setView] = useState<PhotoreadView>({ pages: 1, page: 0, pageLabel: 'pg 1/1', bookRow: false, bookValue: 0, bookLabel: '0%' });
    /** While the book scrubber is being dragged: the section under the thumb, instead of the percentage. */
    const [bookPreview, setBookPreview] = useState<string | null>(null);

    const readerRef = useRef(reader);
    readerRef.current = reader;
    const getStepRef = useRef(getStep);
    getStepRef.current = getStep;
    const activeRef = useRef(false);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);
    const intervalRef = useRef(interval);
    intervalRef.current = interval;
    /** { chapter, scrollTop } from when the mode opened. */
    const prReturn = useRef<{ chapter: number; scrollTop: number } | null>(null);

    const sync = useCallback(() => {
        const r = readerRef.current;
        const area = r.contentAreaRef.current;
        if (!area) return;
        const m = metricsOf(area);
        const chapters = r.chapters;
        const idx = r.currentChapterIndex;
        const pages = pageCount(m);
        const page = pageAt(m);
        const multi = chapters.length > 1;
        const frac = multi ? bookFraction(chapters, idx, m) : 0;
        setView({
            pages,
            page,
            pageLabel: pageLabel(page, pages, idx, chapters.length),
            bookRow: multi,
            bookValue: Math.round(frac * PR_BOOK_RES),
            bookLabel: bookLabel(frac),
        });
    }, []);

    const run = useCallback(
        (on: boolean) => {
            if (timer.current) clearInterval(timer.current);
            timer.current = null;
            if (on) {
                const secs = intervalRef.current || 5;
                timer.current = setInterval(() => goToRef.current(pageAtNow() + 1), secs * 1000);
            }
            setRunning(on);
        },
        [],
    );

    const pageAtNow = () => {
        const area = readerRef.current.contentAreaRef.current;
        return area ? pageAt(metricsOf(area)) : 0;
    };

    const goTo = useCallback(
        (page: number) => {
            const r = readerRef.current;
            const area = r.contentAreaRef.current;
            if (!area) return;
            const step = pageStep(page, metricsOf(area), r.currentChapterIndex, r.chapters.length);
            switch (step.kind) {
                case 'next':
                    r.autoJumpToChapter(r.currentChapterIndex + 1, false);
                    setTimeout(sync, 600);
                    return;
                case 'prev':
                    r.autoJumpToChapter(r.currentChapterIndex - 1, true); // land at the bottom
                    setTimeout(sync, 600);
                    return;
                case 'end':
                    run(false); // end of book
                    return;
                case 'none':
                    return;
                case 'scroll':
                    area.scrollTo({ top: step.top, behavior: 'auto' });
                    sync();
            }
        },
        [run, sync],
    );
    const goToRef = useRef(goTo);
    goToRef.current = goTo;

    const prevPage = useCallback(() => goTo(pageAtNow() - 1), [goTo]);
    const nextPage = useCallback(() => goTo(pageAtNow() + 1), [goTo]);

    /** Dragging the book scrubber previews the section; the jump happens on release. */
    const previewBook = useCallback((v: number) => {
        const r = readerRef.current;
        const { idx } = bookTarget(r.chapters, v);
        setBookPreview(bookPreviewLabel(r.chapters, idx));
    }, []);

    const goToBook = useCallback(
        (v: number) => {
            const r = readerRef.current;
            const { idx, frac } = bookTarget(r.chapters, v);
            setBookPreview(null);
            const land = () => {
                const area = readerRef.current.contentAreaRef.current;
                if (!area) return;
                area.scrollTo({ top: frac * scrollable(metricsOf(area)), behavior: 'auto' });
                sync();
            };
            if (idx !== r.currentChapterIndex) {
                // Same shape as the exit-restore path: load, give the landing
                // scroll its ~100ms, then place ours on top.
                r.loadChapter(idx)
                    .then(() => setTimeout(land, 450))
                    .catch(() => {});
            } else land();
        },
        [sync],
    );

    const setInterval_ = useCallback(
        (secs: number) => {
            setIntervalState(secs);
            intervalRef.current = secs;
            store.set(INTERVAL_KEY, String(secs));
            if (timer.current) run(true); // re-arm at the new pace
        },
        [run],
    );

    const setPhotoread = useCallback(
        (on: boolean) => {
            if (on === activeRef.current) return;
            const r = readerRef.current;
            const area = r.contentAreaRef.current;
            history.replaceState(null, '', withPrFlag(new URL(location.href), on).href);
            if (on) {
                prReturn.current = { chapter: r.currentChapterIndex, scrollTop: area?.scrollTop ?? 0 };
                activeRef.current = true;
                r.photoreadActiveRef.current = true;
                setActive(true);
                sync();
                // A session parked on any step but PhotoRead opens paused: the
                // reader is there to prepare, survey or write, not to be paged.
                const step = getStepRef.current();
                run(!step || step === 'photoread');
            } else {
                run(false);
                activeRef.current = false;
                setActive(false);
                setBookPreview(null);
                const finish = () => {
                    r.photoreadActiveRef.current = false;
                };
                const ret = prReturn.current;
                if (ret && ret.chapter !== r.currentChapterIndex) {
                    r.loadChapter(ret.chapter)
                        .then(() =>
                            setTimeout(() => {
                                const a = readerRef.current.contentAreaRef.current;
                                if (a) a.scrollTop = ret.scrollTop;
                                finish();
                            }, 450),
                        )
                        .catch(finish);
                } else {
                    if (ret && area) area.scrollTop = ret.scrollTop;
                    finish();
                }
                prReturn.current = null;
            }
        },
        [run, sync],
    );

    const toggle = useCallback(() => setPhotoread(!activeRef.current), [setPhotoread]);

    // Body class (hides the foot and margin column, lets other key handlers
    // stand down) and the rail's state mirror.
    useEffect(() => {
        document.body.classList.toggle('photoread-mode', active);
        document.dispatchEvent(new CustomEvent('bkr:photoread-state', { detail: { active } }));
        return () => {
            if (active) document.body.classList.remove('photoread-mode');
        };
    }, [active]);

    // The rail button (and its mobile copy) toggle through an event, so the
    // rail needs no handle on this hook.
    useEffect(() => {
        const onToggle = () => toggle();
        document.addEventListener('bkr:photoread-toggle', onToggle);
        return () => document.removeEventListener('bkr:photoread-toggle', onToggle);
    }, [toggle]);

    // Escape leaves the mode. Independent of the page's own Escape handling,
    // as in the original — a single tap closes whatever is on top.
    useEffect(() => {
        if (!active) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || isTyping(e.target)) return;
            setPhotoread(false);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [active, setPhotoread]);

    // Keep the scrubbers honest when the user scrolls by hand.
    useEffect(() => {
        if (!active) return;
        const area = reader.contentAreaRef.current;
        if (!area) return;
        let tick = false;
        const onScroll = () => {
            if (tick) return;
            tick = true;
            requestAnimationFrame(() => {
                tick = false;
                sync();
            });
        };
        area.addEventListener('scroll', onScroll, { passive: true });
        return () => area.removeEventListener('scroll', onScroll);
    }, [active, reader.contentAreaRef, sync]);

    // A section change while skimming (auto-advance, the book scrubber)
    // re-measures once the new content is in.
    useEffect(() => {
        if (!active || reader.loadingChapter) return;
        const t = setTimeout(sync, 150);
        return () => clearTimeout(t);
    }, [active, reader.currentChapterIndex, reader.loadingChapter, sync]);

    // Arrived with ?pr=1: re-enter the mode once the book is up and the
    // initial landing scroll has settled (so prReturn captures the real
    // reading position, not a half-loaded one).
    const booted = useRef(false);
    useEffect(() => {
        if (booted.current || !reader.book || reader.loadingChapter) return;
        booted.current = true;
        if (!hasPrFlag(location.search)) return;
        const t = setTimeout(() => setPhotoread(true), 500);
        return () => clearTimeout(t);
    }, [reader.book, reader.loadingChapter, setPhotoread]);

    useEffect(
        () => () => {
            if (timer.current) clearInterval(timer.current);
            readerRef.current.photoreadActiveRef.current = false;
        },
        [],
    );

    return {
        active,
        activeRef,
        running,
        interval,
        view,
        bookPreview,
        setPhotoread,
        toggle,
        run,
        goTo,
        prevPage,
        nextPage,
        previewBook,
        goToBook,
        setInterval: setInterval_,
    };
}

export type PhotoreadModeController = ReturnType<typeof usePhotoreadMode>;
