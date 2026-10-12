import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { relTime } from '../../../lib/api';
import { Icon, getTypeIcon } from '../../../lib/icons';
import { getBookProgress } from '../../../lib/storage';
import { displayTitle, shortTitle } from '../../../lib/titles';
import type { BookSummary } from '../../../lib/types';
import CoverImg from '../../common/CoverImg';

/** Reading progress for a tile: the account's value first, this browser's as fallback. */
export function tileProgress(b: BookSummary): number | null {
    if (typeof b.progressPercent === 'number') return b.progressPercent;
    const local = getBookProgress(b.slug || b.id) || getBookProgress(b.id);
    return local || null;
}

/**
 * One book tile, shared by every flyout that shows covers (port of
 * buildBookTile). `mode` adds a corner control: 'toggle' puts a book on / off
 * the shelf; 'remove' only takes it off. `href` overrides the plain reader
 * link (a collection carries its id along); `meta` replaces the bottom line;
 * `coverExtra` goes in the cover's corner (the bottom shelf's ×).
 */
export default function BookTile({
    b,
    currentBookId,
    mode,
    onBoard,
    href,
    meta,
    coverExtra,
}: {
    b: BookSummary;
    currentBookId: string;
    mode?: 'toggle' | 'remove' | null;
    onBoard?: (b: BookSummary, on: boolean) => void;
    href?: string;
    meta?: string;
    coverExtra?: ReactNode;
}) {
    const pct = tileProgress(b);
    const opened = relTime(b.lastOpened);
    const added = relTime(b.dateAdded);
    const when = opened ? 'opened ' + opened : added ? 'added ' + added : null;
    const line = meta ?? [pct !== null ? pct + '%' : null, when].filter(Boolean).join(' · ');

    return (
        <Link
            className={`library-flyout-item${b.id === currentBookId ? ' current' : ''}`}
            to={href || `/reader/${encodeURIComponent(b.slug || b.id)}`}
            title={`${displayTitle(b.title)}${b.author ? ' — ' + b.author : ''}`}
        >
            <div className="library-flyout-cover">
                {/* Pre-resampled thumbs: a full cover shrunk to a tile leaves moiré */}
                {b.coverUrl ? <CoverImg book={b} sizes="190px" /> : getTypeIcon(b.type)}
                {b.type && <span className="lf-format">{String(b.type).toUpperCase()}</span>}
                {mode && (
                    <button
                        type="button"
                        className={`lf-board-btn${b.boardAt ? ' on' : ''}`}
                        title={mode === 'remove' ? 'Remove from shelf' : b.boardAt ? 'Remove from shelf' : 'Pin to shelf'}
                        onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onBoard?.(b, mode === 'remove' ? false : !b.boardAt);
                        }}
                    >
                        {mode === 'remove' ? <Icon name="close" size={15} /> : <Icon name="bookOpen" size={15} />}
                    </button>
                )}
                {coverExtra}
            </div>
            {/* Always render the bar and both text rows (even empty) so tiles line up */}
            <div className="library-flyout-progress">
                <div style={{ width: `${Math.min(100, Math.max(0, pct || 0))}%` }} />
            </div>
            <span className="lf-title" title={displayTitle(b.title || '')}>
                {shortTitle(b.title || b.id)}
            </span>
            <span className="lf-author" title={b.author || ''}>
                {b.author || ''}
            </span>
            <span className="lf-when" title={meta}>
                {line}
            </span>
        </Link>
    );
}

/** The ↗ "open the full page" link in a flyout header. */
export function FlyoutAllLink({ to, title, id }: { to: string; title: string; id?: string }) {
    const external = !to.startsWith('/library') && !to.startsWith('/collection');
    const icon = (
        <svg className="ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 4h6v6" />
            <path d="M20 4 10.5 13.5" />
            <path d="M18 14.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V8a1.5 1.5 0 0 1 1.5-1.5H10" />
        </svg>
    );
    // /browse and /collection/:id are pages the library backend serves, not SPA routes.
    if (external || to.startsWith('/collection')) {
        return (
            <a href={to} id={id} className="library-flyout-all" title={title}>
                {icon}
            </a>
        );
    }
    return (
        <Link to={to} id={id} className="library-flyout-all" title={title}>
            {icon}
        </Link>
    );
}
