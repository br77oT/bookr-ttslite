const fs = require('fs');
const path = require('path');

// Count words in text
function countWords(text) {
    if (!text) return 0;
    return text
        .replace(/[^\w\s'-]/g, ' ')
        .split(/\s+/)
        .filter(word => word.length > 0)
        .length;
}

function escapeHtml(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function extractTextFromRtf(rtfContent) {
    const output = [];
    let i = 0;
    const len = rtfContent.length;
    let depth = 0;
    let skipGroup = false;
    let skipDepth = 0;

    while (i < len) {
        const ch = rtfContent[i];

        if (ch === '{') {
            depth++;
            const ahead = rtfContent.substring(i + 1, i + 20);
            if (ahead.match(/^\\(fonttbl|colortbl|stylesheet|info|pict|object|\\*)/)) {
                skipGroup = true;
                skipDepth = depth;
            }
            i++;
            continue;
        }

        if (ch === '}') {
            if (skipGroup && depth === skipDepth) {
                skipGroup = false;
            }
            depth--;
            i++;
            continue;
        }

        if (skipGroup) {
            i++;
            continue;
        }

        if (ch === '\\') {
            i++;
            if (i >= len) break;

            const nextCh = rtfContent[i];

            if (nextCh === '\\' || nextCh === '{' || nextCh === '}') {
                output.push(nextCh);
                i++;
                continue;
            }

            if (nextCh === "'") {
                i++;
                const hex = rtfContent.substring(i, i + 2);
                output.push(String.fromCharCode(parseInt(hex, 16)));
                i += 2;
                continue;
            }

            let word = '';
            while (i < len && /[a-zA-Z]/.test(rtfContent[i])) {
                word += rtfContent[i];
                i++;
            }

            let num = '';
            while (i < len && /[-0-9]/.test(rtfContent[i])) {
                num += rtfContent[i];
                i++;
            }

            if (i < len && rtfContent[i] === ' ') {
                i++;
            }

            if (word === 'par' || word === 'line') {
                output.push('\n');
            } else if (word === 'tab') {
                output.push('\t');
            } else if (word === 'u' && num) {
                output.push(String.fromCharCode(parseInt(num, 10)));
                if (i < len && rtfContent[i] === '?') i++;
            }

            continue;
        }

        if (ch !== '\r' && ch !== '\n') {
            output.push(ch);
        }
        i++;
    }

    return output.join('');
}

async function convert(inputPath, outputDir) {
    // Get file stats for creation and modification dates
    const stats = fs.statSync(inputPath);
    const fileCreated = stats.birthtime.toISOString().split('T')[0];
    const fileModified = stats.mtime.toISOString().split('T')[0];

    const rtfContent = fs.readFileSync(inputPath, 'utf-8');
    const basename = path.basename(inputPath, '.rtf');

    console.log(`    Processing ${(rtfContent.length / 1024 / 1024).toFixed(1)}MB RTF...`);

    const plainText = extractTextFromRtf(rtfContent);
    const paragraphs = plainText.split(/\n\n+/).map(p => p.trim()).filter(p => p.length > 0);

    console.log(`    Found ${paragraphs.length} paragraphs`);

    const totalWordCount = countWords(plainText);
    let sentenceIndex = 0;
    const htmlParagraphs = paragraphs.slice(0, 5000).map((para) => {
        const sentences = para.match(/[^.!?]+[.!?]+/g) || [para];
        const wrapped = sentences.map((s) => {
            const t = s.trim();
            if (!t) return '';
            return `<span class="sentence" data-idx="${sentenceIndex++}">${escapeHtml(t)}</span>`;
        }).join(' ');
        return `<p>${wrapped}</p>`;
    }).join('\n');
    const totalSentenceCount = sentenceIndex;

    let title = basename;
    if (paragraphs.length > 0 && paragraphs[0].length > 3 && paragraphs[0].length < 150) {
        title = paragraphs[0].substring(0, 80);
    }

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

    const chapters = [{
        index: 0,
        file: 'chapter_0.html',
        href: '',
        title,
        sentenceCount: totalSentenceCount,
        wordCount: totalWordCount
    }];
    fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(outputDir, 'toc.json'), JSON.stringify([]));

    // Save metadata with file dates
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
        pageCount: paragraphs.length,
        totalSentences: totalSentenceCount,
        totalWords: totalWordCount
    };
}

module.exports = { convert };
