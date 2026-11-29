// Service worker: wires up the three ways to start reading (context menu,
// toolbar-icon popup button, keyboard shortcut), injects the content script on
// demand, and acts as a network proxy so the content script can reach the local
// TTS server without tripping over the *page's* Content-Security-Policy.
//
// Why proxy through here: a fetch made from a content script is attributed to
// the page and is therefore blocked by strict page CSPs (connect-src) and by
// mixed-content rules. A fetch made from this service worker is the extension's
// own request, governed only by the extension's host_permissions — so it works
// on any page, including https pages talking to http://localhost.

// Which build this is: 'full' (all three menu items, the source folder and the
// backup build) or one of 'selection' / 'page' / 'here' — a single-item build, so
// Chrome shows its menu item at the top level instead of in a submenu.
// build-variants.mjs writes variant.js per build.
importScripts('variant.js');
const VARIANT = self.READ_ALOUD_VARIANT || 'full';
const wants = (v) => VARIANT === 'full' || VARIANT === v;

const CONTEXT_MENU_ID = 'tts-read-selection';
const CONTEXT_MENU_PAGE_ID = 'tts-read-page';
const CONTEXT_MENU_HERE_ID = 'tts-read-here';

chrome.runtime.onInstalled.addListener(() => chrome.contextMenus.removeAll(() => {
  // "Read selection aloud" only appears when text is selected; "Read whole page
  // aloud" appears on any right-click (page, link, image, selection).
  if (wants('selection')) chrome.contextMenus.create({
    id: CONTEXT_MENU_ID,
    title: 'Read selection aloud',
    contexts: ['selection']
  });
  if (wants('page')) chrome.contextMenus.create({
    id: CONTEXT_MENU_PAGE_ID,
    title: 'Read whole page aloud',
    contexts: ['page', 'selection', 'link', 'image', 'frame']
  });
  if (wants('here')) chrome.contextMenus.create({
    id: CONTEXT_MENU_HERE_ID,
    title: 'Start reading from here',
    contexts: ['page', 'selection', 'link', 'image', 'frame']
  });
}));

// Inject content.js/content.css into the tab (idempotent — the content script
// guards against re-initialising) and then tell it to read either the current
// selection (mode 'selection', the default), the whole page (mode 'page'), or
// the page starting at the last right-click point (mode 'here').
async function startReading(tabId, mode = 'selection') {
  if (tabId == null) return;
  try {
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    const type = { page: 'TTS_READ_PAGE', here: 'TTS_READ_HERE', open: 'TTS_TOGGLE_READER' }[mode] || 'TTS_READ_SELECTION';
    await chrome.tabs.sendMessage(tabId, { type });
  } catch (err) {
    // Happens on restricted pages (chrome://, the Web Store, PDF viewer, etc.)
    console.warn('Read Aloud: cannot run on this page —', err?.message || err);
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === CONTEXT_MENU_ID) startReading(tab?.id, 'selection');
  if (info.menuItemId === CONTEXT_MENU_PAGE_ID) startReading(tab?.id, 'page');
  if (info.menuItemId === CONTEXT_MENU_HERE_ID) startReading(tab?.id, 'here');
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'read-selection') startReading(tab?.id, 'selection');
  if (command === 'read-page') startReading(tab?.id, 'page');
  if (command === 'open-reader') startReading(tab?.id, 'open');
});

// ---- Network proxy for the content script ------------------------------

// ArrayBuffer -> base64, chunked so we don't blow the call stack on big audio.
function bufToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

async function proxyFetch(url, as) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    // Try to surface the server's error message.
    let detail = '';
    try { detail = (await res.clone().text()).slice(0, 200); } catch { /* ignore */ }
    throw new Error(`HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
  }
  if (as === 'json') {
    return { ok: true, json: await res.json() };
  }
  const buf = await res.arrayBuffer();
  return {
    ok: true,
    base64: bufToBase64(buf),
    contentType: res.headers.get('Content-Type') || 'audio/mpeg'
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // The popup's "Read selection" / "Read page" buttons relay here so injection
  // stays in one place. `msg.mode` is 'selection' (default) or 'page'.
  if (msg?.type === 'TTS_START_FROM_POPUP') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      startReading(tabs[0]?.id, msg.mode === 'page' ? 'page' : 'selection');
      sendResponse({ ok: true });
    });
    return true; // async response
  }

  // ctx.js saw a Ctrl+Shift+click: read the page from the clicked sentence.
  if (msg?.type === 'TTS_START_HERE') {
    startReading(sender.tab?.id, 'here');
    return;
  }

  // The bar's voices button: content scripts can't open extension pages themselves.
  if (msg?.type === 'TTS_OPEN_VOICES') {
    chrome.tabs.create({ url: chrome.runtime.getURL('voices.html') });
    return;
  }

  // Content script asks us to fetch audio (as base64) or JSON from the server.
  if (msg?.type === 'TTS_PROXY') {
    proxyFetch(msg.url, msg.as)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true; // async response
  }
});

// ---- Reload from the command line (unpacked installs only) ---------------
// ./reload.sh writes a new timestamp to dev-reload.txt. An unpacked extension's
// files are read from disk on every fetch, so polling that file shows the
// change; then the extension reloads itself, as the ⟳ button on
// chrome://extensions would. A store install has an update_url and skips this.
const DEV_RELOAD = !('update_url' in chrome.runtime.getManifest());
const RELOAD_ALARM = 'dev-reload-check';

async function readReloadStamp() {
  try {
    const res = await fetch(chrome.runtime.getURL('dev-reload.txt'), { cache: 'no-store' });
    return res.ok ? (await res.text()).trim() : '';
  } catch { return ''; }
}

async function checkReloadStamp() {
  const stamp = await readReloadStamp();
  const { devReloadStamp } = await chrome.storage.local.get('devReloadStamp');
  if (devReloadStamp === undefined) { await chrome.storage.local.set({ devReloadStamp: stamp }); return; }
  if (stamp && stamp !== devReloadStamp) {
    await chrome.storage.local.set({ devReloadStamp: stamp });
    chrome.runtime.reload();
  }
}

if (DEV_RELOAD) {
  // Unpacked extensions may poll faster than the 30 s alarm minimum.
  chrome.alarms.create(RELOAD_ALARM, { periodInMinutes: 0.05 }); // every 3 s
  chrome.alarms.onAlarm.addListener((a) => { if (a.name === RELOAD_ALARM) checkReloadStamp(); });
  checkReloadStamp();
}

