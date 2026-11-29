import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNoteCategories } from '../../hooks/useNoteCategories';
import {
    NOTE_COLORS,
    NOTE_TAG_PICK_EVENT,
    OPEN_NOTE_CATEGORIES_EVENT,
    categoryOf,
    noteColor,
    openNoteTagPicker,
    type NoteCategory,
    type NoteTagPickDetail,
} from '../../lib/noteCategories';
import type { Note } from '../../lib/types';

/**
 * A note's category chip, or — on a note with none — the "+" that files it.
 * Either opens the one shared picker (NoteTagPopover). The margin draws the
 * same button by hand (useMargin), with the same classes.
 */
export function NoteTagButton({ note, categories }: { note: Note; categories: NoteCategory[] }) {
    const cat = categoryOf(note, categories);
    const color = noteColor(note, categories);
    return (
        <button
            type="button"
            className={`note-tag-btn${cat || color ? ' tagged' : ''}`}
            style={color ? ({ '--note-tag': color } as React.CSSProperties) : undefined}
            title={cat ? `${cat.name} — click to change the category or colour` : 'Set a category or colour'}
            aria-label={cat ? `Category: ${cat.name}` : 'Set a category or colour'}
            onClick={(e) => {
                e.stopPropagation();
                openNoteTagPicker(note.id, e.currentTarget);
            }}
        >
            <span className="note-tag-dot" aria-hidden="true" />
            {cat ? cat.name : '+'}
        </button>
    );
}

/**
 * The category & colour picker, mounted once on the page and opened beside
 * whichever note asked (NOTE_TAG_PICK_EVENT) — from the Notes panel, the
 * margin, or the categories flyout. A category click files the note and
 * closes; a colour stays open so a few can be tried.
 */
export function NoteTagPopover({ noteById, setNoteTag }: { noteById: (id: string) => Note | null; setNoteTag: (id: string, tag: { category?: string | null; color?: string | null }) => void }) {
    const { categories } = useNoteCategories();
    const [pick, setPick] = useState<NoteTagPickDetail | null>(null);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    const ref = useRef<HTMLDivElement>(null);
    // Re-render after each change so the ticks follow the record.
    const [, setTick] = useState(0);

    useEffect(() => {
        const onPick = (e: Event) => {
            const d = (e as CustomEvent<NoteTagPickDetail>).detail;
            setPick((cur) => (cur?.noteId === d.noteId ? null : d)); // the same button again closes it
            setPos(null);
        };
        document.addEventListener(NOTE_TAG_PICK_EVENT, onPick);
        return () => document.removeEventListener(NOTE_TAG_PICK_EVENT, onPick);
    }, []);

    useEffect(() => {
        if (!pick) return;
        const onDown = (e: MouseEvent) => {
            const t = e.target as HTMLElement;
            if (ref.current?.contains(t) || t.closest('.note-tag-btn')) return;
            setPick(null);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation(); // closes the picker, not the flyout it was opened from
            setPick(null);
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey, true);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey, true);
        };
    }, [pick]);

    // Below the button, or above it when there is no room; never off screen.
    useLayoutEffect(() => {
        if (!pick || pos || !ref.current) return;
        const r = pick.anchor;
        const { width, height } = ref.current.getBoundingClientRect();
        const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
        const below = r.bottom + 4;
        const top = below + height > window.innerHeight - 8 ? Math.max(8, r.top - height - 4) : below;
        setPos({ left, top });
    }, [pick, pos]);

    const note = pick ? noteById(pick.noteId) : null;
    if (!pick || !note) return null;
    const tag = (t: { category?: string | null; color?: string | null }) => {
        setNoteTag(note.id, t);
        setTick((n) => n + 1);
    };
    const file = (category: string | null) => {
        tag({ category });
        setPick(null);
    };
    const shown = noteColor(note, categories);

    return (
        <div
            ref={ref}
            className="note-tag-popover"
            role="dialog"
            aria-label="Category and colour"
            style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}
            onClick={(e) => e.stopPropagation()}
        >
            <div className="note-tag-section">Category</div>
            <div className="note-tag-cats">
                <button type="button" className={`note-tag-cat${note.category ? '' : ' on'}`} onClick={() => file(null)}>
                    <span className="note-tag-dot none" aria-hidden="true" />
                    None
                </button>
                {categories.map((c) => (
                    <button
                        key={c.id}
                        type="button"
                        className={`note-tag-cat${note.category === c.id ? ' on' : ''}`}
                        style={{ '--note-tag': c.color } as React.CSSProperties}
                        onClick={() => file(c.id)}
                    >
                        <span className="note-tag-dot" aria-hidden="true" />
                        {c.name || 'Untitled'}
                    </button>
                ))}
            </div>
            <div className="note-tag-section">Colour {note.color ? '' : categoryOf(note, categories) ? '(from its category)' : ''}</div>
            <div className="note-tag-swatches">
                {NOTE_COLORS.map((c) => (
                    <button
                        key={c}
                        type="button"
                        className={`note-tag-swatch${shown?.toLowerCase() === c ? ' on' : ''}`}
                        style={{ background: c }}
                        title={c}
                        aria-label={`Colour ${c}`}
                        onClick={() => tag({ color: c })}
                    />
                ))}
                <label className="note-tag-swatch note-tag-custom" title="Any colour">
                    <input type="color" value={shown || '#8d8d8d'} onChange={(e) => tag({ color: e.target.value })} aria-label="Any colour" />
                </label>
            </div>
            <div className="note-tag-foot">
                {note.color && (
                    <button type="button" className="note-tag-link" onClick={() => tag({ color: null })}>
                        {categoryOf(note, categories) ? "Use the category's colour" : 'No colour'}
                    </button>
                )}
                <button
                    type="button"
                    className="note-tag-link"
                    onClick={() => {
                        setPick(null);
                        document.dispatchEvent(new CustomEvent(OPEN_NOTE_CATEGORIES_EVENT));
                    }}
                >
                    Edit categories…
                </button>
            </div>
        </div>
    );
}
