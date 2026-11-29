/**
 * Header icons for the side panels that had a bare title — each the same
 * glyph as the rail button that opens the panel, at header size (16px).
 */
import type { ReactNode } from 'react';

const ico = (paths: ReactNode) => (
    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {paths}
    </svg>
);

export const PANEL_ICON = {
    structure: ico(
        <>
            <path d="M4 5h9" />
            <path d="M4 12h9" />
            <path d="M4 19h9" />
            <path d="M18 3v8l2.5-2 2.5 2V3z" transform="translate(-2 1)" />
        </>,
    ),
    noRead: ico(
        <>
            <circle cx="12" cy="12" r="9" />
            <line x1="6.5" y1="17.5" x2="17.5" y2="6.5" />
        </>,
    ),
    code: ico(
        <>
            <polyline points="16 18 22 12 16 6" />
            <polyline points="8 6 2 12 8 18" />
        </>,
    ),
    bookmarks: ico(<path d="M6 3.5A1.5 1.5 0 0 1 7.5 2h9A1.5 1.5 0 0 1 18 3.5V22l-6-4.2L6 22z" />),
    notes: ico(
        <>
            <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
            <polyline points="14 3 14 9 20 9" />
            <line x1="8" y1="13" x2="16" y2="13" />
            <line x1="8" y1="17" x2="13" y2="17" />
        </>,
    ),
    quotes: ico(
        <>
            <path d="M3 21c3 0 7-1 7-8V5H3v7h4" />
            <path d="M14 21c3 0 7-1 7-8V5h-7v7h4" />
        </>,
    ),
    people: ico(
        <>
            <circle cx="9" cy="8" r="3.5" />
            <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
            <path d="M16 4.5a3.5 3.5 0 0 1 0 7" />
            <path d="M18 14a6.5 6.5 0 0 1 3.5 6" />
        </>,
    ),
    terms: ico(
        <>
            <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
            <circle cx="7.5" cy="7.5" r="1.2" />
        </>,
    ),
    photoread: ico(
        <>
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
        </>,
    ),
};
