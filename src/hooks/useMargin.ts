/**
 * Margin notes — the notes you already have, in the margin they belong to
 * (port of reader-margin.js plus the drawing half of reader-margin-nouns.js).
 *
 * The Notes sidebar is a list: every note in the book, newest first, nowhere
 * near the sentence it was written about. This is the other half of that — a
 * blank column beside the text where each note sits level with the line it
 * refers to, the way a note in a paperback margin does, and where clicking an
 * empty patch writes a new one against whatever is beside it.
 *
 * It stores nothing of its own. A margin note *is* a note: same collection,
 * same `sentenceIndex` anchor, same sidebar, same server record. This module
 * only decides where each one is drawn.
 *
 * The same column also draws chapter-report cards when a `reports` provider
 * says so (the Reports panel's "Show in margin"). Two card types, one
 * collision pass: notes and report cards are laid out together.
 *
 * Positioning: the column shares its viewport band with the scrolling text, so
 * a note's y is simply its sentence's y — both read off getBoundingClientRect
 * in the same frame. Notes are then pushed down off each other so two anchors
 * a line apart don't stack; a note whose anchor is off screen, or hidden by
 * slide-show mode, is left out of the pass entirely.
 *
 * Chapter content is imperative DOM (CONTEXT.md rule 1), and so is this: the
 * cards, leaders and names are built and placed on the live nodes by a small
 * controller; the hook only owns the switches and feeds it fresh notes.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReaderController } from './useReader';
import type { NotesController } from './useNotes';
import type { SentenceElement } from '../lib/decorations';
import type { Bookmark, Note } from '../lib/types';
import { store } from '../lib/storage';
import { REACTIONS } from '../lib/notesRecord';
import { NOTE_CATEGORIES_EVENT, categoryOf, loadCategories, noteColor, openNoteTagPicker, syncCategoriesDown } from '../lib/noteCategories';
import { extractNames, rowsFor, visibleItems, type NounLine } from '../lib/marginNouns';

/** Gap between two cards that would otherwise overlap. */
const GAP = 8;
/** Longest quoted fragment shown under a note, in characters. */
const QUOTE_CHARS = 70;
/** Where a leader leaves its card: this far below the card's top edge. */
const LEAD_Y = 14;
/** Gap kept between the arrow head and the column's left rule. */
const ARROW_GAP = 2;
const SVG_NS = 'http://www.w3.org/2000/svg';

export const MARGIN_NOTES_KEY = 'margin-notes';
export const MARGIN_LEADERS_KEY = 'margin-leaders';
export const MARGIN_NOUNS_KEY = 'margin-nouns';

/** One item of a chapter report, drawn beside where it starts. */
export interface MarginReportItem {
    startSentence: number;
    title?: string;
    label?: string;
    summary?: string;
    level?: number;
}

/**
 * What the Reports panel (not ported yet) plugs in: whether its cards are
 * wanted in the margin, and which ones for a chapter. Memoise `marginItems`
 * — the column redraws whenever either changes.
 */
export interface MarginReports {
    marginOn: boolean;
    marginItems: (chapter: number) => MarginReportItem[];
}

interface Deps {
    notes: NotesController;
    getChapterIndex: () => number;
    /** One-page PDF view: turn to the page holding this element. */
    reveal: (el: Element) => void;
    reports: MarginReports | null;
    /** The switches changed — React mirrors them. */
    onChange: () => void;
}

interface Layers {
    contentArea: HTMLElement;
    contentViewer: HTMLElement;
    column: HTMLElement;
    empty: HTMLElement | null;
    leaderLayer: SVGSVGElement | null;
    nounsLayer: HTMLElement | null;
}

interface Card {
    el: HTMLElement;
    anchor: SentenceElement | null;
    leader: SVGPathElement | null;
}

/** What a new note is about when it is more than the anchor sentence: a phrase, or a run of sentences. */
export interface ComposerDraft {
    text: string;
    context?: string;
    sentenceEndIndex: number;
    /** Written as a minor note (running commentary); see Note.minor. */
    minor?: boolean;
}

interface Composer {
    card: HTMLElement;
    area: HTMLTextAreaElement;
    anchor: SentenceElement | null;
    noteId: string | null;
    seed: string;
    draft?: ComposerDraft;
}

const r1 = (n: number) => Math.round(n * 2) / 2;

/** The on/off state the hook mirrors into React. */
export interface MarginFlags {
    enabled: boolean;
    leaders: boolean;
    nouns: boolean;
}

export function readMarginFlags(): MarginFlags {
    return {
        enabled: store.get(MARGIN_NOTES_KEY) === '1',
        // Leader arrows from each card to its line — on unless switched off.
        leaders: store.get(MARGIN_LEADERS_KEY) !== '0',
        nouns: store.get(MARGIN_NOUNS_KEY) === '1',
    };
}

/** The imperative half: everything reader-margin.js did to the DOM. */
export class MarginController {
    enabled: boolean;
    leaders: boolean;
    nounsOn: boolean;
    /** Names drawn regardless of the setting while pick mode is on. */
    peek = false;
    /** Ctrl held with the pointer over the column: cards hidden, names pickable. */
    picking = false;
    private pointerInside = false;
    private cards: Card[] = [];
    private composer: Composer | null = null;
    private nameMenu: { el: HTMLElement; sentence: SentenceElement } | null = null;
    private pickHot: SentenceElement | null = null;
    /** [{ el, names }] for the chapter on screen, in document order. */
    private nounLines: { el: SentenceElement; names: string[] }[] = [];
    /** Each drawn name knows the sentence it came from, for pick mode. */
    private nameSentence = new WeakMap<Element, SentenceElement>();
    private ticking = false;
    private ro: ResizeObserver | null = null;
    private disposers: (() => void)[] = [];

    constructor(
        private readonly deps: () => Deps,
        private readonly L: Layers,
    ) {
        const f = readMarginFlags();
        this.enabled = f.enabled;
        this.leaders = f.leaders;
        this.nounsOn = f.nouns;
    }

    // ------------------------------------------------------------------ setup

    init() {
        const { column, contentArea, contentViewer } = this.L;

        // A click on the blank part of the column writes a note against
        // whatever line is beside it — the whole point of the margin.
        this.on(column, 'click', (e: MouseEvent) => {
            const target = e.target as HTMLElement;
            // Pick mode: a click is for a name, never for a new note.
            if (this.picking) {
                const name = target.closest('.margin-noun-name');
                if (name) this.openNameMenu(name as HTMLElement, e.clientX, e.clientY);
                return;
            }
            if (target.closest('.margin-note')) return;
            // With only report cards showing, the blank space is not a notepad.
            if (!this.enabled) return;
            this.addNoteAt(e.clientY);
        });

        const onScroll = () => this.scheduleLayout();
        this.on(contentArea, 'scroll', onScroll, { passive: true });
        this.on(window, 'resize', onScroll);
        // The one-page PDF view turns a page by swapping which .page-container
        // is displayed. That moves no scrollbar and changes no size, so a card
        // whose sentence just went display:none would otherwise stay put.
        this.on(contentViewer, 'reader:pageturn', onScroll);
        // The text reflows for reasons the scroll listener never hears about:
        // font size, the TOC or Learn panel taking width, images arriving.
        if (typeof ResizeObserver !== 'undefined') {
            this.ro = new ResizeObserver(onScroll);
            this.ro.observe(contentViewer);
        }

        this.initPicking();
        this.applyMode();
    }

    destroy() {
        this.closeNameMenu();
        this.closeComposer();
        this.ro?.disconnect();
        this.ro = null;
        for (const off of this.disposers) off();
        this.disposers = [];
        this.clearAnchorMarks();
        this.clearLeaders();
        this.clearNouns();
        this.L.column.querySelectorAll('.margin-note').forEach((el) => el.remove());
        document.body.classList.remove('margin-notes-open', 'margin-picking');
    }

    private on(target: EventTarget, type: string, handler: (e: never) => void, opts?: AddEventListenerOptions) {
        const h = handler as EventListener;
        target.addEventListener(type, h, opts);
        this.disposers.push(() => target.removeEventListener(type, h, opts));
    }

    private scheduleLayout() {
        if (this.ticking) return;
        this.ticking = true;
        requestAnimationFrame(() => {
            this.ticking = false;
            this.layout();
        });
    }

    // ------------------------------------------------------- picking a name

    /**
     * Hold Ctrl with the pointer over the column and the cards step aside: the
     * names underneath become things to click, each offering a picture note or
     * a written note about that name, against the sentence the name is in.
     * Works with "Names beside the text" off too — the names are drawn for as
     * long as Ctrl is down.
     */
    private initPicking() {
        const { column, contentArea, nounsLayer } = this.L;
        const sync = (ctrl: boolean) => this.setPicking(this.pointerInside && ctrl);
        this.on(column, 'mouseenter', (e: MouseEvent) => {
            this.pointerInside = true;
            sync(e.ctrlKey);
        });
        this.on(column, 'mouseleave', () => {
            this.pointerInside = false;
            sync(false);
        });
        // Ctrl pressed or released while the page did not have the keyboard
        this.on(column, 'mousemove', (e: MouseEvent) => sync(e.ctrlKey));
        this.on(document, 'keydown', (e: KeyboardEvent) => {
            if (e.key === 'Control') sync(true);
            else if (e.key === 'Escape') this.closeNameMenu();
        });
        this.on(document, 'keyup', (e: KeyboardEvent) => {
            if (e.key === 'Control') sync(false);
        });
        this.on(window, 'blur', () => sync(false));

        // Hovering a name lights the sentence a note about it would be written
        // against — rows of names share a line, so the row alone does not say.
        if (nounsLayer) {
            this.on(nounsLayer, 'mouseover', (e: MouseEvent) => {
                if (!this.picking) return;
                const name = (e.target as HTMLElement).closest('.margin-noun-name');
                this.setPickHot((name && this.nameSentence.get(name)) || null);
            });
        }

        // 'mousedown', not 'click': the click that opens the menu must not be
        // the one that closes it.
        this.on(document, 'mousedown', (e: MouseEvent) => {
            if (this.nameMenu && !this.nameMenu.el.contains(e.target as Node)) this.closeNameMenu();
        });
        this.on(contentArea, 'scroll', () => this.closeNameMenu(), { passive: true });
    }

    private setPicking(on: boolean) {
        // Not over a note being typed: hiding the editor would lose the words.
        on = !!on && !this.composer && !!this.L.nounsLayer && this.isOpen();
        if (on === this.picking) return;
        this.picking = on;
        document.body.classList.toggle('margin-picking', on);
        if (!this.nounsShown() && this.L.nounsLayer) {
            this.peek = on;
            this.L.nounsLayer.classList.toggle('hidden', !on);
            if (on) {
                this.rescanNouns();
                this.layoutNouns(this.L.column.getBoundingClientRect());
            } else {
                this.clearNouns();
            }
        }
        if (!on) this.setPickHot(null);
    }

    private setPickHot(sentenceEl: SentenceElement | null) {
        if (this.pickHot === sentenceEl) return;
        // The open menu keeps its own sentence lit until the menu closes.
        if (this.pickHot !== this.nameMenu?.sentence) this.pickHot?.classList.remove('margin-anchor');
        this.pickHot = sentenceEl;
        sentenceEl?.classList.add('margin-anchor');
    }

    /** What can be done with one picked name. */
    private openNameMenu(nameEl: HTMLElement, x: number, y: number) {
        const name = (nameEl.textContent || '').trim();
        const sentence = this.nameSentence.get(nameEl);
        if (!name || !sentence?.isConnected) return;
        this.closeNameMenu();

        const menu = document.createElement('div');
        menu.className = 'notes-context-menu margin-name-menu';
        const head = document.createElement('div');
        head.className = 'margin-name-menu-head';
        head.textContent = name;
        menu.appendChild(head);

        const entry = (label: string, paths: string, run: () => void) => {
            const btn = document.createElement('button');
            btn.className = 'context-menu-item';
            btn.type = 'button';
            const icon = document.createElement('span');
            icon.className = 'context-icon';
            icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
            btn.appendChild(icon);
            btn.append(` ${label}`);
            btn.onclick = () => {
                this.closeNameMenu();
                run();
            };
            menu.appendChild(btn);
        };
        // The picture note is written straight away; the Picture panel then
        // searches for the name and saves the image that is clicked into it.
        entry('Find a picture…', '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>', () =>
            this.deps().notes.findPictureFor(sentence, name),
        );
        entry('Write a note…', '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>', () => {
            // Ctrl may still be down; the editor must not open hidden.
            this.setPicking(false);
            if (!this.enabled) this.setEnabled(true);
            this.openComposer(sentence, y, null, `${name} — `);
        });

        document.body.appendChild(menu);
        const rect = menu.getBoundingClientRect();
        menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - rect.width - 10))}px`;
        menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - rect.height - 10))}px`;
        sentence.classList.add('margin-anchor');
        this.nameMenu = { el: menu, sentence };
    }

    private closeNameMenu() {
        const menu = this.nameMenu;
        if (!menu) return;
        this.nameMenu = null;
        // The editor, if that is what the menu opened, lights the line itself.
        if (menu.sentence !== this.pickHot && menu.sentence !== this.composer?.anchor) {
            menu.sentence.classList.remove('margin-anchor');
        }
        menu.el.remove();
    }

    // ------------------------------------------------------------- switches

    /**
     * The Reports panel changed what it wants drawn — a different report, a
     * fresh generation, or its margin switch. Either half can open or close
     * the column, so the mode is reapplied before the redraw.
     */
    reportsChanged() {
        this.applyMode();
        this.refresh();
    }

    /** Are report cards being drawn here? Owned by the Reports panel. */
    reportsShown() {
        return !!this.deps().reports?.marginOn;
    }

    /**
     * Is the column on screen at all? Either half opens it — turning on report
     * cards must not also start offering to write notes, and vice versa.
     */
    isOpen() {
        return this.enabled || this.reportsShown() || this.nounsShown();
    }

    /** Are the sentences' names being drawn here? */
    nounsShown() {
        return this.nounsOn && !!this.L.nounsLayer;
    }

    /** Is the names layer being filled right now — by the setting or by pick mode? */
    private drawingNouns() {
        return (this.nounsOn || this.peek) && !!this.L.nounsLayer;
    }

    /** Draw the names beside the text or not — Settings → "Names beside the text". */
    setNouns(on: boolean) {
        if (!this.L.nounsLayer) return;
        this.nounsOn = !!on;
        store.set(MARGIN_NOUNS_KEY, this.nounsOn ? '1' : '0');
        this.L.nounsLayer.classList.toggle('hidden', !this.nounsOn);
        if (!this.nounsOn) this.clearNouns();
        this.applyMode();
        this.refresh();
        this.deps().onChange();
    }

    /** Draw the leader arrows or not — Settings → "Arrows from margin notes". */
    setLeaders(on: boolean) {
        this.leaders = !!on;
        store.set(MARGIN_LEADERS_KEY, this.leaders ? '1' : '0');
        this.applyMode();
        this.layout();
        this.deps().onChange();
    }

    setEnabled(on: boolean) {
        this.enabled = !!on;
        store.set(MARGIN_NOTES_KEY, this.enabled ? '1' : '0');
        this.applyMode();
        if (this.enabled) this.refresh();
        else this.clearAnchorMarks();
        this.deps().onChange();
    }

    private applyMode() {
        const { column, leaderLayer, nounsLayer } = this.L;
        const open = this.isOpen();
        document.body.classList.toggle('margin-notes-open', open);
        column.classList.toggle('hidden', !open);
        leaderLayer?.classList.toggle('hidden', !open || !this.leaders);
        nounsLayer?.classList.toggle('hidden', !open || !(this.nounsShown() || this.picking));
        // The big watermark down the column's foot and a column of right-aligned
        // names are two faint greys in the same place; the small label at the
        // head still says what the column is.
        column.classList.toggle('margin-nouns-on', open && this.nounsShown());
        // The column names itself; with notes off it is holding whichever of
        // the other two opened it.
        const word = this.enabled ? 'notes' : this.reportsShown() ? 'summaries' : 'names';
        // The head label is a title (capitalised, after its icon — only its
        // text span changes); the watermark stays the lowercase word.
        column.querySelectorAll('.margin-notes-label').forEach((el) => {
            const title = word[0].toUpperCase() + word.slice(1);
            const text = el.querySelector('.margin-notes-label-text');
            if (text) text.textContent = title;
            else el.textContent = title;
        });
        column.querySelectorAll('.margin-notes-watermark').forEach((el) => {
            el.textContent = word;
        });
    }

    // ------------------------------------------------------------- the cards

    /**
     * Rebuild the column from the current chapter's notes. Called on a chapter
     * load and whenever the note collection changes, including from the
     * sidebar or another device's sync — the margin is a view, so it redraws
     * rather than tracking edits.
     */
    refresh() {
        const { column, empty } = this.L;
        this.clearAnchorMarks();
        this.cards = [];
        // Anything but the card being typed into — a sync landing mid-note
        // must not take the words out from under the cursor.
        column.querySelectorAll('.margin-note:not(.margin-compose)').forEach((el) => el.remove());
        this.clearLeaders();
        if (!this.isOpen()) {
            this.clearNouns();
            return;
        }
        // The sentences are new on a chapter load, and a note change costs
        // only the two string passes over text already in memory.
        this.rescanNouns();

        const { notes, getChapterIndex, reports } = this.deps();
        const chapter = getChapterIndex();

        const chapterNotes = this.enabled
            ? notes
                  .getNotesForChapter(chapter)
                  .slice()
                  .sort((a, b) => (a.sentenceIndex || 0) - (b.sentenceIndex || 0))
            : [];

        for (const note of chapterNotes) {
            // The note open in the editor is drawn by the editor, not twice.
            if (this.composer?.noteId === note.id) continue;
            const anchor = this.anchorFor(note.sentenceIndex);
            const el = this.buildCard(note, anchor);
            column.appendChild(el);
            this.cards.push({ el, anchor, leader: null });
        }

        // Bookmarks sit in the same column, level with their sentence, so the
        // margin shows everything marked on the page — not only what has words.
        const chapterBookmarks = this.enabled ? notes.getBookmarksForChapter(chapter) : [];
        for (const bm of chapterBookmarks) {
            const anchor = this.anchorFor(bm.sentenceIndex);
            const el = this.buildBookmarkCard(bm, anchor);
            column.appendChild(el);
            this.cards.push({ el, anchor, leader: null });
        }

        const reportItems = reports?.marginOn ? reports.marginItems(chapter) : [];
        for (const item of reportItems) {
            const anchor = this.anchorFor(item.startSentence);
            // A report item with no line on this page has nothing to sit beside
            // and nothing to say about where it belongs — left out rather than
            // stacked at the top like an orphaned note.
            if (!anchor) continue;
            const el = this.buildReportCard(item, anchor);
            column.appendChild(el);
            this.cards.push({ el, anchor, leader: null });
        }

        // The invitation to write is for an empty column of notes; with names
        // drawn in it the column is not empty.
        empty?.classList.toggle('hidden', !this.enabled || chapterNotes.length + chapterBookmarks.length > 0 || this.nounsShown());
        this.layout();
    }

    /** The first element carrying a sentence index — PDF imports repeat them. */
    private anchorFor(sentenceIndex: number | null | undefined): SentenceElement | null {
        if (!Number.isInteger(sentenceIndex)) return null;
        return this.L.contentViewer.querySelector<SentenceElement>(`[data-sentence="${CSS.escape(String(sentenceIndex))}"]`);
    }

    private buildCard(note: Note, anchor: SentenceElement | null): HTMLElement {
        const el = document.createElement('article');
        el.className = 'margin-note' + (note.minor ? ' margin-note-minor' : '');
        el.tabIndex = 0;
        el.dataset.noteId = note.id;
        const card: Card = { el, anchor, leader: null };

        // A whole sentence remembered is its own quote; once is enough.
        const quote = (note.text || '').trim() === (note.note || '').trim() ? '' : (note.text || '').trim();
        const short = quote.length > QUOTE_CHARS ? quote.slice(0, QUOTE_CHARS) + '…' : quote;

        const del = document.createElement('button');
        del.className = 'margin-note-del';
        del.type = 'button';
        del.title = 'Delete this note';
        del.setAttribute('aria-label', 'Delete this note');
        del.textContent = '×';
        del.onclick = (e) => {
            e.stopPropagation();
            this.deps().notes.removeNote(note.id);
        };

        const body = document.createElement('div');
        body.className = 'margin-note-text';
        body.textContent = note.note || '';
        body.title = 'Click to edit';
        body.addEventListener('click', (e) => {
            e.stopPropagation(); // editing, not jumping to the line
            this.editNote(note, el, anchor);
        });

        el.appendChild(del);
        el.appendChild(body);

        // A picture note's point is the picture, so the card carries it under
        // the caption. The cards are positioned from measured heights, so the
        // run is laid out again once the image has a size.
        if (note.media === 'picture' && note.image) {
            el.classList.add('margin-note-has-image');
            const img = document.createElement('img');
            img.className = 'margin-note-image';
            img.src = note.image;
            img.alt = note.note || 'Picture';
            img.loading = 'lazy';
            img.onload = () => this.layout();
            el.appendChild(img);
        }
        if (short) {
            const q = document.createElement('div');
            q.className = 'margin-note-quote';
            q.textContent = `“${short}”`;
            el.appendChild(q);
        }
        // Its colour (its own, or its category's) down the left edge.
        const color = noteColor(note, loadCategories());
        if (color) {
            el.classList.add('note-tinted');
            el.style.setProperty('--note-tag', color);
        }
        el.appendChild(this.buildReactions(note));
        if (!anchor) {
            // The note belongs to this chapter but its sentence is not in the
            // DOM (slide-show mode aside, a re-imported book can renumber).
            // Say so rather than parking it silently at the top.
            el.classList.add('orphan');
            el.title = 'The sentence this note was written against is not on this page';
        }

        // Hovering a note lights up the line it was written about, which is
        // the only way to be sure which one it means once the cards have been
        // nudged apart.
        this.wireHot(card);
        el.addEventListener('click', () => {
            if (!anchor) return;
            this.deps().reveal(anchor); // one-page PDF view: turn to its page
            anchor.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        el.addEventListener('keydown', (e) => {
            if (e.target !== el) return;
            if (e.key === 'Enter' || e.key === 'F2') {
                e.preventDefault();
                e.stopPropagation();
                this.editNote(note, el, anchor);
            }
        });

        return el;
    }

    /**
     * The card's bottom row: the reactions the note has, each a chip that
     * clicks off, and a "+" that unfolds the rest of the set. The same row
     * the Notes panel draws (ReactionRow), built by hand since the margin is
     * plain DOM. A toggle commits the record, which redraws the column, so
     * the picker folds away on its own.
     */
    private buildReactions(note: Note): HTMLElement {
        const row = document.createElement('div');
        row.className = 'note-reactions margin-note-reactions';
        row.addEventListener('click', (e) => e.stopPropagation()); // reacting, not jumping to the line
        row.appendChild(this.buildTagButton(note));
        const have = note.reactions || [];
        const rest = REACTIONS.filter((r) => !have.includes(r));
        const chip = (emoji: string, on: boolean) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = on ? 'note-reaction on' : 'note-reaction';
            b.title = on ? 'Remove this reaction' : 'Add this reaction';
            b.textContent = emoji;
            b.onclick = () => this.deps().notes.toggleNoteReaction(note.id, emoji);
            return b;
        };
        have.forEach((r) => row.appendChild(chip(r, true)));
        if (rest.length === 0) return row;
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'note-reaction-add';
        add.title = 'Add a reaction';
        add.setAttribute('aria-label', 'Add a reaction');
        add.setAttribute('aria-expanded', 'false');
        add.textContent = '+';
        add.onclick = () => {
            const open = row.classList.toggle('picking');
            add.textContent = open ? '×' : '+';
            add.title = open ? 'Close' : 'Add a reaction';
            add.setAttribute('aria-expanded', String(open));
            row.querySelectorAll('.note-reaction:not(.on)').forEach((el) => el.remove());
            if (open) rest.forEach((r) => row.appendChild(chip(r, false)));
            this.layout(); // the row grew or shrank, so the cards below shift
        };
        row.appendChild(add);
        return row;
    }

    /**
     * The note's category chip, or the "+" that files it — the Notes panel's
     * NoteTagButton, built by hand. Both open the page's one picker.
     */
    private buildTagButton(note: Note): HTMLElement {
        const categories = loadCategories();
        const cat = categoryOf(note, categories);
        const color = noteColor(note, categories);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `note-tag-btn${cat || color ? ' tagged' : ''}`;
        if (color) b.style.setProperty('--note-tag', color);
        b.title = cat ? `${cat.name} — click to change the category or colour` : 'Set a category or colour';
        b.setAttribute('aria-label', cat ? `Category: ${cat.name}` : 'Set a category or colour');
        const dot = document.createElement('span');
        dot.className = 'note-tag-dot';
        dot.setAttribute('aria-hidden', 'true');
        b.append(dot, cat ? cat.name : '+');
        b.onclick = () => openNoteTagPicker(note.id, b);
        return b;
    }

    /**
     * Rewrite a saved note where it sits: the card is swapped for the same
     * editor a new note gets, filled with the note's words.
     */
    editNote(note: Note, cardEl: HTMLElement, anchor: SentenceElement | null) {
        const rect = cardEl.getBoundingClientRect();
        this.openComposer(anchor, rect.top + 10, note);
        // Closing a previous edit redraws the column, so the card to hide may
        // no longer be the one that was clicked.
        const gone = Array.from(this.L.column.querySelectorAll<HTMLElement>('.margin-note:not(.margin-compose)')).filter(
            (el) => el.dataset.noteId === note.id,
        );
        gone.forEach((el) => el.remove());
        this.cards = this.cards.filter((c) => !gone.includes(c.el));
        this.layout();
    }

    /**
     * A bookmark, beside the sentence it marks: a label and the sentence it
     * holds. Click jumps to the line, the text writes a note about it (as the
     * gutter flag does), × removes the bookmark.
     */
    private buildBookmarkCard(bm: Bookmark, anchor: SentenceElement | null): HTMLElement {
        const el = document.createElement('article');
        el.className = 'margin-note margin-bookmark';
        el.tabIndex = 0;
        el.dataset.bookmarkId = bm.id;

        const del = document.createElement('button');
        del.className = 'margin-note-del';
        del.type = 'button';
        del.title = 'Remove this bookmark';
        del.setAttribute('aria-label', 'Remove this bookmark');
        del.textContent = '×';
        del.onclick = (e) => {
            e.stopPropagation();
            this.deps().notes.removeBookmark(bm.id);
        };

        const label = document.createElement('div');
        label.className = 'margin-bookmark-label';
        label.textContent = 'Bookmark';

        const quote = (bm.text || '').trim();
        const q = document.createElement('div');
        q.className = 'margin-note-quote';
        q.textContent = quote ? `“${quote.length > QUOTE_CHARS ? quote.slice(0, QUOTE_CHARS) + '…' : quote}”` : '';
        q.title = 'Click to write a note about this sentence';
        q.addEventListener('click', (e) => {
            if (!anchor) return;
            e.stopPropagation(); // writing, not jumping to the line
            this.openComposer(anchor, el.getBoundingClientRect().top + 10, null);
        });

        el.append(del, label);
        if (quote) el.append(q);
        if (!anchor) {
            el.classList.add('orphan');
            el.title = 'The sentence this bookmark marks is not on this page';
        }

        this.wireHot({ el, anchor, leader: null });
        el.addEventListener('click', () => {
            if (!anchor) return;
            this.deps().reveal(anchor);
            anchor.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        return el;
    }

    /**
     * One item of a chapter report, drawn beside where it starts. Read-only,
     * unlike a note: the text belongs to the report, so the card offers what a
     * reader wants from it here — the point itself, and a way back into the
     * paragraph it came from.
     */
    private buildReportCard(item: MarginReportItem, anchor: SentenceElement): HTMLElement {
        const el = document.createElement('article');
        el.className = 'margin-note margin-report';
        el.tabIndex = 0;
        if (item.level) el.classList.add(`level-${item.level}`);

        const title = document.createElement('div');
        title.className = 'margin-report-title';
        title.textContent = item.title || item.label || '—';

        const body = document.createElement('div');
        body.className = 'margin-note-text';
        body.textContent = item.summary || '';

        el.append(title);
        if (item.summary) el.append(body);

        // Same affordances as a note: hovering lights the line it describes,
        // clicking scrolls to it.
        this.wireHot({ el, anchor, leader: null });
        el.addEventListener('click', () => {
            this.deps().reveal(anchor);
            anchor.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });

        return el;
    }

    /**
     * Hovering or focusing a card lights up the line it was written about and
     * its leader arrow. The leader is looked up at event time: it is redrawn
     * on every layout, so the card record holds the current one.
     */
    private wireHot(card: Card) {
        const hot = (on: boolean) => {
            card.anchor?.classList.toggle('margin-anchor', on);
            const live = this.cards.find((c) => c.el === card.el) ?? card;
            live.leader?.classList.toggle('hot', on);
        };
        card.el.addEventListener('mouseenter', () => hot(true));
        card.el.addEventListener('mouseleave', () => hot(false));
        card.el.addEventListener('focus', () => hot(true));
        card.el.addEventListener('blur', () => hot(false));
    }

    // ------------------------------------------------------------- placement

    /**
     * Put every card level with its sentence, then push apart any that would
     * overlap. One read pass then one write pass, so a column of notes costs
     * a single layout however many of them there are.
     */
    layout() {
        if (!this.isOpen()) return;
        const box = this.L.column.getBoundingClientRect();
        // Behind the cards, and drawn even when there are no cards at all.
        this.layoutNouns(box);
        if (!this.cards.length) return;

        const placed: { card: Card; top: number; height: number; y: number }[] = [];
        for (const card of this.cards) {
            const top = this.anchorTop(card.anchor, box.top);
            if (top === null) {
                card.el.classList.add('adrift');
                continue;
            }
            card.el.classList.remove('adrift');
            placed.push({ card, top, height: card.el.offsetHeight, y: 0 });
        }

        placed.sort((a, b) => a.top - b.top);
        let floor = -Infinity;
        for (const p of placed) {
            const y = Math.max(p.top, floor);
            p.y = y;
            p.card.el.style.transform = `translateY(${Math.round(y)}px)`;
            floor = y + p.height + GAP;
        }
        this.drawLeaders(placed, box);
    }

    /** The band of the pane where text is actually visible, under the sticky bars. */
    private visibleBand() {
        const area = this.L.contentArea.getBoundingClientRect();
        let top = area.top;
        let bottom = area.bottom;
        // The sticky bands at the head and foot of the pane cover the text; a
        // leader to a line under one of them would point at the bar instead.
        const slideBar = document.getElementById('slideBar');
        if (slideBar && !slideBar.classList.contains('hidden')) {
            const r = slideBar.getBoundingClientRect();
            if (r.height) top = Math.max(top, r.bottom);
        }
        const foot = document.getElementById('readerFoot');
        if (foot) {
            const r = foot.getBoundingClientRect();
            if (r.height) bottom = Math.min(bottom, r.top);
        }
        return { top, bottom };
    }

    /**
     * One arrow per placed card, from its left edge to the column's edge,
     * level with the first line of its sentence. The cards were just moved by
     * transform, so their positions are taken from the numbers written rather
     * than read back — one more read here would force a second layout.
     */
    private drawLeaders(placed: { card: Card; y: number }[], box: DOMRect) {
        const layer = this.L.leaderLayer;
        if (!layer) return;
        this.clearLeaders();
        if (!this.leaders || !this.isOpen()) return;

        const lr = layer.getBoundingClientRect();
        const { top, bottom } = this.visibleBand();

        const frag = document.createDocumentFragment();
        for (const p of placed) {
            const line = firstLine(p.card.anchor, 'right');
            if (!line) continue;
            const cy = line.top + line.height / 2;
            if (cy < top || cy > bottom) continue;
            // Start: the card's left edge, a little below its top. End: the
            // column's own left edge (its dashed rule), level with the
            // sentence's first line. The arrow never crosses into the text —
            // it only says at what height the line is.
            const x1 = box.left + p.card.el.offsetLeft - lr.left;
            const y1 = p.y + LEAD_Y;
            const x2 = box.left + ARROW_GAP - lr.left;
            const y2 = cy - lr.top;
            // Out of the card, down (or up) the gutter, then left to the rule:
            // the last leg is horizontal so the head points at the edge.
            const xm = (x1 + x2) / 2;
            const path = document.createElementNS(SVG_NS, 'path');
            path.setAttribute('class', 'margin-leader');
            path.setAttribute('d', `M${r1(x1)} ${r1(y1)} H${r1(xm)} V${r1(y2)} H${r1(x2)}`);
            if (p.card.el.matches(':hover, :focus')) path.classList.add('hot');
            p.card.leader = path;
            frag.appendChild(path);
        }
        layer.appendChild(frag);
    }

    private clearLeaders() {
        const layer = this.L.leaderLayer;
        if (!layer) return;
        layer.querySelectorAll('.margin-leader').forEach((el) => el.remove());
        for (const c of this.cards) c.leader = null;
    }

    /** A card's ideal offset from the column's top, or null if it can't have one. */
    private anchorTop(anchor: SentenceElement | null, boxTop: number): number | null {
        if (!anchor || !anchor.isConnected) return null;
        // display:none (a section slide-show is hiding) has no box to sit beside.
        if (!anchor.getClientRects().length) return null;
        return anchor.getBoundingClientRect().top - boxTop;
    }

    private clearAnchorMarks() {
        this.L.contentViewer.querySelectorAll('.margin-anchor').forEach((el) => el.classList.remove('margin-anchor'));
    }

    // ------------------------------------------------------------- the names

    /** Read the chapter on screen. Called when its text is (re)built. */
    private rescanNouns() {
        this.nounLines = [];
        if (!this.drawingNouns()) return;
        const sentences = Array.from(this.L.contentViewer.querySelectorAll<SentenceElement>('[data-sentence]'))
            // Code is full of capitals that name nothing
            .filter((el) => !el.closest('pre, code, .bg-glyphs'));
        const names = extractNames(sentences.map((el) => el.textContent));
        sentences.forEach((el, i) => {
            if (names[i].length) this.nounLines.push({ el, names: names[i] });
        });
    }

    private clearNouns() {
        if (this.L.nounsLayer) this.L.nounsLayer.textContent = '';
        this.nounLines = [];
    }

    /**
     * Draw the names level with their sentences, from the same frame's box the
     * note cards use. Only what is in view is drawn.
     */
    private layoutNouns(box: DOMRect) {
        const layer = this.L.nounsLayer;
        if (!layer || !this.drawingNouns()) return;
        if (!this.nounLines.length) {
            layer.textContent = '';
            return;
        }
        const lines: NounLine<SentenceElement>[] = [];
        for (const line of this.nounLines) {
            if (!line.el.isConnected || !line.el.getClientRects().length) continue;
            lines.push({ top: line.el.getBoundingClientRect().top - box.top, names: line.names, ref: line.el });
        }
        const rows = rowsFor(lines, box.height);

        const frag = document.createDocumentFragment();
        for (const row of rows) {
            const el = document.createElement('div');
            el.className = 'margin-noun';
            el.style.transform = `translateY(${Math.round(row.top)}px)`;
            el.title = row.items.map((item) => item.name).join(', ');
            // One element per name, each knowing the sentence it came from, so
            // pick mode can tell which name was clicked and where it belongs.
            visibleItems(row).forEach((item, i) => {
                if (i) el.append(' · ');
                const name = document.createElement('span');
                name.className = 'margin-noun-name';
                name.textContent = item.name;
                this.nameSentence.set(name, item.ref);
                el.appendChild(name);
            });
            frag.appendChild(el);
        }
        layer.textContent = '';
        layer.appendChild(frag);
    }

    // ---------------------------------------------------------- writing one

    /**
     * Write a note against whatever is beside this point in the margin. The
     * nearest sentence wins rather than only one directly level with the
     * click, so the gap between two paragraphs is still a place you can write.
     *
     * The writing happens here, in the margin, at the height you clicked —
     * pulling a modal over the middle of the screen to type two words would
     * cover the very sentence the note is about.
     */
    addNoteAt(clientY: number) {
        const target = this.sentenceNearest(clientY);
        if (!target) return;
        this.openComposer(target, clientY);
    }

    /**
     * Write a note against a sentence chosen in the text (a click on its mark
     * bar), with the composer level with that click. With no y given, the
     * composer sits level with the sentence itself. `draft` is the selection
     * the note is about (the context menu's Add Note). False when the column
     * cannot show here (too narrow a layout) — the caller falls back.
     */
    addNoteFor(sentenceEl: SentenceElement | null, clientY?: number, draft?: ComposerDraft): boolean {
        if (!sentenceEl) return false;
        const was = this.enabled;
        if (!was) this.setEnabled(true);
        // A narrow window hides the column outright (see .margin-notes in the CSS).
        if (getComputedStyle(this.L.column).display === 'none') {
            if (!was) this.setEnabled(false);
            return false;
        }
        const y = clientY ?? sentenceEl.getBoundingClientRect().top + 10;
        this.openComposer(sentenceEl, y, null, '', draft);
        return true;
    }

    /**
     * The card you type into, parked where the click landed — blank for a new
     * note, or holding an existing note's words when `note` is being edited.
     * `seed` starts a new note off (the name picked in the column).
     */
    private openComposer(anchor: SentenceElement | null, clientY: number, note: Note | null = null, seed = '', draft?: ComposerDraft) {
        this.closeComposer();
        const { column } = this.L;

        const box = column.getBoundingClientRect();
        const card = document.createElement('div');
        card.className = 'margin-note margin-compose';

        const area = document.createElement('textarea');
        area.className = 'margin-compose-text';
        area.rows = 3;
        area.placeholder = 'Note…';
        if (note) {
            area.value = note.note || '';
            area.rows = Math.min(10, Math.max(3, area.value.split('\n').length + 1));
        } else if (seed) {
            area.value = seed;
        }

        const hint = document.createElement('div');
        hint.className = 'margin-compose-hint';
        hint.textContent = note ? 'Enter to save · Esc to cancel' : 'Enter to save · Esc to discard';

        card.appendChild(area);
        // A phrase picked out of the sentence: say which, since the anchor
        // lights the whole line.
        if (draft && draft.text !== (anchor?.textContent ?? '').trim()) {
            const q = document.createElement('div');
            q.className = 'margin-note-quote';
            q.textContent = `“${draft.text.length > QUOTE_CHARS ? draft.text.slice(0, QUOTE_CHARS) + '…' : draft.text}”`;
            card.appendChild(q);
        }
        card.appendChild(hint);
        column.appendChild(card);
        this.composer = { card, area, anchor, noteId: note?.id ?? null, seed, draft };

        // Level with the click, then nudged back inside the column if the last
        // few lines of the pane would have cut it off.
        const y = Math.min(Math.max(clientY - box.top - 10, 4), Math.max(4, box.height - card.offsetHeight - 8));
        card.style.transform = `translateY(${Math.round(y)}px)`;
        anchor?.classList.add('margin-anchor');

        area.addEventListener('keydown', (e) => {
            // Plain Enter saves — a margin note is a line or two, and reaching
            // for a Save button defeats the point. Shift+Enter still breaks.
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.commitComposer();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                this.closeComposer();
            }
            e.stopPropagation(); // not a reader shortcut while typing here
        });
        // Clicking away keeps what was typed rather than throwing it out.
        area.addEventListener('blur', () => this.commitComposer());

        area.focus();
        if (note || seed) area.setSelectionRange(area.value.length, area.value.length);
    }

    private commitComposer() {
        const c = this.composer;
        if (!c) return;
        const text = c.area.value.trim();
        this.closeComposer();
        const { notes } = this.deps();
        if (c.noteId) {
            // Emptying an existing note is not a delete — the × is for that.
            if (text) notes.updateNote(c.noteId, text);
            return;
        }
        // The seed alone is a name with nothing said about it — not a note.
        if (!text || text === (c.seed || '').trim()) return;
        // refresh() follows from the notes change (the hook watches the
        // collection), so the saved note reappears as a placed card without
        // this having to draw one.
        if (c.draft) notes.addNoteForSentence(c.anchor, text, c.draft);
        else notes.addNoteForSentence(c.anchor, text);
    }

    private closeComposer() {
        const c = this.composer;
        if (!c) return;
        this.composer = null;
        c.anchor?.classList.remove('margin-anchor');
        c.card.remove();
        // The note being edited was left out of the column while the editor
        // stood in for it; put its card back (updated or not).
        if (c.noteId) this.refresh();
    }

    private sentenceNearest(clientY: number): SentenceElement | null {
        const area = this.L.contentArea.getBoundingClientRect();
        let best: SentenceElement | null = null;
        let bestGap = Infinity;

        for (const el of this.L.contentViewer.querySelectorAll<SentenceElement>('[data-sentence]')) {
            const rects = el.getClientRects();
            if (!rects.length) continue;
            const r = el.getBoundingClientRect();
            // Only what is actually on the page — a click in the margin means
            // "here", and here is the part of the chapter you can see.
            if (r.bottom < area.top || r.top > area.bottom) continue;
            const gap = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
            if (gap < bestGap) {
                bestGap = gap;
                best = el;
            }
            if (gap === 0) break;
        }
        return best;
    }
}

/**
 * The box of a sentence's first line: topmost fragment, and on a tie the
 * rightmost (for a leader ending at the column) or leftmost (for a gutter
 * flag pointing at the text's edge). getClientRects() is not reliably in
 * visual order once the sentence holds nested inline markup, and empty
 * fragments from a collapsed child are skipped so the line ends at real text.
 */
export function firstLine(el: Element | null | undefined, tie: 'left' | 'right'): DOMRect | null {
    if (!el?.isConnected) return null;
    let best: DOMRect | null = null;
    for (const r of el.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue;
        const level = best && Math.abs(r.top - best.top) <= 1;
        const wins = !best || r.top < best.top - 1 || (level && (tie === 'right' ? r.right > best.right : r.left < best.left));
        if (wins) best = r;
    }
    return best;
}

/** Read a `bkr:setting` payload as a switch. */
export function settingOn(value: unknown): boolean {
    return value === true || value === '1' || value === 'true' || value === 1;
}

interface Args {
    reader: ReaderController;
    notes: NotesController;
    /** Chapter-report cards for the column, once the Reports panel exists. */
    reports?: MarginReports | null;
}

/**
 * The React half: owns the switches the rail button and Settings show, builds
 * the controller once the column and the chapter DOM exist, and redraws it
 * whenever the notes or the chapter change.
 */
export function useMargin({ reader, notes, reports = null }: Args) {
    const columnRef = useRef<HTMLElement>(null);
    const emptyRef = useRef<HTMLParagraphElement>(null);
    const leaderRef = useRef<SVGSVGElement>(null);
    const nounsRef = useRef<HTMLDivElement>(null);
    const ctl = useRef<MarginController | null>(null);
    const [flags, setFlags] = useState<MarginFlags>(readMarginFlags);

    // Mutable mirrors, so the controller (built once) always sees fresh values.
    const depsRef = useRef<Deps>(null as unknown as Deps);
    depsRef.current = {
        notes,
        getChapterIndex: () => reader.currentChapterIndex,
        reveal: (el) => reader.pdfView.reveal(el),
        reports,
        onChange: () => {
            const c = ctl.current;
            if (c) setFlags({ enabled: c.enabled, leaders: c.leaders, nouns: c.nounsOn });
        },
    };

    useEffect(() => {
        const column = columnRef.current;
        const contentArea = reader.contentAreaRef.current;
        const contentViewer = reader.contentViewerRef.current;
        if (!column || !contentArea || !contentViewer) return;
        const c = new MarginController(() => depsRef.current, {
            contentArea,
            contentViewer,
            column,
            empty: emptyRef.current,
            leaderLayer: leaderRef.current,
            nounsLayer: nounsRef.current,
        });
        ctl.current = c;
        c.init();
        setFlags({ enabled: c.enabled, leaders: c.leaders, nouns: c.nounsOn });
        return () => {
            c.destroy();
            if (ctl.current === c) ctl.current = null;
        };
        // The layers and the viewer are mounted once with the page.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Redraw on a chapter load (its anchors are new elements, so the column
    // has to be rebuilt, not just re-laid-out) and on any change to the notes
    // or bookmarks.
    useEffect(() => {
        if (reader.loadingChapter) return;
        ctl.current?.refresh();
    }, [notes.notes, notes.bookmarks, reader.currentChapterIndex, reader.loadingChapter]);

    useEffect(() => {
        ctl.current?.reportsChanged();
    }, [reports?.marginOn, reports?.marginItems]);

    // A category renamed or recoloured repaints every card filed under it.
    useEffect(() => {
        syncCategoriesDown(); // the margin may be the first thing on the page to need the list
        const onCategories = () => ctl.current?.refresh();
        document.addEventListener(NOTE_CATEGORIES_EVENT, onCategories);
        return () => document.removeEventListener(NOTE_CATEGORIES_EVENT, onCategories);
    }, []);

    // Settings toggled elsewhere (the Settings flyout, a settings import, the
    // Ctrl+K settings search) announce themselves on `document`.
    useEffect(() => {
        const onSetting = (e: Event) => {
            const { key, value } = (e as CustomEvent<{ key: string; value: unknown }>).detail ?? {};
            const c = ctl.current;
            if (!c) return;
            const on = settingOn(value);
            if (key === MARGIN_NOTES_KEY && on !== c.enabled) c.setEnabled(on);
            else if (key === MARGIN_LEADERS_KEY && on !== c.leaders) c.setLeaders(on);
            else if (key === MARGIN_NOUNS_KEY && on !== c.nounsOn) c.setNouns(on);
        };
        document.addEventListener('bkr:setting', onSetting);
        return () => document.removeEventListener('bkr:setting', onSetting);
    }, []);

    const setEnabled = useCallback((on: boolean) => ctl.current?.setEnabled(on), []);
    const toggle = useCallback(() => ctl.current?.setEnabled(!ctl.current.enabled), []);
    const setLeaders = useCallback((on: boolean) => ctl.current?.setLeaders(on), []);
    const setNouns = useCallback((on: boolean) => ctl.current?.setNouns(on), []);
    /** Live answer, for callers deciding where a note should be written. */
    const isEnabled = useCallback(() => !!ctl.current?.enabled, []);
    const addNoteFor = useCallback((el: SentenceElement | null, clientY?: number, draft?: ComposerDraft) => !!ctl.current?.addNoteFor(el, clientY, draft), []);
    const refresh = useCallback(() => ctl.current?.refresh(), []);
    const layout = useCallback(() => ctl.current?.layout(), []);

    return useMemo(
        () => ({
            enabled: flags.enabled,
            leaders: flags.leaders,
            nouns: flags.nouns,
            setEnabled,
            toggle,
            setLeaders,
            setNouns,
            isEnabled,
            addNoteFor,
            refresh,
            layout,
            columnRef,
            emptyRef,
            leaderRef,
            nounsRef,
        }),
        [flags, setEnabled, toggle, setLeaders, setNouns, isEnabled, addNoteFor, refresh, layout],
    );
}

export type MarginHandle = ReturnType<typeof useMargin>;
