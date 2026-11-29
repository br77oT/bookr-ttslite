/**
 * TXT to HTML Converter (Raw - no sentence processing)
 *
 * Converts plain text files to clean HTML paragraphs.
 * Sentence processing is handled separately by the unified converter.
 */

const fs = require('fs');
const path = require('path');

function escapeHtml(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

async function convert(inputPath, outputDir) {
    const stats = fs.statSync(inputPath);
    const fileCreated = stats.birthtime.toISOString().split('T')[0];
    const fileModified = stats.mtime.toISOString().split('T')[0];

    const content = fs.readFileSync(inputPath, 'utf-8');
    const paragraphs = content.split(/\n\s*\n/).filter(p => p.trim());

    // Convert paragraphs to HTML without sentence wrapping
    const htmlParagraphs = paragraphs.map(para => {
        const text = para.replace(/\n/g, ' ').trim();
        return `<p>${escapeHtml(text)}</p>`;
    }).join('\n');

    const chapterHtml = `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; line-height: 1.9; }
        p { margin-bottom: 1.25em; }
        .sentence { transition: background-color 0.2s; }
        .sentence.highlight { background-color: #fff3cd; }
    </style>
</head>
<body>
${htmlParagraphs}
</body>
</html>`;

    // Create chapters directory
    const chaptersDir = path.join(outputDir, 'chapters');
    fs.mkdirSync(chaptersDir, { recursive: true });

    fs.writeFileSync(path.join(chaptersDir, 'chapter_0.html'), chapterHtml);
    fs.writeFileSync(path.join(outputDir, 'content.html'), chapterHtml);

    const firstLine = paragraphs[0]?.substring(0, 100).trim() || path.basename(inputPath, '.txt');
    const title = firstLine.length > 50 ? firstLine.substring(0, 50) + '...' : firstLine;

    const chapters = [{ index: 0, file: 'chapter_0.html', href: '', title }];
    fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(outputDir, 'toc.json'), JSON.stringify([]));

    const metadata = {
        title,
        author: null,
        isbn: null,
        publishDate: null,
        fileCreated,
        fileModified
    };
    fs.writeFileSync(path.join(outputDir, 'metadata.json'), JSON.stringify(metadata, null, 2));

    return {
        title,
        fileCreated,
        fileModified,
        toc: [],
        chapters,
        pageCount: paragraphs.length
    };
}

module.exports = { convert };
