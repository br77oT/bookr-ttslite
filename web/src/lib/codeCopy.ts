import { copyText } from './clipboard';

/**
 * Plain-text copy out of a reader-assembled listing (pre.code-auto).
 *
 * The lines of such a block are the book's own <p> elements, moved into the
 * <pre>. Chrome serialises a selection that spans paragraphs with a blank line
 * between each pair, so a copied listing came out double-spaced. This builds
 * the text itself: one line per line element, the reconstructed indent kept,
 * the badge and buttons left out, a partial first or last line kept partial.
 *
 * Returns null when the selection is not inside such a block, so the browser's
 * own copy runs.
 */
export function codeSelectionText(selection: Selection | null): string | null {
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    if (!el?.closest('pre.code-auto')) return null;
    return listingText(range.cloneContents(), '.code-auto-line, .code-auto-caption');
}

/** The whole block, as the copy button hands it over: the code lines only, no caption. */
export function codeBlockText(pre: HTMLElement): string {
    const clone = pre.cloneNode(true) as HTMLElement;
    if (!pre.classList.contains('code-auto')) {
        clone.querySelectorAll('.code-copy-btn').forEach((n) => n.remove());
        return (clone.textContent ?? '').replace(/ /g, ' ').replace(/\s+$/, '');
    }
    return listingText(clone, '.code-auto-line');
}

function listingText(root: DocumentFragment | HTMLElement, lineSelector: string): string {
    root.querySelectorAll('.code-auto-tools, .code-auto-badge, .code-auto-btn').forEach((n) => n.remove());
    const lines = root.querySelectorAll(lineSelector);
    const texts = lines.length ? Array.from(lines, (l) => l.textContent ?? '') : [root.textContent ?? ''];
    // Newlines inside a line are markup (a line split across nested spans) and
    // collapse on screen; non-breaking spaces are the book's indentation.
    return texts.map((t) => t.replace(/\s*\n\s*/g, ' ').replace(/ /g, ' ').replace(/\s+$/, '')).join('\n');
}

/** Copy handler for the content viewer: see codeSelectionText. */
export function onCodeCopy(e: ClipboardEvent) {
    const text = codeSelectionText(window.getSelection());
    if (text === null || !e.clipboardData) return;
    e.clipboardData.setData('text/plain', text);
    e.preventDefault();
}

const SVG = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const ICON_COPY = `<svg ${SVG} width="14" height="14"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>`;
const ICON_DONE = `<svg ${SVG} width="14" height="14"><polyline points="20 6 9 17 4 12"/></svg>`;
const DONE_MS = 1500;

/**
 * The "copy this code" button. Shows a tick for a moment once the text is on
 * the clipboard. It lives inside the <pre>, so it carries no text of its own
 * (icons only) and codeBlockText leaves it out.
 */
export function copyButton(pre: HTMLElement): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'code-auto-btn code-copy-btn';
    btn.title = 'Copy this code';
    btn.setAttribute('aria-label', 'Copy this code');
    btn.innerHTML = ICON_COPY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    btn.onclick = (e) => {
        e.stopPropagation();
        void copyText(codeBlockText(pre)).then(() => {
            btn.innerHTML = ICON_DONE;
            btn.classList.add('is-done');
            clearTimeout(timer);
            timer = setTimeout(() => {
                btn.innerHTML = ICON_COPY;
                btn.classList.remove('is-done');
            }, DONE_MS);
        });
    };
    return btn;
}

/**
 * A copy button on every code block the book shipped as <pre>. Reader-assembled
 * listings get theirs from CodeFormatter, in the tool bar. Safe to run again
 * over the same content.
 */
export function addCopyButtons(root: HTMLElement) {
    root.querySelectorAll<HTMLElement>('pre:not(.code-auto)').forEach((pre) => {
        if (pre.querySelector(':scope > .code-copy-btn')) return;
        const btn = copyButton(pre);
        btn.classList.add('code-copy-float');
        pre.appendChild(btn);
    });
}
