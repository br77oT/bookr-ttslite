// The popup edits the shared prefs (TTS server URL) and, on demand, asks the
// background worker to inject the content script and start reading. The content
// script re-reads prefs on every trigger, so a saved URL takes effect on the
// next read without a page reload.

const STORE_KEY = 'ttsReaderPrefs';
const DEFAULT_SERVER = 'http://localhost:4006';

const serverInput = document.getElementById('server');
const statusEl = document.getElementById('status');

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = 'status' + (kind ? ' ' + kind : '');
}

function getPrefs() {
  return new Promise((resolve) => {
    chrome.storage.local.get(STORE_KEY, (res) => resolve((res && res[STORE_KEY]) || {}));
  });
}
function setPrefs(prefs) {
  return new Promise((resolve) => chrome.storage.local.set({ [STORE_KEY]: prefs }, resolve));
}

function normalizeUrl(raw) {
  let url = (raw || '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) url = 'http://' + url;
  return url || DEFAULT_SERVER;
}

async function save() {
  const prefs = await getPrefs();
  prefs.serverUrl = normalizeUrl(serverInput.value);
  serverInput.value = prefs.serverUrl;
  await setPrefs(prefs);
  setStatus('Saved. Takes effect on the next read.', 'ok');
}

async function test() {
  const url = normalizeUrl(serverInput.value);
  setStatus('Testing ' + url + ' …');
  try {
    // The popup is an extension page with host permissions, so it may fetch directly.
    const health = await fetch(url + '/api/health', { cache: 'no-store' });
    if (!health.ok) throw new Error('HTTP ' + health.status);
    const voices = await (await fetch(url + '/api/voices', { cache: 'no-store' })).json();
    setStatus('Connected — ' + (Array.isArray(voices) ? voices.length : 0) + ' voices available.', 'ok');
  } catch (err) {
    setStatus('Cannot reach server (' + (err.message || err) + '). Is it running?', 'err');
  }
}

document.getElementById('save').addEventListener('click', save);
document.getElementById('test').addEventListener('click', test);
document.getElementById('read').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'TTS_START_FROM_POPUP', mode: 'selection' }, () => window.close());
});
document.getElementById('read-page').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'TTS_START_FROM_POPUP', mode: 'page' }, () => window.close());
});

document.getElementById('voices').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('voices.html') });
  window.close();
});

document.getElementById('ext-page').addEventListener('click', () => {
  chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  window.close();
});
document.getElementById('reload').addEventListener('click', () => chrome.runtime.reload());

// Load the current server URL into the field.
getPrefs().then((prefs) => { serverInput.value = prefs.serverUrl || DEFAULT_SERVER; });
