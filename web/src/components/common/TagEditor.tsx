import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { API } from '../../lib/api';
import type { BookSummary } from '../../lib/types';
import { appToast } from '../../lib/toast';

interface Props {
    book: BookSummary;
    tags: string[];
    suggestions: string[];
    anchor: HTMLElement | null;
    onChange: (tags: string[]) => void;
    onClose: (changed: boolean) => void;
}

/**
 * Inline tag editor popover, anchored to the card's 🏷 button. Every change
 * saves immediately. Rendered in a portal because .book-card clips overflow.
 */
export default function TagEditor({ book, tags, suggestions, anchor, onChange, onClose }: Props) {
    const popRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const [value, setValue] = useState('');
    const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
    const changedRef = useRef(false);

    useLayoutEffect(() => {
        if (!anchor || !popRef.current) return;
        const r = anchor.getBoundingClientRect();
        const w = Math.min(300, window.innerWidth - 16);
        const h = popRef.current.offsetHeight;
        setPos({
            width: w,
            left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)),
            top: Math.min(r.bottom + 6, window.innerHeight - h - 8),
        });
        inputRef.current?.focus();
    }, [anchor, tags.length, suggestions.length]);

    useEffect(() => {
        // Deferred so the click that opened the editor doesn't immediately close it
        const t = setTimeout(() => document.addEventListener('mousedown', onOutside, true), 0);
        function onOutside(e: MouseEvent) {
            if (!popRef.current?.contains(e.target as Node)) onClose(changedRef.current);
        }
        return () => {
            clearTimeout(t);
            document.removeEventListener('mousedown', onOutside, true);
        };
    }, [onClose]);

    async function save(next: string[]) {
        try {
            const result = await API.setBookTags(book.id, next);
            changedRef.current = true;
            onChange(result.tags);
        } catch (err) {
            appToast('Error: ' + (err as Error).message);
        }
    }

    const mine = new Set(tags.map((t) => t.toLowerCase()));
    const sugs = suggestions.filter((t) => !mine.has(t.toLowerCase()));

    return createPortal(
        <div
            ref={popRef}
            className="tag-editor"
            style={pos ? { left: pos.left, top: pos.top, width: pos.width } : { visibility: 'hidden' }}
            onClick={(e) => e.stopPropagation()}
        >
            <div className="tag-editor-title">{book.title}</div>
            <div className="tag-editor-current">
                {tags.length ? (
                    tags.map((t) => (
                        <span key={t} className="book-tag">
                            {t}
                            <button
                                className="tag-remove"
                                title="Remove tag"
                                onClick={() => save(tags.filter((x) => x !== t))}
                            >
                                ×
                            </button>
                        </span>
                    ))
                ) : (
                    <span className="tag-editor-empty">No tags yet — type one below</span>
                )}
            </div>
            <input
                ref={inputRef}
                type="text"
                className="tag-editor-input"
                placeholder="Type a tag, press Enter…"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        const parts = value
                            .split(',')
                            .map((t) => t.trim())
                            .filter(Boolean);
                        if (!parts.length) return;
                        setValue('');
                        void save([...tags, ...parts]);
                    } else if (e.key === 'Escape') {
                        onClose(changedRef.current);
                    }
                }}
            />
            {sugs.length > 0 && (
                <div className="tag-editor-suggestions">
                    <span className="tag-editor-label">Add existing:</span>{' '}
                    {sugs.map((t) => (
                        <button key={t} className="tag-suggest" onClick={() => save([...tags, t])}>
                            {t}
                        </button>
                    ))}
                </div>
            )}
        </div>,
        document.body,
    );
}
