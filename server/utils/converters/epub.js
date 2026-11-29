const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const cheerio = require('cheerio');
const sentenceProcessor = require('../post-processing/sentenceProcessor');
const { step } = require('../progress');

// Count words in text (handles various whitespace and punctuation)
// Void elements: the only tags an HTML parser is happy to see written as
// `<br/>`. Everything else has to be expanded — see expandSelfClosing.
const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img',
    'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

/**
 * Turn `<span class="index-entry"/>` into `<span class="index-entry"></span>`.
 *
 * Chapters are parsed as XML (see below) but handed on as HTML, and cheerio's
 * XML serializer writes an empty element self-closed. An HTML parser ignores
 * that slash: the span stays open and swallows the rest of its paragraph. Packt
 * EPUBs put one of these markers in almost every paragraph, and a listing that
 * follows one ends up *inside* the span — where the sentence processor rebuilds
 * the whole span from its plain text and the <pre> is gone for good, its lines
 * glued into a blob of prose that no code detector can recognise.
 */
function expandSelfClosing(html) {
    return html.replace(/<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)\s*\/>/g,
        (match, tag, attrs) => VOID_ELEMENTS.has(tag.toLowerCase())
            ? match
            : `<${tag}${attrs}></${tag}>`);
}

function countWords(text) {
    if (!text) return 0;
    return text
        .replace(/<[^>]*>/g, ' ')  // Remove HTML tags
        .replace(/[^\w\s'-]/g, ' ') // Keep only words, spaces, apostrophes, hyphens
        .split(/\s+/)
        .filter(word => word.length > 0)
        .length;
}

async function convert(inputPath, outputDir) {
    step('Unpacking EPUB');
    const zip = new AdmZip(inputPath);

    // Extract all files
    zip.extractAllTo(outputDir, true);
    step('Reading metadata and table of contents');

    // Find and parse container.xml to get the OPF file path
    const containerPath = path.join(outputDir, 'META-INF', 'container.xml');
    let opfPath = '';
    let opfDir = '';

    if (fs.existsSync(containerPath)) {
        const containerXml = fs.readFileSync(containerPath, 'utf-8');
        const $container = cheerio.load(containerXml, { xmlMode: true });
        const rootfile = $container('rootfile').attr('full-path');
        if (rootfile) {
            opfPath = path.join(outputDir, rootfile);
            opfDir = path.dirname(opfPath);
        }
    }

    // Fallback: find any .opf file
    if (!opfPath || !fs.existsSync(opfPath)) {
        const findOpf = (dir) => {
            const files = fs.readdirSync(dir, { withFileTypes: true });
            for (const file of files) {
                const fullPath = path.join(dir, file.name);
                if (file.isDirectory()) {
                    const found = findOpf(fullPath);
                    if (found) return found;
                } else if (file.name.endsWith('.opf')) {
                    return fullPath;
                }
            }
            return null;
        };
        opfPath = findOpf(outputDir);
        opfDir = opfPath ? path.dirname(opfPath) : outputDir;
    }

    let title = path.basename(inputPath, '.epub');
    let author = '';
    let isbn = null;
    let publishDate = null;
    let publisher = null;
    // dc:description — the publisher's blurb. Often HTML, sometimes very long;
    // the library's hover preview wants a plain-text paragraph or two.
    let description = null;
    let toc = [];
    let spine = [];

    // Parse OPF file
    if (opfPath && fs.existsSync(opfPath)) {
        const opfXml = fs.readFileSync(opfPath, 'utf-8');
        const $opf = cheerio.load(opfXml, { xmlMode: true });

        // Get metadata
        title = $opf('dc\\:title, title').first().text() || title;
        author = $opf('dc\\:creator, creator').first().text() || '';
        publisher = $opf('dc\\:publisher, publisher').first().text() || null;
        const descRaw = $opf('dc\\:description, description').first().text();
        if (descRaw) {
            description = cheerio.load(descRaw).root().text()
                .replace(/\s+/g, ' ').trim().slice(0, 1200) || null;
        }

        // Get publication date
        const dateText = $opf('dc\\:date, date').first().text();
        if (dateText) {
            // Try to parse various date formats
            const dateMatch = dateText.match(/(\d{4})[-\/]?(\d{2})?[-\/]?(\d{2})?/);
            if (dateMatch) {
                publishDate = dateMatch[2]
                    ? `${dateMatch[1]}-${dateMatch[2]}${dateMatch[3] ? '-' + dateMatch[3] : ''}`
                    : dateMatch[1];
            }
        }

        // Get ISBN from identifier
        $opf('dc\\:identifier, identifier').each((i, el) => {
            const text = $opf(el).text();
            const scheme = $opf(el).attr('opf:scheme') || $opf(el).attr('scheme') || '';

            // Check if it's explicitly an ISBN
            if (scheme.toLowerCase() === 'isbn' || text.toLowerCase().includes('isbn')) {
                const isbnMatch = text.match(/(\d{10}|\d{13}|\d{3}[-\s]?\d{1,5}[-\s]?\d{1,7}[-\s]?\d{1,6}[-\s]?\d)/);
                if (isbnMatch) {
                    isbn = isbnMatch[1].replace(/[-\s]/g, '');
                }
            }
            // Also check for URN:ISBN format
            if (!isbn && text.includes('urn:isbn:')) {
                const urnMatch = text.match(/urn:isbn:(\d+)/i);
                if (urnMatch) {
                    isbn = urnMatch[1];
                }
            }
            // Check for plain ISBN-like numbers
            if (!isbn) {
                const plainMatch = text.match(/^(\d{10}|\d{13})$/);
                if (plainMatch) {
                    isbn = plainMatch[1];
                }
            }
        });

        // Get spine order
        const manifest = {};
        $opf('manifest item').each((i, el) => {
            const id = $opf(el).attr('id');
            const href = $opf(el).attr('href');
            const mediaType = $opf(el).attr('media-type');
            if (id && href) {
                manifest[id] = { href, mediaType };
            }
        });

        $opf('spine itemref').each((i, el) => {
            const idref = $opf(el).attr('idref');
            if (idref && manifest[idref]) {
                spine.push(manifest[idref].href);
            }
        });

        // Extract cover image
        // Method 1: Look for meta cover in metadata
        const coverMeta = $opf('meta[name="cover"]').attr('content');
        if (coverMeta && manifest[coverMeta]) {
            const coverHref = manifest[coverMeta].href;
            const coverSrc = path.join(opfDir, coverHref);
            if (fs.existsSync(coverSrc)) {
                const ext = path.extname(coverHref).toLowerCase();
                fs.copyFileSync(coverSrc, path.join(outputDir, `cover${ext}`));
                // Also copy as cover.jpg for consistency
                if (ext !== '.jpg' && ext !== '.jpeg') {
                    fs.copyFileSync(coverSrc, path.join(outputDir, 'cover.jpg'));
                }
                console.log('Cover extracted from meta');
            }
        }

        // Method 2: Look for item with id containing "cover" and image type
        if (!fs.existsSync(path.join(outputDir, 'cover.jpg'))) {
            for (const [id, item] of Object.entries(manifest)) {
                if (id.toLowerCase().includes('cover') && item.mediaType?.startsWith('image/')) {
                    const coverSrc = path.join(opfDir, item.href);
                    if (fs.existsSync(coverSrc)) {
                        const ext = path.extname(item.href).toLowerCase() || '.jpg';
                        fs.copyFileSync(coverSrc, path.join(outputDir, 'cover.jpg'));
                        console.log('Cover extracted from manifest item:', id);
                        break;
                    }
                }
            }
        }
    }

    // Method 3: Look for common cover image filenames
    if (!fs.existsSync(path.join(outputDir, 'cover.jpg'))) {
        const findCoverImage = (dir) => {
            try {
                const files = fs.readdirSync(dir, { withFileTypes: true });
                for (const file of files) {
                    const fullPath = path.join(dir, file.name);
                    if (file.isDirectory()) {
                        const found = findCoverImage(fullPath);
                        if (found) return found;
                    } else {
                        const lower = file.name.toLowerCase();
                        if ((lower.includes('cover') || lower.includes('title')) &&
                            (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png'))) {
                            return fullPath;
                        }
                    }
                }
            } catch {}
            return null;
        };

        const foundCover = findCoverImage(outputDir);
        if (foundCover) {
            fs.copyFileSync(foundCover, path.join(outputDir, 'cover.jpg'));
            console.log('Cover found by filename:', path.basename(foundCover));
        }
    }

    // Find and parse NCX (table of contents)
    const findNcx = (dir) => {
        const files = fs.readdirSync(dir, { withFileTypes: true });
        for (const file of files) {
            const fullPath = path.join(dir, file.name);
            if (file.isDirectory()) {
                const found = findNcx(fullPath);
                if (found) return found;
            } else if (file.name.endsWith('.ncx')) {
                return fullPath;
            }
        }
        return null;
    };

    const ncxPath = findNcx(outputDir);
    if (ncxPath) {
        const ncxXml = fs.readFileSync(ncxPath, 'utf-8');
        const $ncx = cheerio.load(ncxXml, { xmlMode: true });

        const parseNavPoints = (parent, level = 0) => {
            const items = [];
            parent.children('navPoint').each((i, el) => {
                const $el = $ncx(el);
                const navLabel = $el.children('navLabel').children('text').text();
                const content = $el.children('content').attr('src');

                const item = {
                    id: `toc-${items.length}-${level}`,
                    title: navLabel,
                    href: content,
                    level: level
                };

                // Parse children recursively
                const children = parseNavPoints($el, level + 1);
                if (children.length > 0) {
                    item.children = children;
                }

                items.push(item);
            });
            return items;
        };

        toc = parseNavPoints($ncx('navMap'));
    }

    // Also check for nav.xhtml (EPUB3)
    if (toc.length === 0) {
        const findNav = (dir) => {
            const files = fs.readdirSync(dir, { withFileTypes: true });
            for (const file of files) {
                const fullPath = path.join(dir, file.name);
                if (file.isDirectory()) {
                    const found = findNav(fullPath);
                    if (found) return found;
                } else if (file.name === 'nav.xhtml' || file.name === 'toc.xhtml') {
                    return fullPath;
                }
            }
            return null;
        };

        const navPath = findNav(outputDir);
        if (navPath) {
            const navHtml = fs.readFileSync(navPath, 'utf-8');
            const $nav = cheerio.load(navHtml);

            const parseNavList = ($ul, level = 0) => {
                const items = [];
                $ul.children('li').each((i, el) => {
                    const $el = $nav(el);
                    const $a = $el.children('a');
                    const navTitle = $a.text().trim();
                    const href = $a.attr('href');

                    if (navTitle && href) {
                        const item = {
                            id: `toc-${items.length}-${level}`,
                            title: navTitle,
                            href,
                            level
                        };

                        const $childUl = $el.children('ol, ul');
                        if ($childUl.length > 0) {
                            item.children = parseNavList($childUl, level + 1);
                        }

                        items.push(item);
                    }
                });
                return items;
            };

            const $tocNav = $nav('nav[epub\\:type="toc"], nav#toc, nav.toc');
            if ($tocNav.length > 0) {
                toc = parseNavList($tocNav.find('ol, ul').first());
            }
        }
    }

    // Create chapters directory
    const chaptersDir = path.join(outputDir, 'chapters');
    fs.mkdirSync(chaptersDir, { recursive: true });

    // Process each spine item as a chapter
    const chapters = [];
    let totalWordCount = 0;
    let totalSentenceCount = 0;
    let globalSentenceIndex = 0;

    for (let i = 0; i < spine.length; i++) {
        step(`Processing chapter ${i + 1}/${spine.length}`);
        const href = spine[i];
        const filePath = path.join(opfDir, href);

        if (fs.existsSync(filePath) && (href.endsWith('.html') || href.endsWith('.xhtml') || href.endsWith('.htm'))) {
            let html = fs.readFileSync(filePath, 'utf-8');
            // Parse chapter as XML: these are .xhtml files, and self-closing tags
            // are valid XHTML but under HTML parsing the "/>" is ignored, leaving
            // the element open so it swallows the following content as its text —
            // e.g. Kobo's <script src="../js/kobo.js"/> eats the whole chapter
            // body, and O'Reilly's <a data-type="indexterm"/> eats paragraphs.
            // XML mode self-closes them correctly; matches the OPF/NCX loads.
            const $ = cheerio.load(html, { xmlMode: true });

            // Strip O'Reilly index-entry anchors, keeping their contents.
            $('a[data-type="indexterm"]').each((_, el) => {
                $(el).replaceWith($(el).contents());
            });

            // Extract body content
            const bodyContent = expandSelfClosing($('body').html() || $.html());

            // Find chapter title from TOC or first heading
            let chapterTitle = `Chapter ${i + 1}`;
            const tocEntry = toc.find(t => t.href && t.href.split('#')[0] === href);
            if (tocEntry) {
                chapterTitle = tocEntry.title;
            } else {
                const h1 = $('h1, h2, h3').first().text();
                if (h1) chapterTitle = h1.substring(0, 100);
            }

            const rawChapterHtml = `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; line-height: 1.9; }
        p { margin-bottom: 1.25em; }
        .sentence { transition: background-color 0.2s; }
        .sentence.highlight { background-color: #fff3cd; }
        img { max-width: 100%; height: auto; }
    </style>
</head>
<body>
${bodyContent}
</body>
</html>`;

            // Process sentences using sentenceProcessor
            const processed = sentenceProcessor.processChapter(rawChapterHtml, i, globalSentenceIndex);
            const processedHtml = processed.html;
            const chapterSentences = processed.sentences;

            // Count words in the chapter
            const chapterWordCount = countWords(bodyContent);
            totalWordCount += chapterWordCount;
            totalSentenceCount += chapterSentences.length;

            // Update global sentence index for next chapter
            globalSentenceIndex += chapterSentences.length;

            const chapterFile = `chapter_${i}.html`;
            const sentencesFile = `sentences_${i}.json`;

            fs.writeFileSync(path.join(chaptersDir, chapterFile), processedHtml);
            fs.writeFileSync(path.join(chaptersDir, sentencesFile), JSON.stringify(chapterSentences, null, 2));

            chapters.push({
                index: i,
                file: chapterFile,
                sentencesFile: sentencesFile,
                href: href,
                title: chapterTitle,
                sentenceCount: chapterSentences.length,
                wordCount: chapterWordCount
            });
        }
    }

    // If no chapters from spine, create single chapter from all content
    if (chapters.length === 0) {
        const defaultHtml = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"></head>
<body><p>No readable content found.</p></body>
</html>`;
        fs.writeFileSync(path.join(chaptersDir, 'chapter_0.html'), defaultHtml);
        chapters.push({ index: 0, file: 'chapter_0.html', href: '', title: title });
    }

    // Save chapters manifest
    fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(outputDir, 'toc.json'), JSON.stringify(toc, null, 2));

    // Save metadata
    const metadata = { title, author, isbn, publishDate, publisher, description };
    fs.writeFileSync(path.join(outputDir, 'metadata.json'), JSON.stringify(metadata, null, 2));

    // Create initial content.html pointing to first chapter (for backwards compat)
    fs.writeFileSync(path.join(outputDir, 'content.html'),
        fs.readFileSync(path.join(chaptersDir, chapters[0].file), 'utf-8'));

    return {
        title,
        author,
        isbn,
        publishDate,
        publisher,
        description,
        toc,
        chapters,
        pageCount: chapters.length,
        totalSentences: totalSentenceCount,
        totalWords: totalWordCount
    };
}

module.exports = { convert, expandSelfClosing };
