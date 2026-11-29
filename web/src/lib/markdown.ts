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

// ==================== Whole-document markdown ====================
// For a pasted or opened .md file (Paste & Read). Unlike renderMiniMarkdown it
// keeps heading levels as written (H1/H2 drive the section chime), joins
// wrapped lines into one paragraph, and handles fenced code, blockquotes,
// rules, links and images. Everything is escaped first; the caller still runs
// the result through its own sanitizer.

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function safeUrl(url: string): string {
    const u = url.trim();
    return /^(javascript|vbscript|data):/i.test(u) ? '#' : u;
}

function docInline(s: string): string {
    // Pull code spans out first so their contents are not formatted
    const codes: string[] = [];
    let t = s.replace(/`([^`]+)`/g, (_, c: string) => {
        codes.push(`<code>${escHtml(c)}</code>`);
        return `\u0000${codes.length - 1}\u0000`;
    });
    t = escHtml(t)
        .replace(/!\[([^\]]*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt: string, url: string) => `<img alt="${alt}" src="${safeUrl(url)}">`)
        .replace(/\[([^\]]+)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, txt: string, url: string) => `<a href="${safeUrl(url)}">${txt}</a>`)
        .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>')
        .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, '$1<em>$2</em>')
        .replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?![_\w])/g, '$1<em>$2</em>')
        .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
    return t.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]);
}

export function renderMarkdownDoc(md: string): string {
    const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    // Strip YAML front matter
    if (lines[0]?.trim() === '---') {
        const end = lines.indexOf('---', 1);
        if (end > 0) lines.splice(0, end + 1);
    }

    const out: string[] = [];
    let para: string[] = [];
    const flushPara = () => {
        if (para.length) out.push(`<p>${docInline(para.join(' '))}</p>`);
        para = [];
    };

    let i = 0;
    while (i < lines.length) {
        const line = lines[i];

        if (!line.trim()) {
            flushPara();
            i++;
            continue;
        }

        // Fenced code
        const fence = line.match(/^\s*(```|~~~)/);
        if (fence) {
            flushPara();
            const body: string[] = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
            i++;
            out.push(`<pre><code>${escHtml(body.join('\n'))}</code></pre>`);
            continue;
        }

        const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
        if (heading) {
            flushPara();
            const n = heading[1].length;
            out.push(`<h${n}>${docInline(heading[2])}</h${n}>`);
            i++;
            continue;
        }

        // Setext headings (Title\n=====)
        if (para.length === 0 && i + 1 < lines.length && /^\s*(=+|-+)\s*$/.test(lines[i + 1]) && !/^\s*[-*+>]/.test(line)) {
            const n = lines[i + 1].trim()[0] === '=' ? 1 : 2;
            out.push(`<h${n}>${docInline(line.trim())}</h${n}>`);
            i += 2;
            continue;
        }

        if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
            flushPara();
            out.push('<hr>');
            i++;
            continue;
        }

        if (/^\s*>/.test(line)) {
            flushPara();
            const body: string[] = [];
            while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
            out.push(`<blockquote>${renderMarkdownDoc(body.join('\n'))}</blockquote>`);
            continue;
        }

        const listMatch = line.match(/^\s*([-*+]|\d+[.)])\s+/);
        if (listMatch) {
            flushPara();
            const ordered = /\d/.test(listMatch[1]);
            const tag = ordered ? 'ol' : 'ul';
            const items: string[] = [];
            while (i < lines.length) {
                const m = lines[i].match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
                if (m && /\d/.test(m[1]) === ordered) {
                    items.push(m[2].replace(/^\[[ xX]\]\s+/, ''));
                    i++;
                } else if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length) {
                    items[items.length - 1] += ' ' + lines[i].trim(); // continuation / nested line
                    i++;
                } else break;
            }
            out.push(`<${tag}>${items.map((it) => `<li>${docInline(it)}</li>`).join('')}</${tag}>`);
            continue;
        }

        // Simple pipe table
        if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
            flushPara();
            const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => docInline(c.trim()));
            const head = cells(line);
            i += 2;
            const rows: string[][] = [];
            while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
            out.push(
                `<table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>` +
                    rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('') +
                    '</tbody></table>',
            );
            continue;
        }

        para.push(line.trim());
        i++;
    }
    flushPara();
    return out.join('');
}

/** Heuristic: does this plain text look like markdown rather than prose? */
export function looksLikeMarkdown(text: string): boolean {
    let score = 0;
    if (/^\s{0,3}#{1,6}\s+\S/m.test(text)) score += 2;
    if (/^\s*(```|~~~)/m.test(text)) score += 2;
    if (/^\s*[-*+]\s+\S/m.test(text)) score += 1;
    if (/^\s*\d+[.)]\s+\S/m.test(text)) score += 1;
    if (/^\s*>\s?\S/m.test(text)) score += 1;
    if (/\*\*[^*\n]+\*\*/.test(text)) score += 1;
    if (/\[[^\]\n]+\]\([^)\s]+\)/.test(text)) score += 2;
    if (/^\s*\|.*\|\s*$/m.test(text)) score += 1;
    return score >= 2;
}
