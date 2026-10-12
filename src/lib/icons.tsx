// Flat icon set — port of public/js/icons.js.
//
// The app used to draw its UI icons with emoji. Emoji render from the system's
// colour-emoji font, so they arrive in someone else's palette, at someone
// else's weight, and they never match the theme. These are single-path line
// icons: 24x24 box, no fill, `currentColor` stroke, round caps, so they
// inherit whatever colour their button is using.
//
//   <Icon name="search" />        1em square, tracks the label's font-size
//   <Icon name="search" size={18} />
//   iconMarkup('search', 18)      markup string, for innerHTML
//   ICON_PATHS.search             just the inner paths
//
// Adding one: keep it to a 24x24 viewBox and stroke-only geometry. No fills.

export const ICON_PATHS = {
    // --- library & documents
    books: '<path d="M4 5v14"/><path d="M8 4v16"/><rect x="11" y="4" width="4" height="16" rx="1"/><path d="m17.5 5.2 3 14.4"/>',
    book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H19v18H5.5A1.5 1.5 0 0 1 4 19.5z"/><path d="M8 3v18"/>',
    bookOpen: '<path d="M12 6.5C10.5 5 8.5 4.5 3 5v13c5.5-.5 7.5 0 9 1.5 1.5-1.5 3.5-2 9-1.5V5c-5.5-.5-7.5 0-9 1.5z"/><path d="M12 6.5v13"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    fileText: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h4"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m4 18 5-5 4 3.5 3-2.5 4 4"/>',
    newspaper: '<path d="M4 5h13v14a2 2 0 0 0 2 2H5a1 1 0 0 1-1-1z"/><path d="M17 8h3v11a2 2 0 0 1-2 2"/><path d="M7 9h7"/><path d="M7 13h7"/><path d="M7 17h4"/>',

    // --- reading tools
    bookmark: '<path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4z"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.8-4.8"/>',
    pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    note: '<path d="M15 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9z"/><path d="M15 3v5a2 2 0 0 0 2 2h3"/><path d="M8 13h6"/><path d="M8 17h4"/>',
    tag: '<path d="M3 12.5V5a2 2 0 0 1 2-2h7.5a2 2 0 0 1 1.4.6l6.5 6.5a2 2 0 0 1 0 2.8l-7.5 7.5a2 2 0 0 1-2.8 0L3.6 13.9a2 2 0 0 1-.6-1.4z"/><circle cx="8" cy="8" r="1.5"/>',
    pin: '<path d="M12 17v5"/><path d="M9 3h6l-.8 6.2 3.3 3.1a1 1 0 0 1-.7 1.7H7.2a1 1 0 0 1-.7-1.7l3.3-3.1z"/>',
    cart: '<circle cx="9.5" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h2.4l2.6 12.1a1.5 1.5 0 0 0 1.5 1.2h9.1a1.5 1.5 0 0 0 1.5-1.2L21.5 7H6"/>',
    store: '<path d="M4 10v9a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-9"/><path d="M3 10 5 4h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M10 20v-5h4v5"/>',
    star: '<path d="m12 3.5 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 10l6.1-.9z"/>',
    sparkle: '<path d="M12 3.2 13.7 9l5.8 1.7L13.7 12.5 12 18.3 10.3 12.5 4.5 10.7 10.3 9z"/><path d="M18.5 3.5v3"/><path d="M20 5h-3"/>',
    lightbulb: '<path d="M9.2 17h5.6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 1 3.6 10.8c-.5.4-.8 1-.8 1.6H9.2c0-.6-.3-1.2-.8-1.6A6 6 0 0 1 12 3z"/>',
    graduation: '<path d="m2.5 8.5 9.5-4.5 9.5 4.5L12 13z"/><path d="M6.5 10.5V16c0 1.7 2.5 3 5.5 3s5.5-1.3 5.5-3v-5.5"/><path d="M21.5 8.5V14"/>',
    cards: '<rect x="8" y="5" width="11" height="15" rx="2"/><path d="M15.5 2.5H7a2.5 2.5 0 0 0-2.5 2.5v11.5"/>',
    dice: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><circle cx="8.5" cy="8.5" r="1.1"/><circle cx="15.5" cy="15.5" r="1.1"/><circle cx="12" cy="12" r="1.1"/>',

    // --- people & voices
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
    users: '<circle cx="9.5" cy="8" r="3.6"/><path d="M2.5 21c0-3.7 3.4-5.6 7-5.6s7 1.9 7 5.6"/><path d="M17 4.6a3.6 3.6 0 0 1 0 6.9"/><path d="M18.5 15.8c1.9.7 3 2.2 3 4.2"/>',
    speech: '<path d="M20 4.5H4a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 4 15.5h3v4l4.5-4H20a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 20 4.5z"/>',
    building: '<rect x="4" y="3" width="12" height="18" rx="1.5"/><path d="M16 9h4v10a2 2 0 0 1-2 2h-2"/><path d="M8 7h4"/><path d="M8 11h4"/><path d="M8 15h4"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',

    // --- audio
    volume: '<path d="M11 5 6.5 8.5H3v7h3.5L11 19z"/><path d="M15 9.2a4 4 0 0 1 0 5.6"/><path d="M17.8 6.4a8 8 0 0 1 0 11.2"/>',
    volumeLow: '<path d="M11 5 6.5 8.5H3v7h3.5L11 19z"/><path d="M15 9.2a4 4 0 0 1 0 5.6"/>',
    volumeMute: '<path d="M11 5 6.5 8.5H3v7h3.5L11 19z"/><path d="m16 10 5 4"/><path d="m21 10-5 4"/>',
    music: '<circle cx="6.5" cy="18" r="2.5"/><circle cx="18" cy="15.5" r="2.5"/><path d="M9 18V6.5l11-2.5v11.5"/><path d="M9 9.5 20 7"/>',

    // --- status & actions
    check: '<path d="m4 12.5 5.2 5.5L20 6.5"/>',
    checkbox: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="m7.5 12 3 3 6-6.5"/>',
    trash: '<path d="M4 6.5h16"/><path d="M9.5 6.5V4h5v2.5"/><path d="M6.5 6.5 7.5 20a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-13.5"/><path d="M10.5 10.5v6.5"/><path d="M13.5 10.5v6.5"/>',
    bell: '<path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/>',
    bug: '<rect x="7.5" y="7" width="9" height="13" rx="4.5"/><path d="M9.5 7V5.5a2.5 2.5 0 0 1 5 0V7"/><path d="M3.5 11h4"/><path d="M16.5 11h4"/><path d="M3.5 16h4"/><path d="M16.5 16h4"/><path d="M5.5 6.5 8 8.5"/><path d="M18.5 6.5 16 8.5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3.2 9.5h17.6"/><path d="M3.2 14.5h17.6"/><path d="M12 3c-5 6-5 12 0 18 5-6 5-12 0-18z"/>',
    upload: '<path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/><path d="M12 3v13"/><path d="m7.5 7.5 4.5-4.5 4.5 4.5"/>',
    close: '<path d="m6 6 12 12"/><path d="m18 6-12 12"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 3.5V9h-5.5"/>',
    gear: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
    play: '<path d="M7 4.8 19 12 7 19.2z"/>',
    menu: '<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>',
    externalLink: '<path d="M14 4h6v6"/><path d="M20 4 10.5 13.5"/><path d="M18 14.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V8a1.5 1.5 0 0 1 1.5-1.5H10"/>',
} as const;

export type IconName = keyof typeof ICON_PATHS;

const dimOf = (size?: number | string) => (size == null ? '1em' : typeof size === 'number' ? `${size}px` : size);

/**
 * Markup for one icon, for innerHTML. Defaults to 1em so an icon dropped
 * beside a label tracks that label's font-size, the way the emoji it replaced did.
 */
export function iconMarkup(name: IconName | string, size?: number | string): string {
    const inner = (ICON_PATHS as Record<string, string>)[name];
    if (!inner) return '';
    const dim = dimOf(size);
    return (
        `<svg class="ico" width="${dim}" height="${dim}" viewBox="0 0 24 24"` +
        ' fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"' +
        ' stroke-linejoin="round" aria-hidden="true" focusable="false">' +
        inner +
        '</svg>'
    );
}

export interface IconProps {
    name: IconName | string;
    size?: number | string;
    className?: string;
    title?: string;
}

/** Renders `<svg class="ico">` exactly like icons.js's icon(name, size). */
export function Icon({ name, size, className, title }: IconProps) {
    const inner = (ICON_PATHS as Record<string, string>)[name];
    if (!inner) return null;
    const dim = dimOf(size);
    return (
        <svg
            className={className ? `ico ${className}` : 'ico'}
            width={dim}
            height={dim}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden={title ? undefined : true}
            focusable="false"
            dangerouslySetInnerHTML={{ __html: title ? `<title>${title}</title>${inner}` : inner }}
        />
    );
}

/** Cover placeholder for a book with no cover image, by file type (api.js getTypeEmoji). */
const TYPE_ICON: Record<string, IconName> = {
    pdf: 'book',
    epub: 'bookOpen',
    mobi: 'bookOpen',
    azw3: 'bookOpen',
    txt: 'fileText',
    md: 'fileText',
    rtf: 'note',
    html: 'globe',
    htm: 'globe',
};

export function typeIconName(type?: string | null): IconName {
    return TYPE_ICON[type || ''] || 'file';
}

export function getTypeIcon(type?: string | null, size: number | string = 28) {
    return <Icon name={typeIconName(type)} size={size} />;
}
