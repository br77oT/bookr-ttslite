// Note categories and colours: what kind of note this is (a question, a good
// quote, a eureka…) and the colour it wears in the Notes panel and the margin.
//
// A note stores only a category id and, optionally, a colour of its own; the
// category list itself — names, colours, order — is one list per account, so
// renaming "Question" or recolouring it changes every note filed under it at
// once, on every device. A note's own colour wins over its category's.
//
// The list lives in the account's preferences (`noteCategories`) and is
// mirrored in localStorage, the same way the notes are: local is the
// immediate write and what the first paint uses; the account copy is the
// authority once it has one; the first time it has none, this browser's list
// (if it ever saved one) is pushed up.

import { API } from './api';
import { store } from './storage';
import type { Note } from './types';

export interface NoteCategory {
    id: string;
    name: string;
    /** #rrggbb */
    color: string;
}

export const NOTE_CATEGORIES_KEY = 'note-categories';
/** Its key in the account's preferences bag (/api/me/preferences). */
export const NOTE_CATEGORIES_PREF = 'noteCategories';
/** Fired on `document` whenever the list changes, so the margin (plain DOM) and every panel redraw. */
export const NOTE_CATEGORIES_EVENT = 'bkr:note-categories';
/** Fired on `document` to open the categories flyout from wherever a note is. */
export const OPEN_NOTE_CATEGORIES_EVENT = 'bkr:open-note-categories';

/** The colours offered as swatches; any other can still be picked with the colour input. */
export const NOTE_COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#6e56cf', '#d6409f', '#8d8d8d'] as const;

export const DEFAULT_CATEGORIES: NoteCategory[] = [
    { id: 'remember', name: 'Thing to remember', color: '#0090ff' },
    { id: 'question', name: 'Question', color: '#f76b15' },
    { id: 'research', name: 'Research item', color: '#6e56cf' },
    { id: 'quote', name: 'Good quote', color: '#46a758' },
    { id: 'pivotal', name: 'Pivotal idea', color: '#e5484d' },
    { id: 'eureka', name: 'Eureka', color: '#ffc53d' },
];

const HEX = /^#[0-9a-f]{6}$/i;

/** A stored list, with anything malformed dropped; nothing stored means the defaults. */
export function normalizeCategories(raw: unknown): NoteCategory[] {
    if (!Array.isArray(raw)) return DEFAULT_CATEGORIES.map((c) => ({ ...c }));
    const seen = new Set<string>();
    const out: NoteCategory[] = [];
    for (const c of raw) {
        if (!c || typeof c.id !== 'string' || !c.id || seen.has(c.id)) continue;
        seen.add(c.id);
        out.push({ id: c.id, name: typeof c.name === 'string' ? c.name : '', color: HEX.test(c.color) ? c.color : NOTE_COLORS[NOTE_COLORS.length - 1] });
    }
    return out;
}

export function loadCategories(): NoteCategory[] {
    return normalizeCategories(store.getJSON<unknown>(NOTE_CATEGORIES_KEY, null));
}

function publish(list: NoteCategory[]) {
    store.setJSON(NOTE_CATEGORIES_KEY, list);
    document.dispatchEvent(new CustomEvent(NOTE_CATEGORIES_EVENT, { detail: list }));
}

let editedHere = false;
let upTimer: ReturnType<typeof setTimeout> | undefined;

/** Pushed after a pause: a rename is saved per keystroke. Offline fails quietly; local still has it. */
function syncUp(list: NoteCategory[]) {
    clearTimeout(upTimer);
    upTimer = setTimeout(() => void API.savePreferences({ [NOTE_CATEGORIES_PREF]: list }).catch(() => undefined), 800);
}

export function saveCategories(list: NoteCategory[]) {
    editedHere = true;
    publish(list);
    syncUp(list);
}

let pulled = false;

/**
 * Take the account's list, once per page. An edit made here before the
 * answer arrives wins (it is already on its way up); an account with no list
 * yet is given this browser's, if it has one of its own.
 */
export function syncCategoriesDown() {
    if (pulled) return;
    pulled = true;
    API.getPreferences()
        .then((prefs) => {
            if (editedHere) return;
            const server = prefs?.[NOTE_CATEGORIES_PREF];
            if (Array.isArray(server)) {
                const list = normalizeCategories(server);
                if (JSON.stringify(list) !== JSON.stringify(loadCategories())) publish(list);
            } else if (store.get(NOTE_CATEGORIES_KEY) !== null) {
                syncUp(loadCategories());
            }
        })
        .catch(() => undefined);
}

/** A fresh category, coloured with the first swatch the list is not using yet. */
export function newCategory(list: NoteCategory[], name = 'New category', now = Date.now()): NoteCategory {
    const used = new Set(list.map((c) => c.color.toLowerCase()));
    const color = NOTE_COLORS.find((c) => !used.has(c)) ?? NOTE_COLORS[0];
    return { id: 'c' + now.toString(36), name, color };
}

/**
 * The id "Remember this" files a note under: the default "Thing to remember",
 * or one renamed from it, or any category whose name says remember. Deleted,
 * it is put back — the action has to land somewhere.
 */
export function rememberCategoryId(list: NoteCategory[]): { id: string; list: NoteCategory[] } {
    const found = list.find((c) => c.id === 'remember') ?? list.find((c) => /remember/i.test(c.name));
    if (found) return { id: found.id, list };
    const def = DEFAULT_CATEGORIES.find((c) => c.id === 'remember')!;
    return { id: def.id, list: [...list, { ...def }] };
}

/** The category a note is filed under, or null — also when its category has since been deleted. */
export const categoryOf = (note: Pick<Note, 'category'>, list: NoteCategory[]) => (note.category ? list.find((c) => c.id === note.category) ?? null : null);

/** The colour a note wears: its own, else its category's, else none. */
export function noteColor(note: Pick<Note, 'category' | 'color'>, list: NoteCategory[]): string | null {
    if (note.color && HEX.test(note.color)) return note.color;
    return categoryOf(note, list)?.color ?? null;
}

/** Fired on `document` to open the category & colour picker for one note, beside the element clicked. */
export const NOTE_TAG_PICK_EVENT = 'bkr:note-tag-pick';

export interface NoteTagPickDetail {
    noteId: string;
    anchor: DOMRect;
}

export function openNoteTagPicker(noteId: string, anchorEl: Element) {
    document.dispatchEvent(new CustomEvent<NoteTagPickDetail>(NOTE_TAG_PICK_EVENT, { detail: { noteId, anchor: anchorEl.getBoundingClientRect() } }));
}
