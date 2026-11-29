/**
 * PDF to HTML Converter (Raw - no sentence processing)
 *
 * Converts PDF files to clean HTML using pdftohtml.
 * Sentence processing is handled separately by the unified converter.
 */

const fs = require('fs');
const path = require('path');
const { nestNumberedChapters } = require('../toc-nesting');
const { exec } = require('child_process');
const { promisify } = require('util');
const cheerio = require('cheerio');

const execAsync = promisify(exec);

function escapeHtml(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function cleanText(text) {
    return text
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function isHeaderFooter(line) {
    const trimmed = line.trim();
    if (/^\d+$/.test(trimmed) && trimmed.length < 5) return true;
    if (/\d{1,2}\/\d{1,2}\/\d{4}.*\d{1,2}:\d{2}/.test(trimmed)) return true;
    if (/^\w+\.indd\s+\w+$/i.test(trimmed)) return true;
    return false;
}

function romanToArabic(roman) {
    if (!roman) return null;
    const romanNumerals = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
    const str = roman.toLowerCase();
    let result = 0;
    for (let i = 0; i < str.length; i++) {
        const current = romanNumerals[str[i]];
        const next = romanNumerals[str[i + 1]];
        if (!current) return null;
        if (next && current < next) {
            result -= current;
        } else {
            result += current;
        }
    }
    return result > 0 ? result : null;
}

async function extractTocFromPdf(inputPath) {
    const tocEntries = [];

    try {
        const { stdout } = await execAsync(`pdftotext -f 1 -l 15 "${inputPath}" -`, {
            timeout: 30000,
            maxBuffer: 1024 * 1024
        });

        const lines = stdout.split('\n');
        let inToc = false;
        let tocLines = [];
        let tocLineCount = 0;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();

            if (/^contents?$/i.test(line)) {
                inToc = true;
                continue;
            }

            if (inToc) {
                if (line.length > 80 && !line.includes('.') && /\b(has been|is the|was|is a)\b/i.test(line)) {
                    break;
                }
                if (tocLineCount > 100) {
                    break;
                }
            }

            if (inToc && line) {
                tocLines.push(line);
                tocLineCount++;
            }
        }

        let pendingEntry = null;

        for (let i = 0; i < tocLines.length; i++) {
            const line = tocLines[i].trim();
            if (!line) continue;

            if (/^[ivxlcdm]+$/i.test(line)) continue;
            if (/darker side of travel/i.test(line) && !line.includes('..')) continue;

            const partWithPageMatch = line.match(/^Part\s+(\d+)\s*[:\s]\s*(.+?)\s+\.[\s.]+(\d+)$/i);
            if (partWithPageMatch) {
                const title = `Part ${partWithPageMatch[1]}: ${partWithPageMatch[2].trim()}`;
                const pageNum = parseInt(partWithPageMatch[3]);
                tocEntries.push({ title, pageNum, level: 0 });
                continue;
            }

            const partHeaderOnly = line.match(/^Part\s+(\d+)\s*[:\s]\s*(.+)$/i);
            if (partHeaderOnly && !line.includes('...') && !line.includes('. .')) {
                continue;
            }

            const fullMatch = line.match(/^(\d+)\s+(.+?)\s+\.[\s.]+(\d+)$/);
            if (fullMatch) {
                const chapterNum = parseInt(fullMatch[1]);
                if (chapterNum > 50) continue;

                const title = fullMatch[1] + ' ' + fullMatch[2].replace(/[\s.]+$/, '').trim();
                const pageNum = parseInt(fullMatch[3]);
                pendingEntry = null;
                tocEntries.push({ title, pageNum, level: 1 });
                continue;
            }

            const contMatch = line.match(/^(.+?)\s+\.[\s.]+(\d+)$/);
            if (contMatch && pendingEntry) {
                const title = pendingEntry.title + ' ' + contMatch[1].trim();
                const pageNum = parseInt(contMatch[2]);
                tocEntries.push({ title: title.replace(/\s+/g, ' '), pageNum, level: 1 });
                pendingEntry = null;
                continue;
            }

            const chapterStart = line.match(/^(\d+)\s+(.+?)(\.{2,})?$/);
            if (chapterStart && parseInt(chapterStart[1]) <= 50) {
                pendingEntry = {
                    title: chapterStart[1] + ' ' + chapterStart[2].replace(/[\s.]+$/, '').trim(),
                    level: 1
                };
                continue;
            }

            const pageOnly = line.match(/^(\d{1,3})$/);
            if (pageOnly && pendingEntry) {
                const pageNum = parseInt(pageOnly[1]);
                if (pageNum >= 1 && pageNum <= 500) {
                    tocEntries.push({
                        title: pendingEntry.title.replace(/\s+/g, ' '),
                        pageNum,
                        level: 1
                    });
                    pendingEntry = null;
                }
                continue;
            }

            const genericMatch = line.match(/^([A-Z][^.]+?)\s+\.[\s.]+(\d+)$/i);
            if (genericMatch && !genericMatch[1].match(/^\d/)) {
                const title = genericMatch[1].trim();
                const pageNum = parseInt(genericMatch[2]);
                if (pageNum > 0 && title.length >= 3) {
                    tocEntries.push({ title, pageNum, level: 1 });
                }
                continue;
            }

            const romanMatch = line.match(/^([A-Z][^.]+?)\s+\.[\s.]+([ivxlcdm]+)$/i);
            if (romanMatch && !romanMatch[1].match(/^\d/)) {
                const title = romanMatch[1].trim();
                const pageNum = romanToArabic(romanMatch[2]);
                if (pageNum && title.length >= 3) {
                    tocEntries.push({ title, pageNum: -pageNum, level: 1, isFrontMatter: true });
                }
            }
        }

        tocEntries.sort((a, b) => {
            if (a.pageNum !== b.pageNum) return a.pageNum - b.pageNum;
            return a.level - b.level;
        });

        const seen = new Set();
        return tocEntries.filter(e => {
            const key = e.title.substring(0, 30);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });

    } catch (e) {
        console.error('TOC extraction failed:', e.message);
        return [];
    }
}

async function extractPdfMetadata(inputPath) {
    const metadata = {
        title: null,
        author: null,
        isbn: null,
        publishDate: null,
        subject: null
    };

    try {
        const { stdout } = await execAsync(`pdfinfo "${inputPath}"`, {
            timeout: 10000,
            maxBuffer: 1024 * 1024
        });

        const lines = stdout.split('\n');
        for (const line of lines) {
            const [key, ...valueParts] = line.split(':');
            const value = valueParts.join(':').trim();

            if (!value) continue;

            switch (key.trim().toLowerCase()) {
                case 'title':
                    metadata.title = value;
                    break;
                case 'author':
                    metadata.author = value;
                    break;
                case 'subject':
                    metadata.subject = value;
                    break;
                case 'keywords':
                    const isbnMatch = value.match(/(?:ISBN[:\s-]*)?(\d{10}|\d{13}|\d{3}[-\s]?\d{10})/i);
                    if (isbnMatch) {
                        metadata.isbn = isbnMatch[1].replace(/[-\s]/g, '');
                    }
                    break;
                case 'creationdate':
                case 'moddate':
                    if (!metadata.publishDate) {
                        const dateMatch = value.match(/D:(\d{4})(\d{2})(\d{2})/);
                        if (dateMatch) {
                            metadata.publishDate = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
                        }
                    }
                    break;
            }
        }
    } catch (e) {
        console.log('PDF metadata extraction failed:', e.message);
    }

    return metadata;
}

async function convert(inputPath, outputDir) {
    const basename = path.basename(inputPath, '.pdf');

    const pdfMetadata = await extractPdfMetadata(inputPath);
    console.log('PDF metadata:', pdfMetadata);

    const extractedToc = await extractTocFromPdf(inputPath);
    console.log('Extracted TOC entries:', extractedToc.length);

    // Generate cover image
    try {
        await execAsync(`pdftoppm -jpeg -f 1 -l 1 -scale-to 400 "${inputPath}" "${path.join(outputDir, 'cover')}"`, {
            timeout: 30000
        });
        const files = fs.readdirSync(outputDir);
        const coverFile = files.find(f => f.startsWith('cover-') && f.endsWith('.jpg'));
        if (coverFile) {
            fs.renameSync(path.join(outputDir, coverFile), path.join(outputDir, 'cover.jpg'));
            console.log('Cover image generated');
        }
    } catch (e) {
        console.log('Cover generation failed (non-fatal):', e.message);
    }

    // Convert PDF to HTML
    try {
        await execAsync(`pdftohtml -noframes "${inputPath}" "${path.join(outputDir, 'output')}"`, {
            timeout: 120000
        });
    } catch (e) {
        throw new Error(`PDF conversion failed: ${e.message}`);
    }

    const files = fs.readdirSync(outputDir);
    const htmlFile = files.find(f => f.endsWith('.html') && f !== 'content.html');

    if (!htmlFile) {
        throw new Error('PDF conversion produced no HTML output');
    }

    const rawHtml = fs.readFileSync(path.join(outputDir, htmlFile), 'utf-8');
    const $ = cheerio.load(rawHtml);

    let title = $('title').text().trim() || basename;
    if (title === 'output' || !title) {
        title = basename;
    }

    const bodyHtml = $('body').html() || '';
    const pageChunks = bodyHtml.split(/<hr\s*\/?>/i);

    const pages = [];

    pageChunks.forEach(chunk => {
        const $chunk = cheerio.load(`<div>${chunk}</div>`);

        const anchor = $chunk('a[name]').first();
        let pageNum = null;

        if (anchor.length > 0) {
            const name = anchor.attr('name');
            if (name && /^\d+$/.test(name)) {
                pageNum = parseInt(name);
            }
        }

        if (!pageNum) return;

        let textContent = $chunk('div').html() || '';

        textContent = textContent.replace(/<a[^>]*name=[^>]*><\/a>/gi, '');
        textContent = textContent.replace(/<img[^>]*>/gi, '');
        textContent = textContent.replace(/<br\s*\/?>/gi, '\n');
        const $text = cheerio.load(`<div>${textContent}</div>`);
        const rawText = $text('div').text();

        const lines = rawText.split('\n')
            .map(line => cleanText(line))
            .filter(line => line.length > 0)
            .filter(line => !isHeaderFooter(line));

        if (lines.length > 0) {
            pages.push({
                pageNum,
                lines
            });
        }
    });

    pages.sort((a, b) => a.pageNum - b.pageNum);

    const chaptersDir = path.join(outputDir, 'chapters');
    fs.mkdirSync(chaptersDir, { recursive: true });

    const PAGES_PER_CHAPTER = 10;
    const chapters = [];
    let toc = [];
    let chapterIndex = 0;

    for (let i = 0; i < pages.length; i += PAGES_PER_CHAPTER) {
        const chapterPages = pages.slice(i, i + PAGES_PER_CHAPTER);

        // Build chapter content WITHOUT sentence wrapping
        let chapterHtml = '';

        chapterPages.forEach(page => {
            chapterHtml += `<div class="page" id="page-${page.pageNum}"><h4>Page ${page.pageNum}</h4>\n`;

            let paragraph = [];

            page.lines.forEach(line => {
                paragraph.push(line);

                if (line.endsWith('.') || line.endsWith('!') || line.endsWith('?') || line.length < 40) {
                    if (paragraph.length > 0) {
                        const paraText = paragraph.join(' ').trim();
                        if (paraText.length > 0) {
                            chapterHtml += `<p>${escapeHtml(paraText)}</p>\n`;
                        }
                        paragraph = [];
                    }
                }
            });

            if (paragraph.length > 0) {
                const paraText = paragraph.join(' ').trim();
                if (paraText.length > 0) {
                    chapterHtml += `<p>${escapeHtml(paraText)}</p>\n`;
                }
            }

            chapterHtml += '</div>\n';
        });

        const startPage = chapterPages[0].pageNum;
        const endPage = chapterPages[chapterPages.length - 1].pageNum;
        const chapterTitle = chapterPages.length === 1
            ? `Page ${startPage}`
            : `Pages ${startPage}-${endPage}`;

        const fullChapterHtml = `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; line-height: 1.9; padding: 1em; }
        p { margin-bottom: 1.25em; }
        .page { margin-bottom: 2em; padding-bottom: 1em; border-bottom: 1px solid #eee; }
        .page h4 { color: #666; font-size: 0.9em; margin-bottom: 1em; }
        .sentence { transition: background-color 0.2s; }
        .sentence.highlight { background-color: #fff3cd; }
    </style>
</head>
<body>
${chapterHtml}
</body>
</html>`;

        const chapterFile = `chapter_${chapterIndex}.html`;
        fs.writeFileSync(path.join(chaptersDir, chapterFile), fullChapterHtml);

        chapters.push({
            index: chapterIndex,
            file: chapterFile,
            href: '',
            title: chapterTitle,
            startPage: startPage,
            endPage: endPage
        });

        chapterIndex++;
    }

    // Build TOC
    if (extractedToc.length > 0) {
        toc = nestNumberedChapters(extractedToc.map((entry, idx) => ({
            id: `toc-${idx}`,
            title: entry.title,
            href: `#page-${entry.pageNum}`,
            level: entry.level
        })));
    } else {
        toc = chapters.map((ch, idx) => ({
            id: `toc-${idx}`,
            title: ch.title,
            href: `#page-${ch.startPage}`,
            level: 0
        }));
    }

    if (chapters.length === 0) {
        const defaultHtml = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"></head>
<body><p>No readable text content found in this PDF.</p></body>
</html>`;
        fs.writeFileSync(path.join(chaptersDir, 'chapter_0.html'), defaultHtml);
        chapters.push({ index: 0, file: 'chapter_0.html', href: '', title: title });
    }

    fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(outputDir, 'toc.json'), JSON.stringify(toc, null, 2));

    fs.copyFileSync(
        path.join(chaptersDir, chapters[0].file),
        path.join(outputDir, 'content.html')
    );

    const metadata = {
        title: pdfMetadata.title || title,
        author: pdfMetadata.author || null,
        isbn: pdfMetadata.isbn || null,
        publishDate: pdfMetadata.publishDate || null,
        subject: pdfMetadata.subject || null
    };
    fs.writeFileSync(path.join(outputDir, 'metadata.json'), JSON.stringify(metadata, null, 2));

    return {
        title: metadata.title,
        author: metadata.author,
        isbn: metadata.isbn,
        publishDate: metadata.publishDate,
        toc,
        chapters,
        pageCount: pages.length
    };
}

module.exports = { convert };
