/**
 * EPUB to HTML Converter (Raw - no sentence processing)
 *
 * Extracts EPUB content and converts chapters to clean HTML.
 * Sentence processing is handled separately by the unified converter.
 */

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const cheerio = require('cheerio');
const { expandSelfClosing } = require('./epub');

async function convert(inputPath, outputDir) {
    const zip = new AdmZip(inputPath);

    // Extract all files
    zip.extractAllTo(outputDir, true);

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

            if (scheme.toLowerCase() === 'isbn' || text.toLowerCase().includes('isbn')) {
                const isbnMatch = text.match(/(\d{10}|\d{13}|\d{3}[-\s]?\d{1,5}[-\s]?\d{1,7}[-\s]?\d{1,6}[-\s]?\d)/);
                if (isbnMatch) {
                    isbn = isbnMatch[1].replace(/[-\s]/g, '');
                }
            }
            if (!isbn && text.includes('urn:isbn:')) {
                const urnMatch = text.match(/urn:isbn:(\d+)/i);
                if (urnMatch) {
                    isbn = urnMatch[1];
                }
            }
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
        const coverMeta = $opf('meta[name="cover"]').attr('content');
        if (coverMeta && manifest[coverMeta]) {
            const coverHref = manifest[coverMeta].href;
            const coverSrc = path.join(opfDir, coverHref);
            if (fs.existsSync(coverSrc)) {
                const ext = path.extname(coverHref).toLowerCase();
                fs.copyFileSync(coverSrc, path.join(outputDir, `cover${ext}`));
                if (ext !== '.jpg' && ext !== '.jpeg') {
                    fs.copyFileSync(coverSrc, path.join(outputDir, 'cover.jpg'));
                }
                console.log('Cover extracted from meta');
            }
        }

        // Look for item with id containing "cover" and image type
        if (!fs.existsSync(path.join(outputDir, 'cover.jpg'))) {
            for (const [id, item] of Object.entries(manifest)) {
                if (id.toLowerCase().includes('cover') && item.mediaType?.startsWith('image/')) {
                    const coverSrc = path.join(opfDir, item.href);
                    if (fs.existsSync(coverSrc)) {
                        fs.copyFileSync(coverSrc, path.join(outputDir, 'cover.jpg'));
                        console.log('Cover extracted from manifest item:', id);
                        break;
                    }
                }
            }
        }
    }

    // Look for common cover image filenames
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

    // Process each spine item as a chapter (without sentence wrapping)
    const chapters = [];

    for (let i = 0; i < spine.length; i++) {
        const href = spine[i];
        const filePath = path.join(opfDir, href);

        if (fs.existsSync(filePath) && (href.endsWith('.html') || href.endsWith('.xhtml') || href.endsWith('.htm'))) {
            let html = fs.readFileSync(filePath, 'utf-8');
            // Parse chapter as XML: these are .xhtml files, and self-closing tags
            // like Kobo's <script src="../js/kobo.js"/> are valid XHTML but under
            // HTML parsing the "/>" is ignored, leaving the <script> open so it
            // swallows the whole chapter body as script text (empty sentences).
            // Matches the container/OPF/NCX loads above, which also use xmlMode.
            const $ = cheerio.load(html, { xmlMode: true });

            // Extract body content (no sentence wrapping - that's done later).
            // Self-closing empties are expanded on the way out: the XML
            // serializer writes `<span class="x"/>`, which an HTML parser reads
            // as an open span that swallows the rest of the paragraph (see
            // expandSelfClosing in epub.js).
            const bodyContent = expandSelfClosing($('body').html() || $.html());

            // Find chapter title from TOC or first heading
            let chapterTitle = `Chapter ${i + 1}`;
            const tocEntry = toc.find(t => t.href && t.href.split('#')[0] === href);
            if (tocEntry) {
                chapterTitle = tocEntry.title;
            } else {
                // Fall back to the chapter's first heading. Headings often put
                // the chapter number and title in separate spans split by a
                // <br> (e.g. "CHAPTER 1" <br> "Introduction to…"); .text()
                // would fuse them into "CHAPTER 1Introduction to…", so turn
                // line breaks into spaces and collapse whitespace first.
                const $h = $('h1, h2, h3').first();
                $h.find('br').replaceWith(' ');
                const h1 = $h.text().replace(/\s+/g, ' ').trim();
                if (h1) chapterTitle = h1.substring(0, 100);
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
        img { max-width: 100%; height: auto; }
    </style>
</head>
<body>
${bodyContent}
</body>
</html>`;

            const chapterFile = `chapter_${i}.html`;
            fs.writeFileSync(path.join(chaptersDir, chapterFile), chapterHtml);

            chapters.push({
                index: i,
                file: chapterFile,
                href: href,
                title: chapterTitle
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

    // Create initial content.html pointing to first chapter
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
        pageCount: chapters.length
    };
}

module.exports = { convert };
