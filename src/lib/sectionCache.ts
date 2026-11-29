/**
 * Neighbouring sections, built ahead of time so a section change is a node
 * swap rather than a fetch, a parse and a round of page images popping in.
 *
 * A prepared section is a detached <div> holding the section's markup: its
 * <img>s start loading (and decoding) while detached, so by the time the
 * nodes move into the viewer the page backgrounds are already there. A
 * detached <link rel="stylesheet"> never loads, though, so the section's
 * stylesheets are pinned into <head> as well — the copy that moves in with
 * the nodes then has nothing left to change when it lands.
 */
import { stripEmbeddedStyles, unwrapIndexTerms } from './decorations';
import type { Sentence } from './types';

export interface PreparedSection {
    html: string;
    sentences: Sentence[];
    /** The built nodes, under a detached div. Taken (once) by takeNodes. */
    holder: HTMLDivElement | null;
    /** The keepBookStyles setting the holder was built with. */
    keepStyles: boolean;
}

const PINNED_ATTR = 'data-reader-section-css';

/** Build the section's nodes off-document and start its images loading. */
export function buildSection(html: string, sentences: Sentence[], keepStyles: boolean): PreparedSection {
    const holder = document.createElement('div');
    holder.innerHTML = stripEmbeddedStyles(html, keepStyles);
    unwrapIndexTerms(holder);
    pinStylesheets(holder);
    holder.querySelectorAll('img').forEach((img) => {
        img.decode?.().catch(() => {});
    });
    return { html, sentences, holder, keepStyles };
}

/**
 * The prepared nodes, if they were built with the current style setting;
 * null means build from `html` instead. A holder is good for one landing.
 */
export function takeNodes(section: PreparedSection, keepStyles: boolean): Node[] | null {
    const holder = section.holder;
    section.holder = null;
    if (!holder || section.keepStyles !== keepStyles) return null;
    return Array.from(holder.childNodes);
}

/** Copy each stylesheet a section links to into <head>, once per href. */
export function pinStylesheets(root: ParentNode) {
    for (const link of root.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
        const href = link.getAttribute('href');
        if (!href) continue;
        const pinned = Array.from(document.head.querySelectorAll<HTMLLinkElement>(`link[${PINNED_ATTR}]`));
        if (pinned.some((l) => l.getAttribute('href') === href)) continue;
        const copy = document.createElement('link');
        copy.rel = 'stylesheet';
        copy.href = href;
        copy.setAttribute(PINNED_ATTR, '');
        document.head.appendChild(copy);
    }
}

/** Drop the pinned stylesheets — leaving the book, or the reader. */
export function unpinStylesheets() {
    document.head.querySelectorAll(`link[${PINNED_ATTR}]`).forEach((l) => l.remove());
}
