const titleEl = document.getElementById('title');
const urlEl = document.getElementById('url');
const tagsEl = document.getElementById('tags');
const saveBtn = document.getElementById('save');
const statusEl = document.getElementById('status');

let page = null;

function setStatus(text, cls) {
    statusEl.textContent = text;
    statusEl.className = cls || '';
}

// Suggest existing tags from the server
fetch('http://localhost:4007/api/tags', { credentials: 'include' })
    .then(r => r.json())
    .then(counts => {
        const dl = document.getElementById('tagSuggestions');
        for (const tag of Object.keys(counts).sort()) {
            const opt = document.createElement('option');
            opt.value = tag;
            dl.appendChild(opt);
        }
    })
    .catch(() => {});

async function init() {
    setStatus('Reading page…');
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return setStatus('No active tab', 'err');

    chrome.runtime.sendMessage({ type: 'capture', tabId: tab.id }, (res) => {
        if (!res || !res.ok) {
            return setStatus('Cannot capture this page: ' + (res ? res.error : 'no response'), 'err');
        }
        page = res.page;
        titleEl.value = page.title;
        titleEl.disabled = false;
        urlEl.textContent = page.url;
        saveBtn.disabled = false;
        setStatus('');
        tagsEl.focus();
    });
}

function save() {
    if (!page) return;
    saveBtn.disabled = true;
    setStatus('Saving…');
    page.title = titleEl.value.trim() || page.title;
    page.tags = tagsEl.value.split(',').map(t => t.trim()).filter(Boolean);
    chrome.runtime.sendMessage({ type: 'save', payload: page }, (res) => {
        if (!res || !res.ok) {
            saveBtn.disabled = false;
            return setStatus('Save failed: ' + (res ? res.error : 'no response') +
                ' — is the server running on :4007?', 'err');
        }
        setStatus(res.result.updated ? 'Updated ✓ (tags merged)' : 'Saved ✓', 'ok');
        setTimeout(() => window.close(), 900);
    });
}

saveBtn.addEventListener('click', save);
tagsEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });

init();
