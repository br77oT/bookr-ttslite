import { useMemo, useState } from 'react';
import { store } from '../../lib/storage';
import { Icon } from '../../lib/icons';
import type { ProperNoun, ProperNounsPayload } from '../../lib/types';
import PanelClose from './PanelClose';
import { PANEL_ICON } from './panelIcons';

const CATEGORY_COLORS: Record<string, string> = {
    person: '#3b82f6',
    place: '#10b981',
    organization: '#f59e0b',
    other: '#6b7280',
};

interface NounDetails {
    imageUrl?: string;
    description?: string;
    link?: string;
}

/**
 * People & places extracted for the book, filtered to the current chapter.
 * Per-noun notes (image, description, link) are this browser's only — the
 * backend stores the extraction, not the annotations.
 */
export default function NounsSidebar({
    open,
    bookId,
    nouns,
    chapterIndex,
    onNavigate,
    onFindInChapter,
}: {
    open: boolean;
    bookId: string;
    nouns: ProperNounsPayload | null;
    chapterIndex: number;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
    onFindInChapter: (noun: ProperNoun) => void;
}) {
    const storageKey = `reader-noun-details-${bookId}`;
    const [details, setDetails] = useState<Record<string, NounDetails>>(() => store.getJSON(storageKey, {}));
    const [editing, setEditing] = useState<ProperNoun | null>(null);

    const chapterNouns = useMemo(() => {
        const list = nouns?.chapterNouns?.[chapterIndex]?.nouns ?? [];
        return [...list].sort((a, b) => b.count - a.count);
    }, [nouns, chapterIndex]);

    function saveDetails(name: string, d: NounDetails) {
        const filtered: NounDetails = {};
        if (d.imageUrl) filtered.imageUrl = d.imageUrl;
        if (d.description) filtered.description = d.description;
        if (d.link) filtered.link = d.link;
        const next = { ...details };
        if (Object.keys(filtered).length) next[name] = filtered;
        else delete next[name];
        setDetails(next);
        store.setJSON(storageKey, next);
    }

    return (
        <>
            <aside className={`nouns-sidebar${open ? '' : ' hidden'}`}>
                <div className="sidebar-header">
                    <PanelClose />
                    <span>{PANEL_ICON.people} People &amp; Places</span>
                    <span className="sidebar-count">({chapterNouns.length})</span>
                </div>
                <div className="nouns-list">
                    {chapterNouns.map((noun) => {
                        const d = details[noun.name] || {};
                        return (
                            <div
                                key={noun.name}
                                className="noun-item"
                                data-noun={noun.name}
                                onClick={() => noun.sentences?.length && onNavigate(chapterIndex, noun.sentences[0])}
                            >
                                <div className="noun-header">
                                    <span className="noun-name">{noun.displayName || noun.name}</span>
                                    <span className="noun-count">{noun.count}x</span>
                                </div>
                                <div className="noun-category" style={{ color: CATEGORY_COLORS[noun.category] || CATEGORY_COLORS.other }}>
                                    {noun.category}
                                </div>
                                {d.imageUrl && <img className="noun-image" src={d.imageUrl} alt={noun.name} />}
                                {d.description && <div className="noun-description">{d.description}</div>}
                                {d.link && (
                                    <a className="noun-link" href={d.link} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                                        Learn more
                                    </a>
                                )}
                                <div className="noun-actions">
                                    <button
                                        className="noun-action-btn"
                                        title="Add/edit details"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setEditing(noun);
                                        }}
                                    >
                                        <Icon name="pencil" size={14} />
                                    </button>
                                    <button
                                        className="noun-action-btn"
                                        title="Find in chapter"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onFindInChapter(noun);
                                        }}
                                    >
                                        <Icon name="search" size={14} />
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
                {chapterNouns.length === 0 && (
                    <p className="toc-empty">No proper nouns extracted for this section.</p>
                )}
            </aside>

            {editing && (
                <NounEditModal
                    noun={editing}
                    details={details[editing.name] || {}}
                    onCancel={() => setEditing(null)}
                    onSave={(d) => {
                        saveDetails(editing.name, d);
                        setEditing(null);
                    }}
                />
            )}
        </>
    );
}

function NounEditModal({
    noun,
    details,
    onSave,
    onCancel,
}: {
    noun: ProperNoun;
    details: NounDetails;
    onSave: (d: NounDetails) => void;
    onCancel: () => void;
}) {
    const [imageUrl, setImageUrl] = useState(details.imageUrl || '');
    const [description, setDescription] = useState(details.description || '');
    const [link, setLink] = useState(details.link || '');

    return (
        <div className="noun-edit-modal" onClick={(e) => e.target === e.currentTarget && onCancel()}>
            <div className="noun-edit-content">
                <div className="noun-edit-header">
                    <h3>
                        Edit Details: <span className="noun-edit-name">{noun.displayName || noun.name}</span>
                    </h3>
                    <button className="noun-edit-close" onClick={onCancel}>
                        ×
                    </button>
                </div>
                <div className="noun-edit-body">
                    <label>
                        Image URL:
                        <input type="url" className="noun-edit-image" placeholder="https://..." value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} autoFocus />
                    </label>
                    <label>
                        Description:
                        <textarea className="noun-edit-description" placeholder="Brief description..." value={description} onChange={(e) => setDescription(e.target.value)} />
                    </label>
                    <label>
                        Link (Wikipedia, etc.):
                        <input type="url" className="noun-edit-link" placeholder="https://..." value={link} onChange={(e) => setLink(e.target.value)} />
                    </label>
                </div>
                <div className="noun-edit-footer">
                    <button className="noun-btn noun-btn-cancel" onClick={onCancel}>
                        Cancel
                    </button>
                    <button
                        className="noun-btn noun-btn-save"
                        onClick={() => onSave({ imageUrl: imageUrl.trim(), description: description.trim(), link: link.trim() })}
                    >
                        Save
                    </button>
                </div>
            </div>
        </div>
    );
}
