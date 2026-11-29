/**
 * Markdown to HTML Converter (Raw - no sentence processing)
 *
 * Parses markdown with marked, splits into chapters on top-level headings,
 * and strips content that reads badly aloud (code blocks, images).
 * Sentence processing is handled separately by the unified converter.
 *
 * Also exports buildChapterData() so the sentence-processing converter
 * (md.js) can share the parsing/splitting logic.
 */

const fs = require('fs');
const path = require('path');
const { marked } = require('marked');
const cheerio = require('cheerio');

const CHAPTER_STYLE = `
        body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; line-height: 1.9; }
        p { margin-bottom: 1.25em; }
        .sentence { transition: background-color 0.2s; }
        .sentence.highlight { background-color: #fff3cd; }`;

function wrapChapterHtml(bodyContent) {
    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>${CHAPTER_STYLE}
    </style>
</head>
<body>
${bodyContent}
</body>
</html>`;
}

// Plain text of an inline-markdown string (heading text may contain **bold**, links, etc.)
function inlineText(mdText) {
    return cheerio.load(marked.parseInline(mdText || '')).text().trim();
}

// Parse a leading YAML frontmatter block for title/author; returns
// { content, title, author } with the block removed.
function stripFrontmatter(raw) {
    const match = raw.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    if (!match) return { content: raw.replace(/^﻿/, ''), title: null, author: null };

    const pick = (key) => {
        const m = match[1].match(new RegExp(`^${key}\\s*:\\s*["']?(.+?)["']?\\s*$`, 'mi'));
        return m ? m[1].trim() : null;
    };
    return {
        content: raw.slice(match[0].length),
        title: pick('title'),
        author: pick('author')
    };
}

// Render a token slice to an HTML fragment, dropping content that reads
// badly aloud (code blocks, images).
function renderTokens(tokens, links) {
    const slice = tokens.slice();
    slice.links = links;
    const html = marked.parser(slice);
    const $ = cheerio.load(html);
    $('pre, img').remove();
    return $('body').html() || '';
}

/**
 * Parse a markdown file into chapter data.
 *
 * Chapters split on the shallowest heading level (h1 or h2) that appears
 * more than once; a document without repeated top-level headings stays a
 * single chapter. Returns:
 *   { title, author, chapters: [{ title, bodyHtml }] }
 */
function buildChapterData(inputPath) {
    const raw = fs.readFileSync(inputPath, 'utf-8');
    const { content, title: fmTitle, author } = stripFrontmatter(raw);
    const basename = path.basename(inputPath, path.extname(inputPath));

    const tokens = marked.lexer(content);
    const links = tokens.links;

    // Pick the split depth: the shallowest of h1/h2 that occurs at least twice
    const headingCounts = { 1: 0, 2: 0 };
    for (const t of tokens) {
        if (t.type === 'heading' && t.depth <= 2) headingCounts[t.depth]++;
    }
    const splitDepth = headingCounts[1] >= 2 ? 1 : headingCounts[2] >= 2 ? 2 : null;

    const firstHeading = tokens.find(t => t.type === 'heading');
    const docTitle = fmTitle || (firstHeading ? inlineText(firstHeading.text) : basename);

    const chapters = [];
    if (splitDepth === null) {
        chapters.push({ title: docTitle, bodyHtml: renderTokens(tokens, links) });
    } else {
        let current = { title: docTitle, tokens: [] };
        const groups = [];
        for (const t of tokens) {
            if (t.type === 'heading' && t.depth === splitDepth) {
                groups.push(current);
                current = { title: inlineText(t.text) || `Chapter ${groups.length + 1}`, tokens: [t] };
            } else {
                current.tokens.push(t);
            }
        }
        groups.push(current);

        for (const g of groups) {
            const bodyHtml = renderTokens(g.tokens, links);
            // Drop an empty preamble (e.g. only the frontmatter's whitespace)
            if (!cheerio.load(bodyHtml).text().trim()) continue;
            chapters.push({ title: g.title, bodyHtml });
        }
        if (chapters.length === 0) {
            chapters.push({ title: docTitle, bodyHtml: renderTokens(tokens, links) });
        }
    }

    return { title: docTitle, author, chapters };
}

function buildToc(chapters) {
    if (chapters.length < 2) return [];
    return chapters.map((ch, i) => ({
        id: `toc-${i}-0`,
        title: ch.title,
        href: ch.file,
        level: 0
    }));
}

async function convert(inputPath, outputDir) {
    const stats = fs.statSync(inputPath);
    const fileCreated = stats.birthtime.toISOString().split('T')[0];
    const fileModified = stats.mtime.toISOString().split('T')[0];

    const { title, author, chapters: chapterData } = buildChapterData(inputPath);

    const chaptersDir = path.join(outputDir, 'chapters');
    fs.mkdirSync(chaptersDir, { recursive: true });

    const chapters = chapterData.map((ch, i) => {
        const chapterFile = `chapter_${i}.html`;
        fs.writeFileSync(path.join(chaptersDir, chapterFile), wrapChapterHtml(ch.bodyHtml));
        return { index: i, file: chapterFile, href: chapterFile, title: ch.title };
    });

    fs.copyFileSync(path.join(chaptersDir, chapters[0].file), path.join(outputDir, 'content.html'));

    const toc = buildToc(chapters);
    fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(outputDir, 'toc.json'), JSON.stringify(toc, null, 2));

    const metadata = {
        title,
        author: author || null,
        isbn: null,
        publishDate: null,
        fileCreated,
        fileModified
    };
    fs.writeFileSync(path.join(outputDir, 'metadata.json'), JSON.stringify(metadata, null, 2));

    return {
        title,
        author: author || '',
        fileCreated,
        fileModified,
        toc,
        chapters,
        pageCount: chapters.length
    };
}

module.exports = { convert, buildChapterData, buildToc, wrapChapterHtml };
