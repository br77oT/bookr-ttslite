// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarginController, firstLine, settingOn } from './useMargin';
import { BookmarkGutterController } from './useBookmarkGutter';
import type { NotesController } from './useNotes';
import type { Bookmark, Note } from '../lib/types';

// jsdom has no layout: every box is 0×0 at (0,0). The controllers are
// exercised for what they build and wire, not where they put it.

const BM: Bookmark = { id: 'b1', chapterIndex: 0, sentenceIndex: 2, text: 'Second line', createdAt: '' };

function fakeNotes(notes: Note[] = [], bookmarks: Bookmark[] = []) {
    return {
        getNotesForChapter: vi.fn(() => notes),
        getBookmarksForChapter: vi.fn(() => bookmarks),
        addNoteForSentence: vi.fn(),
        updateNote: vi.fn(),
        toggleNoteReaction: vi.fn(),
        removeNote: vi.fn(),
        removeBookmark: vi.fn(),
        findPictureFor: vi.fn(),
    } as unknown as NotesController;
}

function dom() {
    document.body.innerHTML = `
      <div class="content-wrap">
        <main class="content-area"><div class="content-viewer">
          <p><span data-sentence="1">Kovacs looked up.</span> <span data-sentence="2">Then Mara saw Kovacs.</span></p>
        </div></main>
        <div id="bookmarkGutter" class="bookmark-gutter hidden"></div>
        <aside id="marginNotes" class="margin-notes hidden">
          <div id="marginNouns" class="margin-nouns hidden"></div>
          <span class="margin-notes-label">notes</span><span class="margin-notes-watermark">notes</span>
          <p id="marginNotesEmpty" class="margin-notes-empty">Click…</p>
        </aside>
        <svg id="marginLeaders" class="margin-leaders hidden"></svg>
      </div>`;
    // Give the sentences a box: the layout passes skip anything with no
    // client rects, which is how a display:none sentence is told apart.
    document.querySelectorAll<HTMLElement>('[data-sentence]').forEach((el, i) => {
        const r = { top: i * 20, left: 40, right: 240, bottom: i * 20 + 16, width: 200, height: 16, x: 40, y: i * 20, toJSON: () => ({}) } as DOMRect;
        el.getClientRects = () => [r] as unknown as DOMRectList;
        el.getBoundingClientRect = () => r;
    });
    const column = document.getElementById('marginNotes')!;
    column.getBoundingClientRect = () => ({ top: 0, left: 300, right: 550, bottom: 600, width: 250, height: 600, x: 300, y: 0, toJSON: () => ({}) }) as DOMRect;
    return {
        contentArea: document.querySelector<HTMLElement>('.content-area')!,
        contentViewer: document.querySelector<HTMLElement>('.content-viewer')!,
        column: document.getElementById('marginNotes')!,
        empty: document.getElementById('marginNotesEmpty'),
        leaderLayer: document.getElementById('marginLeaders') as unknown as SVGSVGElement,
        nounsLayer: document.getElementById('marginNouns'),
        gutter: document.getElementById('bookmarkGutter')!,
    };
}

const note = (id: string, sentenceIndex: number | null, text = 'A note'): Note => ({
    id,
    chapterIndex: 0,
    sentenceIndex,
    sentenceEndIndex: sentenceIndex,
    text: 'x'.repeat(100),
    note: text,
    createdAt: '',
});

beforeEach(() => {
    localStorage.clear();
    // jsdom has no CSS.escape
    (globalThis as { CSS?: unknown }).CSS = { escape: (s: string) => s };
});
afterEach(() => {
    document.body.className = '';
});

describe('MarginController', () => {
    function make(notes = fakeNotes()) {
        const L = dom();
        const onChange = vi.fn();
        const reveal = vi.fn();
        const c = new MarginController(() => ({ notes, getChapterIndex: () => 0, reveal, reports: null, onChange }), L);
        c.init();
        return { c, L, notes, onChange, reveal };
    }

    it('starts closed and opens on setEnabled, with the body class and LS key', () => {
        const { c, L, onChange } = make();
        expect(L.column.classList.contains('hidden')).toBe(true);
        c.setEnabled(true);
        expect(L.column.classList.contains('hidden')).toBe(false);
        expect(document.body.classList.contains('margin-notes-open')).toBe(true);
        expect(localStorage.getItem('margin-notes')).toBe('1');
        expect(onChange).toHaveBeenCalled();
        // The leaders layer follows the column (default on)
        expect(L.leaderLayer.classList.contains('hidden')).toBe(false);
        c.setLeaders(false);
        expect(L.leaderLayer.classList.contains('hidden')).toBe(true);
        expect(localStorage.getItem('margin-leaders')).toBe('0');
    });

    it('draws a card per note with a 70-char quote, × delete, and orphan marking', () => {
        const notes = fakeNotes([note('n1', 1, 'first'), note('n2', 99, 'lost')]);
        const { c, L } = make(notes);
        c.setEnabled(true);
        const cards = L.column.querySelectorAll('.margin-note');
        expect(cards.length).toBe(2);
        const quote = cards[0].querySelector('.margin-note-quote')!.textContent!;
        expect(quote.length).toBe(70 + 3); // “ + 70 chars + … + ”
        expect(cards[1].classList.contains('orphan')).toBe(true);
        expect(L.empty!.classList.contains('hidden')).toBe(true);

        (cards[0].querySelector('.margin-note-del') as HTMLButtonElement).click();
        expect(notes.removeNote).toHaveBeenCalledWith('n1');
    });

    it('lights the sentence on hover and reveals + scrolls on click', () => {
        const { c, L, reveal } = make(fakeNotes([note('n1', 1)]));
        c.setEnabled(true);
        const card = L.column.querySelector<HTMLElement>('.margin-note')!;
        const anchor = L.contentViewer.querySelector('[data-sentence="1"]')!;
        (anchor as HTMLElement).scrollIntoView = vi.fn();
        card.dispatchEvent(new Event('mouseenter'));
        expect(anchor.classList.contains('margin-anchor')).toBe(true);
        card.dispatchEvent(new Event('mouseleave'));
        expect(anchor.classList.contains('margin-anchor')).toBe(false);
        card.click();
        expect(reveal).toHaveBeenCalledWith(anchor);
        expect((anchor as HTMLElement).scrollIntoView).toHaveBeenCalled();
    });

    it('draws a bookmark card beside its sentence: × removes it, its quote opens the composer', () => {
        const notes = fakeNotes([], [BM]);
        const { c, L } = make(notes);
        c.setEnabled(true);
        const card = L.column.querySelector<HTMLElement>('.margin-bookmark')!;
        expect(card.querySelector('.margin-bookmark-label')!.textContent).toBe('Bookmark');
        expect(card.querySelector('.margin-note-quote')!.textContent).toBe('“Second line”');
        expect(L.empty!.classList.contains('hidden')).toBe(true);
        card.querySelector<HTMLElement>('.margin-note-quote')!.click();
        expect(L.column.querySelector('.margin-compose')).not.toBeNull();
        card.querySelector<HTMLButtonElement>('.margin-note-del')!.click();
        expect(notes.removeBookmark).toHaveBeenCalledWith('b1');
    });

    it('shows the empty hint only with notes on and none written', () => {
        const { c, L } = make();
        c.setEnabled(true);
        expect(L.empty!.classList.contains('hidden')).toBe(false);
        c.setNouns(true);
        expect(L.empty!.classList.contains('hidden')).toBe(true);
    });

    it('writes a new note from the composer: Enter saves, Esc discards, keys do not bubble', () => {
        const notes = fakeNotes();
        const { c, L } = make(notes);
        c.setEnabled(true);
        const anchor = L.contentViewer.querySelector('[data-sentence="2"]')!;
        c.addNoteFor(anchor as never, 10);
        const area = L.column.querySelector<HTMLTextAreaElement>('.margin-compose-text')!;
        expect(area).toBeTruthy();
        expect(anchor.classList.contains('margin-anchor')).toBe(true);

        const seen = vi.fn();
        document.addEventListener('keydown', seen);
        area.value = 'hello';
        area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(seen).not.toHaveBeenCalled();
        document.removeEventListener('keydown', seen);
        expect(notes.addNoteForSentence).toHaveBeenCalledWith(anchor, 'hello');
        expect(L.column.querySelector('.margin-compose')).toBeNull();

        c.addNoteFor(anchor as never, 10);
        const area2 = L.column.querySelector<HTMLTextAreaElement>('.margin-compose-text')!;
        area2.value = 'thrown away';
        area2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(notes.addNoteForSentence).toHaveBeenCalledTimes(1);
        expect(L.column.querySelector('.margin-compose')).toBeNull();
    });

    it("a note about a selection (the context menu's Add Note) keeps the phrase and the run of sentences", () => {
        const notes = fakeNotes();
        const { c, L } = make(notes);
        const anchor = L.contentViewer.querySelector('[data-sentence="1"]')!;
        const draft = { text: 'Mara', context: 'whole sentence', sentenceEndIndex: 2 };
        expect(c.addNoteFor(anchor as never, 10, draft)).toBe(true);
        expect(c.enabled).toBe(true); // the margin opens for it
        expect(L.column.querySelector('.margin-compose .margin-note-quote')!.textContent).toBe('“Mara”');
        const area = L.column.querySelector<HTMLTextAreaElement>('.margin-compose-text')!;
        area.value = 'who is she';
        area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(notes.addNoteForSentence).toHaveBeenCalledWith(anchor, 'who is she', draft);
    });

    it('does not save a blank note, and blur saves what was typed', () => {
        const notes = fakeNotes();
        const { c, L } = make(notes);
        c.setEnabled(true);
        const anchor = L.contentViewer.querySelector('[data-sentence="1"]')!;
        c.addNoteFor(anchor as never);
        const area = L.column.querySelector<HTMLTextAreaElement>('.margin-compose-text')!;
        area.value = '   ';
        area.dispatchEvent(new Event('blur'));
        expect(notes.addNoteForSentence).not.toHaveBeenCalled();

        c.addNoteFor(anchor as never);
        const area2 = L.column.querySelector<HTMLTextAreaElement>('.margin-compose-text')!;
        area2.value = 'kept';
        area2.dispatchEvent(new Event('blur'));
        expect(notes.addNoteForSentence).toHaveBeenCalledWith(anchor, 'kept');
    });

    it('edits in place from a click on the text or Enter / F2 on the card; emptying is not a delete', () => {
        const notes = fakeNotes([note('n1', 1, 'old words')]);
        const { c, L } = make(notes);
        c.setEnabled(true);
        const card = L.column.querySelector<HTMLElement>('.margin-note')!;
        card.querySelector<HTMLElement>('.margin-note-text')!.click();
        let area = L.column.querySelector<HTMLTextAreaElement>('.margin-compose-text')!;
        expect(area.value).toBe('old words');
        // The card stands aside while the editor stands in for it
        expect(L.column.querySelectorAll('.margin-note:not(.margin-compose)').length).toBe(0);
        area.value = 'new words';
        area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(notes.updateNote).toHaveBeenCalledWith('n1', 'new words');
        expect(notes.addNoteForSentence).not.toHaveBeenCalled();
        // The card is back
        expect(L.column.querySelectorAll('.margin-note:not(.margin-compose)').length).toBe(1);

        const card2 = L.column.querySelector<HTMLElement>('.margin-note')!;
        card2.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
        area = L.column.querySelector<HTMLTextAreaElement>('.margin-compose-text')!;
        area.value = '';
        area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(notes.updateNote).toHaveBeenCalledTimes(1);
        expect(notes.removeNote).not.toHaveBeenCalled();
    });

    it('draws names when the setting is on and labels the column "names"', () => {
        const { c, L } = make();
        c.setNouns(true);
        expect(localStorage.getItem('margin-nouns')).toBe('1');
        expect(L.column.classList.contains('hidden')).toBe(false);
        expect(L.column.classList.contains('margin-nouns-on')).toBe(true);
        expect(L.column.querySelector('.margin-notes-label')!.textContent).toBe('Names');
        const names = Array.from(L.nounsLayer!.querySelectorAll('.margin-noun-name'), (n) => n.textContent);
        // Sentence 1 at 0px, sentence 2 at 20px: two rows, with Kovacs on both
        expect(names).toEqual(['Kovacs', 'Mara', 'Kovacs']);
        expect(L.nounsLayer!.querySelectorAll('.margin-noun').length).toBe(2);
        c.setEnabled(true);
        expect(L.column.querySelector('.margin-notes-label')!.textContent).toBe('Notes');
    });

    it('draws report cards with level classes, sharing the column', () => {
        const L = dom();
        const reports = { marginOn: true, marginItems: () => [{ startSentence: 1, title: 'Point', summary: 'Sum', level: 2 }, { startSentence: 50, title: 'Gone' }] };
        const c = new MarginController(() => ({ notes: fakeNotes(), getChapterIndex: () => 0, reveal: vi.fn(), reports, onChange: vi.fn() }), L);
        c.init();
        c.reportsChanged();
        const cards = L.column.querySelectorAll('.margin-note.margin-report');
        expect(cards.length).toBe(1); // the one with no line on this page is left out
        expect(cards[0].classList.contains('level-2')).toBe(true);
        expect(cards[0].querySelector('.margin-report-title')!.textContent).toBe('Point');
        expect(L.column.querySelector('.margin-notes-label')!.textContent).toBe('Summaries');
        expect(document.body.classList.contains('margin-notes-open')).toBe(true);
    });

    it('name picking: Ctrl over the column shows names, click opens the menu, Esc closes it', () => {
        const notes = fakeNotes();
        const { c, L } = make(notes);
        c.setEnabled(true);
        L.column.dispatchEvent(new MouseEvent('mouseenter', { ctrlKey: true }));
        expect(document.body.classList.contains('margin-picking')).toBe(true);
        expect(L.nounsLayer!.classList.contains('hidden')).toBe(false);
        const name = L.nounsLayer!.querySelector<HTMLElement>('.margin-noun-name')!;
        expect(name.textContent).toBe('Kovacs');
        name.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));
        const menu = document.querySelector('.margin-name-menu')!;
        expect(menu).toBeTruthy();
        expect(menu.querySelector('.margin-name-menu-head')!.textContent).toBe('Kovacs');
        const items = menu.querySelectorAll<HTMLButtonElement>('.context-menu-item');
        expect(items.length).toBe(2);
        items[0].click();
        expect(notes.findPictureFor).toHaveBeenCalledWith(L.contentViewer.querySelector('[data-sentence="1"]'), 'Kovacs');
        expect(document.querySelector('.margin-name-menu')).toBeNull();

        name.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.querySelectorAll<HTMLButtonElement>('.margin-name-menu .context-menu-item')[1].click();
        const area = L.column.querySelector<HTMLTextAreaElement>('.margin-compose-text')!;
        expect(area.value).toBe('Kovacs — ');
        // The seed alone is not a note
        area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(notes.addNoteForSentence).not.toHaveBeenCalled();

        document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' }));
        expect(document.body.classList.contains('margin-picking')).toBe(false);
    });

    it('destroy removes everything it added', () => {
        const { c, L } = make(fakeNotes([note('n1', 1)]));
        c.setEnabled(true);
        c.destroy();
        expect(L.column.querySelector('.margin-note')).toBeNull();
        expect(document.body.classList.contains('margin-notes-open')).toBe(false);
    });
});

describe('BookmarkGutterController', () => {
    it('draws a flag per bookmark with a line and the title, toggling the body class', () => {
        const L = dom();
        const notes = fakeNotes([], [BM]);
        const toast = vi.fn();
        const onAnnotate = vi.fn();
        const c = new BookmarkGutterController(() => ({ notes, getChapterIndex: () => 0, onAnnotate, toast, onChange: vi.fn() }), {
            contentArea: L.contentArea,
            contentViewer: L.contentViewer,
            layer: L.gutter,
        });
        c.init();
        expect(L.gutter.classList.contains('hidden')).toBe(true);
        c.setEnabled(true);
        expect(document.body.classList.contains('bookmarks-in-margin')).toBe(true);
        expect(localStorage.getItem('bookmark-gutter')).toBe('1');
        const flag = L.gutter.querySelector<HTMLButtonElement>('.bm-marker')!;
        expect(flag).toBeTruthy();
        expect(flag.querySelector('.bm-marker-line')).toBeTruthy();
        expect(flag.querySelector('.bm-marker-flag')).toBeTruthy();
        expect(flag.title).toContain('Second line');

        const anchor = L.contentViewer.querySelector('[data-sentence="2"]')!;
        flag.dispatchEvent(new Event('mouseenter'));
        expect(anchor.classList.contains('margin-anchor')).toBe(true);

        flag.click();
        expect(onAnnotate).toHaveBeenCalledWith(anchor, expect.any(MouseEvent));
        flag.dispatchEvent(new MouseEvent('click', { ctrlKey: true }));
        expect(notes.removeBookmark).toHaveBeenCalledWith('b1');
        expect(toast).toHaveBeenCalledWith('Bookmark removed');

        c.setEnabled(false);
        expect(document.body.classList.contains('bookmarks-in-margin')).toBe(false);
        expect(L.gutter.querySelector('.bm-marker')).toBeNull();
    });
});

describe('helpers', () => {
    it('settingOn reads the shapes bkr:setting carries', () => {
        expect(settingOn(true)).toBe(true);
        expect(settingOn('1')).toBe(true);
        expect(settingOn('true')).toBe(true);
        expect(settingOn(false)).toBe(false);
        expect(settingOn('0')).toBe(false);
        expect(settingOn(undefined)).toBe(false);
    });

    it('firstLine picks the topmost fragment and breaks ties by side', () => {
        const el = document.createElement('span');
        document.body.appendChild(el);
        const rect = (top: number, left: number, w = 10) => ({ top, left, right: left + w, bottom: top + 10, width: w, height: 10 }) as DOMRect;
        el.getClientRects = () => [rect(20, 0), rect(10, 50), rect(10, 5), rect(10, 0, 0)] as unknown as DOMRectList;
        expect(firstLine(el, 'left')!.left).toBe(5);
        expect(firstLine(el, 'right')!.left).toBe(50);
        expect(firstLine(null, 'left')).toBeNull();
    });
});
