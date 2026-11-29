// HTML converter: a saved web page or hand-written .html file → one chapter.
//
// The old path fed the file to the sentence processor whole, which put the
// <head> (meta, the text of every <script> and <style>) and the site's chrome —
// navigation, share buttons, comment widgets, footers — into the reader as
// content, wrapped as sentences and read aloud. A saved article is a whole
// page; only the article part of it is the book.
//
// So: find the element that actually holds the writing, throw away everything
// that is furniture, and hand back a body-only fragment shaped like the one the
// EPUB converter produces.

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');
const sentenceProcessor = require('../post-processing/sentenceProcessor');

// Elements that are never reading matter. <svg> goes because icon sprites are
// everywhere in modern page markup and each one would otherwise become a
// sentence; a real illustration in a saved article is an <img>.
const FURNITURE = [
    'script', 'style', 'noscript', 'iframe', 'template', 'link', 'meta',
    'form', 'button', 'input', 'select', 'textarea', 'label[for]',
    'canvas', 'svg', 'object', 'embed', 'dialog', 'audio', 'video',
    '[aria-hidden="true"]', '[hidden]'
].join(', ');

// Page chrome by landmark. A saved article keeps the whole site around it;
// these are what the site puts around the article, never the article.
const CHROME = [
    'nav', 'header', 'footer', 'aside',
    '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
    '[role="complementary"]', '[role="search"]'
].join(', ');

// …and by name, for the pages that mark none of the above up properly.
const CHROME_WORDS = /(^|[-_ ])(nav|navbar|menu|sidebar|topbar|masthead|breadcrumb|share|sharing|social|comment|comments|disqus|subscribe|newsletter|signup|cookie|consent|banner|popup|modal|promo|advert|advertisement|ads?|related|recirc|paywall|toolbar)([-_ ]|$)/i;

// Where the writing usually lives, best guess first. The first candidate with
// real text in it wins; `body` is the backstop.
const CONTENT_SELECTORS = [
    'article', 'main', '[role="main"]', '[itemprop="articleBody"]',
    '.post-content', '.entry-content', '.article-body', '.post-body',
    '#content', '.content'
];

const MIN_CONTENT_CHARS = 200;

/** Decode the file with the charset it declares, not always UTF-8. */
function readHtml(inputPath) {
    const buf = fs.readFileSync(inputPath);
    const head = buf.slice(0, 4096).toString('latin1');
    const m = head.match(/charset\s*=\s*["']?\s*([\w-]+)/i);
    const declared = (m ? m[1] : 'utf-8').toLowerCase();
    if (['iso-8859-1', 'latin1', 'windows-1252', 'cp1252'].includes(declared)) {
        return buf.toString('latin1');
    }
    return buf.toString('utf-8');
}

const textLen = ($el) => $el.text().replace(/\s+/g, ' ').trim().length;

const dropEllipsis = (t) => String(t || '').replace(/\s*[.…]{1,3}$/, '').trim();

/** Of the page's two titles, the one that was not cut short. */
function longerTitle(a, b) {
    const x = dropEllipsis(a), y = dropEllipsis(b);
    if (!x) return y || null;
    if (!y) return x || null;
    return y.length > x.length ? y : x;
}

/**
 * "Top 10 … | by Dr. Sanjay Kumar | Jul, 2026 | Medium" is a title, an author
 * and two pieces of site furniture. Split it when a segment says "by …", or
 * when there are enough segments that the tail can only be the site's; leave a
 * plain "Title | Site" alone rather than guess which half is the book.
 */
function splitTitle(raw) {
    const t = dropEllipsis(raw);
    if (!t) return { title: null, author: null };
    const parts = t.split(/\s+[|·–—]\s+/).map(p => p.trim()).filter(Boolean);
    if (parts.length < 2) return { title: t, author: null };
    let author = null;
    for (const p of parts.slice(1)) {
        const m = p.match(/^by\s+(.{2,60})$/i);
        if (m) { author = m[1].trim(); break; }
    }
    if (author || parts.length >= 3) return { title: parts[0], author };
    return { title: t, author: null };
}

/** The page's own address, so relative images and links still resolve. */
function baseUrl($) {
    const candidates = [
        $('base[href]').attr('href'),
        $('link[rel="canonical"]').attr('href'),
        $('meta[property="og:url"]').attr('content'),
        $('meta[property="twitter:url"]').attr('content')
    ];
    for (const c of candidates) {
        if (c && /^https?:\/\//i.test(c)) return c;
    }
    return null;
}

// Inline styles on a saved page are the site's design: its colours, its type,
// its column widths. They fight the reader's own theme (a hard-coded #292929
// on a dark page is unreadable) and none of it is the writing. Structure is a
// different matter — Medium and friends lay paragraphs out as `display: block`
// spans, so dropping the attribute wholesale would run the whole article
// together. Keep what shapes the text, drop what paints it.
const STYLE_KEEP = new Set([
    'display', 'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right',
    'margin-block-start', 'margin-block-end', 'margin-inline-start', 'margin-inline-end',
    'padding-left', 'padding-inline-start', 'text-align', 'text-indent', 'list-style',
    'list-style-type', 'white-space', 'font-style', 'font-weight', 'text-decoration',
    'vertical-align'
]);

function cleanInlineStyles($, $root) {
    $root.find('[style]').addBack('[style]').each((_, el) => {
        const kept = String($(el).attr('style') || '')
            .split(';')
            .map(d => d.trim())
            .filter(d => d.includes(':') && STYLE_KEEP.has(d.slice(0, d.indexOf(':')).trim().toLowerCase()));
        if (kept.length) $(el).attr('style', kept.join('; '));
        else $(el).removeAttr('style');
    });
}

function absolutize($, $root, base) {
    if (!base) return;
    const fix = (el, attr) => {
        const v = $(el).attr(attr);
        if (!v || /^(https?:|data:|mailto:|#)/i.test(v)) return;
        try { $(el).attr(attr, new URL(v, base).href); } catch { /* leave it */ }
    };
    $root.find('img[src], img[data-src]').each((_, el) => { fix(el, 'src'); fix(el, 'data-src'); });
    $root.find('a[href]').each((_, el) => fix(el, 'href'));
}

/**
 * The readable part of a page, as a body-only HTML fragment.
 * Pure: takes the file's HTML, gives back { html, title, author, publishDate }.
 */
function extractArticle(rawHtml) {
    const $ = cheerio.load(rawHtml, { decodeEntities: false });

    const meta = (sel, attr = 'content') => {
        const v = $(sel).first().attr(attr);
        return v ? v.trim() : null;
    };

    // og:title and <title> disagree often — an archiving service truncates one
    // of them ("… | by Dr. Sanjay …"), a CMS pads the other with the site name.
    // Take whichever says more.
    const rawTitle = longerTitle($('title').first().text().trim(), meta('meta[property="og:title"]'))
        || $('h1').first().text().trim()
        || null;
    const split = splitTitle(rawTitle);
    const title = split.title;
    const author = meta('meta[name="author"]')
        || meta('meta[property="article:author"]')
        || meta('meta[name="twitter:creator"]')
        || ($('[rel="author"]').first().text().trim() || null)
        || split.author;
    const publishedRaw = meta('meta[property="article:published_time"]')
        || meta('meta[name="date"]')
        || $('time[datetime]').first().attr('datetime');
    const publishDate = publishedRaw ? String(publishedRaw).slice(0, 10) : null;
    const description = meta('meta[name="description"]') || meta('meta[property="og:description"]');
    const base = baseUrl($);

    // Furniture first: a <script> inside the article would otherwise be
    // measured as text when picking the content root.
    $(FURNITURE).remove();

    let $root = null;
    for (const sel of CONTENT_SELECTORS) {
        const $c = $(sel).first();
        if ($c.length && textLen($c) >= MIN_CONTENT_CHARS) { $root = $c; break; }
    }
    const usedFallback = !$root;
    if (!$root) $root = $('body').first();
    if (!$root.length) $root = $.root();

    // Landmarks around the writing. Inside a chosen <article> these are the
    // article's own byline bar or share strip; in the body fallback they are
    // the site's.
    $root.find(CHROME).remove();
    $root.find('[class], [id]').each((_, el) => {
        const name = `${$(el).attr('class') || ''} ${$(el).attr('id') || ''}`;
        if (CHROME_WORDS.test(name)) $(el).remove();
    });

    // The sentence processor rebuilds a prose container from its text, so any
    // <img> sitting inside a <p> or <li> would be dropped with the rest of the
    // inline markup. Saved articles put pictures there all the time, so lift
    // them out into their own figure first.
    $root.find('p img, li img').each((_, el) => {
        const $img = $(el);
        const $holder = $img.closest('p, li');
        if (!$holder.length) return;
        $holder.after($('<figure></figure>').append($img.clone()));
        $img.remove();
    });

    cleanInlineStyles($, $root);
    absolutize($, $root, base);

    // The heading the page repeats above the article is often gone with the
    // header; put the title back so the chapter starts with its own name.
    let html = $root.html() || '';
    if (title && !$root.find('h1').length) {
        html = `<h1>${title.replace(/[<>]/g, '')}</h1>\n${html}`;
    }

    return { html, title, author, publishDate, description, usedFallback, base };
}

const countWords = (text) => text.replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length;

const CHAPTER_STYLE = `<style>
        body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; line-height: 1.9; }
        p { margin-bottom: 1.25em; }
        .sentence { transition: background-color 0.2s; }
        .sentence.highlight { background-color: #fff3cd; }
        img { max-width: 100%; height: auto; }
    </style>`;

/** The extracted article wrapped in the mini-document a chapter file is. */
function chapterDocument(bodyHtml) {
    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    ${CHAPTER_STYLE}
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

/**
 * Full conversion: writes chapters/, sentences, manifests — the same shape
 * every other converter leaves behind.
 */
async function convert(inputPath, outputDir) {
    const raw = readHtml(inputPath);
    const article = extractArticle(raw);
    const fileTitle = path.basename(inputPath, path.extname(inputPath));
    const title = article.title || fileTitle;

    const chaptersDir = path.join(outputDir, 'chapters');
    fs.mkdirSync(chaptersDir, { recursive: true });

    const processed = sentenceProcessor.processChapter(chapterDocument(article.html), 0, 0);
    fs.writeFileSync(path.join(chaptersDir, 'chapter_0.html'), processed.html);
    fs.writeFileSync(path.join(chaptersDir, 'sentences_0.json'),
        JSON.stringify(processed.sentences, null, 2));
    fs.writeFileSync(path.join(outputDir, 'content.html'), processed.html);

    const wordCount = countWords(article.html);
    const chapters = [{
        index: 0,
        file: 'chapter_0.html',
        sentencesFile: 'sentences_0.json',
        href: '',
        title,
        sentenceCount: processed.sentences.length,
        wordCount
    }];
    fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(outputDir, 'toc.json'), '[]');

    return {
        title,
        author: article.author || undefined,
        publishDate: article.publishDate || undefined,
        description: article.description || undefined,
        sourceUrl: article.base || undefined,
        chapters,
        toc: [],
        pageCount: 1,
        totalSentences: processed.sentences.length,
        totalWords: wordCount
    };
}

module.exports = { convert, extractArticle, chapterDocument, readHtml };
