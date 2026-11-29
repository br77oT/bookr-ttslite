// Runs in the page (after Readability.js) via chrome.scripting.executeScript.
// The final expression is the script's return value.
(() => {
    const rawHtml = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
    let article = null;
    try {
        // Readability mutates its document, so parse a clone
        article = new Readability(document.cloneNode(true)).parse();
    } catch (e) {
        // Extraction failed (unusual page structure) — raw snapshot still saved
    }
    return {
        url: location.href,
        title: (article && article.title) || document.title || location.href,
        byline: (article && article.byline) || null,
        siteName: (article && article.siteName) || location.hostname,
        excerpt: (article && article.excerpt) || '',
        content: (article && article.content) || null,
        textContent: (article && article.textContent) || document.body.innerText || '',
        rawHtml
    };
})();
