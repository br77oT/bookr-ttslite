const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { promisify } = require('util');
const cheerio = require('cheerio');
const sentenceProcessor = require('../post-processing/sentenceProcessor');
const pageFurniture = require('../post-processing/pageFurniture');
const { rasterizeBlankedFigures, markPageImagePages } = require('./rasterize-bg');
const { extractPdfFigures } = require('./pdf-figures');
const { step } = require('../progress');

const execAsync = promisify(exec);

// Path to local pdf2htmlEX installation (created by install-pdf2htmlex.sh)
const LOCAL_PDF2HTMLEX = path.join(__dirname, '..', '..', 'pdf2htmlEX');
const LOCAL_PDF2HTMLEX_BIN = path.join(__dirname, '..', '..', 'pdf2htmlex-local', 'bin', 'pdf2htmlEX-wrapper');

function escapeHtml(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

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

// Convert Roman numerals to Arabic numbers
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

// Extract TOC from PDF text (reused from pdf.js)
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
                case 'pages':
                    metadata.pageCount = parseInt(value) || 0;
                    break;
            }
        }
    } catch (e) {
        console.log('PDF metadata extraction failed:', e.message);
    }

    return metadata;
}

// Extract TOC from pdf2htmlEX outline div
function extractTocFromOutline(htmlPath) {
    const toc = [];

    try {
        const content = fs.readFileSync(htmlPath, 'utf-8');
        // The main file is mostly base64 font data inside <style> (175 MB for a
        // 437-page code book); parsing all of it with cheerio exhausts the
        // worker's heap. The outline sits in <div id="sidebar"> ahead of
        // <div id="page-container">, so parse only that slice.
        const start = content.indexOf('id="outline"');
        if (start === -1) {
            console.log('No outline div found in pdf2htmlEX output');
            return toc;
        }
        const from = content.lastIndexOf('<div', start);
        let end = content.indexOf('id="page-container"', start);
        end = end === -1 ? content.length : content.lastIndexOf('<div', end);
        const $ = cheerio.load(content.slice(from, end));
        const outline = $('#outline');

        if (outline.length === 0) {
            console.log('No outline div found in pdf2htmlEX output');
            return toc;
        }

        // Recursively parse the nested ul/li structure
        function parseList(ul, level = 0) {
            ul.children('li').each((i, li) => {
                const $li = $(li);
                const $a = $li.children('a').first();

                if ($a.length > 0) {
                    const title = $a.text().trim();
                    const href = $a.attr('href') || '';

                    // Convert hex page ref (e.g., #pf1, #pfe, #pf102) to a
                    // decimal page number. Parent bookmarks (chapter/section
                    // headings) frequently have no destination of their own —
                    // pdf2htmlEX emits an empty href — so leave those unresolved
                    // (null) here and fill them in afterwards from their first
                    // child, rather than dumping every one of them on page 1.
                    const match = href.match(/#pf([0-9a-f]+)/i);
                    const pageNum = match ? parseInt(match[1], 16) : null;

                    toc.push({
                        id: `toc-${toc.length}`,
                        title,
                        pageNum,
                        level
                    });
                }

                // Check for nested ul
                const $nestedUl = $li.children('ul');
                if ($nestedUl.length > 0) {
                    parseList($nestedUl, level + 1);
                }
            });
        }

        const $rootUl = outline.children('ul');
        if ($rootUl.length > 0) {
            parseList($rootUl);
        }

        // Back-fill unresolved entries. The outline is a depth-first list, so
        // the next entry with a real page after an unresolved heading is that
        // heading's first child — the closest known start of its content. Walk
        // backwards carrying the nearest known page so a heading and its
        // page-less children all point at the first resolvable descendant.
        let nextKnownPage = null;
        for (let i = toc.length - 1; i >= 0; i--) {
            if (toc[i].pageNum != null) nextKnownPage = toc[i].pageNum;
            else if (nextKnownPage != null) toc[i].pageNum = nextKnownPage;
        }
        // Anything still unresolved (e.g. a trailing heading with no resolvable
        // descendant) falls back to page 1. Finalise the href and drop pageNum.
        for (const entry of toc) {
            entry.href = `#page-${entry.pageNum != null ? entry.pageNum : 1}`;
            delete entry.pageNum;
        }

        const unresolved = toc.filter(e => e.href === '#page-1').length;
        console.log(`Extracted ${toc.length} TOC entries from outline div` +
            (unresolved > 1 ? ` (${unresolved} without their own destination)` : ''));
    } catch (e) {
        console.log('Failed to extract TOC from outline:', e.message);
    }

    return toc;
}

// How much of the converted text is private-use glyph codes rather than
// characters — see the --tounicode retry below. Samples pages spread through
// the book; a cover or a plate page carries too little text to judge by.
function puaRatio(pagesDir, sample = 12) {
    let files;
    try {
        files = fs.readdirSync(pagesDir).filter(f => /^page-\d+\.html$/.test(f))
            .sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]));
    } catch { return 0; }
    if (!files.length) return 0;
    const stepBy = Math.max(1, Math.floor(files.length / sample));
    let pua = 0, total = 0;
    for (let i = 0; i < files.length; i += stepBy) {
        let text;
        try { text = fs.readFileSync(path.join(pagesDir, files[i]), 'utf-8'); } catch { continue; }
        text = text.replace(/<[^>]*>/g, '');
        for (const ch of text) {
            const c = ch.codePointAt(0);
            if (c >= 0xE000 && c <= 0xF8FF) pua++;
            if (c > 32) total++;
        }
    }
    return total ? pua / total : 0;
}

// Find pdf2htmlEX binary - check local install first, then system
async function findPdf2htmlEX() {
    // Check local installation first
    if (fs.existsSync(LOCAL_PDF2HTMLEX)) {
        try {
            await execAsync(`"${LOCAL_PDF2HTMLEX}" --version`, { timeout: 5000 });
            return LOCAL_PDF2HTMLEX;
        } catch {}
    }

    if (fs.existsSync(LOCAL_PDF2HTMLEX_BIN)) {
        try {
            await execAsync(`"${LOCAL_PDF2HTMLEX_BIN}" --version`, { timeout: 5000 });
            return LOCAL_PDF2HTMLEX_BIN;
        } catch {}
    }

    // Check system installation
    try {
        await execAsync('pdf2htmlEX --version', { timeout: 5000 });
        return 'pdf2htmlEX';
    } catch {}

    return null;
}

// Build the chapter HTML + sentence files from pdf2htmlEX's per-page output.
// Shared by the import and by scripts/rebuild-pdf-chapters.js, which re-runs
// this step over an already-imported book when the text clean-up changes
// (page furniture, hidden index anchors) — the pages/ directory keeps the raw
// converter output, so nothing needs re-converting.
//
// Returns { chapters, totalWordCount, totalSentenceCount }; writes
// chapters/chapter_N.html and chapters/sentences_N.json.
function buildChapters({ outputDir, pagesDir, chaptersDir, pageFiles, libraryBasePath }) {
    // Book-wide word frequencies, used to rejoin words hyphenated across
    // line breaks ("ref- erencing" -> "referencing") without mangling real
    // compounds ("acid-free").
    step('Analysing text');
    const vocab = sentenceProcessor.buildVocabulary(
        pageFiles.map(f => fs.readFileSync(path.join(pagesDir, f), 'utf-8')));

    // Detect running heads, footer lines, and hidden watermarks (e.g.
    // "Licensed to ..." positioned off the page box) so they don't get
    // extracted into TTS sentences. toc.json is written after this step, so
    // the TOC-title rule never applied during import; it stays off here so a
    // rebuild gives the same text — with it on, a section heading that opens
    // a page lands in the header zone and is dropped as a running head.
    const furnitureIndex = pageFurniture.buildFurnitureIndex(outputDir, { useToc: false });
    if (furnitureIndex.furniture.size > 0) {
        console.log(`Suppressing ${furnitureIndex.furniture.size} repeated page-furniture lines`);
    }

    // Group pages into chapters (10 pages per chapter)
    const PAGES_PER_CHAPTER = 10;
    const chapters = [];
    const totalPages = pageFiles.length;
    let totalWordCount = 0;
    let totalSentenceCount = 0;

    const totalChapters = Math.ceil(totalPages / PAGES_PER_CHAPTER);
    for (let i = 0; i < totalPages; i += PAGES_PER_CHAPTER) {
        const chapterIndex = Math.floor(i / PAGES_PER_CHAPTER);
        step(`Extracting sentences — chapter ${chapterIndex + 1}/${totalChapters}`);
        const startPage = i + 1;
        const endPage = Math.min(i + PAGES_PER_CHAPTER, totalPages);

        // Combine page HTML files into a single chapter file
        let combinedContent = '';

        for (let p = startPage; p <= endPage; p++) {
            const pageFile = `page-${p}.html`;
            const pagePath = path.join(pagesDir, pageFile);

            if (fs.existsSync(pagePath)) {
                // Page files are just div content, not full HTML
                let pageContent = fs.readFileSync(pagePath, 'utf-8');

                // Drop running heads / footers / hidden watermark lines
                pageContent = pageFurniture.stripFurniture(pageContent, furnitureIndex);

                // Fix image paths to use absolute URLs
                pageContent = pageContent.replace(/src="([^"]+\.(png|jpg|jpeg|gif|svg))"/gi, (match, src) => {
                    // Skip if already absolute
                    if (src.startsWith('/') || src.startsWith('http')) return match;
                    return `src="${libraryBasePath}/pages/${src}"`;
                });

                combinedContent += `\n<div class="page-container" id="page-${p}" data-page="${p}">
    <div class="page-marker">Page ${p}</div>
    ${pageContent}
</div>\n`;
            }
        }

        const chapterTitle = startPage === endPage
            ? `Page ${startPage}`
            : `Pages ${startPage}-${endPage}`;

        // Create chapter HTML with link to pdf2htmlEX CSS (absolute path)
        const chapterHtml = `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>${chapterTitle}</title>
    <link rel="stylesheet" href="${libraryBasePath}/pdf2htmlex.css">
    <style>
        /* Chapter-specific overrides */
        .page-container {
            margin-bottom: 2em;
            padding-bottom: 1em;
            border-bottom: 2px solid #eee;
            position: relative;
        }
        .page-marker {
            position: absolute;
            top: 0;
            right: 0;
            background: #f0f0f0;
            padding: 2px 8px;
            font-size: 0.8em;
            color: #666;
            border-radius: 0 0 0 4px;
            z-index: 10;
        }
        .sentence { transition: background-color 0.2s; }
        .sentence.highlight { background-color: #fff3cd; }
    </style>
</head>
<body>
${combinedContent}
</body>
</html>`;

        // Process sentences for TTS
        const processed = sentenceProcessor.processChapter(chapterHtml, chapterIndex, 0, { vocab });
        const processedHtml = processed.html;
        const chapterSentences = processed.sentences;

        // Count words in chapter
        const chapterWordCount = countWords(combinedContent);
        totalWordCount += chapterWordCount;
        totalSentenceCount += chapterSentences.length;

        const chapterFile = `chapter_${chapterIndex}.html`;
        const sentencesFile = `sentences_${chapterIndex}.json`;

        fs.writeFileSync(path.join(chaptersDir, chapterFile), processedHtml);
        fs.writeFileSync(path.join(chaptersDir, sentencesFile), JSON.stringify(chapterSentences, null, 2));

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
    }

    console.log(`Created ${chapters.length} chapters with sentence processing`);

    return { chapters, totalWordCount, totalSentenceCount };
}

// onPartial(result): called once the book is readable on disk (chapters +
// manifests written) but before the slow cosmetic tail (page-image re-render,
// TOC screenshots). Lets the caller register the book for "fast open".
async function convert(inputPath, outputDir, onPartial) {
    const basename = path.basename(inputPath, '.pdf');

    // Find pdf2htmlEX binary
    const pdf2htmlexBin = await findPdf2htmlEX();
    if (!pdf2htmlexBin) {
        throw new Error('pdf2htmlEX is not installed. Run ./install-pdf2htmlex.sh to install locally, or see https://github.com/pdf2htmlEX/pdf2htmlEX');
    }
    console.log('Using pdf2htmlEX:', pdf2htmlexBin);

    // Extract metadata from PDF
    step('Reading PDF metadata');
    const pdfMetadata = await extractPdfMetadata(inputPath);
    console.log('PDF metadata:', pdfMetadata);

    // Extract TOC from PDF text first
    step('Extracting table of contents');
    const extractedToc = await extractTocFromPdf(inputPath);
    console.log('Extracted TOC entries:', extractedToc.length);

    // Generate cover image from first page
    step('Generating cover image');
    try {
        await execAsync(`pdftoppm -jpeg -f 1 -l 1 -scale-to 400 "${inputPath}" "${path.join(outputDir, 'cover')}"`, {
            timeout: 30000
        });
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

    // Create pages directory for individual page HTML files
    const pagesDir = path.join(outputDir, 'pages');
    fs.mkdirSync(pagesDir, { recursive: true });

    // Convert PDF using pdf2htmlEX with split pages option
    // --split-pages 1 creates separate HTML for each page
    // --dest-dir specifies output directory
    // --embed-css 0 --embed-font 0 --embed-image 0 to keep resources separate
    console.log('Converting PDF with pdf2htmlEX (splitting pages)...');
    step('Converting pages to HTML (pdf2htmlEX)');

    // Time budget scales with the book. pdf2htmlEX runs at roughly 1-2 s/page
    // on this machine (a 424-page text-only book took ~11 min), so a flat
    // 5-minute cap used to kill it part-way through: the per-page files it had
    // written so far were taken as the whole book, the main HTML (which holds
    // the stylesheet and the outline) was never written, and the library got a
    // truncated book whose text rendered under an unstyled background image.
    const pageCount = pdfMetadata.pageCount || 0;
    const timeoutMs = Math.max(10 * 60 * 1000, pageCount * 10 * 1000);

    const runPdf2htmlEX = async (extraArgs) => {
        try {
            await execAsync(
                `"${pdf2htmlexBin}" --split-pages 1 ${extraArgs}--dest-dir "${pagesDir}" --embed-css 1 --embed-font 1 --embed-image 0 --page-filename "page-%d.html" "${inputPath}"`,
                {
                    timeout: timeoutMs,
                    maxBuffer: 10 * 1024 * 1024
                }
            );
        } catch (e) {
            if (e.killed || e.signal) {
                // Killed by the timeout (or externally). A partial page set is
                // not a book — fail the import rather than register a stub.
                throw new Error(`pdf2htmlEX was killed (${e.signal || 'timeout'}) after `
                    + `${Math.round(timeoutMs / 60000)} min on a ${pageCount || '?'}-page PDF`);
            }
            // pdf2htmlEX might output to stderr even on success
            console.log('pdf2htmlEX output:', e.message);
        }
    };

    await runPdf2htmlEX('');

    // Private-use glyph codes instead of text.
    //
    // When pdf2htmlEX decides a book's ToUnicode maps are unreliable (it only
    // does this once it has seen the whole document — the same page converted
    // on its own comes out fine) it falls back to a private-use mapping. The
    // page still *looks* right, because the embedded subset font draws the
    // right glyph for U+E7A4; but the text is no longer text. Nothing
    // downstream can use it: TTS reads nothing, search finds nothing, and the
    // sentences are skipped as empty.
    //
    // --tounicode 1 forces the PDF's own map to be used instead. Not the
    // default because a genuinely broken map then yields wrong letters rather
    // than obvious rubbish, so it is only worth it when the first pass came
    // out unreadable — measure, then retry.
    if (puaRatio(pagesDir) > 0.2) {
        console.log('pdf2htmlEX produced private-use glyph codes; retrying with --tounicode 1');
        step('Re-extracting text (broken font mapping)');
        await runPdf2htmlEX('--tounicode 1 ');
        const after = puaRatio(pagesDir);
        console.log(`  private-use text after retry: ${Math.round(after * 100)}%`);
    }

    // Find all generated page files
    const pageFiles = fs.readdirSync(pagesDir)
        .filter(f => f.match(/^page-\d+\.html$/))
        .sort((a, b) => {
            const numA = parseInt(a.match(/\d+/)[0]);
            const numB = parseInt(b.match(/\d+/)[0]);
            return numA - numB;
        });

    console.log(`Found ${pageFiles.length} page files`);

    if (pageFiles.length === 0) {
        // Fallback: check if pdf2htmlEX created a single file instead
        const allFiles = fs.readdirSync(pagesDir);
        const htmlFile = allFiles.find(f => f.endsWith('.html'));

        if (htmlFile) {
            console.log('pdf2htmlEX created single file, splitting manually...');
            // Read the single HTML and try to split by page markers
            const content = fs.readFileSync(path.join(pagesDir, htmlFile), 'utf-8');

            // pdf2htmlEX single file structure has page divs with id="pf1", "pf2", etc.
            const $ = cheerio.load(content);
            const pageDivs = $('[id^="pf"]');

            if (pageDivs.length > 0) {
                // Extract head content for reuse
                const headContent = $('head').html();

                pageDivs.each((i, div) => {
                    const pageNum = i + 1;
                    const pageHtml = $.html(div);
                    const fullPageHtml = `<!DOCTYPE html>
<html>
<head>${headContent}</head>
<body>
${pageHtml}
</body>
</html>`;
                    const pageFile = `page-${pageNum}.html`;
                    fs.writeFileSync(path.join(pagesDir, pageFile), fullPageHtml);
                    pageFiles.push(pageFile);
                });
                console.log(`Split into ${pageFiles.length} pages`);
            }
        }
    }

    if (pageFiles.length === 0) {
        throw new Error('pdf2htmlEX produced no page output');
    }

    // Create chapters directory
    const chaptersDir = path.join(outputDir, 'chapters');
    fs.mkdirSync(chaptersDir, { recursive: true });

    // Get book ID from output directory for absolute paths
    const bookId = path.basename(outputDir);
    const libraryBasePath = `/library/${encodeURIComponent(bookId)}`;

    // Extract CSS from main pdf2htmlEX output file and save to separate file.
    // pdf2htmlEX writes the main file last, so its absence means the run did
    // not finish; without its stylesheet the pages cannot be laid out at all.
    const mainHtmlFile = fs.readdirSync(pagesDir).find(f => f.endsWith('.html') && !f.startsWith('page-'));
    if (!mainHtmlFile) {
        throw new Error(`pdf2htmlEX did not finish: no main HTML in ${pagesDir} `
            + `(${pageFiles.length} of ${pageCount || '?'} pages written)`);
    }
    if (mainHtmlFile) {
        const mainHtml = fs.readFileSync(path.join(pagesDir, mainHtmlFile), 'utf-8');
        // Pull the <style> blocks out by scanning the string: the file can be
        // hundreds of MB of embedded fonts, and cheerio.load on the whole of
        // it ran the import worker out of heap.
        let pdf2htmlexStyles = '';
        const styleRe = /<style[^>]*>([\s\S]*?)<\/style>/gi;
        let m;
        while ((m = styleRe.exec(mainHtml)) !== null) {
            pdf2htmlexStyles += m[1] + '\n';
        }
        // Save to separate CSS file
        fs.writeFileSync(path.join(outputDir, 'pdf2htmlex.css'), pdf2htmlexStyles);
        console.log('Extracted pdf2htmlEX styles to pdf2htmlex.css');
    }

    const { chapters, totalWordCount, totalSentenceCount } =
        buildChapters({ outputDir, pagesDir, chaptersDir, pageFiles, libraryBasePath });
    const totalPages = pageFiles.length;

    // Try to extract TOC from pdf2htmlEX outline div first (mainHtmlFile already defined above)
    let toc = [];

    if (mainHtmlFile) {
        toc = extractTocFromOutline(path.join(pagesDir, mainHtmlFile));
    }

    // Fall back to text-based extraction if no outline TOC
    if (toc.length === 0 && extractedToc.length > 0) {
        toc = extractedToc.map((entry, idx) => ({
            id: `toc-${idx}`,
            title: entry.title,
            href: `#page-${entry.pageNum}`,
            level: entry.level
        }));
    }

    // Fall back to chapter-based TOC
    if (toc.length === 0) {
        toc = chapters.map((ch, idx) => ({
            id: `toc-${idx}`,
            title: ch.title,
            href: `#page-${ch.startPage}`,
            level: 0
        }));
    }

    // Save chapters and TOC
    fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(outputDir, 'toc.json'), JSON.stringify(toc, null, 2));

    // Create content.html (first chapter)
    if (chapters.length > 0) {
        fs.copyFileSync(
            path.join(chaptersDir, chapters[0].file),
            path.join(outputDir, 'content.html')
        );
    }

    // Save metadata
    const metadata = {
        title: pdfMetadata.title || basename,
        author: pdfMetadata.author || null,
        isbn: pdfMetadata.isbn || null,
        publishDate: pdfMetadata.publishDate || null,
        subject: pdfMetadata.subject || null,
        converter: 'pdf2htmlEX'
    };
    fs.writeFileSync(path.join(outputDir, 'metadata.json'), JSON.stringify(metadata, null, 2));

    // The book is readable from here on — chapters, sentences, TOC and
    // content.html are all on disk. Everything below (page-image re-render,
    // TOC screenshots) is cosmetic polish, so report the partial result now
    // and let the reader open the book while it runs.
    const baseResult = {
        title: metadata.title,
        author: metadata.author,
        isbn: metadata.isbn,
        publishDate: metadata.publishDate,
        toc,
        chapters,
        pageCount: totalPages,
        totalSentences: totalSentenceCount,
        totalWords: totalWordCount
    };
    if (onPartial) {
        try { onPartial({ ...baseResult, pageImageMode: false, pageImagePages: [], fixedLayout: true }); } catch (e) {
            console.log('onPartial failed (non-fatal):', e.message);
        }
    }

    // pdf2htmlEX's bundled renderer blanks out some embedded figures/screenshots
    // (empty boxes on the page). Those pages — and only those — are re-rendered
    // from the source PDF with poppler's pdftoppm, which handles them correctly.
    // A pdftoppm render bakes the page text into the raster, so each re-rendered
    // page is marked `page-image` and the reader hides its (now redundant) HTML
    // text; every other page keeps pdf2htmlEX's vector text and stays sharp at
    // any zoom. Runs after the partial report: it is the slowest stage, and it
    // only swaps bgXX.png files the chapters already reference.
    let pageImageMode = false;
    let pageImagePages = [];
    step('Re-rendering page images (figures)');
    try {
        const { pages: rastered, total } = rasterizeBlankedFigures(inputPath, pagesDir);
        pageImagePages = rastered;
        if (rastered.length > 0) {
            markPageImagePages(chaptersDir, chapters, rastered);
            // content.html is a copy of the first chapter — refresh it if that
            // chapter just gained a page-image marker.
            if (chapters.length > 0) {
                fs.copyFileSync(
                    path.join(chaptersDir, chapters[0].file),
                    path.join(outputDir, 'content.html')
                );
            }
            // Whole-book page-image mode is now only for the degenerate case
            // where every page had to be re-rendered.
            pageImageMode = rastered.length === total;
            console.log(`Re-rendered ${rastered.length}/${total} page backgrounds via pdftoppm` +
                (pageImageMode ? ' (whole-book page-image mode)' : ' (per-page)'));
        } else {
            console.log(`No blanked figures found in ${total} pages — keeping vector text throughout`);
        }
    } catch (e) {
        // Non-fatal: fall back to pdf2htmlEX's own backgrounds (text stays
        // visible, some figures may be blank) rather than failing the import.
        console.log('Background re-render failed (non-fatal):', e.message);
    }

    // Cut each figure out as an image of its own, for the reader's Beside
    // column — the page backgrounds only hold them flattened into the page.
    step('Extracting figures');
    try {
        const { found } = extractPdfFigures(inputPath, outputDir, chapters, libraryBasePath);
        console.log(`Extracted ${found} figures`);
    } catch (e) {
        // Non-fatal: the book reads the same, Beside just has no PDF figures.
        console.log('Figure extraction failed (non-fatal):', e.message);
    }

    // Generate screenshots for TOC pages
    step('Generating TOC screenshots');
    if (extractedToc.length > 0) {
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

        if (!tocPageNum) {
            const firstTocPage = extractedToc[0]?.pageNum || 1;
            tocPageNum = Math.max(1, Math.min(firstTocPage - 1, 6));
        }

        await generatePageScreenshot(tocPageNum, 'screenshot_toc');

        if (extractedToc[0]?.pageNum && extractedToc[0].pageNum > 0) {
            await generatePageScreenshot(extractedToc[0].pageNum, 'screenshot_toc1');
        } else if (extractedToc[1]?.pageNum && extractedToc[1].pageNum > 0) {
            await generatePageScreenshot(extractedToc[1].pageNum, 'screenshot_toc1');
        }

        if (extractedToc[2]?.pageNum && extractedToc[2].pageNum > 0) {
            await generatePageScreenshot(extractedToc[2].pageNum, 'screenshot_toc3');
        }

        const lastToc = extractedToc[extractedToc.length - 1];
        if (lastToc?.pageNum && lastToc.pageNum > 0) {
            await generatePageScreenshot(lastToc.pageNum, 'screenshot_toc_last');
        }
    }

    return { ...baseResult, pageImageMode, pageImagePages, fixedLayout: true };
}

module.exports = { convert, findPdf2htmlEX, buildChapters };
