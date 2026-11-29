// Voices page: every voice the TTS server offers, with a test button, a volume
// (0–200%), a hide switch and a free-text description per voice. Saved under
// META_KEY in chrome.storage.local; content.js reads it for each clip's gain and
// for which voices its dropdowns list, and listens for changes so an open reader
// updates live.

const STORE_KEY = 'ttsReaderPrefs';
const META_KEY = 'ttsVoiceMeta';
const DEFAULT_SERVER = 'http://localhost:4006';

const rowsEl = document.getElementById('rows');
const qEl = document.getElementById('q');
const showHiddenEl = document.getElementById('showHidden');
const countEl = document.getElementById('count');
const statusEl = document.getElementById('status');

const PLAY = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 2l11 6-11 6z" fill="currentColor"/></svg>';
const STOP = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 3h10v10H3z" fill="currentColor"/></svg>';

let prefs = {};
let meta = {};
let voices = [];

const storageGet = (key) => new Promise((resolve) => chrome.storage.local.get(key, (res) => resolve((res && res[key]) || {})));
const serverBase = () => (prefs.serverUrl || DEFAULT_SERVER).replace(/\/+$/, '');

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = 'status' + (kind ? ' ' + kind : '');
}

// Saves are coalesced so dragging a slider or typing doesn't write on every event.
let saveTimer = null;
function saveMeta() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.local.set({ [META_KEY]: meta }), 150);
}
function metaOf(id) {
  if (!meta[id]) meta[id] = {};
  return meta[id];
}

// Which reader roles use a voice, shown as tags beside its name.
function rolesOf(id) {
  const roles = [];
  if (prefs.narratorVoice === id) roles.push('narrator');
  if (prefs.quoteVoice === id) roles.push('quote');
  if (prefs.altVoice === id) roles.push('alt');
  if (prefs.userVoice === id) roles.push('user');
  return roles;
}

// ---- Test playback ------------------------------------------------------
// An <audio> element (rendered at speed 1, sped up by playbackRate, which keeps
// the pitch) routed through a Web Audio gain so the volume can go above 100%.
// An extension page has no page CSP, so the blob: URL is fine here.
let audioCtx = null;
let playing = null; // { audio, url, button, gain, id }

function stopTest() {
  if (!playing) return;
  playing.audio.onended = null;
  playing.audio.pause();
  URL.revokeObjectURL(playing.url);
  playing.button.classList.remove('playing');
  playing.button.innerHTML = PLAY;
  playing = null;
}

async function testVoice(v, button) {
  const wasThis = playing?.button === button;
  stopTest();
  if (wasThis) return; // second click stops it
  audioCtx ||= new AudioContext();
  const name = (v.speaker || v.name || v.id).replace(/[_-]+/g, ' ');
  const p = new URLSearchParams({
    text: `Hello, I'm ${name}. This is how I sound reading aloud.`,
    voice: v.id,
    speed: '1',
    format: 'wav',
    useCache: 'true'
  });
  button.classList.add('playing');
  button.innerHTML = STOP;
  try {
    const res = await fetch(`${serverBase()}/api/tts?${p}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const url = URL.createObjectURL(await res.blob());
    if (!button.classList.contains('playing')) { URL.revokeObjectURL(url); return; } // stopped while loading
    const audio = new Audio(url);
    audio.preservesPitch = true;
    audio.playbackRate = Number(prefs.rate) || 1;
    const gain = audioCtx.createGain();
    gain.gain.value = metaOf(v.id).volume ?? 1;
    gain.connect(audioCtx.destination);
    audioCtx.createMediaElementSource(audio).connect(gain);
    audio.onended = () => { if (playing?.audio === audio) stopTest(); };
    playing = { audio, url, button, gain, id: v.id };
    await audio.play();
    setStatus('');
  } catch (err) {
    button.classList.remove('playing');
    button.innerHTML = PLAY;
    setStatus(`Test failed (${err.message || err}). Is the TTS server running at ${serverBase()}?`, 'err');
  }
}

// ---- Table -------------------------------------------------------------
function el(tag, props = {}, children = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c) e.appendChild(c);
  return e;
}

function render() {
  stopTest();
  const q = qEl.value.trim().toLowerCase();
  const showHidden = showHiddenEl.checked;
  const list = voices.filter((v) => {
    const m = meta[v.id] || {};
    if (m.hidden && !showHidden) return false;
    if (!q) return true;
    return [v.id, v.name, v.gender, v.region, v.language, v.quality, v.engine, m.description]
      .filter(Boolean).join(' ').toLowerCase().includes(q);
  });
  const updateCount = () => {
    const hiddenCount = voices.filter((v) => meta[v.id]?.hidden).length;
    countEl.textContent = `${list.length} of ${voices.length} voices` + (hiddenCount ? ` · ${hiddenCount} hidden` : '');
  };
  updateCount();

  rowsEl.innerHTML = '';
  list.forEach((v, i) => {
    const m = meta[v.id] || {};
    const tr = el('tr', { class: m.hidden ? 'hidden' : '' });

    const nameTd = el('td', { class: 'name' }, [el('div', { text: v.speaker ? v.speaker.replace(/_/g, ' ') : v.name })]);
    for (const r of rolesOf(v.id)) nameTd.firstChild.appendChild(el('span', { class: 'tag', text: r }));
    nameTd.appendChild(el('div', { class: 'id', text: v.id }));

    const desc = el('input', { class: 'desc', type: 'text', placeholder: 'Add a description…', spellcheck: 'false' });
    desc.value = m.description || '';
    desc.addEventListener('input', () => { metaOf(v.id).description = desc.value; saveMeta(); });

    const vol = el('input', { type: 'range', min: '0', max: '200', step: '1' });
    const volPct = el('span');
    vol.value = String(Math.round((m.volume ?? 1) * 100));
    volPct.textContent = `${vol.value}%`;
    vol.addEventListener('input', () => {
      metaOf(v.id).volume = Number(vol.value) / 100;
      volPct.textContent = `${vol.value}%`;
      if (playing?.id === v.id) playing.gain.gain.value = metaOf(v.id).volume;
      saveMeta();
    });

    const test = el('button', { class: 'test', title: `Test ${v.id}`, html: PLAY });
    test.addEventListener('click', () => testVoice(v, test));

    const hide = el('input', { type: 'checkbox', title: 'Hide from the reader\'s voice lists' });
    hide.checked = !!m.hidden;
    hide.addEventListener('change', () => {
      metaOf(v.id).hidden = hide.checked;
      tr.classList.toggle('hidden', hide.checked);
      saveMeta();
      updateCount();
    });

    tr.append(
      el('td', { class: 'num', text: String(i + 1) }),
      nameTd,
      el('td', { class: 'meta', text: [v.gender, v.region || v.language].filter(Boolean).join(' · ') }),
      el('td', { class: 'quality', text: [v.quality, v.engine].filter(Boolean).join(' · ') }),
      el('td', { class: 'desc' }, [desc]),
      el('td', { class: 'vol' }, [vol, volPct]),
      el('td', {}, [test]),
      el('td', {}, [hide])
    );
    rowsEl.appendChild(tr);
  });
}

async function init() {
  prefs = await storageGet(STORE_KEY);
  meta = await storageGet(META_KEY);
  try {
    const res = await fetch(`${serverBase()}/api/voices`, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    voices = await res.json();
    // High-quality voices first, then by id.
    voices.sort((a, b) => (a.quality === 'high' ? 0 : 1) - (b.quality === 'high' ? 0 : 1) || a.id.localeCompare(b.id));
  } catch (err) {
    setStatus(`Cannot load voices from ${serverBase()} (${err.message || err}). Start the TTS server, then reload this page.`, 'err');
  }
  render();
}

qEl.addEventListener('input', render);
showHiddenEl.addEventListener('change', render);
init();
