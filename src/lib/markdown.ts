// A deliberately small markdown renderer: escape everything first, then
// re-introduce only headings, bold, italics, inline code and bullets. The text
// comes from a model, so nothing may be trusted as HTML — and this keeps the
// reader free of a markdown dependency. Port of renderMiniMarkdown in
// public/js/reader-summary.js (shared there with reader-ask.js).
//
// Returns an HTML string for dangerouslySetInnerHTML; the only tags it can
// emit are h3-h6, p, ul, ol, li, strong, em and code.

export function renderMiniMarkdown(md: string): string {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const inline = (s: string) =>
        esc(s)
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

    const out: string[] = [];
    let list: 'ul' | 'ol' | null = null;
    const closeList = () => {
        if (list) {
            out.push(`</${list}>`);
            list = null;
        }
    };

    for (const rawLine of String(md).split('\n')) {
        const line = rawLine.trimEnd();
        if (!line.trim()) {
            closeList();
            continue;
        }

        const heading = line.match(/^(#{1,4})\s+(.*)$/);
        if (heading) {
            closeList();
            const level = Math.min(heading[1].length + 2, 6); // ## -> h4-ish scale
            out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
            continue;
        }

        const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
        if (bullet) {
            if (list !== 'ul') {
                closeList();
                out.push('<ul>');
                list = 'ul';
            }
            out.push(`<li>${inline(bullet[1])}</li>`);
            continue;
        }

        const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
        if (numbered) {
            if (list !== 'ol') {
                closeList();
                out.push('<ol>');
                list = 'ol';
            }
            out.push(`<li>${inline(numbered[1])}</li>`);
            continue;
        }

        closeList();
        out.push(`<p>${inline(line)}</p>`);
    }
    closeList();
    return out.join('');
}
