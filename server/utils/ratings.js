/**
 * Public ratings for a book: Goodreads and Amazon, looked up by ISBN when
 * the book has one and by title + author otherwise.
 *
 * Both sites are fetched as plain pages — neither offers a free API — and
 * the numbers are regexed out of the HTML. When Amazon answers with its bot
 * wall the page is loaded again through ChromeRip's real Chromium window
 * (the one SearchImagesMCP keeps alive), which Amazon does not challenge.
 * That fallback is optional: with ChromeRip down the lookup just reports
 * nothing for that source.
 *
 *   lookupRatings({ isbn, title, author })
 *     → { goodreads: { rating, count, url } | null,
 *         amazon:    { rating, count, url } | null,
 *         fetchedAt }
 */

const UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
const CHROMERIP_URL = process.env.CHROMERIP_URL || 'ws://127.0.0.1:8377';
const CHROMERIP_BROWSER = process.env.CHROMERIP_BROWSER || 'searchimages';
const FETCH_TIMEOUT_MS = 20_000;
const CAPTURE_TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------- ISBN

/** Digits (and a trailing X) only; '' unless the value is a 10 or 13 character ISBN with a valid check digit. */
function normalizeIsbn(raw) {
    const s = String(raw || '').toUpperCase().replace(/[^0-9X]/g, '');
    if (s.length === 13 && /^97[89]\d{10}$/.test(s)) {
        const sum = [...s].reduce((acc, ch, i) => acc + Number(ch) * (i % 2 ? 3 : 1), 0);
        return sum % 10 === 0 ? s : '';
    }
    if (s.length === 10 && /^\d{9}[\dX]$/.test(s)) {
        const sum = [...s].reduce((acc, ch, i) => acc + (ch === 'X' ? 10 : Number(ch)) * (10 - i), 0);
        return sum % 11 === 0 ? s : '';
    }
    return '';
}

/** An ISBN buried in free text — a title or filename like "ISBN0807821136.pdf" or "978-1-4920-5635-5". */
function findIsbn(text) {
    const re = /(?:97[89][-\s]?)?(?:\d[-\s]?){9}[\dX]/gi;
    for (const m of String(text || '').match(re) || []) {
        const isbn = normalizeIsbn(m);
        if (isbn) return isbn;
    }
    return '';
}

/** Titles that are really filenames carry nothing worth searching for. */
function cleanTitle(title) {
    const t = String(title || '').trim().replace(/\.(pdf|epub|mobi|azw3?|txt|html?)$/i, '');
    return /^isbn[\s_-]*[\dX-]+$/i.test(t) ? '' : t;
}

/** Amazon's /dp/ path takes the ISBN-10 (the ASIN of a print book). 979- ISBNs have no ISBN-10. */
function isbn10(isbn) {
    if (isbn.length === 10) return isbn;
    if (!isbn.startsWith('978')) return '';
    const core = isbn.slice(3, 12);
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += (10 - i) * Number(core[i]);
    const check = (11 - (sum % 11)) % 11;
    return core + (check === 10 ? 'X' : String(check));
}

// ---------------------------------------------------------------- fetching

async function fetchPage(url, extraHeaders = {}) {
    const r = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...extraHeaders },
        redirect: 'follow',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    return { status: r.status, url: r.url, html: r.ok ? await r.text() : '' };
}

/** One page load through ChromeRip's Chromium. Rejects when ChromeRip is not running. */
function chromeCapture(url, { waitMs = 1500 } = {}) {
    return new Promise((resolve, reject) => {
        let ws;
        try { ws = new WebSocket(CHROMERIP_URL); } catch (e) { return reject(e); }
        const timer = setTimeout(() => { ws.close(); reject(new Error('ChromeRip capture timed out')); }, CAPTURE_TIMEOUT_MS);
        ws.onopen = () => ws.send(JSON.stringify({ type: 'capture', url, want: ['html'], waitMs, browser: CHROMERIP_BROWSER }));
        ws.onerror = () => { clearTimeout(timer); reject(new Error('ChromeRip is not running')); };
        ws.onmessage = (ev) => {
            let msg; try { msg = JSON.parse(ev.data); } catch { return; }
            if (msg.type !== 'result') return;
            clearTimeout(timer); ws.close();
            if (msg.ok === false) reject(new Error(msg.error || 'ChromeRip capture failed'));
            else resolve({ status: 200, url: msg.url || url, html: msg.html || '' });
        };
    });
}

const AMAZON_BLOCKED = /validateCaptcha|api-services-support@amazon\.com|Robot Check|<title>\s*Sorry!/i;

/**
 * Amazon page: plain fetch, then the real browser when the bot wall answers
 * or the page is not the one asked for (Amazon sometimes serves a bare
 * shell with no results to a non-browser client, status 200 and no captcha).
 */
async function amazonPage(url, looksRight) {
    let page = null;
    try { page = await fetchPage(url); } catch { /* fall through to Chrome */ }
    if (page && page.html && !AMAZON_BLOCKED.test(page.html) && looksRight(page.html)) return page;
    return chromeCapture(url);
}

const num = (s) => Number(String(s || '').replace(/,/g, '')) || 0;

// ---------------------------------------------------------------- Goodreads

const GOODREADS_SKIP = /^(summary|workbook|study guide|analysis|notes) (of|on|for)\b|\bsummary\b.*\bby\b/i;

function parseGoodreadsPage(html, url) {
    const rating = Number((html.match(/"averageRating":\s*([0-9.]+)/) || [])[1]);
    const count = num((html.match(/"ratingsCount":\s*(\d+)/) || [])[1]);
    if (!rating) return null;
    return { rating, count, url: url.split('?')[0] };
}

async function goodreads({ isbn, title, author }) {
    if (isbn) {
        const page = await fetchPage(`https://www.goodreads.com/book/isbn/${isbn}`);
        const hit = page.html && /goodreads\.com\/book\/show\//.test(page.url) ? parseGoodreadsPage(page.html, page.url) : null;
        if (hit) return hit;
    }
    if (!title) return null;
    // No usable ISBN (or Goodreads has no edition for it): the search
    // autocomplete answers JSON with the rating in it, no page needed.
    // The author in the query starves the list (one self-published namesake
    // for "The Pragmatic Programmer David Thomas"); search the title, filter by author.
    const q = title;
    const r = await fetch(`https://www.goodreads.com/book/auto_complete?format=json&q=${encodeURIComponent(q)}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!r.ok) return null;
    const list = await r.json().catch(() => []);
    const surname = (author || '').trim().split(/\s+/).pop()?.toLowerCase();
    const fold = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const wanted = fold(title);
    // Autocomplete ranks by relevance, which puts knock-off "Summary of…"
    // editions and self-published namesakes ahead of the real book. Keep the
    // results whose title and author fit, then take the most-rated edition.
    const candidates = (Array.isArray(list) ? list : [])
        .filter(b => b && b.ratingsCount > 0 && !GOODREADS_SKIP.test(b.title || ''))
        .filter(b => { const t = fold(b.bookTitleBare || b.title); return t.startsWith(wanted) || wanted.startsWith(t); })
        .sort((a, b) => b.ratingsCount - a.ratingsCount);
    const best = (surname && candidates.find(b => (b.author?.name || '').toLowerCase().includes(surname))) || candidates[0];
    if (!best) return null;
    return {
        rating: Number(best.avgRating) || 0,
        count: Number(best.ratingsCount) || 0,
        url: best.bookUrl ? `https://www.goodreads.com${best.bookUrl}` : `https://www.goodreads.com/search?q=${encodeURIComponent(q)}`
    };
}

// ---------------------------------------------------------------- Amazon

function parseAmazonProduct(html, url) {
    // #acrPopover is the star widget of the product itself; the bare phrase
    // also appears in the "customers also bought" carousels before it.
    const rating = Number((html.match(/id="acrPopover"[^>]*title="([0-9.]+) out of 5 stars/) || [])[1]
        || (html.match(/([0-9.]+) out of 5 stars/) || [])[1]);
    const count = num((html.match(/id="acrCustomerReviewText"[^>]*aria-label="([\d,]+)/) || [])[1]
        || (html.match(/([\d,]+) ratings?<\/span>/) || [])[1]);
    if (!rating) return null;
    return { rating, count, url: url.split('?')[0] };
}

/**
 * The most-rated product in a book search whose title matches. Sponsored
 * slots and look-alikes ("… Workbook", "… for Developers") come first in the
 * results and may carry a handful of ratings; the real edition has thousands.
 */
function parseAmazonSearch(html, title) {
    const fold = (t) => String(t || '').toLowerCase().replace(/&#x27;|&#39;|&amp;/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
    const wanted = fold(title);
    const blocks = html.split(/data-component-type="s-search-result"/).slice(1);
    let best = null;
    for (const block of blocks) {
        if (/s-sponsored-label|AdHolder|>Sponsored</i.test(block)) continue;
        const asin = (block.match(/\/dp\/([A-Z0-9]{10})/) || [])[1];
        const rating = Number((block.match(/([0-9.]+) out of 5 stars/) || [])[1]);
        if (!asin || !rating) continue;
        const heading = fold((block.match(/<h2[^>]*>[\s\S]*?<span[^>]*>([^<]{3,200})/) || [])[1]);
        if (wanted && heading && !heading.startsWith(wanted) && !wanted.startsWith(heading)) continue;
        const count = num((block.match(/aria-label="([\d,]+) ratings?"/) || [])[1]
            || (block.match(/s-underline-text">\s*\(?([\d,]+)\)?/) || [])[1]);
        if (!best || count > best.count) best = { rating, count, url: `https://www.amazon.com/dp/${asin}` };
    }
    return best;
}

async function amazon({ isbn, title, author }) {
    const asin = isbn ? isbn10(isbn) : '';
    if (asin) {
        const page = await amazonPage(`https://www.amazon.com/dp/${asin}`, h => /id="acrPopover"|id="productTitle"/.test(h));
        const hit = parseAmazonProduct(page.html, page.url);
        if (hit) return hit;
    }
    if (!title) return null;
    const q = [title, author].filter(Boolean).join(' ');
    const page = await amazonPage(`https://www.amazon.com/s?k=${encodeURIComponent(q)}&i=stripbooks`, h => h.includes('data-component-type="s-search-result"'));
    return parseAmazonSearch(page.html, title);
}

// ---------------------------------------------------------------- entry

async function lookupRatings({ isbn, title, author, filename }) {
    const key = {
        isbn: normalizeIsbn(isbn) || findIsbn(title) || findIsbn(filename),
        title: cleanTitle(title),
        author: String(author || '').trim()
    };
    const settle = (p) => p.then(v => v || null, err => { console.warn('[ratings]', err.message); return null; });
    const [gr, az] = await Promise.all([settle(goodreads(key)), settle(amazon(key))]);
    return { goodreads: gr, amazon: az, fetchedAt: new Date().toISOString() };
}

module.exports = { lookupRatings, normalizeIsbn, findIsbn, isbn10, chromeCapture };
