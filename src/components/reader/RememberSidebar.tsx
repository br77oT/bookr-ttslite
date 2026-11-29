import type { RememberItem } from '../../lib/types';
import { formatStamp } from './NotesSidebars';
import PanelClose from './PanelClose';

/**
 * Things to Remember: selections worth committing to memory, destined to
 * become flashcards. Same shape as bookmarks; the captured idea carries the
 * weight, with the sentence it came from underneath when it adds anything.
 */
export default function RememberSidebar({
    open,
    remember,
    onRemove,
    onNavigate,
}: {
    open: boolean;
    remember: RememberItem[];
    onRemove: (id: string) => void;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
}) {
    // Newest first, like bookmarks and notes
    const sorted = [...remember].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    return (
        <aside className={`remember-sidebar${open ? '' : ' hidden'}`}>
            <div className="sidebar-header">
                <PanelClose />
                <span>
                    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M9.2 17h5.6" />
                        <path d="M10 21h4" />
                        <path d="M12 3a6 6 0 0 1 3.6 10.8c-.5.4-.8 1-.8 1.6H9.2c0-.6-.3-1.2-.8-1.6A6 6 0 0 1 12 3z" />
                    </svg>{' '}
                    Things to Remember
                </span>
                <span className="sidebar-count">({remember.length})</span>
            </div>
            <div className="remember-list">
                {sorted.map((entry) => (
                    <div key={entry.id} className="remember-item" onClick={() => onNavigate(entry.chapterIndex, entry.sentenceIndex)}>
                        <div className="remember-header">
                            <span className="remember-chapter">{entry.chapterTitle || ''}</span>
                            <button
                                className="remember-delete"
                                title="Remove from Things to Remember"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onRemove(entry.id);
                                }}
                            >
                                ×
                            </button>
                        </div>
                        <div className="remember-text">{entry.text}</div>
                        {entry.context && entry.context !== entry.text && (
                            <div className="remember-context">
                                {entry.context.substring(0, 160)}
                                {entry.context.length > 160 ? '…' : ''}
                            </div>
                        )}
                        <div className="remember-date">{formatStamp(entry.createdAt)}</div>
                    </div>
                ))}
            </div>
            {remember.length === 0 && (
                <p id="noRemember" className="toc-empty">
                    Nothing here. <kbd>r</kbd>
                    <kbd>r</kbd> and “Add to Things to Remember” now write a note filed under Thing to remember — find them in the Notes panel or the Note categories flyout.
                </p>
            )}
        </aside>
    );
}
