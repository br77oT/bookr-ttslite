import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { NoReadState } from '../../hooks/useNotesIntegrations';

export type ContextAction =
    | 'play-from-here'
    | 'move-play-position'
    | 'bookmark'
    | 'remember'
    | 'no-read'
    | 'no-read-rule'
    | 'note'
    | 'minor-note'
    | 'find-picture'
    | 'copy'
    | 'copy-link'
    | 'web-search';

// Flat, monochrome (Lucide-style) line icons — drawn with currentColor so
// they inherit the menu's text tone and stay crisp at any zoom.
const icon = (paths: React.ReactNode) => (
    <span className="context-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {paths}
        </svg>
    </span>
);

// null marks a divider between groups: playback · save · skip · copy · look up.
const ITEMS: ({ action: ContextAction; label: string; icon: React.ReactNode } | null)[] = [
    { action: 'play-from-here', label: 'Play from here', icon: icon(<polygon points="6 4 20 12 6 20 6 4" />) },
    {
        action: 'move-play-position',
        label: 'Move play position here',
        icon: icon(
            <>
                <circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="3" />
                <line x1="12" y1="1" x2="12" y2="4" />
                <line x1="12" y1="20" x2="12" y2="23" />
                <line x1="1" y1="12" x2="4" y2="12" />
                <line x1="20" y1="12" x2="23" y2="12" />
            </>,
        ),
    },
    null,
    { action: 'bookmark', label: 'Add Bookmark', icon: icon(<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" />) },
    {
        action: 'remember',
        label: 'Add to Things to Remember',
        icon: icon(
            <>
                <path d="M12 3a6 6 0 0 0-4 10.5V17h8v-3.5A6 6 0 0 0 12 3z" />
                <line x1="10" y1="21" x2="14" y2="21" />
            </>,
        ),
    },
    null,
    {
        action: 'no-read',
        label: 'Do not read this',
        icon: icon(
            <>
                <circle cx="12" cy="12" r="9" />
                <line x1="6.5" y1="17.5" x2="17.5" y2="6.5" />
            </>,
        ),
    },
    {
        action: 'no-read-rule',
        label: 'Never read lines like this…',
        icon: icon(
            <>
                <circle cx="12" cy="12" r="9" />
                <line x1="6.5" y1="17.5" x2="17.5" y2="6.5" />
                <path d="M3 21h18" />
            </>,
        ),
    },
    {
        action: 'note',
        label: 'Add Note',
        icon: icon(
            <>
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </>,
        ),
    },
    {
        action: 'minor-note',
        label: 'Add minor note',
        icon: icon(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />),
    },
    null,
    {
        action: 'copy',
        label: 'Copy Text',
        icon: icon(
            <>
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </>,
        ),
    },
    {
        action: 'copy-link',
        label: 'Copy link to sentence',
        icon: icon(
            <>
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </>,
        ),
    },
    null,
    {
        action: 'find-picture',
        label: 'Find a picture…',
        icon: icon(
            <>
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="m21 15-5-5L5 21" />
            </>,
        ),
    },
    {
        action: 'web-search',
        label: 'Search the web',
        icon: icon(
            <>
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </>,
        ),
    },
];

/** The "do not read" entry is a toggle, so its wording follows the sentence it was opened on. */
const noReadLabel = (state: NoReadState) =>
    state === 'marked' ? 'Read this aloud again' : state === 'rule' ? 'Silenced by a rule — show it' : 'Do not read this';

export interface ContextMenuState {
    x: number;
    y: number;
}

export default function SentenceContextMenu({
    at,
    noReadState = null,
    onAction,
    onClose,
}: {
    at: ContextMenuState;
    noReadState?: NoReadState;
    onAction: (a: ContextAction) => void;
    onClose: () => void;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        setPos({
            left: at.x + rect.width > window.innerWidth ? window.innerWidth - rect.width - 10 : at.x,
            top: at.y + rect.height > window.innerHeight ? window.innerHeight - rect.height - 10 : at.y,
        });
    }, [at]);

    useEffect(() => {
        const onDoc = (e: MouseEvent) => {
            if (!ref.current?.contains(e.target as Node)) onClose();
        };
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        // Deferred so the click/contextmenu that opened it doesn't close it.
        const t = setTimeout(() => document.addEventListener('click', onDoc), 0);
        document.addEventListener('keydown', onKey);
        return () => {
            clearTimeout(t);
            document.removeEventListener('click', onDoc);
            document.removeEventListener('keydown', onKey);
        };
    }, [onClose]);

    return (
        <div ref={ref} className="notes-context-menu" style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
            {ITEMS.map((item, i) =>
                item === null ? (
                    <hr key={`sep-${i}`} className="context-menu-sep" />
                ) : (
                    <button
                        key={item.action}
                        className="context-menu-item"
                        data-action={item.action}
                        onClick={() => {
                            onAction(item.action);
                            onClose();
                        }}
                    >
                        {item.icon} {item.action === 'no-read' ? <span className="context-noread-label">{noReadLabel(noReadState)}</span> : item.label}
                    </button>
                ),
            )}
        </div>
    );
}
