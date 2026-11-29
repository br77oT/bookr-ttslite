import type { Note, RememberItem, TrashItem } from '../../lib/types';
import { formatStamp } from './NotesSidebars';
import { confirmDialog } from '../../lib/dialog';
import PanelClose from './PanelClose';

const KIND_LABEL: Record<TrashItem['kind'], string> = { note: 'Note', bookmark: 'Bookmark', remember: 'Remember' };

/**
 * Deleted: bookmarks, notes and things to remember you have removed, kept
 * until you say otherwise. A picture note's image waits in its own trash on
 * the server and follows the row when it is restored or purged.
 */
export default function TrashSidebar({
    open,
    trash,
    onRestore,
    onPurge,
    onEmpty,
}: {
    open: boolean;
    trash: TrashItem[];
    onRestore: (id: string) => void;
    onPurge: (id: string) => void;
    onEmpty: () => void;
}) {
    const sorted = [...trash].sort((a, b) => +new Date(b.deletedAt) - +new Date(a.deletedAt));

    const empty = async () => {
        if (!trash.length) return;
        const n = trash.length;
        if (!await confirmDialog(`Delete ${n} item${n === 1 ? '' : 's'} for good? Any pictures go with them.`)) return;
        onEmpty();
    };

    return (
        <aside className={`trash-sidebar${open ? '' : ' hidden'}`} aria-label="Deleted items">
            <div className="sidebar-header">
                <PanelClose />
                <span>
                    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 7h16" />
                        <path d="M10 11v6" />
                        <path d="M14 11v6" />
                        <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
                        <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
                    </svg>{' '}
                    Deleted
                </span>
                <span className="sidebar-count">({trash.length})</span>
                <button className="trash-empty" type="button" title="Delete everything here for good" disabled={trash.length === 0} onClick={empty}>
                    Empty
                </button>
            </div>
            <div className="trash-list">
                {sorted.map((row) => {
                    const entry = row.entry;
                    const picture = row.kind === 'note' && (entry as Note).media === 'picture';
                    const body = (row.kind === 'remember' ? entry.text : (entry as Note).note) || '';
                    const quote = (row.kind === 'remember' ? (entry as RememberItem).context : entry.text) || '';
                    const image = picture ? (entry as Note).image : null;
                    return (
                        <div key={row.id} className="note-item trash-item">
                            <div className="note-header">
                                <span className="note-chapter">
                                    <span className={`note-kind-badge note-kind-${picture ? 'picture' : row.kind}`}>{picture ? 'Picture' : KIND_LABEL[row.kind] || 'Item'}</span>
                                    {entry.chapterTitle || ''}
                                </span>
                            </div>
                            {body && <div className="note-content">{body}</div>}
                            {image && <img className="note-image" src={image} alt={body} loading="lazy" />}
                            {quote && (
                                <div className="note-quote">
                                    &ldquo;{quote.substring(0, 100)}
                                    {quote.length > 100 ? '...' : ''}&rdquo;
                                </div>
                            )}
                            <div className="note-date">Deleted {formatStamp(row.deletedAt)}</div>
                            <div className="trash-actions">
                                <button className="trash-restore" type="button" onClick={() => onRestore(row.id)}>
                                    Restore
                                </button>
                                <button
                                    className="trash-purge"
                                    type="button"
                                    title="Delete this for good"
                                    onClick={async () => {
                                        if (!await confirmDialog('Delete this for good? Its picture goes with it.')) return;
                                        onPurge(row.id);
                                    }}
                                >
                                    Delete for good
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>
            {trash.length === 0 && <p className="toc-empty">Nothing deleted. What you remove from Bookmarks, Notes or Things to Remember waits here until you empty it.</p>}
        </aside>
    );
}
