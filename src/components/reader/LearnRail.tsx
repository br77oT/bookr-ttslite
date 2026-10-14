/**
 * The right-edge icon rail (`#learnRail`, `.learn-rail`) — port of the <nav>
 * inside reader.html #learnFlyout. The Learn views (Code / Definitions) are the
 * first two buttons; after the separator come tools that are *not* Learn views
 * but live on this rail because it is the side they appear on (Beside, margin,
 * structure, do-not-read, Ask, book info). Those are slots: later features
 * mount a <LearnRailButton> through the `children` of <LearnRail>.
 */

import type { ReactNode } from 'react';

const RAIL_SVG = {
    width: 20,
    height: 20,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
};

export const LEARN_VIEW_ICONS = {
    code: (
        <svg {...RAIL_SVG}>
            <polyline points="16 18 22 12 16 6" />
            <polyline points="8 6 2 12 8 18" />
        </svg>
    ),
    definitions: (
        <svg {...RAIL_SVG}>
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            <line x1="8" y1="7" x2="16" y2="7" />
            <line x1="8" y1="11" x2="13" y2="11" />
        </svg>
    ),
};

/** The "Beside" icon, for the Glance toggle on this rail. */
export const GLANCE_RAIL_ICON = (
    <svg {...RAIL_SVG}>
        <path d="M3 5h9" />
        <path d="M3 10h9" />
        <path d="M3 15h7" />
        <rect x="14" y="5" width="7" height="10" rx="1" />
        <path d="m16.5 8.5-1 1.5 1 1.5" />
        <path d="m18.5 8.5 1 1.5-1 1.5" />
    </svg>
);

export interface LearnRailButtonProps {
    id?: string;
    title: string;
    ariaLabel?: string;
    active?: boolean;
    onClick?: () => void;
    onDoubleClick?: () => void;
    /** A Learn view button carries data-view; the panel's own handler keys off it. */
    view?: string;
    /** A count badge (`.learn-rail-badge`), e.g. how many Ask exchanges are held. */
    badge?: number | string | null;
    children: ReactNode;
}

export function LearnRailButton({ id, title, ariaLabel, active, onClick, onDoubleClick, view, badge, children }: LearnRailButtonProps) {
    return (
        <button
            id={id}
            type="button"
            className={`learn-rail-btn${active ? ' active' : ''}`}
            title={title}
            aria-label={ariaLabel ?? title}
            aria-pressed={view ? undefined : !!active}
            data-view={view}
            onClick={onClick}
            onDoubleClick={onDoubleClick}
        >
            {children}
            {badge !== undefined && badge !== null && badge !== 0 && badge !== '' && (
                <span className="learn-rail-badge">{badge}</span>
            )}
        </button>
    );
}

export function LearnRailSeparator() {
    return <span className="learn-rail-sep" aria-hidden="true" />;
}

interface LearnRailProps {
    /** The list showing, or null while the panel is closed so neither
        button reads as pressed. */
    view: 'code' | 'definitions' | null;
    onView: (view: 'code' | 'definitions') => void;
    /** Double-click on a view button closes the panel. */
    onViewDoubleClick?: () => void;
    /** Extra buttons after the separator (Beside, margin, Ask, …). */
    children?: ReactNode;
}

export default function LearnRail({ view, onView, onViewDoubleClick, children }: LearnRailProps) {
    return (
        <nav id="learnRail" className="learn-rail" aria-label="Learning tools">
            <LearnRailButton view="code" active={view === 'code'} title="Code samples — what each one demonstrates" ariaLabel="Code samples" onClick={() => onView('code')} onDoubleClick={onViewDoubleClick}>
                {LEARN_VIEW_ICONS.code}
            </LearnRailButton>
            <LearnRailButton
                view="definitions"
                active={view === 'definitions'}
                title="Definitions — the terms this text defines"
                ariaLabel="Definitions"
                onClick={() => onView('definitions')}
                onDoubleClick={onViewDoubleClick}
            >
                {LEARN_VIEW_ICONS.definitions}
            </LearnRailButton>
            {children && (
                <>
                    <LearnRailSeparator />
                    {children}
                </>
            )}
        </nav>
    );
}
