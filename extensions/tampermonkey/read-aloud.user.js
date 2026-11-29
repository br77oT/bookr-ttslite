// ==UserScript==
// @name         Read Aloud — Sentence Reader (TTS server)
// @namespace    ttslite.read-aloud
// @version      1.1.0
// @description  Select text on any page and have it read aloud sentence by sentence by your local TTS server, with a mini transport, per-sentence highlighting, a separate quote voice, adjustable speed, and debug tools. Tampermonkey port of the Read Aloud Chrome extension.
// @author       TTSLite
// @match        *://*/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      localhost
// @connect      127.0.0.1
// @connect      *
// ==/UserScript==
//
// This is the userscript twin of the browser-extension/ version. Same behaviour,
// but it fetches audio with GM_xmlhttpRequest (which bypasses the page's
// Content-Security-Policy and CORS — the reason a plain page fetch fails), and
// stores prefs with GM_getValue/GM_setValue. Trigger it from the Tampermonkey
// menu or with Ctrl+Shift+S after selecting text.

(function () {
  'use strict';

  if (window.__ttsReaderLoaded) return;
  window.__ttsReaderLoaded = true;

  const HL_SENTENCE = 'tts-reader-sentence';
  const HL_QUOTE = 'tts-reader-quote';
  const HL_ALL = 'tts-reader-all';
  const STORE_KEY = 'ttsReaderPrefs';
  const DEFAULT_SERVER = 'http://localhost:4006';
  const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

  const state = {
    sentences: [],
    index: -1,
    playing: false,
    paused: false,
    token: 0,
    prefs: {
      rate: 1,
      volume: 1,          // 0..1 applied to the <audio> element
      smoothSpeed: false, // ask the server to split high speed into a pitch-preserving stretch
      serverUrl: DEFAULT_SERVER,
      narratorVoice: '',
      quoteVoice: '',
      quoteVoiceEnabled: false,
      highlight: true,
      debugHighlightAll: false,
      debugLog: false
    }
  };

  let voices = [];
  let lastVoicesUrl = '';
  let sentenceHL = null;
  let quoteHL = null;
  let allHL = null;
  let ui = null;
  let preMuteVolume = 1;   // volume to restore when the mute button un-mutes
  const audioEl = new Audio();

  function clampVol(v) {
    v = Number(v);
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
  }

  function dlog(...a) { if (state.prefs.debugLog) console.log('%c[ReadAloud]', 'color:#a855f7', ...a); }
  function derr(...a) { if (state.prefs.debugLog) console.error('[ReadAloud]', ...a); }

  // ---- Prefs (GM storage) ----------------------------------------------
  function loadPrefs() {
    try {
      const saved = GM_getValue(STORE_KEY, null);
      if (saved && typeof saved === 'object') Object.assign(state.prefs, saved);
    } catch (e) { /* ignore */ }
    if (!state.prefs.serverUrl) state.prefs.serverUrl = DEFAULT_SERVER;
  }
  function savePrefs() {
    try { GM_setValue(STORE_KEY, state.prefs); } catch (e) { /* ignore */ }
  }

  // ======================================================================
  //  Document-level highlight styles (CSS Custom Highlight API)
  // ======================================================================
  function injectHighlightCSS() {
    if (document.getElementById('tts-reader-hl-style')) return;
    const style = document.createElement('style');
    style.id = 'tts-reader-hl-style';
    style.textContent = `
      ::highlight(${HL_SENTENCE}) { background-color: rgba(250,204,21,.45); color: inherit; }
      ::highlight(${HL_QUOTE}) { background-color: rgba(56,189,248,.45); color: inherit; }
      ::highlight(${HL_ALL}) { background-color: rgba(168,85,247,.18); color: inherit; }
      @media (prefers-color-scheme: dark) {
        ::highlight(${HL_SENTENCE}) { background-color: rgba(250,204,21,.35); }
        ::highlight(${HL_QUOTE}) { background-color: rgba(56,189,248,.35); }
        ::highlight(${HL_ALL}) { background-color: rgba(168,85,247,.22); }
      }`;
    (document.head || document.documentElement).appendChild(style);
  }

  // ======================================================================
  //  Selection -> sentences (with DOM ranges)
  // ======================================================================
  function collectPieces(range) {
    const rootNode = range.commonAncestorContainer;
    const root = rootNode.nodeType === Node.TEXT_NODE ? rootNode.parentNode : rootNode;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest('script,style,noscript')) return NodeFilter.FILTER_REJECT;
        if (p.closest('#tts-reader-host')) return NodeFilter.FILTER_REJECT;
        const cs = getComputedStyle(p);
        if (cs.display === 'none' || cs.visibility === 'hidden') return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const pieces = [];
    let combined = '';
    let node;
    while ((node = walker.nextNode())) {
      let start = 0;
      let end = node.nodeValue.length;
      if (node === range.startContainer && range.startContainer.nodeType === Node.TEXT_NODE) start = range.startOffset;
      if (node === range.endContainer && range.endContainer.nodeType === Node.TEXT_NODE) end = range.endOffset;
      const text = node.nodeValue.slice(start, end);
      if (!text) continue;
      pieces.push({ node, nodeStart: start, globalStart: combined.length, length: text.length });
      combined += text;
    }
    return { pieces, combined };
  }

  function makeRange(pieces, gStart, gEnd) {
    const locate = (pos) => {
      for (const p of pieces) {
        if (pos >= p.globalStart && pos <= p.globalStart + p.length) {
          return { node: p.node, offset: p.nodeStart + (pos - p.globalStart) };
        }
      }
      const last = pieces[pieces.length - 1];
      return { node: last.node, offset: last.nodeStart + last.length };
    };
    const a = locate(gStart);
    const b = locate(gEnd);
    const r = document.createRange();
    try { r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); } catch (e) { return null; }
    return r;
  }

  const ABBR = /(?:^|\s)(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|fig|no|vol|pp|al|ie|eg|inc|ltd|co|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.$/i;
  function splitSentences(text) {
    const spans = [];
    const re = /[.!?]+(?=[\s"'”’)\]]|$)/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const end = m.index + m[0].length;
      const prev = text[m.index - 1];
      const next = text[end];
      if (/\d/.test(prev) && /\d/.test(next)) continue;
      if (ABBR.test(text.slice(Math.max(0, m.index - 6), m.index + 1))) continue;
      spans.push({ start: last, end });
      last = end;
    }
    if (last < text.length) spans.push({ start: last, end: text.length });
    return spans
      .map(({ start, end }) => {
        while (start < end && /\s/.test(text[start])) start++;
        while (end > start && /\s/.test(text[end - 1])) end--;
        return { start, end };
      })
      .filter(({ start, end }) => text.slice(start, end).trim().length > 0);
  }

  const OPEN = '“‘«„';
  const CLOSE = '”’»';
  function firstQuoteSpan(text, base) {
    let open = -1;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (open === -1) { if (ch === '"' || OPEN.includes(ch)) open = i; }
      else if (ch === '"' || CLOSE.includes(ch)) return { start: base + open, end: base + i + 1 };
    }
    return null;
  }

  function buildSentencesFromSelection() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return [];
    const range = sel.getRangeAt(0);
    const { pieces, combined } = collectPieces(range);
    if (!pieces.length) return [];
    const out = [];
    for (const span of splitSentences(combined)) {
      const r = makeRange(pieces, span.start, span.end);
      if (!r) continue;
      const text = combined.slice(span.start, span.end).replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const q = firstQuoteSpan(combined.slice(span.start, span.end), span.start);
      const quoteRange = q ? makeRange(pieces, q.start, q.end) : null;
      out.push({ text, range: r, quoteRange });
    }
    return out;
  }

  function tokenizeQuotes(text) {
    const parts = [];
    let buf = '';
    let inQuote = false;
    const push = (isQuote) => { if (buf.trim()) parts.push({ text: buf, quote: isQuote }); buf = ''; };
    for (const ch of text) {
      if (!inQuote && (ch === '"' || OPEN.includes(ch))) { push(false); inQuote = true; buf += ch; }
      else if (inQuote && (ch === '"' || CLOSE.includes(ch))) { buf += ch; push(true); inQuote = false; }
      else buf += ch;
    }
    push(inQuote);
    return parts;
  }

  // ======================================================================
  //  Highlighting
  // ======================================================================
  const highlightsSupported = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
  function ensureHighlights() {
    if (!highlightsSupported) return;
    if (!sentenceHL) { sentenceHL = new Highlight(); CSS.highlights.set(HL_SENTENCE, sentenceHL); }
    if (!quoteHL) { quoteHL = new Highlight(); CSS.highlights.set(HL_QUOTE, quoteHL); }
    if (!allHL) { allHL = new Highlight(); CSS.highlights.set(HL_ALL, allHL); }
  }
  function paintHighlight(sentence) {
    if (!highlightsSupported) return;
    ensureHighlights();
    sentenceHL.clear();
    quoteHL.clear();
    if (!state.prefs.highlight || !sentence) return;
    if (sentence.range) sentenceHL.add(sentence.range);
    if (sentence.quoteRange && state.prefs.quoteVoiceEnabled) quoteHL.add(sentence.quoteRange);
  }
  function paintAll() {
    if (!highlightsSupported) return;
    ensureHighlights();
    allHL.clear();
    if (!state.prefs.debugHighlightAll) return;
    for (const s of state.sentences) if (s.range) allHL.add(s.range);
    dlog('highlight-all painted', state.sentences.length, 'sentences');
  }
  function clearHighlights() {
    if (!highlightsSupported) return;
    sentenceHL && sentenceHL.clear();
    quoteHL && quoteHL.clear();
    allHL && allHL.clear();
  }
  function scrollToSentence(sentence) {
    const rect = sentence && sentence.range && sentence.range.getBoundingClientRect && sentence.range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return;
    const barH = 52;
    const margin = 24;
    if (rect.top < barH + margin || rect.bottom > window.innerHeight - margin) {
      const target = window.scrollY + rect.top - Math.max(barH + margin, window.innerHeight * 0.35);
      window.scrollTo({ top: target, behavior: 'smooth' });
    }
  }

  // ======================================================================
  //  TTS server: fetch (via GM_xmlhttpRequest) + audio cache
  // ======================================================================
  function serverBase() {
    return (state.prefs.serverUrl || DEFAULT_SERVER).replace(/\/+$/, '');
  }
  function ttsUrl(text, voice) {
    const p = new URLSearchParams({ text, speed: String(state.prefs.rate), format: 'mp3', useCache: 'true' });
    if (state.prefs.smoothSpeed) p.set('smoothSpeed', '1');
    if (voice) p.set('voice', voice);
    return `${serverBase()}/api/tts?${p.toString()}`;
  }
  function gmFetch(url, responseType) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType,
        timeout: 20000,
        onload: (r) => {
          if (r.status >= 200 && r.status < 300) resolve(r.response);
          else reject(new Error('HTTP ' + r.status));
        },
        onerror: () => reject(new Error('network error')),
        ontimeout: () => reject(new Error('timeout'))
      });
    });
  }

  const audioCache = new Map();
  const AUDIO_CACHE_MAX = 12;
  function fetchClip(text, voice) {
    const url = ttsUrl(text, voice);
    if (audioCache.has(url)) return audioCache.get(url);
    const t0 = performance.now();
    const promise = gmFetch(url, 'arraybuffer').then((buf) => {
      const objUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' }));
      dlog(`fetched clip in ${Math.round(performance.now() - t0)}ms (${buf.byteLength}b)`, voice || '(default)', JSON.stringify(text.slice(0, 40)));
      return objUrl;
    });
    audioCache.set(url, promise);
    if (audioCache.size > AUDIO_CACHE_MAX) {
      const oldestKey = audioCache.keys().next().value;
      const old = audioCache.get(oldestKey);
      audioCache.delete(oldestKey);
      Promise.resolve(old).then((u) => { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
    }
    return promise;
  }

  function chunksForSentence(sentence) {
    const narrator = state.prefs.narratorVoice || '';
    const quoteVoice = state.prefs.quoteVoice || '';
    if (!state.prefs.quoteVoiceEnabled || !quoteVoice) return [{ text: sentence.text, voice: narrator }];
    return tokenizeQuotes(sentence.text).map((p) => ({ text: p.text, voice: p.quote ? quoteVoice : narrator }));
  }
  function preloadNext() {
    const nextSentence = state.sentences[state.index + 1];
    if (!nextSentence) return;
    const first = chunksForSentence(nextSentence)[0];
    if (first) fetchClip(first.text, first.voice).catch(() => {});
  }

  // ======================================================================
  //  Playback
  // ======================================================================
  function playClip(objUrl, token) {
    return new Promise((resolve) => {
      const done = () => { audioEl.onended = null; audioEl.onerror = null; resolve(); };
      audioEl.onended = () => { if (token === state.token) done(); };
      audioEl.onerror = () => { derr('audio element error', audioEl.error); done(); };
      audioEl.src = objUrl;
      audioEl.playbackRate = 1;
      audioEl.volume = clampVol(state.prefs.volume);
      const p = audioEl.play();
      if (p && p.catch) p.catch((e) => { derr('play() rejected', e && e.message); done(); });
    });
  }
  async function speakSentence(sentence, token) {
    const chunks = chunksForSentence(sentence);
    for (const chunk of chunks) {
      if (token !== state.token) return;
      let objUrl;
      try { objUrl = await fetchClip(chunk.text, chunk.voice); }
      catch (err) { derr('fetch failed', err && err.message); flashMessage(`⚠ TTS server unreachable at ${serverBase()}`); stop(); return; }
      if (token !== state.token) return;
      await playClip(objUrl, token);
    }
  }
  async function speakCurrent() {
    const sentence = state.sentences[state.index];
    if (!sentence) { stop(); return; }
    const token = ++state.token;
    audioEl.pause();
    state.playing = true;
    state.paused = false;
    paintHighlight(sentence);
    scrollToSentence(sentence);
    updateUI();
    dlog(`speak sentence ${state.index + 1}/${state.sentences.length}`, JSON.stringify(sentence.text.slice(0, 60)));
    preloadNext();
    await speakSentence(sentence, token);
    if (token !== state.token) return;
    if (state.index < state.sentences.length - 1) { state.index++; speakCurrent(); }
    else { dlog('reached end'); stop(true); }
  }
  function play() {
    if (!state.sentences.length) return;
    if (state.paused && audioEl.src) {
      state.paused = false; state.playing = true;
      audioEl.play().catch((e) => derr('resume failed', e && e.message));
      updateUI();
      return;
    }
    if (state.index < 0) state.index = 0;
    speakCurrent();
  }
  function pause() {
    if (!state.playing) return;
    audioEl.pause();
    state.playing = false;
    state.paused = true;
    updateUI();
  }
  function togglePlay() { if (state.playing) pause(); else play(); }
  function stop(keepIndex) {
    state.token++;
    state.playing = false;
    state.paused = false;
    try { audioEl.pause(); } catch (e) { /* ignore */ }
    if (!keepIndex) state.index = -1;
    clearHighlights();
    if (state.prefs.debugHighlightAll) paintAll();
    updateUI();
  }
  function seek(delta) {
    if (!state.sentences.length) return;
    const target = Math.min(state.sentences.length - 1, Math.max(0, (state.index < 0 ? 0 : state.index) + delta));
    state.index = target;
    if (state.playing) speakCurrent();
    else { state.paused = false; paintHighlight(state.sentences[target]); scrollToSentence(state.sentences[target]); updateUI(); }
  }
  function setRate(rate) {
    state.prefs.rate = rate;
    savePrefs();
    updateUI();
    if (state.playing) speakCurrent();
  }
  function stepRate(dir) {
    const i = RATES.indexOf(state.prefs.rate);
    const base = i === -1 ? RATES.indexOf(1) : i;
    const next = Math.min(RATES.length - 1, Math.max(0, base + dir));
    setRate(RATES[next]);
  }

  // Volume applies to the live <audio> element, so it takes effect immediately.
  function setVolume(vol) {
    const v = clampVol(vol);
    state.prefs.volume = v;
    audioEl.volume = v;
    savePrefs();
    updateUI();
  }
  function toggleMute() {
    if (state.prefs.volume > 0) {
      preMuteVolume = state.prefs.volume;
      setVolume(0);
    } else {
      setVolume(preMuteVolume > 0 ? preMuteVolume : 1);
    }
  }

  // ======================================================================
  //  Voices
  // ======================================================================
  function voiceById(id) { return voices.find((v) => v.id === id) || null; }
  async function loadVoices(force) {
    const base = serverBase();
    if (!force && base === lastVoicesUrl && voices.length) return;
    try {
      const json = await gmFetch(`${base}/api/voices`, 'json');
      voices = Array.isArray(json) ? json : (json ? JSON.parse(json) : []);
      lastVoicesUrl = base;
      dlog('loaded', voices.length, 'voices from', base);
    } catch (e) { derr('voices fetch failed', e && e.message); voices = []; }
    if (voices.length) {
      const en = voices.filter((v) => /^en/i.test(v.language || v.id));
      const pool = en.length ? en : voices;
      if (!state.prefs.narratorVoice || !voiceById(state.prefs.narratorVoice)) state.prefs.narratorVoice = pool[0].id;
      if (!state.prefs.quoteVoice || !voiceById(state.prefs.quoteVoice)) {
        const other = pool.find((v) => v.id !== state.prefs.narratorVoice) || pool[0];
        state.prefs.quoteVoice = other.id;
      }
      savePrefs();
    }
    if (ui) populateVoiceSelects();
  }

  // ======================================================================
  //  UI (transport bar in a shadow root)
  // ======================================================================
  const BAR_CSS = `
    :host { all: initial; }
    .bar { position: fixed; top: 0; left: 0; right: 0; z-index: 2147483647;
      display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 6px 12px; box-sizing: border-box;
      font: 13px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #f4f4f5; background: #18181bec; backdrop-filter: blur(8px);
      border-bottom: 1px solid #3f3f46; box-shadow: 0 2px 10px rgba(0,0,0,.35); }
    .grp { display: flex; align-items: center; gap: 6px; }
    .sep { width: 1px; align-self: stretch; background: #3f3f46; margin: 2px 2px; }
    button.btn { all: unset; cursor: pointer; user-select: none; display: inline-flex; align-items: center; justify-content: center;
      min-width: 30px; height: 30px; padding: 0 8px; border-radius: 7px; background: #27272a; color: #f4f4f5; font-size: 14px; border: 1px solid #3f3f46; }
    button.btn:hover { background: #3f3f46; }
    button.btn.primary { background: #2563eb; border-color: #2563eb; }
    button.btn.primary:hover { background: #1d4ed8; }
    .rate { min-width: 42px; text-align: center; font-variant-numeric: tabular-nums; }
    input.vol {
      -webkit-appearance: none; appearance: none; cursor: pointer;
      width: 74px; height: 4px; margin: 0; border-radius: 3px;
      background: #3f3f46; outline: none;
    }
    input.vol::-webkit-slider-thumb {
      -webkit-appearance: none; appearance: none;
      width: 13px; height: 13px; border-radius: 50%;
      background: #f4f4f5; border: 1px solid #52525b;
    }
    input.vol::-moz-range-thumb {
      width: 13px; height: 13px; border: 1px solid #52525b; border-radius: 50%;
      background: #f4f4f5;
    }
    .volval { min-width: 34px; text-align: right; font-variant-numeric: tabular-nums; opacity: .85; }
    select { all: unset; cursor: pointer; max-width: 150px; height: 28px; padding: 0 6px; border-radius: 6px; background: #27272a; color: #f4f4f5; border: 1px solid #3f3f46; font-size: 12px; }
    select option { color: initial; }
    label.chk { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; white-space: nowrap; }
    label.chk input { accent-color: #2563eb; }
    label.chk.dbg input { accent-color: #a855f7; }
    .title { font-weight: 600; letter-spacing: .02em; opacity: .9; }
    .progress { font-variant-numeric: tabular-nums; opacity: .85; white-space: nowrap; }
    .spacer { flex: 1 1 auto; }
    .muted { opacity: .55; }
    .dbg-wrap { display: flex; align-items: center; gap: 8px; font-size: 12px; opacity: .8; }
    @media (max-width: 860px) { .title, .voicewrap .lbl, .dbg-wrap .dlbl { display: none; } select { max-width: 108px; } }
  `;
  function h(tag, props, children) {
    props = props || {}; children = children || [];
    const el = document.createElement(tag);
    Object.keys(props).forEach((k) => {
      const v = props[k];
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    });
    (Array.isArray(children) ? children : [children]).forEach((c) => c && el.appendChild(c));
    return el;
  }
  function buildUI() {
    if (ui) return ui;
    const host = h('div', { id: 'tts-reader-host' });
    host.style.cssText = 'all: initial;';
    const root = host.attachShadow({ mode: 'open' });
    root.appendChild(h('style', { text: BAR_CSS }));
    const els = {};
    els.play = h('button', { class: 'btn primary', title: 'Play / Pause (Space)', text: '▶' });
    els.prev = h('button', { class: 'btn', title: 'Previous sentence', text: '⏮' });
    els.next = h('button', { class: 'btn', title: 'Next sentence', text: '⏭' });
    els.slower = h('button', { class: 'btn', title: 'Slower', text: '−' });
    els.rate = h('span', { class: 'rate', text: '1.0×' });
    els.faster = h('button', { class: 'btn', title: 'Faster', text: '+' });
    els.mute = h('button', { class: 'btn', title: 'Mute / unmute', text: '🔊' });
    els.vol = h('input', { type: 'range', class: 'vol', min: '0', max: '100', step: '1', title: 'Volume' });
    els.volval = h('span', { class: 'volval', text: '100%' });
    els.narrator = h('select', { title: 'Narrator voice' });
    els.quoteToggle = h('input', { type: 'checkbox', title: 'Read quotes in a second voice' });
    els.quote = h('select', { title: 'Quote voice' });
    els.smooth = h('input', { type: 'checkbox', title: 'Smooth speed — split high speeds into a capped voice render + a pitch-preserving stretch so words don\'t run together' });
    els.hlToggle = h('input', { type: 'checkbox' });
    els.dbgAll = h('input', { type: 'checkbox', title: 'Highlight every sentence queued to be played' });
    els.dbgLog = h('input', { type: 'checkbox', title: 'Log playback + fetch details to the console' });
    els.progress = h('span', { class: 'progress', text: '0 / 0' });
    els.close = h('button', { class: 'btn', title: 'Close (Esc)', text: '✕' });
    const bar = h('div', { class: 'bar' }, [
      h('span', { class: 'title', text: '🔊 Read Aloud' }),
      h('div', { class: 'grp' }, [els.prev, els.play, els.next]),
      h('div', { class: 'sep' }),
      h('div', { class: 'grp' }, [els.slower, els.rate, els.faster,
        h('label', { class: 'chk' }, [els.smooth, h('span', { text: 'Smooth' })])]),
      h('div', { class: 'sep' }),
      h('div', { class: 'grp' }, [els.mute, els.vol, els.volval]),
      h('div', { class: 'sep' }),
      h('div', { class: 'grp voicewrap' }, [
        h('span', { class: 'lbl', text: '🎙' }), els.narrator,
        h('label', { class: 'chk' }, [els.quoteToggle, h('span', { text: '💬' })]), els.quote
      ]),
      h('div', { class: 'sep' }),
      h('label', { class: 'chk' }, [els.hlToggle, h('span', { text: 'Highlight' })]),
      h('div', { class: 'sep' }),
      h('div', { class: 'dbg-wrap' }, [
        h('span', { class: 'dlbl', text: '🐞' }),
        h('label', { class: 'chk dbg' }, [els.dbgAll, h('span', { text: 'All' })]),
        h('label', { class: 'chk dbg' }, [els.dbgLog, h('span', { text: 'Log' })])
      ]),
      h('div', { class: 'spacer' }),
      els.progress,
      els.close
    ]);
    root.appendChild(bar);
    document.documentElement.appendChild(host);
    els.play.addEventListener('click', togglePlay);
    els.prev.addEventListener('click', () => seek(-1));
    els.next.addEventListener('click', () => seek(1));
    els.slower.addEventListener('click', () => stepRate(-1));
    els.vol.addEventListener('input', () => setVolume(Number(els.vol.value) / 100));
    els.mute.addEventListener('click', toggleMute);
    els.smooth.addEventListener('change', () => {
      state.prefs.smoothSpeed = els.smooth.checked;
      savePrefs();
      audioCache.clear();            // clip URLs now differ; drop cached blobs so nothing stale replays
      if (state.playing) speakCurrent();
      updateUI();
    });
    els.faster.addEventListener('click', () => stepRate(1));
    els.narrator.addEventListener('change', () => { state.prefs.narratorVoice = els.narrator.value; savePrefs(); if (state.playing) speakCurrent(); });
    els.quote.addEventListener('change', () => { state.prefs.quoteVoice = els.quote.value; savePrefs(); if (state.playing) speakCurrent(); });
    els.quoteToggle.addEventListener('change', () => {
      state.prefs.quoteVoiceEnabled = els.quoteToggle.checked; savePrefs();
      paintHighlight(state.sentences[state.index]);
      if (state.playing) speakCurrent();
      updateUI();
    });
    els.hlToggle.addEventListener('change', () => { state.prefs.highlight = els.hlToggle.checked; savePrefs(); paintHighlight(state.sentences[state.index]); });
    els.dbgAll.addEventListener('change', () => { state.prefs.debugHighlightAll = els.dbgAll.checked; savePrefs(); paintAll(); });
    els.dbgLog.addEventListener('change', () => {
      state.prefs.debugLog = els.dbgLog.checked; savePrefs();
      console.log('%c[ReadAloud]', 'color:#a855f7', `debug logging ${state.prefs.debugLog ? 'ON' : 'OFF'} — server ${serverBase()}, ${voices.length} voices, ${state.sentences.length} sentences`);
    });
    els.close.addEventListener('click', teardown);
    ui = { host, root, els };
    populateVoiceSelects();
    updateUI();
    return ui;
  }
  function populateVoiceSelects() {
    if (!ui) return;
    const label = (v) => {
      const bits = [v.gender, v.region || v.language].filter(Boolean).join(', ');
      return bits ? `${v.name} (${bits})` : v.name;
    };
    const fill = (sel, chosen) => {
      sel.innerHTML = '';
      if (!voices.length) { const o = document.createElement('option'); o.textContent = '(no voices)'; sel.appendChild(o); return; }
      voices.forEach((v) => {
        const o = document.createElement('option');
        o.value = v.id;
        o.textContent = label(v);
        if (v.id === chosen) o.selected = true;
        sel.appendChild(o);
      });
    };
    fill(ui.els.narrator, state.prefs.narratorVoice);
    fill(ui.els.quote, state.prefs.quoteVoice);
  }
  function updateUI() {
    if (!ui) return;
    const els = ui.els;
    els.play.textContent = state.playing ? '⏸' : '▶';
    els.rate.textContent = `${state.prefs.rate.toFixed(2).replace(/0$/, '').replace(/\.$/, '.0')}×`;
    const vol = clampVol(state.prefs.volume);
    const pct = Math.round(vol * 100);
    if (document.activeElement !== els.vol) els.vol.value = String(pct);
    els.volval.textContent = `${pct}%`;
    els.mute.textContent = vol === 0 ? '🔇' : (vol < 0.34 ? '🔈' : (vol < 0.67 ? '🔉' : '🔊'));
    els.mute.title = vol === 0 ? 'Unmute' : 'Mute';
    els.quoteToggle.checked = state.prefs.quoteVoiceEnabled;
    els.quote.classList.toggle('muted', !state.prefs.quoteVoiceEnabled);
    els.smooth.checked = state.prefs.smoothSpeed;
    els.hlToggle.checked = state.prefs.highlight;
    els.dbgAll.checked = state.prefs.debugHighlightAll;
    els.dbgLog.checked = state.prefs.debugLog;
    const n = state.sentences.length;
    const pos = state.index < 0 ? 0 : state.index + 1;
    els.progress.textContent = `${Math.min(pos, n)} / ${n}`;
  }

  function onKey(e) {
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seek(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(-1); }
    else if (e.key === 'Escape') { teardown(); }
  }

  function teardown() {
    stop();
    clearHighlights();
    document.removeEventListener('keydown', onKey, true);
    if (ui && ui.host && ui.host.isConnected) ui.host.remove();
    ui = null;
    for (const p of audioCache.values()) Promise.resolve(p).then((u) => { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
    audioCache.clear();
  }

  function flashMessage(text) {
    if (!ui) return;
    const prev = ui.els.progress.textContent;
    ui.els.progress.textContent = text;
    setTimeout(() => { if (ui) ui.els.progress.textContent = prev; }, 2600);
  }

  function readSelection() {
    injectHighlightCSS();
    const serverChanged = serverBase() !== lastVoicesUrl;
    const sentences = buildSentencesFromSelection();
    if (!sentences.length) { buildUI(); flashMessage('Select some text first, then start again.'); return; }
    stop();
    state.sentences = sentences;
    state.index = 0;
    buildUI();
    if (serverChanged || !voices.length) loadVoices();
    paintAll();
    window.getSelection() && window.getSelection().removeAllRanges();
    document.addEventListener('keydown', onKey, true);
    dlog('readSelection:', sentences.length, 'sentences, server', serverBase());
    play();
  }

  // ---- Triggers: menu commands + hotkey --------------------------------
  function setServerUrl() {
    const current = state.prefs.serverUrl || DEFAULT_SERVER;
    const next = window.prompt('TTS server URL:', current);
    if (next == null) return;
    let url = next.trim().replace(/\/+$/, '');
    if (url && !/^https?:\/\//i.test(url)) url = 'http://' + url;
    state.prefs.serverUrl = url || DEFAULT_SERVER;
    savePrefs();
    lastVoicesUrl = '';
    loadVoices(true);
    if (ui) flashMessage('Server set to ' + serverBase());
  }

  loadPrefs();
  injectHighlightCSS();

  try {
    GM_registerMenuCommand('▶ Read selection aloud (Ctrl+Shift+S)', readSelection);
    GM_registerMenuCommand('⚙ Set TTS server URL…', setServerUrl);
  } catch (e) { /* menu API not available */ }

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'S' || e.key === 's')) {
      e.preventDefault();
      readSelection();
    }
  }, true);

  window.__ttsReader = { readSelection, teardown, setServerUrl };
})();
