/*
 * Read Aloud — content script.
 *
 * Injected on demand (never runs until the user asks). Responsibilities:
 *   - turn the current text selection into a list of sentences, each mapped back
 *     to a live DOM Range so it can be highlighted in place;
 *   - speak them one at a time using the project's TTS server (port 4006 by
 *     default), optionally voicing quoted spans with a second voice;
 *   - render a small transport bar (play/pause, prev/next, speed, voices,
 *     highlight toggle, debug tools, progress) pinned to the top of the page,
 *     inside a shadow root so the page's CSS can't touch it.
 *
 * Audio is fetched through the background service worker (see background.js),
 * which sidesteps the page's Content-Security-Policy. We deliberately do NOT use
 * the browser's speechSynthesis: on Linux (and headless) Chrome usually ships no
 * voices, so it silently produces nothing.
 *
 * Re-injection is a no-op except that it re-reads the current selection — see the
 * guard at the very bottom.
 */
(() => {
  'use strict';

  // Re-injection guard. The background worker re-runs this file every time the
  // user triggers a read; on the 2nd+ run we bail immediately so we don't stack
  // duplicate message listeners, intervals, or transport bars. The message
  // listener registered on the first run handles the (re)start.
  if (window.__ttsReaderLoaded) return;
  window.__ttsReaderLoaded = true;

  const HL_SENTENCE = 'tts-reader-sentence';
  const HL_QUOTE = 'tts-reader-quote';
  const HL_ALL = 'tts-reader-all';
  const STORE_KEY = 'ttsReaderPrefs';
  const META_KEY = 'ttsVoiceMeta';    // { [voiceId]: { volume, hidden, description } }, edited on voices.html
  const DEFAULT_SERVER = `http://localhost:4006`;
  const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
  const PREFETCH_AHEAD = 5;   // sentences fetched ahead when "Prefetch" is on

  // ---- State ------------------------------------------------------------
  const state = {
    sentences: [],        // [{ text, range, quoteRange|null }]
    index: -1,
    mode: 'selection',    // how the current sentences were built (see readSelection)
    playing: false,
    paused: false,
    token: 0,             // bumped on every stop/seek to invalidate stale callbacks
    prefs: {
      rate: 1,
      volume: 1,          // 0..1 master gain applied to every clip
      serverUrl: DEFAULT_SERVER,
      narratorVoice: '',
      quoteVoice: '',
      quoteVoiceEnabled: false,
      quoteVolume: 1,     // 0..2, quote chunks on top of the master volume
      altVoice: '',       // Reddit/HN: every other post/comment is read in this voice
      altVoiceEnabled: false,
      altVolume: 1,       // 0..2, alt-voice chunks on top of the master volume
      userVoice: '',      // Reddit/HN: voice for usernames, when they are read
      hnReadUser: false,  // Hacker News: read each comment's username
      highlight: true,
      follow: true,       // scroll the page to keep the current sentence in view
      prefetch: true,     // fetch the next PREFETCH_AHEAD sentences, not just the next one
      redditSkipUser: true,  // reddit: don't read the author's username
      redditSkipBelow: true, // reddit: don't read votes, Reply/Share, "1 more reply", timestamps
      redditHideAds: true,   // reddit: hide ad/promoted boxes while the reader is open
      redditReadVotes: false, // reddit: say each post's/comment's score after it
      debugHighlightAll: false,
      debugLog: false
    }
  };

  let voices = [];         // [{ id, name, gender, language, ... }] from the server
  let voiceMeta = {};      // per-voice volume / hidden / description (see META_KEY)
  let lastVoicesUrl = '';  // server URL the current `voices` list was loaded from
  let sentenceHL = null;   // Highlight object for the active sentence
  let quoteHL = null;      // Highlight object for the active quote span
  let allHL = null;        // Highlight object for every queued sentence (debug)
  let ui = null;           // { host, root, els } — built lazily

  // Web Audio playback. Each clip is decoded to an AudioBuffer and played through
  // an AudioBufferSourceNode rather than an <audio> element. Element/blob playback
  // is subject to the page's `media-src` CSP (some sites block blob:); Web Audio
  // plays bytes we already hold in JS, so no page CSP can touch it.
  let audioCtx = null;
  let masterGain = null;   // volume node every source routes through (source -> gain -> destination)
  let preMuteVolume = 1;   // volume to restore when the mute button un-mutes
  let clip = null;         // active clip: { buffer, source, startedAt, offset, resolve, paused, pausedAt }

  // ---- Debug logging ----------------------------------------------------
  function dlog(...args) { if (state.prefs.debugLog) console.log('%c[ReadAloud]', 'color:#a855f7', ...args); }
  function derr(...args) { if (state.prefs.debugLog) console.error('[ReadAloud]', ...args); }

  // ======================================================================
  //  Selection -> sentences (with DOM ranges)
  // ======================================================================

  // Collect the text-node pieces that fall inside the selection, in document
  // order, remembering where each piece lands in the concatenated string so any
  // sub-range can be turned back into a DOM Range later.
  function collectPieces(range, { skipChrome = false } = {}) {
    const rootNode = range.commonAncestorContainer;
    const root = rootNode.nodeType === Node.TEXT_NODE ? rootNode.parentNode : rootNode;
    // On a Reddit thread, read only posts and comments, never the page's own
    // controls ("Join the conversation", sort menus, "Comments Section").
    const redditThread = ON_REDDIT && !!document.querySelector(REDDIT_ITEM);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest('script,style,noscript,template,svg')) return NodeFilter.FILTER_REJECT;
        // Whole-page mode: skip site chrome (menus, headers, footers, sidebars).
        if (skipChrome && isChrome(p)) return NodeFilter.FILTER_REJECT;
        // Never read our own UI.
        if (p.closest('#tts-reader-host')) return NodeFilter.FILTER_REJECT;
        if (ON_REDDIT) {
          const role = redditRole(p);
          if (role === null && redditThread) return NodeFilter.FILTER_REJECT;
          if (role === 'user' && state.prefs.redditSkipUser) return NodeFilter.FILTER_REJECT;
          if (role === 'other' && state.prefs.redditSkipBelow) return NodeFilter.FILTER_REJECT;
        }
        if (ON_HN) {
          const role = hnRole(p);
          if (role === 'user' && !state.prefs.hnReadUser) return NodeFilter.FILTER_REJECT;
          if (role === 'other') return NodeFilter.FILTER_REJECT;
        }
        if (isHidden(p)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    // Nearest block-level ancestor of an element (walks past inline wrappers such
    // as <em>/<a>). Used to insert a virtual break between blocks so a heading
    // or list item that has no closing punctuation doesn't merge into the next
    // paragraph's first sentence.
    const blockCache = new Map();
    const blockOf = (el) => {
      let e = el;
      while (e && e !== document.body) {
        if (blockCache.has(e)) return blockCache.get(e);
        const d = getComputedStyle(e).display;
        if (!(d.startsWith('inline') || d === 'contents')) { blockCache.set(el, e); return e; }
        e = e.parentElement;
      }
      return e;
    };

    const pieces = [];
    let combined = '';
    let lastBlock = null;
    let node;
    while ((node = walker.nextNode())) {
      const block = blockOf(node.parentElement);
      // Virtual break at a block boundary. The "\n" belongs to no piece; makeRange
      // never lands on it because splitSentences trims whitespace off span ends.
      if (lastBlock && block !== lastBlock && combined && !/\s$/.test(combined)) combined += '\n';
      lastBlock = block;
      let start = 0;
      let end = node.nodeValue.length;
      // Trim the first/last text node to the actual selection boundaries when
      // those boundaries are text nodes (the common case).
      if (node === range.startContainer && range.startContainer.nodeType === Node.TEXT_NODE) {
        start = range.startOffset;
      }
      if (node === range.endContainer && range.endContainer.nodeType === Node.TEXT_NODE) {
        end = range.endOffset;
      }
      const text = node.nodeValue.slice(start, end);
      if (!text) continue;
      pieces.push({ node, nodeStart: start, globalStart: combined.length, length: text.length });
      combined += text;
    }
    return { pieces, combined };
  }

  // ---- Reddit ----------------------------------------------------------
  // Each post/comment is split into its text (title + body), its author's
  // username, and everything else (votes, Reply/Share/Award, "1 more reply",
  // timestamps, flair). New Reddit uses <shreddit-post>/<shreddit-comment> with
  // named slots; old.reddit uses .thing > .entry.
  const ON_REDDIT = /(^|\.)reddit\.com$/.test(location.hostname);
  // Ad and promoted boxes, hidden while the reader is open (hidden text is never
  // read). Element names only: a promoted post opened on its own page is a plain
  // <shreddit-post>, so this never hides the post being read.
  const REDDIT_ADS = 'shreddit-ad-post, shreddit-comments-page-ad, shreddit-sidebar-ad, shreddit-comment-tree-ad, ' +
    '[slot="comment-tree-ad"], [slot="ad"], ad-slot, .promotedlink:not(shreddit-post), #siteTable_organic, .ad-container';
  function applyRedditAdHiding() {
    if (!ON_REDDIT) return;
    let style = document.getElementById('tts-reader-reddit-ads');
    if (!state.prefs.redditHideAds) { style?.remove(); return; }
    if (style) return;
    style = document.createElement('style');
    style.id = 'tts-reader-reddit-ads';
    style.textContent = `${REDDIT_ADS} { display: none !important; }`;
    document.documentElement.appendChild(style);
  }
  const REDDIT_ITEM = 'shreddit-post, shreddit-comment, .thing';
  const REDDIT_BODY = '[slot="title"], [slot="text-body"], [slot="comment"], [id$="-rtjson-content"], .md, a.title';
  const REDDIT_USER = 'a[href*="/user/"], a[href*="/u/"], a.author, [slot="authorName"]';
  // 'body' | 'user' | 'other', or null for text that isn't part of a post or
  // comment (except buttons such as "View more comments", which count as other).
  function redditRole(el) {
    const item = el.closest(REDDIT_ITEM);
    if (!item) return el.closest('button, faceplate-partial') ? 'other' : null;
    const inItem = (sel) => { const m = el.closest(sel); return !!m && item.contains(m); };
    if (inItem(REDDIT_BODY)) return 'body';
    if (inItem(REDDIT_USER)) return 'user';
    return 'other';
  }

  // ---- Hacker News -----------------------------------------------------
  // Read story titles, the story's own text and comment text. Never the comment
  // header (age, "parent | next", "[–]"), the "reply" link, points, the
  // "(domain)" after a title, or the nav/footer. Usernames are optional.
  const ON_HN = location.hostname === 'news.ycombinator.com';
  const HN_BODY = '.titleline, .toptext, .commtext';
  function hnRole(el) {
    if (el.closest('.sitebit')) return 'other';
    if (el.closest('.commtext .reply')) return 'other'; // older markup nests "reply" in the text
    if (el.closest(HN_BODY)) return 'body';
    if (el.closest('a.hnuser')) return 'user';
    return 'other';
  }

  // The post or comment an element belongs to (Reddit/HN), or null elsewhere.
  function commentItemOf(el) {
    if (ON_REDDIT) return el.closest(REDDIT_ITEM);
    if (ON_HN) return el.closest('tr.athing');
    return null;
  }

  // A username line (Reddit with Skip user off, HN with Read user on); spoken in
  // the user voice.
  function isUserText(el) {
    if (ON_REDDIT) return redditRole(el) === 'user';
    if (ON_HN) return hnRole(el) === 'user';
    return false;
  }

  // Invisible text: hidden by any ancestor (display:none on a wrapper, a closed
  // <details>, visibility:hidden), not just by its own parent. checkVisibility()
  // answers false for a display:contents element (it has no box), so ask the
  // nearest ancestor that has one.
  function isHidden(el) {
    let e = el;
    while (e && getComputedStyle(e).display === 'contents') e = e.parentElement;
    if (!e) return false;
    if (e.checkVisibility) return !e.checkVisibility({ visibilityProperty: true });
    const cs = getComputedStyle(e);
    return cs.display === 'none' || cs.visibility === 'hidden';
  }

  // Turn a [start,end) span of the combined string into a DOM Range.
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
    try {
      r.setStart(a.node, a.offset);
      r.setEnd(b.node, b.offset);
    } catch {
      return null;
    }
    return r;
  }

  // Heuristic sentence splitter over the combined string. Returns spans
  // [{ start, end }] into that string, trimmed of surrounding whitespace.
  const ABBR = /(?:^|\s)(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|fig|no|vol|pp|al|ie|eg|inc|ltd|co|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.$/i;
  const INITIALS = /(?:^|[^A-Za-z.])(?:(?:[A-Za-z]\.)+[A-Za-z]|[A-Z])$/;
  function splitSentences(text) {
    const spans = [];
    // "\n" only ever appears as the virtual block break inserted by collectPieces
    // (real whitespace runs are irrelevant to the split), so treat it as a hard
    // sentence boundary.
    const re = /[.!?]+(?=[\s"'”’)\]]|$)|\n/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const end = m.index + m[0].length;
      if (m[0] !== '\n') {
        const prev = text[m.index - 1];
        const next = text[end];
        // Skip decimals / version numbers like 3.14.
        if (/\d/.test(prev) && /\d/.test(next)) continue;
        // Skip common abbreviations (Dr., e.g., etc.).
        if (ABBR.test(text.slice(Math.max(0, m.index - 6), m.index + 1))) continue;
        // Skip initialisms and initials: "U.S.", "U.K.", "a.m.", "J. Smith". A
        // missed boundary costs nothing audible (the voice still pauses at the
        // period inside one clip); a false one cuts "the U.S. | government" apart.
        if (m[0] === '.' && INITIALS.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
      }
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

  // Find the first quoted span inside a sentence's combined-string range, so it
  // can be highlighted / voiced separately. Returns {start,end} (global) or null.
  const OPEN = '“‘«„';
  const CLOSE = '”’»';
  function firstQuoteSpan(text, base) {
    let open = -1;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (open === -1) {
        if (ch === '"' || OPEN.includes(ch)) open = i;
      } else if (ch === '"' || CLOSE.includes(ch)) {
        return { start: base + open, end: base + i + 1 };
      }
    }
    return null;
  }

  function buildSentencesFromSelection() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return [];
    return buildSentencesFromRange(sel.getRangeAt(0));
  }

  // Whole-page mode (Ctrl+Shift+D): pick the element most likely to hold the
  // article body and read everything inside it. Order of preference: <article>,
  // <main>, role=main, common content ids/classes, then the largest text block
  // among a few candidates, then <body>. Nav/header/footer/aside are skipped by
  // collectPieces via the CHROME selector below.
  const CHROME = 'nav,aside,form,[role="navigation"],[role="banner"],[role="contentinfo"],[role="complementary"],[aria-hidden="true"]';
  // <header>/<footer> are site chrome unless they sit inside an <article>, where
  // they usually hold the title and byline.
  function isChrome(el) {
    if (el.closest(CHROME)) return true;
    const hf = el.closest('header,footer');
    return !!hf && !hf.closest('article');
  }
  function findPageRoot() {
    const prefer = ['article', 'main', '[role="main"]', '#content', '#main', '.post-content', '.entry-content', '.article-body', '.story-body'];
    const textLen = (el) => (el?.innerText || '').replace(/\s+/g, ' ').trim().length;
    let best = null;
    let bestLen = 0;
    for (const sel of prefer) {
      for (const el of document.querySelectorAll(sel)) {
        const len = textLen(el);
        if (len > bestLen) { best = el; bestLen = len; }
      }
      // Stop at the first selector that yields a reasonably sized block.
      if (bestLen > 400) return best;
    }
    return bestLen > 0 ? best : document.body;
  }

  function buildSentencesFromPage() {
    const root = findPageRoot();
    if (!root) return [];
    const range = document.createRange();
    range.selectNodeContents(root);
    dlog('page root:', root.tagName, root.id || '', root.className || '');
    return buildSentencesFromRange(range, { skipChrome: true });
  }

  // Index of the first sentence at or after the last right-click point recorded
  // by ctx.js. Returns 0 (top of page) when the point is unknown or stale.
  function sentenceIndexAtLastContextClick(sentences) {
    const ctx = window.__ttsReaderCtx;
    if (!ctx || Date.now() - ctx.at > 60000) return -1;
    return sentenceIndexAtPoint(sentences, ctx);
  }

  // Index of the first sentence at or after the viewport point {x, y, target}.
  function sentenceIndexAtPoint(sentences, ctx) {
    let caret = null;
    try {
      if (document.caretRangeFromPoint) {
        caret = document.caretRangeFromPoint(ctx.x, ctx.y);
      } else if (document.caretPositionFromPoint) {
        const c = document.caretPositionFromPoint(ctx.x, ctx.y);
        if (c) { caret = document.createRange(); caret.setStart(c.offsetNode, c.offset); caret.collapse(true); }
      }
    } catch { caret = null; }
    // Fall back to the clicked element itself (e.g. an image or a link).
    if (!caret && ctx.target?.nodeType === Node.ELEMENT_NODE) {
      caret = document.createRange(); caret.setStartBefore(ctx.target); caret.collapse(true);
    }
    if (!caret) return -1;
    for (let i = 0; i < sentences.length; i++) {
      try {
        // comparePoint: -1 = point before the sentence, 0 = inside, 1 = after.
        if (sentences[i].range.comparePoint(caret.startContainer, caret.startOffset) <= 0) return i;
      } catch { /* node outside the range's tree — keep looking */ }
    }
    return -1;
  }

  // Say "web link" instead of reading a URL out character by character, plus the
  // domain when it's short enough to be worth hearing ("web link youtube.com").
  // Only the spoken text changes; the highlight still covers the whole URL.
  const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"]*/gi;
  const SHORT_DOMAIN = 15;
  function speakLinks(text) {
    return text.replace(URL_RE, (url) => {
      const trail = url.match(/[).,;:!?'’"]+$/)?.[0] || ''; // sentence punctuation isn't part of the link
      const bare = trail ? url.slice(0, -trail.length) : url;
      const domain = bare.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#:]/)[0].toLowerCase();
      return (domain && domain.length < SHORT_DOMAIN ? `web link ${domain}` : 'web link') + trail;
    });
  }

  function buildSentencesFromRange(range, opts = {}) {
    const { pieces, combined } = collectPieces(range, opts);
    if (!pieces.length) return [];

    const out = [];
    for (const span of splitSentences(combined)) {
      const range = makeRange(pieces, span.start, span.end);
      if (!range) continue;
      const text = speakLinks(combined.slice(span.start, span.end).replace(/\s+/g, ' ').trim());
      if (!text) continue;
      const q = firstQuoteSpan(combined.slice(span.start, span.end), span.start);
      const quoteRange = q ? makeRange(pieces, q.start, q.end) : null;
      const startEl = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
      const user = (ON_REDDIT || ON_HN) && !!startEl && isUserText(startEl);
      out.push({ text, range, quoteRange, user, alt: false, item: startEl && commentItemOf(startEl) });
    }
    // Alt voice: number the posts/comments in reading order; the odd ones get the
    // alt voice (whether that is used is decided per chunk, so the toggle needs no rebuild).
    const order = new Map();
    for (const s of out) {
      if (!s.item) continue;
      if (!order.has(s.item)) order.set(s.item, order.size);
      s.alt = order.get(s.item) % 2 === 1;
    }
    return ON_REDDIT && state.prefs.redditReadVotes ? addRedditVotes(out) : out;
  }

  // "Read votes": after the last sentence of each post/comment, speak its score
  // ("34 votes"). Reddit draws the count itself from the `score` attribute
  // (data-score on old.reddit) rather than as page text, so it's read from
  // there; the highlight sits on the item's action row, or its last sentence.
  function addRedditVotes(sentences) {
    const itemOf = (s) => {
      const n = s.range.startContainer;
      return (n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement)?.closest(REDDIT_ITEM) || null;
    };
    const out = [];
    for (let i = 0; i < sentences.length; i++) {
      out.push(sentences[i]);
      const item = itemOf(sentences[i]);
      if (!item || (sentences[i + 1] && itemOf(sentences[i + 1]) === item)) continue;
      const score = item.getAttribute('score') ?? item.dataset.score;
      if (score == null || score === '' || !Number.isFinite(Number(score))) continue;
      const row = [...item.querySelectorAll('[slot="actionRow"], .flat-list.buttons')].find((r) => r.closest(REDDIT_ITEM) === item);
      let range = sentences[i].range;
      if (row) { range = document.createRange(); range.selectNodeContents(row); }
      out.push({ text: `${score} ${Math.abs(Number(score)) === 1 ? 'vote' : 'votes'}.`, range, quoteRange: null, alt: sentences[i].alt });
    }
    return out;
  }

  // ======================================================================
  //  Quote-aware tokenising (for the second voice during playback)
  // ======================================================================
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

  // Debug: paint (or clear) every queued sentence's range at once.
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
    sentenceHL?.clear();
    quoteHL?.clear();
    allHL?.clear();
  }

  function scrollToSentence(sentence) {
    if (!state.prefs.follow) return;
    const rect = sentence?.range?.getBoundingClientRect?.();
    if (!rect || (rect.width === 0 && rect.height === 0)) return;
    const barH = ui?.bar?.getBoundingClientRect().height || 52;
    const margin = 24;
    if (rect.top < barH + margin || rect.bottom > window.innerHeight - margin) {
      const target = window.scrollY + rect.top - Math.max(barH + margin, window.innerHeight * 0.35);
      window.scrollTo({ top: target, behavior: 'smooth' });
    }
  }

  // ======================================================================
  //  TTS server: fetch (via background proxy) + audio cache
  // ======================================================================
  function serverBase() {
    return (state.prefs.serverUrl || DEFAULT_SERVER).replace(/\/+$/, '');
  }

  function ttsUrl(text, voice) {
    const p = new URLSearchParams({
      text,
      // Always rendered at the model's natural speed; the speed-up happens here,
      // as a pitch-preserving stretch (see wsolaStretch).
      speed: '1',
      // WAV, not MP3: the server is local, so size doesn't matter, and skipping
      // the lossy MP3 re-encode keeps consonants crisper.
      format: 'wav',
      useCache: 'true'
    });
    if (voice) p.set('voice', voice);
    return `${serverBase()}/api/tts?${p.toString()}`;
  }

  // Ask the background worker to fetch `url`. `as` is 'audio' or 'json'.
  function proxy(url, as) {
    return new Promise((resolve, reject) => {
      let settled = false;
      try {
        chrome.runtime.sendMessage({ type: 'TTS_PROXY', url, as }, (resp) => {
          settled = true;
          if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
          if (!resp || !resp.ok) { reject(new Error((resp && resp.error) || 'proxy failed')); return; }
          resolve(resp);
        });
      } catch (e) { reject(e); }
      // Guard against a dropped service worker never calling back.
      setTimeout(() => { if (!settled) reject(new Error('TTS request timed out')); }, 20000);
    });
  }

  // Lazily create the AudioContext. It starts suspended until the page has a user
  // gesture ("sticky activation" — selecting text counts), so resume() succeeds
  // when the user triggers a read. A fallback gesture listener (see init) unlocks
  // it too, for the rare case the page had no prior activation.
  function getCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  // The master volume node. Every clip's source connects here instead of
  // straight to the destination, so a single gain controls overall loudness.
  function getGain() {
    const ctx = getCtx();
    if (!masterGain) {
      masterGain = ctx.createGain();
      masterGain.gain.value = clampVol(state.prefs.volume);
      masterGain.connect(ctx.destination);
    }
    return masterGain;
  }

  function clampVol(v) {
    v = Number(v);
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
  }

  // url -> Promise<AudioBuffer>. Bounded so long reads don't grow without bound,
  // but big enough to hold the prefetch window (several chunks per sentence when
  // the quote voice is on) plus a few sentences behind for prev.
  const audioCache = new Map();
  const AUDIO_CACHE_MAX = 40;
  function fetchClip(text, voice) {
    const url = ttsUrl(text, voice);
    if (audioCache.has(url)) return audioCache.get(url);
    const t0 = performance.now();
    const promise = proxy(url, 'audio')
      .then((r) => {
        const bin = atob(r.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        // decodeAudioData detaches the ArrayBuffer, but we don't reuse it.
        return getCtx().decodeAudioData(bytes.buffer).then((audioBuffer) => {
          dlog(`fetched+decoded clip in ${Math.round(performance.now() - t0)}ms (${bytes.length}b)`, voice || '(default)', JSON.stringify(text.slice(0, 40)));
          return audioBuffer;
        });
      })
      .catch((e) => { audioCache.delete(url); throw e; }); // don't cache failures
    audioCache.set(url, promise);
    if (audioCache.size > AUDIO_CACHE_MAX) {
      audioCache.delete(audioCache.keys().next().value); // AudioBuffers are GC'd; nothing to revoke
    }
    return promise;
  }

  // Each chunk carries its role ('narrator' | 'quote' | 'alt' | 'user'), which
  // picks the role volume it plays at (see chunkGain).
  function chunksForSentence(sentence) {
    const useAlt = sentence.alt && state.prefs.altVoiceEnabled && state.prefs.altVoice && (ON_REDDIT || ON_HN);
    const narrator = (useAlt ? state.prefs.altVoice : state.prefs.narratorVoice) || '';
    const narratorRole = useAlt ? 'alt' : 'narrator';
    const quoteVoice = state.prefs.quoteVoice || '';
    if (sentence.user && state.prefs.userVoice) return [{ text: sentence.text, voice: state.prefs.userVoice, role: 'user' }];
    if (!state.prefs.quoteVoiceEnabled || !quoteVoice) {
      return [{ text: sentence.text, voice: narrator, role: narratorRole }];
    }
    return tokenizeQuotes(sentence.text).map((p) => ({
      text: p.text,
      voice: p.quote ? quoteVoice : narrator,
      role: p.quote ? 'quote' : narratorRole
    }));
  }

  // Gain for one chunk, applied before the master volume: the role volume
  // (quote/alt sliders in the bar) times the voice's own volume (voices page).
  function chunkGain(chunk) {
    const role = chunk?.role === 'quote' ? state.prefs.quoteVolume : chunk?.role === 'alt' ? state.prefs.altVolume : 1;
    return clampGain(role) * clampGain(voiceMeta[chunk?.voice]?.volume ?? 1);
  }
  function clampGain(v) {
    v = Number(v);
    return Number.isFinite(v) ? Math.min(2, Math.max(0, v)) : 1;
  }

  // Warm the cache ahead of playback. With "Prefetch" on, every chunk of the next
  // PREFETCH_AHEAD sentences is fetched one at a time (in order, so the server
  // isn't asked to render them all at once and the nearest is ready first); a
  // seek/stop bumps the token and abandons the rest. Off: just the next
  // sentence's first chunk.
  async function preloadNext(token) {
    if (!state.prefs.prefetch) {
      const nextSentence = state.sentences[state.index + 1];
      const first = nextSentence && chunksForSentence(nextSentence)[0];
      if (first) clipAtRate(first.text, first.voice).catch(() => { /* preload best-effort */ });
      return;
    }
    const from = state.index + 1;
    const to = Math.min(state.sentences.length, from + PREFETCH_AHEAD);
    for (let i = from; i < to; i++) {
      for (const chunk of chunksForSentence(state.sentences[i])) {
        if (token !== state.token) return;
        try { await clipAtRate(chunk.text, chunk.voice); } catch { return; /* preload best-effort */ }
      }
    }
  }

  // WSOLA time-stretch: change tempo by `rate` without changing pitch — the same
  // family of algorithm Chrome uses for <audio>.playbackRate, which is why the
  // reader app's speed-up sounds crisp. Rendering at speed 1 and stretching keeps
  // every phoneme the model produced; asking the model itself to speak faster
  // squashes them together. `channels` is Float32Array[]; returns new arrays.
  function wsolaStretch(channels, sampleRate, rate) {
    const len = channels[0].length;
    const N = 2 * Math.round(sampleRate * 0.015);  // 30 ms frame
    const Hs = N / 2;                               // synthesis hop (50% overlap)
    const Ha = Hs * rate;                           // analysis hop
    const delta = Math.round(sampleRate * 0.010);   // ±10 ms search for the best-matching frame
    const outLen = Math.max(1, Math.round(len / rate));
    const out = channels.map(() => new Float32Array(outLen + N));
    if (len < N * 2) return channels.map((c) => c.slice());

    // Correlate on a mono mix-down.
    let mono = channels[0];
    if (channels.length > 1) {
      mono = new Float32Array(len);
      for (const c of channels) for (let i = 0; i < len; i++) mono[i] += c[i] / channels.length;
    }
    const win = new Float32Array(N);
    for (let n = 0; n < N; n++) win[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N);

    // Normalised similarity of the frame at x to the frame at t, sampled every `step`.
    const score = (t, x, step) => {
      let dot = 0, ex = 1e-9;
      for (let n = 0; n < N; n += step) { const b = mono[x + n]; dot += mono[t + n] * b; ex += b * b; }
      return dot / Math.sqrt(ex);
    };

    let prev = 0;
    for (let k = 0; ; k++) {
      const outPos = k * Hs;
      if (outPos >= outLen) break;
      const nominal = Math.round(k * Ha);
      let best;
      if (k === 0) best = 0;
      else {
        const target = Math.min(prev + Hs, len - N); // natural continuation of the last frame
        const lo = Math.max(0, nominal - delta);
        const hi = Math.min(len - N, nominal + delta);
        if (lo > hi) break;
        best = lo;
        let bestScore = -Infinity;
        for (let x = lo; x <= hi; x += 4) {          // coarse pass
          const s = score(target, x, 4);
          if (s > bestScore) { bestScore = s; best = x; }
        }
        const c = best;
        for (let x = Math.max(lo, c - 3); x <= Math.min(hi, c + 3); x++) { // refine
          const s = score(target, x, 2);
          if (s > bestScore) { bestScore = s; best = x; }
        }
      }
      for (let ci = 0; ci < channels.length; ci++) {
        const src = channels[ci], dst = out[ci];
        for (let n = 0; n < N; n++) {
          // No fade-in on the very first frame (nothing overlaps it).
          const w = k === 0 && n < Hs ? 1 : win[n];
          dst[outPos + n] += src[best + n] * w;
        }
      }
      prev = best;
    }
    return out.map((c) => c.subarray(0, outLen));
  }

  // The decoded clip at the current speed. Stretched copies are kept per buffer
  // so prefetched sentences are ready and a replay doesn't stretch again.
  const stretchCache = new WeakMap(); // AudioBuffer -> Map(rate -> AudioBuffer)
  function atRate(buffer) {
    const rate = Number(state.prefs.rate) || 1;
    if (Math.abs(rate - 1) < 0.01) return buffer;
    let byRate = stretchCache.get(buffer);
    if (!byRate) stretchCache.set(buffer, (byRate = new Map()));
    if (byRate.has(rate)) return byRate.get(rate);
    const t0 = performance.now();
    const chans = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
    const out = wsolaStretch(chans, buffer.sampleRate, rate);
    const stretched = getCtx().createBuffer(out.length, out[0].length, buffer.sampleRate);
    out.forEach((data, c) => stretched.copyToChannel(data, c));
    byRate.set(rate, stretched);
    dlog(`stretched ${buffer.duration.toFixed(2)}s to ${rate}× in ${Math.round(performance.now() - t0)}ms`);
    return stretched;
  }
  // Fetch + decode + stretch to the current speed.
  const clipAtRate = (text, voice) => fetchClip(text, voice).then(atRate);

  // ======================================================================
  //  Playback
  // ======================================================================
  // Start (or restart, for resume) the current clip's source node at `fromOffset`
  // seconds. The buffer is already stretched to the reading speed, so
  // playbackRate stays 1 (it would shift the pitch).
  function startSource(fromOffset) {
    const ctx = getCtx();
    const source = ctx.createBufferSource();
    source.buffer = clip.buffer;
    if (!clip.gain) {
      clip.gain = ctx.createGain();
      clip.gain.gain.value = chunkGain(clip.chunk);
      clip.gain.connect(getGain());
    }
    source.connect(clip.gain);
    source.onended = () => {
      if (!clip || clip.source !== source || clip.paused) return; // superseded or paused
      const r = clip.resolve;
      clip = null;
      if (r) r();
    };
    clip.source = source;
    clip.startedAt = ctx.currentTime;
    clip.offset = fromOffset;
    source.start(0, Math.min(fromOffset, clip.buffer.duration));
  }

  // Play a decoded buffer to completion. Resolves when it ends (or is killed).
  function playClip(buffer, chunk) {
    return new Promise((resolve) => {
      clip = { buffer, chunk, gain: null, source: null, startedAt: 0, offset: 0, resolve, paused: false, pausedAt: 0 };
      startSource(0);
    });
  }

  function pauseClip() {
    if (!clip || clip.paused) return;
    const elapsed = clip.offset + (getCtx().currentTime - clip.startedAt);
    clip.paused = true;
    clip.pausedAt = Math.max(0, Math.min(elapsed, clip.buffer.duration));
    try { clip.source.onended = null; clip.source.stop(); } catch { /* ignore */ }
  }

  function resumeClip() {
    if (!clip || !clip.paused) return;
    clip.paused = false;
    startSource(clip.pausedAt);
  }

  // Stop the current clip and unblock whatever awaits it (the token guard in the
  // speak loop turns the continuation into a no-op).
  function killClip() {
    if (!clip) return;
    const r = clip.resolve;
    try { if (clip.source) { clip.source.onended = null; clip.source.stop(); } } catch { /* ignore */ }
    clip = null;
    if (r) r();
  }

  async function speakSentence(sentence, token) {
    const chunks = chunksForSentence(sentence);
    for (const chunk of chunks) {
      if (token !== state.token) return;
      let buffer;
      try {
        buffer = await clipAtRate(chunk.text, chunk.voice);
        hideServerError(); // audio came through — server is fine
      } catch (err) {
        derr('fetch/decode failed', err?.message || err);
        showServerError(err?.message || String(err));
        stop();
        return;
      }
      if (token !== state.token) return;
      await playClip(buffer, chunk);
    }
  }

  async function speakCurrent() {
    const sentence = state.sentences[state.index];
    if (!sentence) { stop(); return; }
    const token = ++state.token;
    killClip(); // halt any clip from a previous sentence immediately
    state.playing = true;
    state.paused = false;
    paintHighlight(sentence);
    scrollToSentence(sentence);
    updateUI();
    dlog(`speak sentence ${state.index + 1}/${state.sentences.length}`, JSON.stringify(sentence.text.slice(0, 60)));
    // After the current sentence's first chunk, so prefetching never delays it.
    const first = chunksForSentence(sentence)[0];
    (first ? clipAtRate(first.text, first.voice) : Promise.resolve())
      .catch(() => {})
      .then(() => preloadNext(token));
    await speakSentence(sentence, token);
    if (token !== state.token) return; // superseded by seek/stop/rate-change
    if (state.index < state.sentences.length - 1) {
      state.index++;
      speakCurrent();
    } else {
      dlog('reached end');
      stop(true);
    }
  }

  function play() {
    if (!state.sentences.length) return;
    if (state.paused && clip) { // resume a paused clip
      state.paused = false;
      state.playing = true;
      resumeClip();
      updateUI();
      return;
    }
    getCtx(); // ensure the audio context is unlocked on this user gesture
    if (state.index < 0) state.index = 0;
    speakCurrent();
  }

  function pause() {
    if (!state.playing) return;
    pauseClip();
    state.playing = false;
    state.paused = true;
    updateUI();
  }

  function togglePlay() {
    if (state.playing) pause();
    else play();
  }

  function stop(keepIndex = false) {
    state.token++;
    state.playing = false;
    state.paused = false;
    killClip();
    if (!keepIndex) state.index = -1;
    clearHighlights();
    if (state.prefs.debugHighlightAll) paintAll();
    updateUI();
  }

  function seek(delta) {
    if (!state.sentences.length) return;
    jumpTo((state.index < 0 ? 0 : state.index) + delta);
  }

  // Move to sentence `index`; keeps playing if playing, else just highlights it.
  // `{ play: true }` starts playback from there either way.
  function jumpTo(index, { play: andPlay = false } = {}) {
    if (!state.sentences.length) return;
    const target = Math.min(state.sentences.length - 1, Math.max(0, index));
    state.index = target;
    if (state.playing || andPlay) {
      getCtx();
      speakCurrent();
    } else {
      state.paused = false;
      paintHighlight(state.sentences[target]);
      scrollToSentence(state.sentences[target]);
      updateUI();
    }
  }

  function setRate(rate) {
    state.prefs.rate = rate;
    savePrefs();
    updateUI();
    // Clips are stretched when they start, so re-speak the current sentence to
    // hear the new speed (the audio itself is cached; no new server render).
    if (state.playing) speakCurrent();
  }

  function stepRate(dir) {
    const i = RATES.indexOf(state.prefs.rate);
    const base = i === -1 ? RATES.indexOf(1) : i;
    const next = Math.min(RATES.length - 1, Math.max(0, base + dir));
    setRate(RATES[next]);
  }

  // Volume rides on a live gain node, so — unlike speed — it applies to the
  // playing clip immediately, no re-fetch. A short ramp avoids a click.
  function setVolume(vol) {
    const v = clampVol(vol);
    state.prefs.volume = v;
    if (masterGain) {
      const ctx = getCtx();
      try { masterGain.gain.setTargetAtTime(v, ctx.currentTime, 0.015); }
      catch { masterGain.gain.value = v; }
    }
    savePrefs();
    updateUI();
  }

  // A role or voice volume changed: apply it to the playing clip right away.
  function refreshClipGain() {
    if (!clip?.gain) return;
    try { clip.gain.gain.setTargetAtTime(chunkGain(clip.chunk), getCtx().currentTime, 0.015); }
    catch { clip.gain.gain.value = chunkGain(clip.chunk); }
  }

  function setRoleVolume(key, vol) {
    state.prefs[key] = clampGain(vol);
    refreshClipGain();
    savePrefs();
    updateUI();
  }

  // Test button: speak a short sample in `voice` at the volume its role would
  // get. Pauses reading first; a second test cuts the first one off.
  let testSource = null;
  async function testVoice(voice, role) {
    if (!voice) return;
    if (state.playing) pause();
    try { testSource?.stop(); } catch { /* already ended */ }
    testSource = null;
    const v = voiceById(voice);
    const name = (v?.speaker || v?.name || voice).replace(/[_-]+/g, ' ');
    let buffer;
    try {
      buffer = await clipAtRate(`Hello, I'm ${name}. This is how I sound reading aloud.`, voice);
      hideServerError();
    } catch (err) {
      showServerError(err?.message || String(err));
      return;
    }
    const ctx = getCtx();
    const gain = ctx.createGain();
    gain.gain.value = chunkGain({ voice, role });
    gain.connect(getGain());
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start();
    testSource = source;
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
  //  Preferences
  // ======================================================================
  function loadPrefs() {
    return new Promise((resolve) => {
      try {
        chrome.storage?.local.get(STORE_KEY, (res) => {
          if (res && res[STORE_KEY]) Object.assign(state.prefs, res[STORE_KEY]);
          if (!state.prefs.serverUrl) state.prefs.serverUrl = DEFAULT_SERVER;
          resolve();
        });
      } catch { resolve(); }
    });
  }
  function savePrefs() {
    try { chrome.storage?.local.set({ [STORE_KEY]: state.prefs }); } catch { /* ignore */ }
  }
  function loadVoiceMeta() {
    return new Promise((resolve) => {
      try {
        chrome.storage?.local.get(META_KEY, (res) => { voiceMeta = (res && res[META_KEY]) || {}; resolve(); });
      } catch { resolve(); }
    });
  }
  // The voices page saves as you edit; pick its changes up live.
  function onStorageChanged(changes, area) {
    if (area !== 'local' || !changes[META_KEY]) return;
    voiceMeta = changes[META_KEY].newValue || {};
    refreshClipGain();
    populateVoiceSelects();
  }

  // ======================================================================
  //  Voices (from the TTS server)
  // ======================================================================
  function voiceById(id) {
    return voices.find((v) => v.id === id) || null;
  }

  async function loadVoices(force = false) {
    const base = serverBase();
    if (!force && base === lastVoicesUrl && voices.length) return;
    try {
      const r = await proxy(`${base}/api/voices`, 'json');
      voices = Array.isArray(r.json) ? r.json : [];
      lastVoicesUrl = base;
      hideServerError(); // reached the server — clear any stale banner
      dlog('loaded', voices.length, 'voices from', base);
    } catch (e) {
      derr('voices fetch failed', e?.message || e);
      voices = [];
      showServerError(e?.message || String(e));
    }
    if (voices.length) {
      const en = voices.filter((v) => /^en/i.test(v.language || v.id));
      const pool = en.length ? en : voices;
      if (!state.prefs.narratorVoice || !voiceById(state.prefs.narratorVoice)) {
        state.prefs.narratorVoice = pool[0].id;
      }
      if (!state.prefs.quoteVoice || !voiceById(state.prefs.quoteVoice)) {
        const other = pool.find((v) => v.id !== state.prefs.narratorVoice) || pool[0];
        state.prefs.quoteVoice = other.id;
      }
      if (!state.prefs.userVoice || !voiceById(state.prefs.userVoice)) {
        const taken = [state.prefs.narratorVoice, state.prefs.quoteVoice];
        state.prefs.userVoice = (pool.find((v) => !taken.includes(v.id)) || pool[0]).id;
      }
      if (!state.prefs.altVoice || !voiceById(state.prefs.altVoice)) {
        const taken = [state.prefs.narratorVoice, state.prefs.quoteVoice, state.prefs.userVoice];
        state.prefs.altVoice = (pool.find((v) => !taken.includes(v.id)) || pool[0]).id;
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
    .bar {
      position: fixed; top: 0; left: 0; right: 0; z-index: 2147483647;
      display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      padding: 4px 10px; box-sizing: border-box;
      font: 12px/1.2 "Read Aloud Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-feature-settings: "cv11", "ss01"; -webkit-font-smoothing: antialiased;
      color: #f4f4f5; background: #18181bec; backdrop-filter: blur(8px);
      border-bottom: 1px solid #3f3f46; box-shadow: 0 2px 10px rgba(0,0,0,.35);
    }
    .grp { display: flex; align-items: center; gap: 4px; }
    /* Transport buttons sit flush, sharing their borders. */
    .grp.joined { gap: 0; }
    .grp.joined button.btn + button.btn { margin-left: -1px; }
    .sep { width: 1px; align-self: stretch; background: #3f3f46; margin: 2px 2px; }
    button.btn {
      all: unset; cursor: pointer; user-select: none;
      display: inline-flex; align-items: center; justify-content: center;
      min-width: 22px; height: 22px; padding: 0 6px; border-radius: 0;
      background: #27272a; color: #f4f4f5; font-size: 12px;
      border: 1px solid #3f3f46;
    }
    button.btn:hover { background: #3f3f46; }
    button.btn.icon { padding: 0 4px; }
    button.btn.icon svg { display: block; width: 11px; height: 11px; }
    button.btn.labelled { gap: 4px; padding: 0 6px; }
    button.btn.bare { background: transparent; border-color: transparent; }
    button.btn.bare:hover { background: #3f3f46; }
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
    select {
      all: unset; cursor: pointer; box-sizing: border-box; display: inline-block;
      width: 140px; height: 22px; line-height: 20px; padding: 0 5px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      border-radius: 0; background: #27272a; color: #f4f4f5; border: 1px solid #3f3f46;
      font-size: 12px; color-scheme: dark;
    }
    /* Per-voice controls: [select][test][volume]. */
    .vctl { display: inline-flex; align-items: center; gap: 4px; }
    .vctl button.btn { min-width: 20px; height: 22px; padding: 0 3px; }
    input.vol.small { width: 48px; }
    /* The dropdown list is painted by the browser using the select's colours;
       spell them out so the options read as light text on a dark list. */
    select option { background: #18181b; color: #f4f4f5; }
    select option:checked { background: #2563eb; color: #fff; }
    select optgroup { background: #18181b; color: #a1a1aa; font-style: normal; font-weight: 600; }
    label.chk { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; white-space: nowrap; }
    /* Custom checkbox: a flat square that fills with the accent and shows a
       CSS-drawn tick (no image, so no page CSP can block it). */
    label.chk input {
      --acc: #2563eb;
      -webkit-appearance: none; appearance: none; flex: none; cursor: pointer;
      position: relative; width: 13px; height: 13px; margin: 0; box-sizing: border-box;
      border: 1.5px solid #71717a; border-radius: 3px; background: #27272a;
      transition: background .12s, border-color .12s;
    }
    label.chk:hover input { border-color: #a1a1aa; }
    label.chk input:checked { background: var(--acc); border-color: var(--acc); }
    label.chk input:checked::after {
      content: ''; position: absolute; left: 3.2px; top: 0.6px; width: 3px; height: 6.5px;
      border: solid #fff; border-width: 0 1.8px 1.8px 0; transform: rotate(45deg);
    }
    label.chk input:focus-visible { outline: 2px solid var(--acc); outline-offset: 1px; }
    label.chk.dbg input { --acc: #a855f7; }
    .title { font-weight: 600; letter-spacing: .02em; opacity: .9; }
    .progress { font-variant-numeric: tabular-nums; opacity: .85; white-space: nowrap; }
    .spacer { flex: 1 1 auto; }
    /* Second row: a slider across the full width showing how far through the
       queued sentences we are; dragging it jumps to that sentence. */
    .seekrow { flex: 1 1 100%; display: flex; align-items: center; gap: 10px; }
    .seekrow .pct { min-width: 38px; text-align: right; font-variant-numeric: tabular-nums; opacity: .85; }
    input.seek {
      -webkit-appearance: none; appearance: none; cursor: pointer;
      flex: 1 1 auto; height: 6px; margin: 0; outline: none;
      background: linear-gradient(to right, #2563eb var(--fill, 0%), #3f3f46 var(--fill, 0%));
    }
    input.seek::-webkit-slider-thumb {
      -webkit-appearance: none; appearance: none;
      width: 6px; height: 16px; background: #f4f4f5; border: 1px solid #52525b;
    }
    input.seek::-moz-range-thumb { width: 6px; height: 16px; border: 1px solid #52525b; background: #f4f4f5; }
    .muted { opacity: .55; }
    .dbg-wrap { display: flex; align-items: center; gap: 8px; opacity: .8; }
    @media (max-width: 860px) {
      .title, .voicewrap .lbl, .dbg-wrap .dlbl { display: none; }
      select { width: 108px; }
    }
    /* Full-width error row that wraps onto its own line under the controls and
       stays put until the server responds — no more guessing whether it's up. */
    .errbar {
      flex: 1 1 100%; display: none; align-items: center; gap: 10px;
      margin: 4px -12px -6px; padding: 9px 12px; box-sizing: border-box;
      color: #fff; background: #b91c1c; border-top: 1px solid #7f1d1d;
    }
    .errbar.show { display: flex; }
    .errbar .emsg { flex: 1 1 auto; line-height: 1.35; }
    .errbar .emsg b { font-weight: 700; }
    .errbar .emsg code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      background: #00000033; padding: 1px 5px; border-radius: 4px;
    }
    .errbar button.btn { background: #7f1d1d; border-color: #fca5a5; color: #fff; }
    .errbar button.btn:hover { background: #991b1b; }
  `;

  // Transport glyphs: plain geometric SVG, filled with the button's text colour.
  const ICON = {
    play:  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 2l11 6-11 6z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 2h4v12H3zM9 2h4v12H9z" fill="currentColor"/></svg>',
    prev:  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 2h2.5v12H2zM14 2L5.5 8 14 14z" fill="currentColor"/></svg>',
    next:  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M11.5 2H14v12h-2.5zM2 2l8.5 6L2 14z" fill="currentColor"/></svg>',
    // Speaker with sound waves; muted = speaker with a cross.
    sound: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1 6h3l4-3v10l-4-3H1z" fill="currentColor"/><path d="M10.5 5.5a3.2 3.2 0 0 1 0 5M12.5 3.5a6 6 0 0 1 0 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    minus: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8h10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    plus:  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8h10M8 3v10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    close: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    // Bulleted list: opens the voices page.
    list:  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 3h2v2H2zM2 7h2v2H2zM2 11h2v2H2z" fill="currentColor"/><path d="M6 4h8M6 8h8M6 12h8" stroke="currentColor" stroke-width="1.5"/></svg>',
    muted: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1 6h3l4-3v10l-4-3H1z" fill="currentColor"/><path d="M10 6l4.5 4.5M14.5 6L10 10.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'
  };

  function h(tag, props = {}, children = []) {
    const el = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    });
    (Array.isArray(children) ? children : [children]).forEach((c) => c && el.appendChild(c));
    return el;
  }

  // Embedded UI font (Inter, variable weight). Shadow roots can't declare
  // @font-face, so register it on the document under a private family name. The
  // bytes come through the background worker like the audio does, so page CSP
  // (font-src / connect-src) can't block it.
  let fontRequested = false;
  function loadBarFont() {
    if (fontRequested || typeof FontFace === 'undefined') return;
    fontRequested = true;
    proxy(chrome.runtime.getURL('fonts/inter-latin-wght.woff2'), 'audio')
      .then((r) => {
        const bin = atob(r.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const face = new FontFace('Read Aloud Inter', bytes.buffer, { weight: '100 900', style: 'normal' });
        return face.load().then(() => document.fonts.add(face));
      })
      .catch((e) => dlog('font load failed:', e?.message || e));
  }

  function buildUI() {
    if (ui) return ui;
    loadBarFont();
    const host = h('div', { id: 'tts-reader-host' });
    host.style.cssText = 'all: initial;';
    const root = host.attachShadow({ mode: 'open' });
    root.appendChild(h('style', { text: BAR_CSS }));

    const els = {};
    els.play = h('button', { class: 'btn primary icon', title: 'Play (Space)', html: ICON.play });
    els.prev = h('button', { class: 'btn icon', title: 'Previous sentence', html: ICON.prev });
    els.next = h('button', { class: 'btn icon', title: 'Next sentence', html: ICON.next });
    els.slower = h('button', { class: 'btn icon', title: 'Slower (−)', html: ICON.minus });
    els.rate = h('span', { class: 'rate', text: '1.0×' });
    els.faster = h('button', { class: 'btn icon', title: 'Faster (+)', html: ICON.plus });
    els.mute = h('button', { class: 'btn icon', title: 'Mute', html: ICON.sound });
    els.vol = h('input', { type: 'range', class: 'vol', min: '0', max: '100', step: '1', title: 'Volume' });
    els.volval = h('span', { class: 'volval', text: '100%' });
    els.narrator = h('select', { title: 'Narrator voice', 'data-role': 'Narrator voice' });
    els.quoteToggle = h('input', { type: 'checkbox', title: 'Read quotes in a second voice' });
    els.quote = h('select', { title: 'Quote voice', 'data-role': 'Quote voice' });
    els.quoteVol = h('input', { type: 'range', class: 'vol small', min: '0', max: '200', step: '1' });
    els.altToggle = h('input', { type: 'checkbox', title: 'Read every other post/comment in the alt voice' });
    els.altVoice = h('select', { title: 'Alt voice', 'data-role': 'Alt voice (every other post/comment)' });
    els.altVol = h('input', { type: 'range', class: 'vol small', min: '0', max: '200', step: '1' });
    const testBtn = (title) => h('button', { class: 'btn icon', title, html: ICON.play });
    els.testNarrator = testBtn('Test the narrator voice');
    els.testQuote = testBtn('Test the quote voice');
    els.testAlt = testBtn('Test the alt voice');
    els.testUser = testBtn('Test the username voice');
    els.voicesPage = h('button', { class: 'btn icon labelled', title: 'Voices — test, set volume, hide, describe', html: `${ICON.list}<span>Voices</span>` });
    els.hlToggle = h('input', { type: 'checkbox' });
    els.rSkipUser = h('input', { type: 'checkbox', title: 'Reddit: don\'t read the username above each post and comment' });
    els.rSkipBelow = h('input', { type: 'checkbox', title: 'Reddit: don\'t read votes, Reply/Share, "1 more reply", timestamps or anything else around the message' });
    els.userVoice = h('select', { title: 'Voice for usernames', 'data-role': 'Voice for usernames' });
    els.hnUser = h('input', { type: 'checkbox', title: 'Hacker News: read each comment\'s username, in the user voice' });
    els.rVotes = h('input', { type: 'checkbox', title: 'Reddit: say each post\'s and comment\'s vote count after it' });
    els.rHideAds = h('input', { type: 'checkbox', title: 'Reddit: hide ad and promoted boxes while the reader is open (they are not read either)' });
    els.follow = h('input', { type: 'checkbox', title: 'Scroll the page to keep the sentence being read in view' });
    els.prefetch = h('input', { type: 'checkbox', title: `Fetch the next ${PREFETCH_AHEAD} sentences ahead so there are no gaps (off: just the next one)` });
    els.dbgAll = h('input', { type: 'checkbox', title: 'Highlight every sentence queued to be played' });
    els.dbgLog = h('input', { type: 'checkbox', title: 'Log playback + fetch details to the console' });
    els.progress = h('span', { class: 'progress', text: '0 / 0' });
    els.seek = h('input', { type: 'range', class: 'seek', min: '0', max: '0', step: '1', title: 'Progress — drag to jump to a sentence' });
    els.pct = h('span', { class: 'pct', text: '0%' });
    els.close = h('button', { class: 'btn icon bare', title: 'Close (Esc)', html: ICON.close });
    // Persistent server-connectivity banner (hidden until something can't reach
    // the TTS server). Lives as a full-width row inside the bar.
    els.errMsg = h('span', { class: 'emsg' });
    els.errRetry = h('button', { class: 'btn', title: 'Try the server again', text: 'Retry' });
    els.err = h('div', { class: 'errbar' }, [els.errMsg, els.errRetry]);

    const bar = h('div', { class: 'bar' }, [
      h('span', { class: 'title', text: 'Read Aloud' }),
      h('div', { class: 'grp joined' }, [els.prev, els.play, els.next]),
      h('div', { class: 'sep' }),
      h('div', { class: 'grp' }, [els.slower, els.rate, els.faster]),
      h('div', { class: 'sep' }),
      h('div', { class: 'grp' }, [els.mute, els.vol, els.volval]),
      h('div', { class: 'sep' }),
      h('div', { class: 'grp voicewrap' }, [
        h('span', { class: 'lbl', text: 'Voice' }),
        h('span', { class: 'vctl' }, [els.narrator, els.testNarrator]),
        h('label', { class: 'chk' }, [els.quoteToggle, h('span', { text: 'Quote' })]),
        h('span', { class: 'vctl' }, [els.quote, els.testQuote, els.quoteVol]),
        els.voicesPage
      ]),
      h('div', { class: 'sep' }),
      h('label', { class: 'chk' }, [els.hlToggle, h('span', { text: 'Highlight' })]),
      h('label', { class: 'chk' }, [els.follow, h('span', { text: 'Follow' })]),
      h('label', { class: 'chk' }, [els.prefetch, h('span', { text: 'Prefetch' })]),
      ON_REDDIT && h('div', { class: 'sep' }),
      ON_REDDIT && h('div', { class: 'grp' }, [
        h('label', { class: 'chk' }, [els.rSkipUser, h('span', { text: 'Skip user' })]),
        h('label', { class: 'chk' }, [els.rSkipBelow, h('span', { text: 'Skip below' })]),
        h('label', { class: 'chk' }, [els.rVotes, h('span', { text: 'Read votes' })]),
        h('label', { class: 'chk' }, [els.rHideAds, h('span', { text: 'Hide ads' })]),
        h('span', { class: 'vctl' }, [els.userVoice, els.testUser])
      ]),
      ON_HN && h('div', { class: 'sep' }),
      ON_HN && h('div', { class: 'grp' }, [
        h('label', { class: 'chk' }, [els.hnUser, h('span', { text: 'Read user' })]),
        h('span', { class: 'vctl' }, [els.userVoice, els.testUser])
      ]),
      (ON_REDDIT || ON_HN) && h('div', { class: 'sep' }),
      (ON_REDDIT || ON_HN) && h('div', { class: 'grp' }, [
        h('label', { class: 'chk' }, [els.altToggle, h('span', { text: 'Alt voice' })]),
        h('span', { class: 'vctl' }, [els.altVoice, els.testAlt, els.altVol])
      ]),
      h('div', { class: 'sep' }),
      h('div', { class: 'dbg-wrap' }, [
        h('span', { class: 'dlbl', text: 'Debug' }),
        h('label', { class: 'chk dbg' }, [els.dbgAll, h('span', { text: 'All' })]),
        h('label', { class: 'chk dbg' }, [els.dbgLog, h('span', { text: 'Log' })])
      ]),
      h('div', { class: 'spacer' }),
      els.progress,
      els.close,
      h('div', { class: 'seekrow' }, [els.seek, els.pct]),
      els.err
    ]);
    root.appendChild(bar);
    document.documentElement.appendChild(host);

    // Wire events
    els.play.addEventListener('click', togglePlay);
    els.prev.addEventListener('click', () => seek(-1));
    els.next.addEventListener('click', () => seek(1));
    els.slower.addEventListener('click', () => stepRate(-1));
    els.faster.addEventListener('click', () => stepRate(1));
    els.vol.addEventListener('input', () => setVolume(Number(els.vol.value) / 100));
    els.mute.addEventListener('click', toggleMute);
    els.narrator.addEventListener('change', () => { state.prefs.narratorVoice = els.narrator.value; savePrefs(); if (state.playing) speakCurrent(); });
    els.quote.addEventListener('change', () => { state.prefs.quoteVoice = els.quote.value; savePrefs(); if (state.playing) speakCurrent(); });
    els.quoteToggle.addEventListener('change', () => {
      state.prefs.quoteVoiceEnabled = els.quoteToggle.checked; savePrefs();
      paintHighlight(state.sentences[state.index]);
      if (state.playing) speakCurrent();
      updateUI();
    });
    els.hlToggle.addEventListener('change', () => {
      state.prefs.highlight = els.hlToggle.checked; savePrefs();
      paintHighlight(state.sentences[state.index]);
    });
    els.follow.addEventListener('change', () => {
      state.prefs.follow = els.follow.checked; savePrefs();
      if (state.prefs.follow) scrollToSentence(state.sentences[state.index]); // catch up now
    });
    els.prefetch.addEventListener('change', () => {
      state.prefs.prefetch = els.prefetch.checked; savePrefs();
      if (state.prefs.prefetch && state.playing) preloadNext(state.token);
    });
    els.rSkipUser.addEventListener('change', () => { state.prefs.redditSkipUser = els.rSkipUser.checked; savePrefs(); rebuildKeepingPlace(); });
    els.rSkipBelow.addEventListener('change', () => { state.prefs.redditSkipBelow = els.rSkipBelow.checked; savePrefs(); rebuildKeepingPlace(); });
    els.hnUser.addEventListener('change', () => { state.prefs.hnReadUser = els.hnUser.checked; savePrefs(); rebuildKeepingPlace(); });
    els.quoteVol.addEventListener('input', () => setRoleVolume('quoteVolume', Number(els.quoteVol.value) / 100));
    els.altVol.addEventListener('input', () => setRoleVolume('altVolume', Number(els.altVol.value) / 100));
    els.altToggle.addEventListener('change', () => {
      state.prefs.altVoiceEnabled = els.altToggle.checked; savePrefs();
      if (state.playing) speakCurrent();
      updateUI();
    });
    els.altVoice.addEventListener('change', () => { state.prefs.altVoice = els.altVoice.value; savePrefs(); if (state.playing && state.prefs.altVoiceEnabled && state.sentences[state.index]?.alt) speakCurrent(); });
    els.testNarrator.addEventListener('click', () => testVoice(els.narrator.value, 'narrator'));
    els.testQuote.addEventListener('click', () => testVoice(els.quote.value, 'quote'));
    els.testAlt.addEventListener('click', () => testVoice(els.altVoice.value, 'alt'));
    els.testUser.addEventListener('click', () => testVoice(els.userVoice.value, 'user'));
    els.voicesPage.addEventListener('click', () => { try { chrome.runtime.sendMessage({ type: 'TTS_OPEN_VOICES' }); } catch { /* extension reloaded */ } });
    els.userVoice.addEventListener('change', () => { state.prefs.userVoice = els.userVoice.value; savePrefs(); if (state.playing && state.sentences[state.index]?.user) speakCurrent(); });
    els.rVotes.addEventListener('change', () => { state.prefs.redditReadVotes = els.rVotes.checked; savePrefs(); rebuildKeepingPlace(); });
    els.rHideAds.addEventListener('change', () => { state.prefs.redditHideAds = els.rHideAds.checked; savePrefs(); applyRedditAdHiding(); rebuildKeepingPlace(); });
    els.dbgAll.addEventListener('change', () => {
      state.prefs.debugHighlightAll = els.dbgAll.checked; savePrefs();
      paintAll();
    });
    els.dbgLog.addEventListener('change', () => {
      state.prefs.debugLog = els.dbgLog.checked; savePrefs();
      // Announce the state change regardless of the flag so it's discoverable.
      console.log('%c[ReadAloud]', 'color:#a855f7', `debug logging ${state.prefs.debugLog ? 'ON' : 'OFF'} — server ${serverBase()}, ${voices.length} voices, ${state.sentences.length} sentences`);
    });
    els.close.addEventListener('click', teardown);
    els.errRetry.addEventListener('click', retryServer);
    // While dragging, preview the target sentence; on release, jump there.
    els.seek.addEventListener('input', () => {
      const i = Number(els.seek.value);
      paintSeek(i);
      els.progress.textContent = `${i + 1} / ${state.sentences.length}`;
    });
    els.seek.addEventListener('change', () => jumpTo(Number(els.seek.value)));

    ui = { host, root, bar, els };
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
      // Voices hidden on the voices page are left out, except the one in use.
      const shown = voices.filter((v) => !voiceMeta[v.id]?.hidden || v.id === chosen);
      const desc = voiceMeta[chosen]?.description;
      sel.title = `${sel.dataset.role}${desc ? ` — ${desc}` : ''}`;
      if (!shown.length) {
        const o = document.createElement('option');
        o.textContent = '(no voices)';
        sel.appendChild(o);
        return;
      }
      // Split by the server's quality tag: "high" (Kokoro + Piper -high models)
      // on top, everything else under "Standard quality". Falls back to a flat
      // list when every voice lands in the same bucket.
      const high = shown.filter((v) => v.quality === 'high');
      const rest = shown.filter((v) => v.quality !== 'high');
      const addOptions = (parent, list) => {
        list.forEach((v) => {
          const o = document.createElement('option');
          o.value = v.id;
          o.textContent = label(v);
          if (voiceMeta[v.id]?.description) o.title = voiceMeta[v.id].description;
          if (v.id === chosen) o.selected = true;
          parent.appendChild(o);
        });
      };
      if (high.length && rest.length) {
        const g1 = document.createElement('optgroup'); g1.label = 'High quality';
        const g2 = document.createElement('optgroup'); g2.label = 'Standard quality';
        addOptions(g1, high); addOptions(g2, rest);
        sel.appendChild(g1); sel.appendChild(g2);
      } else {
        addOptions(sel, shown);
      }
    };
    fill(ui.els.narrator, state.prefs.narratorVoice);
    fill(ui.els.quote, state.prefs.quoteVoice);
    fill(ui.els.userVoice, state.prefs.userVoice);
    fill(ui.els.altVoice, state.prefs.altVoice);
  }

  function updateUI() {
    if (!ui) return;
    const { els } = ui;
    els.play.innerHTML = state.playing ? ICON.pause : ICON.play;
    els.play.title = state.playing ? 'Pause (Space)' : 'Play (Space)';
    els.rate.textContent = `${state.prefs.rate.toFixed(2).replace(/0$/, '').replace(/\.$/, '.0')}×`;
    const vol = clampVol(state.prefs.volume);
    const pct = Math.round(vol * 100);
    if (document.activeElement !== els.vol) els.vol.value = String(pct);
    els.volval.textContent = `${pct}%`;
    els.mute.innerHTML = vol === 0 ? ICON.muted : ICON.sound;
    els.mute.title = vol === 0 ? 'Unmute' : 'Mute';
    els.quoteToggle.checked = state.prefs.quoteVoiceEnabled;
    els.quote.classList.toggle('muted', !state.prefs.quoteVoiceEnabled);
    const roleVol = (input, v) => {
      const pct = Math.round(clampGain(v) * 100);
      if (ui.root.activeElement !== input) input.value = String(pct);
      input.title = `${input === els.quoteVol ? 'Quote' : 'Alt'} voice volume: ${pct}%`;
    };
    roleVol(els.quoteVol, state.prefs.quoteVolume);
    roleVol(els.altVol, state.prefs.altVolume);
    els.altToggle.checked = state.prefs.altVoiceEnabled;
    els.altVoice.classList.toggle('muted', !state.prefs.altVoiceEnabled);
    els.hlToggle.checked = state.prefs.highlight;
    els.prefetch.checked = state.prefs.prefetch;
    els.follow.checked = state.prefs.follow;
    els.rSkipUser.checked = state.prefs.redditSkipUser;
    els.rSkipBelow.checked = state.prefs.redditSkipBelow;
    els.rHideAds.checked = state.prefs.redditHideAds;
    els.rVotes.checked = state.prefs.redditReadVotes;
    els.hnUser.checked = state.prefs.hnReadUser;
    els.userVoice.classList.toggle('muted', ON_HN ? !state.prefs.hnReadUser : state.prefs.redditSkipUser);
    els.dbgAll.checked = state.prefs.debugHighlightAll;
    els.dbgLog.checked = state.prefs.debugLog;
    const n = state.sentences.length;
    const pos = state.index < 0 ? 0 : state.index + 1;
    els.progress.textContent = `${Math.min(pos, n)} / ${n}`;
    els.seek.max = String(Math.max(0, n - 1));
    if (ui.root.activeElement !== els.seek) {
      els.seek.value = String(Math.max(0, state.index));
      paintSeek(Math.max(0, state.index));
    }
  }

  // Fill the slider track up to sentence `i` and show the percentage.
  function paintSeek(i) {
    if (!ui) return;
    const n = state.sentences.length;
    const pct = n > 1 ? Math.round((i / (n - 1)) * 100) : (n ? 100 : 0);
    ui.els.seek.style.setProperty('--fill', `${pct}%`);
    ui.els.pct.textContent = `${pct}%`;
  }

  // ======================================================================
  //  Keyboard shortcuts (only while the bar is open)
  // ======================================================================
  function onKey(e) {
    // Don't hijack typing.
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seek(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(-1); }
    // "=" is "+" without Shift on most layouts.
    else if ((e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); stepRate(1); }
    else if ((e.key === '-' || e.key === '_') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); stepRate(-1); }
    else if (e.key === 'Escape') { teardown(); }
  }

  // Ctrl+double-click on the page (while the reader is open) reads from that
  // sentence: within the current run if it holds the sentence, otherwise the
  // whole page from there.
  function onDblClick(e) {
    if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
    if (e.target?.closest?.('#tts-reader-host')) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges(); // drop the word the double-click selected
    const point = { x: e.clientX, y: e.clientY, target: e.target, at: Date.now() };
    const i = sentenceIndexAtPoint(state.sentences, point);
    const s = state.sentences[i];
    let inside = false;
    try { inside = !!s && s.range.comparePoint(...caretAt(point)) === 0; } catch { /* node outside the range's tree */ }
    if (inside) { jumpTo(i, { play: true }); return; }
    window.__ttsReaderCtx = point;
    readSelection('here');
  }

  // [node, offset] of the caret under a viewport point, for Range.comparePoint.
  function caretAt({ x, y }) {
    const r = document.caretRangeFromPoint?.(x, y);
    if (r) return [r.startContainer, r.startOffset];
    const c = document.caretPositionFromPoint?.(x, y);
    return c ? [c.offsetNode, c.offset] : [document.body, 0];
  }

  // ======================================================================
  //  Lifecycle
  // ======================================================================
  function teardown() {
    stop();
    clearHighlights();
    document.getElementById('tts-reader-reddit-ads')?.remove();
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('dblclick', onDblClick, true);
    if (ui?.host?.isConnected) ui.host.remove();
    ui = null;
    // Drop decoded buffers (they'll be GC'd) and release the audio context.
    audioCache.clear();
    if (audioCtx) { try { audioCtx.close(); } catch { /* ignore */ } audioCtx = null; }
    masterGain = null; // belonged to the closed context
    testSource = null;
  }

  // Entry point for all triggers. `mode` is 'selection' (Ctrl+Shift+S, context
  // menu, popup), 'page' (Ctrl+Shift+D: whole article from the top), 'open'
  // (Ctrl+Shift+E: load the whole article but wait, paused, at the top), or 'here'
  // (context menu or Ctrl+Shift+click: whole article, starting at the clicked
  // sentence).
  async function readSelection(mode = 'selection') {
    // Re-read prefs each time so changes made in the popup (e.g. server URL) take
    // effect on the next trigger without needing a page reload.
    // Pages can opt out of being read by putting `no-read-bookr` on <body>.
    if (document.body?.classList.contains('no-read-bookr')) {
      console.info('[ReadAloud] page opted out (body.no-read-bookr) — not reading.');
      if (ui) teardown();
      return;
    }
    // Several Read Aloud builds can be installed side by side (one per menu
    // item); each runs in its own isolated world. Tell any other build's reader
    // to close so two never talk over each other.
    document.dispatchEvent(new CustomEvent('tts-reader-takeover', { detail: chrome.runtime.id }));
    await loadPrefs();
    await loadVoiceMeta();
    const serverChanged = serverBase() !== lastVoicesUrl;
    const wholePage = mode !== 'selection';
    applyRedditAdHiding(); // before splitting, so hidden ad text is skipped
    const sentences = wholePage ? buildSentencesFromPage() : buildSentencesFromSelection();
    if (!sentences.length) {
      buildUI();
      flashMessage(wholePage ? 'No readable text found on this page.' : 'Select some text first, then start again.');
      return;
    }
    let startAt = 0;
    if (mode === 'here') startAt = sentenceIndexAtLastContextClick(sentences);
    // Reset any prior run.
    stop();
    state.sentences = sentences;
    state.mode = mode;
    state.index = Math.max(0, startAt);
    buildUI();
    if (mode === 'here' && startAt < 0) flashMessage('Could not place the click — starting from the top.');
    if (serverChanged || !voices.length) loadVoices();
    paintAll();
    // Clear the browser's own selection so it doesn't fight our highlight.
    window.getSelection()?.removeAllRanges();
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('dblclick', onDblClick, true);
    dlog('readSelection:', mode, sentences.length, 'sentences, start at', state.index, 'server', serverBase());
    if (mode === 'open') { updateUI(); return; }
    play();
  }
  const readPage = () => readSelection('page');

  // Re-split the page after a filter setting changed (the Reddit skips), staying
  // on the sentence being read. A selection is gone by now, so for a selection
  // run the change applies to the next read.
  function rebuildKeepingPlace() {
    if (state.mode === 'selection') { flashMessage('Applies to the next read.'); return; }
    const cur = state.sentences[state.index];
    const wasPlaying = state.playing;
    const sentences = buildSentencesFromPage();
    stop();
    state.sentences = sentences;
    let i = 0;
    if (cur?.range) {
      i = sentences.findIndex((s) => { try { return s.range.comparePoint(cur.range.startContainer, cur.range.startOffset) <= 0; } catch { return false; } });
    }
    state.index = Math.max(0, i);
    paintAll();
    if (wasPlaying) play();
    else { paintHighlight(sentences[state.index]); updateUI(); }
  }
  const readFromHere = () => readSelection('here');
  // Ctrl+Shift+E: open the reader (paused) if it's closed, close it if it's open.
  const toggleReader = () => (ui ? teardown() : readSelection('open'));

  function flashMessage(text) {
    if (!ui) return;
    const prev = ui.els.progress.textContent;
    ui.els.progress.textContent = text;
    setTimeout(() => { if (ui) ui.els.progress.textContent = prev; }, 2600);
  }

  // Persistent (not a 2.6s flash) banner shown whenever the TTS server can't be
  // reached, so the user never has to guess whether it's up. Stays until a
  // request succeeds or Retry brings it back. `detail` (the underlying error) is
  // surfaced on hover for debugging.
  function showServerError(detail) {
    if (!ui) return;
    ui.els.errMsg.innerHTML =
      `<b>TTS server not reachable</b> at ${serverBase()} — audio can’t play. ` +
      `Start it (<code>./run.sh</code>), or set the right address in the extension popup, then Retry.`;
    ui.els.errMsg.title = detail ? `Error: ${detail}` : '';
    ui.els.err.classList.add('show');
  }
  function hideServerError() {
    if (ui) ui.els.err.classList.remove('show');
  }
  // Re-check the server on demand. If it's back, reload voices and resume reading
  // from the current sentence; if still down, showServerError fires again.
  async function retryServer() {
    hideServerError();
    flashMessage('Checking server…');
    await loadVoices(true);
    if (voices.length && state.sentences.length) {
      if (state.index < 0) state.index = 0;
      play();
    }
  }

  // ======================================================================
  //  Boot
  // ======================================================================
  function unlockAudio() {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  }

  async function init() {
    await loadPrefs();
    await loadVoiceMeta();
    try { chrome.storage?.onChanged.addListener(onStorageChanged); } catch { /* ignore */ }
    loadVoices();
    // Best-effort: unlock the audio context on the first real user gesture, in case
    // the page had no sticky activation when a read was triggered.
    document.addEventListener('pointerdown', unlockAudio, true);
    document.addEventListener('keydown', unlockAudio, true);
  }

  document.addEventListener('tts-reader-takeover', (e) => {
    if (e.detail !== chrome.runtime.id && ui) teardown();
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'TTS_READ_SELECTION') readSelection('selection');
    if (msg?.type === 'TTS_READ_PAGE') readPage();
    if (msg?.type === 'TTS_READ_HERE') readFromHere();
    if (msg?.type === 'TTS_TOGGLE_READER') toggleReader();
  });

  // Expose a tiny handle so a re-injection can just re-read the selection/page.
  window.__ttsReader = { readSelection, readPage, readFromHere, teardown };

  init();
})();
