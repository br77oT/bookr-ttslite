const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { promisify } = require('util');
const cheerio = require('cheerio');
const sentenceProcessor = require('../post-processing/sentenceProcessor');
const { step } = require('../progress');

const execAsync = promisify(exec);

// Count words in text
function countWords(text) {
    if (!text) return 0;
    return text
        .replace(/<[^>]*>/g, ' ')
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

// Clean up text: normalize whitespace, remove non-breaking spaces
function cleanText(text) {
    return text
        .replace(/\u00a0/g, ' ')  // non-breaking space
        .replace(/\s+/g, ' ')
        .trim();
}

// Check if line is likely a header/footer to skip
function isHeaderFooter(line) {
    const trimmed = line.trim();
    // Page numbers only
    if (/^\d+$/.test(trimmed) && trimmed.length < 5) return true;
    // Timestamps like "8/3/2009 4:11:26 PM"
    if (/\d{1,2}\/\d{1,2}\/\d{4}.*\d{1,2}:\d{2}/.test(trimmed)) return true;
    // File references like "1677_FM.indd viii"
    if (/^\w+\.indd\s+\w+$/i.test(trimmed)) return true;
    return false;
}

// Convert Roman numerals to Arabic numbers
function romanToArabic(roman) {
    if (!roman) return null;
    const romanNumerals = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
    const str = roman.toLowerCase();
    let result = 0;
    for (let i = 0; i < str.length; i++) {
        const current = romanNumerals[str[i]];
        const next = romanNumerals[str[i + 1]];
        if (!current) return null; // Invalid Roman numeral
        if (next && current < next) {
            result -= current;
        } else {
            result += current;
        }
    }
    return result > 0 ? result : null;
}

// Check if string is a valid Roman numeral
function isRomanNumeral(str) {
    return /^[ivxlcdm]+$/i.test(str);
}

// Extract TOC from PDF text
async function extractTocFromPdf(inputPath) {
    const tocEntries = [];

    try {
        // Extract first 15 pages as text to find TOC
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

            // Detect start of TOC
            if (/^contents?$/i.test(line)) {
                inToc = true;
                continue;
            }

            // Detect end of TOC:
            // 1. Biographical text (long lines without dots)
            // 2. Chapter content beginning
            // 3. More than 100 lines (TOCs are typically shorter)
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

        // Parse TOC: look for lines with numbered chapters or "Part" headers
        // Page numbers can be at end of line or on a separate line
        let pendingEntry = null;

        for (let i = 0; i < tocLines.length; i++) {
            const line = tocLines[i].trim();
            if (!line) continue;

            // Skip roman numerals, page markers, book title
            if (/^[ivxlcdm]+$/i.test(line)) continue;
            if (/darker side of travel/i.test(line) && !line.includes('..')) continue;

            // Part header with page number: "Part 1: Dark Tourism . . . 3"
            const partWithPageMatch = line.match(/^Part\s+(\d+)\s*[:\s]\s*(.+?)\s+\.[\s.]+(\d+)$/i);
            if (partWithPageMatch) {
                const title = `Part ${partWithPageMatch[1]}: ${partWithPageMatch[2].trim()}`;
                const pageNum = parseInt(partWithPageMatch[3]);
                tocEntries.push({ title, pageNum, level: 0 });
                continue;
            }

            // Part header without page number - skip it (it's just a section divider)
            const partHeaderOnly = line.match(/^Part\s+(\d+)\s*[:\s]\s*(.+)$/i);
            if (partHeaderOnly && !line.includes('...') && !line.includes('. .')) {
                // This is just a section header, not a TOC entry - skip it
                continue;
            }

            // Numbered chapter with dots and page: "3 Dark Tourism . . . 39"
            // Dots can be spaced (. . .) or consecutive (...)
            const fullMatch = line.match(/^(\d+)\s+(.+?)\s+\.[\s.]+(\d+)$/);
            if (fullMatch) {
                const chapterNum = parseInt(fullMatch[1]);
                // Skip if chapter number is unreasonable (likely body text)
                if (chapterNum > 50) continue;

                const title = fullMatch[1] + ' ' + fullMatch[2].replace(/[\s.]+$/, '').trim();
                const pageNum = parseInt(fullMatch[3]);
                pendingEntry = null;
                tocEntries.push({ title, pageNum, level: 1 });
                continue;
            }

            // Continuation line with dots and page: "in Contemporary Society . . . 23"
            const contMatch = line.match(/^(.+?)\s+\.[\s.]+(\d+)$/);
            if (contMatch && pendingEntry) {
                const title = pendingEntry.title + ' ' + contMatch[1].trim();
                const pageNum = parseInt(contMatch[2]);
                tocEntries.push({ title: title.replace(/\s+/g, ' '), pageNum, level: 1 });
                pendingEntry = null;
                continue;
            }

            // Numbered chapter start without page (multi-line): "1 Shedding Light..."
            const chapterStart = line.match(/^(\d+)\s+(.+?)(\.{2,})?$/);
            if (chapterStart && parseInt(chapterStart[1]) <= 50) {
                pendingEntry = {
                    title: chapterStart[1] + ' ' + chapterStart[2].replace(/[\s.]+$/, '').trim(),
                    level: 1
                };
                continue;
            }

            // Standalone page number after a pending entry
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

            // Generic entry with dots and page (Arabic): "References . . . 252"
            const genericMatch = line.match(/^([A-Z][^.]+?)\s+\.[\s.]+(\d+)$/i);
            if (genericMatch && !genericMatch[1].match(/^\d/)) {
                const title = genericMatch[1].trim();
                const pageNum = parseInt(genericMatch[2]);
                if (pageNum > 0 && title.length >= 3) {
                    tocEntries.push({ title, pageNum, level: 1 });
                }
                continue;
            }

            // Generic entry with dots and Roman numeral page: "Contributors . . . vii"
            const romanMatch = line.match(/^([A-Z][^.]+?)\s+\.[\s.]+([ivxlcdm]+)$/i);
            if (romanMatch && !romanMatch[1].match(/^\d/)) {
                const title = romanMatch[1].trim();
                const pageNum = romanToArabic(romanMatch[2]);
                if (pageNum && title.length >= 3) {
                    // Use negative page numbers for front matter (Roman numerals)
                    tocEntries.push({ title, pageNum: -pageNum, level: 1, isFrontMatter: true });
                }
            }
        }

        // Sort by page number, then by level (parts before chapters)
        tocEntries.sort((a, b) => {
            if (a.pageNum !== b.pageNum) return a.pageNum - b.pageNum;
            return a.level - b.level;
        });

        // Remove exact duplicates (same title)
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

// Extract metadata from PDF using pdfinfo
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
                    // Look for ISBN in keywords (10 or 13 digit numbers)
                    const isbnMatch = value.match(/(?:ISBN[:\s-]*)?(\d{10}|\d{13}|\d{3}[-\s]?\d{10})/i);
                    if (isbnMatch) {
                        metadata.isbn = isbnMatch[1].replace(/[-\s]/g, '');
                    }
                    break;
                case 'creationdate':
                case 'moddate':
                    // Parse PDF date format: D:YYYYMMDDHHmmSS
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

    // Extract metadata from PDF
    step('Reading PDF metadata');
    const pdfMetadata = await extractPdfMetadata(inputPath);
    console.log('PDF metadata:', pdfMetadata);

    // Extract TOC from PDF text first
    step('Extracting table of contents');
    const extractedToc = await extractTocFromPdf(inputPath);
    console.log('Extracted TOC entries:', extractedToc.length);

    // Generate cover image from first page
    try {
        await execAsync(`pdftoppm -jpeg -f 1 -l 1 -scale-to 400 "${inputPath}" "${path.join(outputDir, 'cover')}"`, {
            timeout: 30000
        });
        // pdftoppm adds suffix like -1 or -001, find and rename to cover.jpg
        const coverFinal = path.join(outputDir, 'cover.jpg');
        const files = fs.readdirSync(outputDir);
        const coverFile = files.find(f => f.startsWith('cover-') && f.endsWith('.jpg'));
        if (coverFile) {
            fs.renameSync(path.join(outputDir, coverFile), coverFinal);
            console.log('Cover image generated');
        }
    } catch (e) {
        console.log('Cover generation failed (non-fatal):', e.message);
    }

    // Helper function to generate page screenshot
    async function generatePageScreenshot(pageNum, outputName) {
        try {
            const prefix = path.join(outputDir, outputName);
            await execAsync(`pdftoppm -jpeg -f ${pageNum} -l ${pageNum} -scale-to 600 "${inputPath}" "${prefix}"`, {
                timeout: 30000
            });
            // Find and rename the generated file
            const files = fs.readdirSync(outputDir);
            const genFile = files.find(f => f.startsWith(outputName + '-') && f.endsWith('.jpg'));
            if (genFile) {
                fs.renameSync(path.join(outputDir, genFile), path.join(outputDir, outputName + '.jpg'));
                console.log(`Screenshot generated: ${outputName}.jpg (page ${pageNum})`);
                return true;
            }
        } catch (e) {
            console.log(`Screenshot generation failed for ${outputName}:`, e.message);
        }
        return false;
    }

    // Convert PDF to HTML
    step('Converting PDF to HTML (pdftohtml)');
    try {
        await execAsync(`pdftohtml -noframes "${inputPath}" "${path.join(outputDir, 'output')}"`, {
            timeout: 120000
        });
    } catch (e) {
        throw new Error(`PDF conversion failed: ${e.message}`);
    }

    // Find the generated HTML file
    const files = fs.readdirSync(outputDir);
    const htmlFile = files.find(f => f.endsWith('.html') && f !== 'content.html');

    if (!htmlFile) {
        throw new Error('PDF conversion produced no HTML output');
    }

    const rawHtml = fs.readFileSync(path.join(outputDir, htmlFile), 'utf-8');
    const $ = cheerio.load(rawHtml);

    // Extract title
    let title = $('title').text().trim() || basename;
    if (title === 'output' || !title) {
        title = basename;
    }

    // pdftohtml -noframes output structure:
    // <a name=N></a> marks page N start
    // Content follows as text/HTML with <br/> between lines
    // <hr/> separates pages

    // Split the body HTML by <hr> to get pages
    const bodyHtml = $('body').html() || '';
    const pageChunks = bodyHtml.split(/<hr\s*\/?>/i);

    const pages = [];

    pageChunks.forEach(chunk => {
        const $chunk = cheerio.load(`<div>${chunk}</div>`);

        // Find page number from anchor
        const anchor = $chunk('a[name]').first();
        let pageNum = null;

        if (anchor.length > 0) {
            const name = anchor.attr('name');
            if (name && /^\d+$/.test(name)) {
                pageNum = parseInt(name);
            }
        }

        if (!pageNum) return;

        // Get all text content, splitting by <br>
        // Replace br tags with newlines, then split
        let textContent = $chunk('div').html() || '';

        // Remove the anchor tag itself
        textContent = textContent.replace(/<a[^>]*name=[^>]*><\/a>/gi, '');
        // Remove image tags
        textContent = textContent.replace(/<img[^>]*>/gi, '');
        // Replace br tags with newlines
        textContent = textContent.replace(/<br\s*\/?>/gi, '\n');
        // Convert remaining HTML to text
        const $text = cheerio.load(`<div>${textContent}</div>`);
        const rawText = $text('div').text();

        // Split into lines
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

    // Sort pages by page number
    pages.sort((a, b) => a.pageNum - b.pageNum);

    // Build chapters - group pages
    const chaptersDir = path.join(outputDir, 'chapters');
    fs.mkdirSync(chaptersDir, { recursive: true });

    // Group pages into chapters (10 pages per chapter for large PDFs)
    const PAGES_PER_CHAPTER = 10;
    const chapters = [];
    let toc = [];
    let chapterIndex = 0;
    let totalWordCount = 0;
    let totalSentenceCount = 0;

    for (let i = 0; i < pages.length; i += PAGES_PER_CHAPTER) {
        const chapterPages = pages.slice(i, i + PAGES_PER_CHAPTER);

        // Build chapter content
        let chapterHtml = '';
        let chapterWordCount = 0;

        chapterPages.forEach(page => {
            chapterHtml += `<div class="page" id="page-${page.pageNum}"><h4>Page ${page.pageNum}</h4>\n`;

            // Group lines into paragraphs
            let paragraph = [];

            page.lines.forEach(line => {
                paragraph.push(line);

                // If line ends with sentence-ending punctuation, or is short, end paragraph
                if (line.endsWith('.') || line.endsWith('!') || line.endsWith('?') || line.length < 40) {
                    if (paragraph.length > 0) {
                        const paraText = paragraph.join(' ').trim();
                        if (paraText.length > 0) {
                            // Count words in this paragraph. Sentence splitting +
                            // wrapping is done downstream by sentenceProcessor, so
                            // the output matches every other converter (data-sentence
                            // spans + sentences_N.json the reader/TTS rely on).
                            chapterWordCount += countWords(paraText);
                            chapterHtml += `<p>${escapeHtml(paraText)}</p>\n`;
                        }
                        paragraph = [];
                    }
                }
            });

            // Remaining paragraph
            if (paragraph.length > 0) {
                const paraText = paragraph.join(' ').trim();
                if (paraText.length > 0) {
                    chapterWordCount += countWords(paraText);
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

        // Run the plain paragraph HTML through the shared sentence processor so
        // the reflow output carries the same data-sentence spans + sentences_N.json
        // as pdf2htmlEX/EPUB books — required for TTS, highlighting, and notes.
        const processed = sentenceProcessor.processChapter(fullChapterHtml, chapterIndex, 0);
        const chapterSentences = processed.sentences || [];

        const chapterFile = `chapter_${chapterIndex}.html`;
        const sentencesFile = `sentences_${chapterIndex}.json`;
        fs.writeFileSync(path.join(chaptersDir, chapterFile), processed.html);
        fs.writeFileSync(path.join(chaptersDir, sentencesFile), JSON.stringify(chapterSentences, null, 2));

        // Update totals
        totalWordCount += chapterWordCount;
        totalSentenceCount += chapterSentences.length;

        chapters.push({
            index: chapterIndex,
            file: chapterFile,
            sentencesFile: sentencesFile,
            href: '',
            title: chapterTitle,
            startPage: startPage,
            endPage: endPage,
            sentenceCount: chapterSentences.length,
            wordCount: chapterWordCount
        });

        chapterIndex++;
    }

    // Build TOC from extracted entries, or fall back to page-range based
    if (extractedToc.length > 0) {
        toc = extractedToc.map((entry, idx) => ({
            id: `toc-${idx}`,
            title: entry.title,
            href: `#page-${entry.pageNum}`,
            level: entry.level
        }));
    } else {
        // Fallback: use page ranges as TOC
        toc = chapters.map((ch, idx) => ({
            id: `toc-${idx}`,
            title: ch.title,
            href: `#page-${ch.startPage}`,
            level: 0
        }));
    }

    // If no chapters were created, create a single empty chapter
    if (chapters.length === 0) {
        const defaultHtml = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"></head>
<body><p>No readable text content found in this PDF.</p></body>
</html>`;
        fs.writeFileSync(path.join(chaptersDir, 'chapter_0.html'), defaultHtml);
        chapters.push({ index: 0, file: 'chapter_0.html', href: '', title: title });
    }

    // Save chapters and TOC
    fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(outputDir, 'toc.json'), JSON.stringify(toc, null, 2));

    // Create content.html (first chapter)
    fs.copyFileSync(
        path.join(chaptersDir, chapters[0].file),
        path.join(outputDir, 'content.html')
    );

    // Generate screenshots for TOC pages (for PDFs with extracted TOC)
    if (extractedToc.length > 0) {
        // Find the actual TOC page by searching for "Contents" in first 15 pages
        let tocPageNum = null;
        try {
            for (let p = 1; p <= 15; p++) {
                const { stdout } = await execAsync(`pdftotext -f ${p} -l ${p} "${inputPath}" - 2>/dev/null`, {
                    timeout: 5000
                });
                if (/^contents$/im.test(stdout)) {
                    tocPageNum = p;
                    console.log(`Found TOC page at page ${p}`);
                    break;
                }
            }
        } catch (e) {
            console.log('TOC page search failed:', e.message);
        }

        // Fallback: estimate TOC page location
        if (!tocPageNum) {
            const firstTocPage = extractedToc[0]?.pageNum || 1;
            tocPageNum = Math.max(1, Math.min(firstTocPage - 1, 6)); // Usually page before first chapter or around page 6
        }

        await generatePageScreenshot(tocPageNum, 'screenshot_toc');

        // Screenshot of 1st TOC item page (skip if front matter with negative page)
        if (extractedToc[0]?.pageNum && extractedToc[0].pageNum > 0) {
            await generatePageScreenshot(extractedToc[0].pageNum, 'screenshot_toc1');
        } else if (extractedToc[1]?.pageNum && extractedToc[1].pageNum > 0) {
            // Fallback to 2nd item if 1st is front matter
            await generatePageScreenshot(extractedToc[1].pageNum, 'screenshot_toc1');
        }

        // Screenshot of 3rd TOC item page
        if (extractedToc[2]?.pageNum && extractedToc[2].pageNum > 0) {
            await generatePageScreenshot(extractedToc[2].pageNum, 'screenshot_toc3');
        }

        // Screenshot of last TOC item page
        const lastToc = extractedToc[extractedToc.length - 1];
        if (lastToc?.pageNum && lastToc.pageNum > 0) {
            await generatePageScreenshot(lastToc.pageNum, 'screenshot_toc_last');
        }
    }

    // Save metadata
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
        pageCount: pages.length,
        totalSentences: totalSentenceCount,
        totalWords: totalWordCount
    };
}

module.exports = { convert };
