import { useMemo, useState } from 'react';
import { useNoteCategories } from '../../../hooks/useNoteCategories';
import { DEFAULT_CATEGORIES, NOTE_COLORS, newCategory, noteColor, type NoteCategory } from '../../../lib/noteCategories';
import type { Note } from '../../../lib/types';
import { NoteTagButton } from '../NoteTagPicker';

/**
 * Note categories: the list on the left — rename, recolour, add, delete — and
 * this book's notes on the right, sorted into those categories, so a change
 * on one side shows on the other at once. The list is kept in this browser;
 * which category a note is in travels with the note.
 */
export default function NoteCategoriesFlyout({
    style,
    notes,
    onNavigate,
}: {
    style: React.CSSProperties;
    notes: Note[];
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
}) {
    const { categories, save } = useNoteCategories();
    // '' every note, '-' those with no category, else one category's id.
    const [filter, setFilter] = useState('');
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

    const own = useMemo(() => notes.filter((n) => n.source !== 'ai'), [notes]);
    const known = useMemo(() => new Set(categories.map((c) => c.id)), [categories]);
    const filedUnder = (n: Note) => (n.category && known.has(n.category) ? n.category : '-');
    const counts = useMemo(() => {
        const m = new Map<string, number>();
        for (const n of own) {
            const k = n.category && known.has(n.category) ? n.category : '-';
            m.set(k, (m.get(k) ?? 0) + 1);
        }
        return m;
    }, [own, known]);

    const edit = (id: string, patch: Partial<NoteCategory>) => save(categories.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    const move = (i: number, by: number) => {
        const j = i + by;
        if (j < 0 || j >= categories.length) return;
        const next = categories.slice();
        [next[i], next[j]] = [next[j], next[i]];
        save(next);
    };
    const remove = (id: string) => {
        save(categories.filter((c) => c.id !== id));
        setConfirmDelete(null);
        if (filter === id) setFilter('');
    };
    const missingDefaults = DEFAULT_CATEGORIES.filter((d) => !known.has(d.id));

    const shown = own
        .filter((n) => !filter || filedUnder(n) === filter)
        .sort((a, b) => a.chapterIndex - b.chapterIndex || (a.sentenceIndex ?? -1) - (b.sentenceIndex ?? -1));

    return (
        <div id="noteCategoriesFlyout" className="library-flyout note-cats-flyout" aria-label="Note categories" style={style}>
            <div className="library-flyout-head board-flyout-head">
                <span className="board-flyout-title">Note categories</span>
                <span className="browse-flyout-hint">File a note with the button at its foot. Renaming or recolouring a category changes every note in it.</span>
            </div>
            <div className="note-cats-body">
                <section className="note-cats-list" aria-label="Categories">
                    <ol>
                        {categories.map((c, i) => (
                            <li key={c.id} className="note-cats-row" style={{ '--note-tag': c.color } as React.CSSProperties}>
                                <label className="note-cats-color" title="Colour">
                                    <input type="color" value={c.color} onChange={(e) => edit(c.id, { color: e.target.value })} aria-label={`Colour of ${c.name}`} />
                                </label>
                                <input className="note-cats-name" value={c.name} placeholder="Untitled" onChange={(e) => edit(c.id, { name: e.target.value })} aria-label="Name" />
                                <span className="note-cats-count" title="Notes in this book">
                                    {counts.get(c.id) ?? 0}
                                </span>
                                <span className="note-cats-moves">
                                    <button type="button" title="Move up" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                                        ↑
                                    </button>
                                    <button type="button" title="Move down" aria-label="Move down" disabled={i === categories.length - 1} onClick={() => move(i, 1)}>
                                        ↓
                                    </button>
                                </span>
                                {confirmDelete === c.id ? (
                                    <span className="note-cats-confirm">
                                        <button type="button" className="danger" onClick={() => remove(c.id)}>
                                            Delete
                                        </button>
                                        <button type="button" onClick={() => setConfirmDelete(null)}>
                                            Keep
                                        </button>
                                    </span>
                                ) : (
                                    <button
                                        type="button"
                                        className="note-cats-del"
                                        title={counts.get(c.id) ? 'Delete — its notes keep their words and lose only the category' : 'Delete'}
                                        aria-label={`Delete ${c.name}`}
                                        onClick={() => (counts.get(c.id) ? setConfirmDelete(c.id) : remove(c.id))}
                                    >
                                        ×
                                    </button>
                                )}
                                <div className="note-cats-swatches">
                                    {NOTE_COLORS.map((col) => (
                                        <button
                                            key={col}
                                            type="button"
                                            className={`note-tag-swatch${c.color.toLowerCase() === col ? ' on' : ''}`}
                                            style={{ background: col }}
                                            aria-label={`Colour ${col}`}
                                            onClick={() => edit(c.id, { color: col })}
                                        />
                                    ))}
                                </div>
                            </li>
                        ))}
                    </ol>
                    {categories.length === 0 && <div className="library-flyout-empty">No categories</div>}
                    <div className="note-cats-actions">
                        <button type="button" onClick={() => save([...categories, newCategory(categories)])}>
                            + Add a category
                        </button>
                        {missingDefaults.length > 0 && (
                            <button type="button" title={missingDefaults.map((d) => d.name).join(', ')} onClick={() => save([...categories, ...missingDefaults.map((d) => ({ ...d }))])}>
                                Bring back the defaults
                            </button>
                        )}
                    </div>
                </section>

                <section className="note-cats-notes" aria-label="Notes in this book">
                    <div className="note-cats-filters" role="tablist">
                        <button type="button" className={filter === '' ? 'on' : ''} onClick={() => setFilter('')}>
                            All <span>{own.length}</span>
                        </button>
                        {categories.map((c) => (
                            <button key={c.id} type="button" className={filter === c.id ? 'on' : ''} style={{ '--note-tag': c.color } as React.CSSProperties} onClick={() => setFilter(c.id)}>
                                <span className="note-tag-dot" aria-hidden="true" />
                                {c.name || 'Untitled'} <span>{counts.get(c.id) ?? 0}</span>
                            </button>
                        ))}
                        <button type="button" className={filter === '-' ? 'on' : ''} onClick={() => setFilter('-')}>
                            No category <span>{counts.get('-') ?? 0}</span>
                        </button>
                    </div>
                    <ol className="note-cats-notelist">
                        {shown.map((n) => {
                            const color = noteColor(n, categories);
                            return (
                                <li
                                    key={n.id}
                                    className={`note-cats-note${color ? ' note-tinted' : ''}`}
                                    style={color ? ({ '--note-tag': color } as React.CSSProperties) : undefined}
                                    onClick={() => onNavigate(n.chapterIndex, n.sentenceIndex ?? 0)}
                                    title="Go to the line"
                                >
                                    <div className="note-cats-note-head">
                                        <NoteTagButton note={n} categories={categories} />
                                        <span className="note-chapter">{n.chapterTitle || ''}</span>
                                    </div>
                                    <div className="note-content">{n.note}</div>
                                    {n.text && (
                                        <div className="note-quote">
                                            &ldquo;{n.text.substring(0, 100)}
                                            {n.text.length > 100 ? '…' : ''}&rdquo;
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ol>
                    {shown.length === 0 && <div className="library-flyout-empty">{own.length ? 'No notes in this category' : 'No notes in this book yet'}</div>}
                </section>
            </div>
        </div>
    );
}
