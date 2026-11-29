/**
 * Slide-show reading mode.
 *
 * A chapter arrives as one long scroll, which is a lot of text to face at
 * once. In slide-show mode the reader page stays exactly where it is, but
 * only one TOC section is on screen at a time — so what's in front of you is
 * never longer than the section you're actually on.
 *
 * How sections are found: the TOC scroll-spy already resolves every one of
 * the chapter's TOC entries to the element it starts at (`spyTargets`). Those
 * same targets are the slide boundaries, so there's no second parse of the
 * book and no disagreement between the TOC and the slides.
 *
 * Shape: the mode is a small imperative engine (it marks live chapter nodes,
 * which React does not own) that publishes a snapshot for the bar, foot and
 * media pane to render. The pure cutting lives in `lib/slides.ts`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SentenceElement } from '../lib/decorations';
import {
    applySlide,
    collectMedia,
    computeSlides,
    showEverything,
    slideFor,
    tocLabel,
    UNREVEALED_CLASS,
    visibleSentences,
    type Slide,
    type SlideFigure,
} from '../lib/slides';
import { store } from '../lib/storage';
import type { SentenceChangeReason, TTSPlayer } from '../lib/ttsPlayer';
import type { Chapter } from '../lib/types';
import type { TocEntry, TocSpyTarget } from './useToc';

export interface SlideshowDeps {
    bookId: string;
    contentAreaRef: React.RefObject<HTMLElement | null>;
    contentViewerRef: React.RefObject<HTMLElement | null>;
    sentenceElementsRef: React.RefObject<SentenceElement[]>;
    playerRef: React.RefObject<TTSPlayer | null>;
    /** The gate the player's sentence changes pass through first (useReader). */
    sentenceGateRef: React.MutableRefObject<((index: number, reason: SentenceChangeReason) => boolean) | null>;
    /** Page and TOC jumps call this before scrolling to their anchor (useReader). */
    revealElementRef: React.MutableRefObject<(el: Element) => void>;
    /** The chapter's TOC entries resolved to their elements (useToc). */
    spyTargets: React.RefObject<TocSpyTarget[]>;
    /** Every entry the TOC's depth setting is showing, book-wide and in order. */
    visibleEntries: TocEntry[];
    numberOf: (e: TocEntry) => string;
    /** The showing slide *is* the reading position, so it owns the TOC highlight. */
    setActiveId: (id: number | null) => void;
    /** Set while slide mode is on: the spy would fight the slide. */
    spyPausedRef: React.MutableRefObject<boolean>;
    chapters: Chapter[];
    currentChapterIndex: number;
    loadingChapter: boolean;
    loadChapter: (index: number) => Promise<void>;
    recordJump: () => void;
    /** False for a fixed-layout (page-image) book — see setAvailable. */
    available: boolean;
}

export interface SlideshowView {
    enabled: boolean;
    available: boolean;
    barMin: boolean;
    settingsOpen: boolean;
    reveal: boolean;
    manual: boolean;
    showChapter: boolean;
    showProgress: boolean;
    index: number;
    titles: string[];
    /** 0-based place in the whole book, -1 when there is nothing truthful to say. */
    bookPos: number;
    bookTotal: number;
    holding: boolean;
    /** Reveal mode and sentences still to come on this slide. */
    building: boolean;
    sentencesLeft: number;
    sentenceTotal: number;
    readAt: number;
    figures: SlideFigure[];
    chapterTitle: string;
    nextTitle: string | null;
}

const RAIL_TITLE = 'Slide show — one section at a time, illustrations alongside';
const RAIL_TITLE_UNAVAILABLE = 'Slide show needs reflowed text — this book is a fixed-layout PDF';

const EMPTY_VIEW: SlideshowView = {
    enabled: false,
    available: true,
    barMin: false,
    settingsOpen: false,
    reveal: false,
    manual: false,
    showChapter: false,
    showProgress: false,
    index: 0,
    titles: [],
    bookPos: -1,
    bookTotal: 0,
    holding: false,
    building: false,
    sentencesLeft: 0,
    sentenceTotal: 0,
    readAt: -1,
    figures: [],
    chapterTitle: '',
    nextTitle: null,
};

const flag = (key: string) => store.get(key) === '1';

class SlideshowEngine {
    modeKey = '';
    // Per book, and off until asked for. One book being read a section at a
    // time says nothing about the next one — a novel and a textbook want
    // opposite things.
    enabled = false;
    // Fixed-layout (page-image) books opt out entirely — see setAvailable.
    available = true;
    // Two ways of slowing the slides down, both off by default:
    //   reveal — a section opens blank and its sentences arrive one by one
    //   manual — nothing moves to the next section until Continue is pressed
    reveal = flag('slideshow-reveal');
    manual = flag('slideshow-manual');
    // Two things the foot of the slide can carry as well as the button.
    showChapter = flag('slideshow-chapter-name');
    showProgress = flag('slideshow-section-bar');
    // Bar collapsed to the corner tab; the mode itself is unaffected.
    barMin = flag('slideshow-bar-min');
    settingsOpen = false;

    slides: Slide<TocEntry>[] = [];
    index = 0;
    // The current slide's sentence elements, in reading order, and how many
    // of them are showing (all of them unless reveal mode is on).
    slideSentences: HTMLElement[] = [];
    revealed = 0;
    // How far into this section the reading has got (-1 before it has
    // started). Tracked whether or not reveal mode is on, for the progress bar.
    readAt = -1;
    // A section builds up once and then stays built. Keyed on the TOC entry,
    // which outlives a chapter reload — the sentence elements do not.
    builtSlides = new WeakSet<object>();
    // Which way the next show() is travelling; null means "work it out from
    // the index". Set by whichever control is doing the moving.
    movingBack: boolean | null = null;
    // Playback ran into the end of the slide and is parked there waiting for
    // Continue (manual mode); holdTarget is the slide it reached.
    holding = false;
    holdTarget: number | null = null;
    // A chapter change should land on the last slide rather than the first —
    // the reader stepped backwards over a chapter edge.
    landOnLast = false;
    figures: SlideFigure[] = [];

    constructor(
        private readonly deps: () => SlideshowDeps,
        private readonly publish: (view: SlideshowView) => void,
    ) {}

    private viewer(): HTMLElement | null {
        return this.deps().contentViewerRef.current;
    }

    // ------------------------------------------------------------------ setup

    setBook(bookId: string) {
        this.modeKey = `slideshow-mode:${bookId}`;
        this.enabled = this.available && flag(this.modeKey);
        this.slides = [];
        this.index = 0;
        this.holding = false;
        this.holdTarget = null;
        this.landOnLast = false;
        this.emit();
    }

    isEnabled() {
        return this.enabled;
    }

    setEnabled(on: boolean) {
        if (on && !this.available) return;
        this.enabled = !!on;
        store.set(this.modeKey, this.enabled ? '1' : '0');
        this.applyMode();
        if (this.enabled) this.rebuild();
        else this.showEverything();
        this.emit();
    }

    /**
     * Whether this book can be read as slides at all. A fixed-layout PDF
     * cannot: its "text" is a transparent layer over a page raster, so hiding
     * blocks reflows nothing. The preference is left alone; only the mode is
     * withdrawn.
     */
    setAvailable(on: boolean) {
        this.available = !!on;
        if (!this.available && this.enabled) {
            this.enabled = false;
            this.applyMode();
            this.showEverything();
        }
        this.emit();
    }

    /** Collapse the bar to the corner tab (true) or bring it back. */
    setBarMin(on: boolean) {
        this.barMin = !!on;
        store.set('slideshow-bar-min', on ? '1' : '0');
        this.emit();
    }

    setSettingsOpen(open: boolean) {
        if (this.settingsOpen === open) return;
        this.settingsOpen = open;
        this.emit();
    }

    setReveal(on: boolean) {
        this.reveal = on;
        store.set('slideshow-reveal', on ? '1' : '0');
        // Applies from the slide you are on, not the next one — turning the
        // option on is itself a request to build this section, so its
        // already-built mark comes off. What has already been read is not
        // blanked, though: the reveal catches up to the sentence the voice is
        // on.
        const slide = this.slides[this.index];
        const key = slide?.key || slide?.el;
        if (key) this.builtSlides.delete(key);
        this.resetReveal();
        const current = this.viewer()?.querySelector<HTMLElement>('[data-sentence].current');
        if (current) this.revealUpTo(current);
        this.emit();
    }

    setManual(on: boolean) {
        this.manual = on;
        store.set('slideshow-manual', on ? '1' : '0');
        if (!this.manual) this.holding = false;
        this.emit();
    }

    setShowChapter(on: boolean) {
        this.showChapter = on;
        store.set('slideshow-chapter-name', on ? '1' : '0');
        this.emit();
    }

    setShowProgress(on: boolean) {
        this.showProgress = on;
        store.set('slideshow-section-bar', on ? '1' : '0');
        this.emit();
    }

    private applyMode() {
        if (!this.enabled) {
            this.settingsOpen = false;
            this.holding = false;
        }
    }

    // ------------------------------------------------------------- slide model

    /**
     * The slides are the chapter's TOC entries, full stop: the span from one
     * anchor to the next, whatever the nesting looks like. Granularity comes
     * from the TOC's own depth control — entries a preset or a collapsed
     * branch is hiding don't get their own slide, so at depth 1 a chapter is
     * a handful of substantial slides and at "All" every sub-section is its
     * own.
     */
    private computeSlides(): Slide<TocEntry>[] {
        const d = this.deps();
        let targets = (d.spyTargets.current ?? []).filter((t) => t && t.el && t.el.isConnected);
        const visible = new Set(d.visibleEntries.map((e) => e.id));
        const shown = targets.filter((t) => visible.has(t.entry.id));
        if (shown.length) targets = shown;
        return computeSlides(
            targets.map((t) => ({ el: t.el, title: tocLabel(d.numberOf(t.entry), t.entry.title), key: t.entry })),
        );
    }

    /** Recompute after a chapter load (or any content change) and re-render. */
    rebuild() {
        if (!this.viewer()) return;
        if (!this.enabled) {
            this.showEverything();
            this.emit();
            return;
        }
        this.slides = this.computeSlides();
        // A chapter arrived: forward unless we stepped backwards into it, in
        // which case its last section is one we are returning through.
        this.movingBack = this.landOnLast;
        const landing = this.landOnLast ? this.slides.length - 1 : 0;
        this.landOnLast = false;
        this.show(Math.max(0, landing), false);
    }

    // -------------------------------------------------------------- navigation

    show(index: number, scrollToTop = true) {
        const viewer = this.viewer();
        if (!this.enabled || !this.slides.length || !viewer) return;
        // Direction decides whether a reveal-mode section starts blank. A
        // caller that knows (an arrow, Continue, a chapter step) has said so;
        // otherwise the index says it.
        const back = this.movingBack !== null ? this.movingBack : index < this.index;
        this.movingBack = null;
        this.index = Math.min(Math.max(index, 0), this.slides.length - 1);
        const slide = this.slides[this.index];

        applySlide(viewer, this.slides, this.index);
        this.figures = collectMedia(viewer);
        // Landing on a slide always clears a hold: whatever brought us here
        // (Continue, an arrow, the dropdown, the TOC) is the reader moving on.
        this.holding = false;
        this.holdTarget = null;
        this.resetReveal(back);
        if (scrollToTop) {
            const area = this.deps().contentAreaRef.current;
            if (area) area.scrollTop = 0;
        }
        this.emit();
        if (slide.key) this.deps().setActiveId(slide.key.id);
    }

    step(delta: number) {
        if (!this.enabled) return;
        this.movingBack = delta < 0;
        const next = this.index + delta;
        if (next < 0 || next >= this.slides.length) {
            // Off the end of the chapter — carry on into the neighbour,
            // landing on its last slide when stepping backwards.
            this.landOnLast = delta < 0;
            if (this.goToChapter(delta)) return;
            this.landOnLast = false;
            this.movingBack = null; // nowhere to go; don't leave it set
            return;
        }
        this.show(next);
    }

    /** The dropdown: a chosen slide, by index. */
    select(to: number) {
        this.movingBack = to < this.index;
        this.show(to, true);
    }

    private goToChapter(delta: number): boolean {
        const d = this.deps();
        const next = d.currentChapterIndex + delta;
        if (next < 0 || next >= d.chapters.length) return false;
        d.recordJump();
        void d.loadChapter(next);
        return true;
    }

    /**
     * Bring whichever slide holds this element on screen. Two callers need
     * it: read-aloud crossing into a later section, and a TOC (or page) jump
     * landing on an anchor that the current slide is hiding — without this,
     * that jump would scroll to an element with `display: none` and appear to
     * do nothing. No scroll of its own; both callers do their own.
     */
    revealElement(el: Element | null | undefined) {
        const viewer = this.viewer();
        if (!this.enabled || !el || !this.slides.length || !viewer) return;
        if (!viewer.contains(el)) return;
        const target = slideFor(this.slides, el);
        if (target === this.index) return;
        this.movingBack = target < this.index;
        this.show(target, false);
    }

    // ----------------------------------------------------------- reveal & hold

    /**
     * Set the new slide up to build, or to arrive whole. A section only ever
     * builds once, and only on the way forward: going back over what you have
     * read — or returning to a section later — hands it back intact.
     */
    private resetReveal(back = false) {
        const viewer = this.viewer();
        if (viewer) {
            viewer.querySelectorAll('.' + UNREVEALED_CLASS).forEach((el) => el.classList.remove(UNREVEALED_CLASS));
        }
        this.revealed = 0;
        this.readAt = -1;
        this.slideSentences = [];
        if (!this.enabled || !viewer) return;

        // Collected even with reveal off: this is also the section's length,
        // which is what the progress bar measures against.
        this.slideSentences = visibleSentences(viewer);
        if (!this.reveal) {
            this.revealed = this.slideSentences.length;
            return;
        }

        const slide = this.slides[this.index];
        const key = slide?.key || slide?.el;
        if (back || (key && this.builtSlides.has(key))) {
            this.revealed = this.slideSentences.length; // already shown; leave it whole
            return;
        }
        if (key) this.builtSlides.add(key);
        this.slideSentences.forEach((el) => el.classList.add(UNREVEALED_CLASS));
    }

    /** Show the next sentence of a building slide. */
    private revealNext() {
        const el = this.slideSentences[this.revealed];
        if (!el) return;
        el.classList.remove(UNREVEALED_CLASS);
        this.revealed++;
        // Revealing a sentence is reading it, as far as the progress bar goes.
        this.readAt = Math.max(this.readAt, this.revealed - 1);
        // The space was already reserved, so this only ever scrolls when the
        // section is taller than the pane.
        el.scrollIntoView({ block: 'nearest' });
        this.emit();
    }

    /** Note how far into the section the reading has reached. */
    private markRead(el: HTMLElement) {
        const id = el.dataset.sentence;
        if (id == null) return;
        const at = this.slideSentences.findIndex((s) => s.dataset.sentence === id);
        if (at >= 0) this.readAt = Math.max(this.readAt, at);
    }

    /**
     * Catch the reveal up to the sentence being read. A single spoken
     * sentence can span several elements (all carrying the same data-sentence
     * id), so the whole run is shown, not just the first of them.
     */
    private revealUpTo(el: HTMLElement) {
        if (!this.reveal || !this.slideSentences.length) return;
        const id = el.dataset.sentence;
        let last = -1;
        for (let i = 0; i < this.slideSentences.length; i++) {
            if (this.slideSentences[i].dataset.sentence === id) last = i;
        }
        if (last < 0) return;
        while (this.revealed <= last) {
            this.slideSentences[this.revealed].classList.remove(UNREVEALED_CLASS);
            this.revealed++;
        }
    }

    /**
     * Playback has moved to this sentence. Returns true when it crossed into
     * the next section and manual mode says to stop there: the voice is
     * paused and the reader stays on the section they were on, with Continue
     * as the way out. Otherwise the slide follows the voice, and reveal mode
     * catches up to the sentence about to be spoken (before the highlight
     * goes looking for it).
     *
     * `isJump` marks a position the reader chose. Never held: the hold exists
     * to stop the reading drifting off the slide by itself, not to argue with
     * the reader.
     */
    followPlayback(el: HTMLElement, isJump = false): boolean {
        const viewer = this.viewer();
        if (!this.enabled || !el || !this.slides.length || !viewer) return false;
        if (!viewer.contains(el)) return false;

        const target = slideFor(this.slides, el);
        if (target !== this.index) {
            // Forward only: a hold is for reading that has run off the end of
            // the slide, and only the reader moves it backwards.
            if (this.manual && !isJump && target > this.index) {
                this.holding = true;
                // Where the voice actually got to, which is not always the very
                // next slide — a section with no sentences of its own is
                // stepped over rather than parked on.
                this.holdTarget = target;
                this.deps().playerRef.current?.pause();
                this.emit();
                return true;
            }
            this.movingBack = target < this.index;
            this.show(target, false);
        }
        this.markRead(el);
        this.revealUpTo(el);
        this.emit();
        return false;
    }

    /** The player's sentence change, resolved to its element. */
    followSentence(index: number, reason: SentenceChangeReason): boolean {
        if (!this.enabled) return false;
        const d = this.deps();
        const data = d.playerRef.current?.sentences[index];
        if (!data) return false;
        const el = (d.sentenceElementsRef.current ?? []).find((s) => parseInt(s.dataset.sentence ?? '') === data.index);
        if (!el) return false;
        return this.followPlayback(el, reason === 'jump');
    }

    /**
     * One step forward, whatever "forward" means on this slide: the next
     * hidden sentence if the section is still building, otherwise the next
     * section. Playback parked at a section edge picks up again from where
     * it stopped.
     */
    advance() {
        if (!this.enabled) return;
        if (this.reveal && this.revealed < this.slideSentences.length) {
            this.revealNext();
            return;
        }
        const wasHolding = this.holding;
        const target = this.holdTarget;
        this.holding = false;
        this.holdTarget = null;

        if (wasHolding && target != null) {
            // Straight to the slide the voice reached, then let it read on: it
            // is already sitting on that slide's first sentence.
            this.movingBack = false;
            this.show(target);
            void this.deps().playerRef.current?.play();
            return;
        }
        this.step(1);
    }

    // ------------------------------------------------------------------- view

    /**
     * The same position counted against the book rather than the chapter: a
     * slide *is* a TOC entry, so its entry's place in the full (unhidden)
     * contents list is its place in the book.
     */
    private bookPosition(): { pos: number; total: number } {
        const all = this.deps().visibleEntries;
        const key = this.slides[this.index]?.key;
        return { pos: key ? all.indexOf(key) : -1, total: all.length };
    }

    private emit() {
        const d = this.deps();
        const { pos, total } = this.bookPosition();
        this.publish({
            enabled: this.enabled,
            available: this.available,
            barMin: this.barMin,
            settingsOpen: this.settingsOpen,
            reveal: this.reveal,
            manual: this.manual,
            showChapter: this.showChapter,
            showProgress: this.showProgress,
            index: this.index,
            titles: this.slides.map((s) => s.title),
            bookPos: pos,
            bookTotal: total,
            holding: this.holding,
            building: this.enabled && this.reveal && this.revealed < this.slideSentences.length,
            sentencesLeft: this.slideSentences.length - this.revealed,
            sentenceTotal: this.slideSentences.length,
            readAt: this.readAt,
            figures: this.figures,
            chapterTitle: d.chapters[d.currentChapterIndex]?.title || '',
            nextTitle: this.slides[this.index + 1]?.title ?? null,
        });
    }

    // --------------------------------------------------------------- teardown

    showEverything() {
        const viewer = this.viewer();
        if (viewer) showEverything(viewer);
        this.slideSentences = [];
        this.revealed = 0;
        this.figures = [];
    }
}

function sameView(a: SlideshowView, b: SlideshowView): boolean {
    for (const k of Object.keys(a) as (keyof SlideshowView)[]) {
        const x = a[k];
        const y = b[k];
        if (k === 'titles') {
            const xs = x as string[];
            const ys = y as string[];
            if (xs.length !== ys.length || xs.some((t, i) => t !== ys[i])) return false;
        } else if (x !== y) return false;
    }
    return true;
}

export function useSlideshow(deps: SlideshowDeps) {
    const depsRef = useRef(deps);
    depsRef.current = deps;
    const [view, setView] = useState<SlideshowView>(EMPTY_VIEW);
    const engineRef = useRef<SlideshowEngine | null>(null);
    if (!engineRef.current) {
        engineRef.current = new SlideshowEngine(
            () => depsRef.current,
            (next) => setView((prev) => (sameView(prev, next) ? prev : next)),
        );
    }
    const engine = engineRef.current;

    // Per book: the saved preference is read when the book changes.
    useEffect(() => {
        engine.setBook(deps.bookId);
    }, [engine, deps.bookId]);

    useEffect(() => {
        engine.setAvailable(deps.available);
    }, [engine, deps.available]);

    // The body class the stylesheet keys on; the spy stands down while on.
    useEffect(() => {
        document.body.classList.toggle('slideshow-mode', view.enabled);
        depsRef.current.spyPausedRef.current = view.enabled;
        return () => {
            document.body.classList.remove('slideshow-mode');
            depsRef.current.spyPausedRef.current = false;
        };
    }, [view.enabled]);

    // Slides are cut along the targets that were just resolved: after a
    // chapter load, and again whenever the TOC's depth setting changes what
    // is showing. useToc's own effect (declared earlier in the page) has
    // already resolved the targets by the time this runs.
    useEffect(() => {
        if (deps.loadingChapter) return;
        engine.rebuild();
    }, [engine, deps.loadingChapter, deps.currentChapterIndex, deps.visibleEntries]);

    // The player's sentence changes pass through the slide first: it may
    // switch slides, or park the voice at a section edge.
    useEffect(() => {
        const gate = depsRef.current.sentenceGateRef;
        const reveal = depsRef.current.revealElementRef;
        gate.current = (index, reason) => engine.followSentence(index, reason);
        reveal.current = (el) => engine.revealElement(el);
        return () => {
            gate.current = null;
            reveal.current = () => {};
        };
    }, [engine]);

    useEffect(() => () => engine.showEverything(), [engine]);

    const isEnabled = useCallback(() => engine.isEnabled(), [engine]);
    const setEnabled = useCallback((on: boolean) => engine.setEnabled(on), [engine]);
    const toggle = useCallback(() => engine.setEnabled(!engine.isEnabled()), [engine]);
    const step = useCallback((delta: number) => engine.step(delta), [engine]);
    const select = useCallback((to: number) => engine.select(to), [engine]);
    const advance = useCallback(() => engine.advance(), [engine]);
    const revealElement = useCallback((el: Element | null | undefined) => engine.revealElement(el), [engine]);
    const setBarMin = useCallback((on: boolean) => engine.setBarMin(on), [engine]);
    const setSettingsOpen = useCallback((open: boolean) => engine.setSettingsOpen(open), [engine]);
    const setReveal = useCallback((on: boolean) => engine.setReveal(on), [engine]);
    const setManual = useCallback((on: boolean) => engine.setManual(on), [engine]);
    const setShowChapter = useCallback((on: boolean) => engine.setShowChapter(on), [engine]);
    const setShowProgress = useCallback((on: boolean) => engine.setShowProgress(on), [engine]);

    return {
        view,
        railTitle: view.available ? RAIL_TITLE : RAIL_TITLE_UNAVAILABLE,
        isEnabled,
        setEnabled,
        toggle,
        step,
        select,
        advance,
        revealElement,
        setBarMin,
        setSettingsOpen,
        setReveal,
        setManual,
        setShowChapter,
        setShowProgress,
    };
}

export type SlideshowController = ReturnType<typeof useSlideshow>;
