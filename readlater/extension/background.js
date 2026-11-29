const SERVER = 'http://localhost:4007';

async function capturePage(tabId) {
    const results = await chrome.scripting.executeScript({
        target: { tabId },
        files: ['Readability.js', 'extract.js']
    });
    const page = results && results[0] && results[0].result;
    if (!page) throw new Error('Could not read the page');
    return page;
}

async function saveArticle(payload) {
    const res = await fetch(`${SERVER}/api/articles`, {
        method: 'POST',
        credentials: 'include', // session cookie shared with the reader apps
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    if (res.status === 401) {
        throw new Error('Not signed in — open http://localhost:4007 and log in');
    }
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Server error ${res.status}`);
    }
    return res.json();
}

function flashBadge(text, color, tabId) {
    chrome.action.setBadgeBackgroundColor({ color, tabId });
    chrome.action.setBadgeText({ text, tabId });
    setTimeout(() => chrome.action.setBadgeText({ text: '', tabId }), 2500);
}

// Keyboard shortcut: instant save, no tags, tag later in the list UI
chrome.commands.onCommand.addListener(async (command) => {
    if (command !== 'save-page') return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    try {
        const page = await capturePage(tab.id);
        page.tags = [];
        await saveArticle(page);
        flashBadge('✓', '#2E9E4F', tab.id);
    } catch (e) {
        console.error('Read Later save failed:', e);
        flashBadge('✗', '#C0392B', tab.id);
    }
});

// The popup delegates capture/save here so logic lives in one place
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'capture') {
        capturePage(msg.tabId)
            .then(page => sendResponse({ ok: true, page }))
            .catch(e => sendResponse({ ok: false, error: String(e.message || e) }));
        return true; // async response
    }
    if (msg.type === 'save') {
        saveArticle(msg.payload)
            .then(result => sendResponse({ ok: true, result }))
            .catch(e => sendResponse({ ok: false, error: String(e.message || e) }));
        return true;
    }
});
