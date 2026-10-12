// Bits the collection components share: drop-target wiring, the fixed
// pickers that hang under a pill, the auto-growing note box, small covers.

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import CoverImg from '../common/CoverImg';
import { readDropData, type DropRefs } from '../../lib/collections';

/**
 * React drag handlers for a container whose descendants matching `selector`
 * accept a drop (dock rows, the drawer panel, panel strips). The target gets
 * `drag-over` while something hovers; `onDrop` gets the target and the parsed
 * payload (book ids / file paths).
 */
export function dropTargetProps(selector: string, onDrop: (target: HTMLElement, refs: DropRefs) => void) {
    const targetOf = (e: React.DragEvent) => (e.target as HTMLElement).closest(selector) as HTMLElement | null;
    return {
        onDragOver(e: React.DragEvent) {
            const t = targetOf(e);
            if (!t) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            t.classList.add('drag-over');
        },
        onDragLeave(e: React.DragEvent) {
            const t = targetOf(e);
            if (t && !t.contains(e.relatedTarget as Node)) t.classList.remove('drag-over');
        },
        onDrop(e: React.DragEvent) {
            const t = targetOf(e);
            if (!t) return;
            e.preventDefault();
            e.stopPropagation();
            t.classList.remove('drag-over');
            document.body.classList.remove('dragging-book', 'dragging-file');
            const refs = readDropData(e.dataTransfer);
            if (refs) onDrop(t, refs);
        },
    };
}

/** Put a position:fixed list under (or, near the bottom, above) its anchor. */
export function placeUnder(anchor: HTMLElement, el: HTMLElement, defW: number, defH: number) {
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth || defW;
    const h = el.offsetHeight || defH;
    const left = Math.min(r.left, window.innerWidth - w - 8);
    let top = r.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    el.style.left = `${Math.max(8, left)}px`;
    el.style.top = `${top}px`;
}

/**
 * Keep a picker anchored to its pill while open: placed on open and after
 * every re-render of its rows, and again on resize and any scroll. Clicking
 * outside both, or Escape, closes it — unless the pill still has the focus
 * (you are typing in it).
 */
export function useAnchoredPicker(
    open: boolean,
    pillRef: RefObject<HTMLInputElement | null>,
    pickerRef: RefObject<HTMLDivElement | null>,
    close: () => void,
    size: [number, number],
) {
    useLayoutEffect(() => {
        if (!open) return;
        const place = () => {
            if (pillRef.current && pickerRef.current) placeUnder(pillRef.current, pickerRef.current, size[0], size[1]);
        };
        place();
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, { passive: true });
        document.addEventListener('scroll', place, { passive: true, capture: true });
        return () => {
            window.removeEventListener('resize', place);
            window.removeEventListener('scroll', place);
            document.removeEventListener('scroll', place, { capture: true });
        };
    });

    useEffect(() => {
        if (!open) return;
        const onClick = (e: MouseEvent) => {
            const t = e.target as Node;
            if (pickerRef.current?.contains(t) || pillRef.current?.contains(t)) return;
            if (pillRef.current && document.activeElement === pillRef.current) return;
            close();
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close();
        };
        document.addEventListener('click', onClick);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('click', onClick);
            document.removeEventListener('keydown', onKey);
        };
    }, [open, close, pickerRef, pillRef]);
}

/** Stop a click inside a card link from opening the reader (and from toggling selection). */
export const swallow = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
};

/**
 * A one-line textarea that grows with its text. Saves on blur or Enter
 * (Shift+Enter for a newline) when the text changed; `onDone` fires on every
 * blur, after any save, for an editor that should close either way.
 */
export function NoteArea({
    value,
    onSave,
    onDone,
    placeholder = 'Click to add a note…',
    autoFocus,
    bookId,
}: {
    value: string;
    onSave: (note: string) => void | Promise<void>;
    onDone?: () => void;
    placeholder?: string;
    autoFocus?: boolean;
    bookId: string;
}) {
    const [text, setText] = useState(value);
    const ref = useRef<HTMLTextAreaElement>(null);
    useEffect(() => setText(value), [value]);
    useLayoutEffect(() => {
        const ta = ref.current;
        if (!ta) return;
        ta.style.height = 'auto';
        ta.style.height = `${ta.scrollHeight}px`;
    }, [text]);
    return (
        <textarea
            ref={ref}
            className="coll-note"
            data-note={bookId}
            rows={1}
            placeholder={placeholder}
            value={text}
            autoFocus={autoFocus}
            onChange={(e) => setText(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.blur();
                }
            }}
            onBlur={async () => {
                if (text !== value) await onSave(text);
                onDone?.();
            }}
        />
    );
}

/** A cover drawn `px` wide, with the thumb-size rule from covers.ts; nothing without a cover. */
export function Thumb({ url, px, title, className }: { url?: string | null; px: number; title?: string; className?: string }) {
    if (!url) return null;
    return <CoverImg url={url} px={px} title={title} className={className} />;
}

export const readerHref = (b: { id: string; slug?: string }) => `/reader/${b.slug || encodeURIComponent(b.id)}`;
