# Read Aloud — Sentence Reader (Chrome extension)

Select text on any web page and have it read aloud **sentence by sentence** by your
**local TTS server** (the project's `TTSServer`, port 4006 by default), with:

- a **mini transport** pinned to the top of the page (play/pause, previous/next sentence, speed, voices, progress);
- **per-sentence highlighting** in place — the sentence being spoken is highlighted directly in the page without altering its layout;
- a **separate voice for quoted dialogue** (toggleable);
- **adjustable speed** (0.5×–4×), rendered server-side so pitch stays natural;
- **debug tools**: highlight *every* queued sentence at once, and verbose console logging;
- keyboard control: **Space** play/pause, **←/→** previous/next sentence, **Esc** close.

> **Why a server instead of the browser's built-in speech?** The Web Speech API
> depends on OS voices, and on Linux (and headless Chrome) there usually are none —
> so it silently plays nothing. Talking to the TTS server gives consistent, high-
> quality voices everywhere.

## Install (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and choose this `browser-extension/` folder.
4. (Optional) Pin the extension so its toolbar icon is visible.

## Set up the TTS server

The extension needs the project's `TTSServer` running (`cd TTSServer && npm start`, or
via the repo's `./run.sh`). It listens on **port 4006**.

- Click the toolbar icon → set the **TTS server URL** (default `http://localhost:4006`) → **Save**.
- Click **Test** to confirm it's reachable and see how many voices are available.
- Use `http://localhost:4006` or `http://127.0.0.1:4006` when the server is on the same
  machine — those are exempt from mixed-content blocking on https pages. For a phone or
  another device, point it at the laptop's LAN/Tailscale address (e.g. `http://192.168.0.5:4006`).

## Use

1. **Select** some text on a page.
2. Start it any of three ways:
   - Right-click → **Read selection aloud**, or
   - click the toolbar icon → **Read selection aloud**, or
   - press **Ctrl+Shift+S** (configurable at `chrome://extensions/shortcuts`).
   - Or, with nothing selected, right-click → **Read whole page aloud**, press
     **Ctrl+Shift+D**, or use the popup's **Read whole page** button to read the
     whole page from the top (right-click → **Start reading from here** does the
     same but begins at the sentence under the pointer): the extension picks the
     article body (`<article>`, `<main>`, or the largest content block) and skips
     nav/header/footer/sidebar text.
   - **Ctrl+Shift+click** any sentence to start reading the page from that sentence.
   - **Ctrl+Shift+E** opens the reader on the page without starting to read (press
     again to close), so you can Ctrl+double-click where you want to begin.
   - On Reddit the bar adds **Skip user** (don't read usernames) and **Skip below**
     (don't read votes, Reply/Share, "1 more reply", timestamps), and **Hide ads**
     hides ad/promoted boxes while the reader is open. All default on. **Read votes**
     (default off) says each post's and comment's score after it. On a thread only
     posts and comments are read, never Reddit's own controls or sort menus.
   - On Hacker News only titles, story text and comment text are read: no comment
     header, "reply", points or "(domain)". **Read user** (default off) adds each
     username, spoken in the voice picked next to it (the same user voice is used
     for Reddit usernames when Skip user is off).
   - On Reddit and Hacker News, **Alt voice** reads every other post/comment in a
     second voice, so you can hear where one comment ends and the next begins.
   - URLs are spoken as "web link", plus the domain when it's under 15 characters
     ("web link youtube.com").
   - While the reader is open, **Ctrl+double-click** a sentence to read from there.
3. The transport appears at the top, with a progress slider on its second row (drag it to jump to a sentence). Pause, step sentences, change speed, pick the
   narrator and quote voices, toggle the quote voice or highlighting, and flip the
   debug switches.

Each voice dropdown has a ▶ test button; the quote and alt voices have their own volume
sliders (0–200%, on top of the master volume).

**Voices page** (list button in the bar, or **Voices…** in the popup): every server voice
with a test button, a volume (0–200%), a hide switch and a description. Hidden voices
drop out of the bar's dropdowns (except one already in use); the description shows as the
dropdown's tooltip. Saved as `ttsVoiceMeta` in `chrome.storage.local`; open readers pick
changes up live.

Preferences (server URL, speed, volumes, chosen voices, quote/alt voice on/off,
highlighting, debug toggles) are remembered between sessions and shared with the popup.

## Debug tools

- **All** — paints every sentence that was parsed from the selection (faint purple), so
  you can see exactly how the text was split into sentences before/while it plays.
- **Log** — logs fetch timings, sentence transitions, and errors to the page console
  (prefixed `[ReadAloud]`). Turn this on first if audio misbehaves; the log shows the
  exact request URL, byte counts, and any server error.

## How it works

- **`background.js`** (service worker) registers the context-menu item, keyboard command,
  and popup relay, and injects the content script on demand (`activeTab` — no broad host
  access to page content). It also acts as a **network proxy**: the content script asks it
  to fetch audio/voices from the TTS server and it returns the bytes (base64) or JSON.
  Doing the fetch here — not in the page — sidesteps the page's Content-Security-Policy
  (`connect-src`) and mixed-content rules, so it works on strict sites talking to
  `http://localhost`.
- **`content.js`** turns the selection into sentences, mapping each back to a live DOM
  `Range`. It requests one MP3 per sentence (splitting into narrator/quote chunks when the
  quote voice is on), decodes each to an `AudioBuffer` and plays it through the **Web Audio
  API** (`AudioContext` + `AudioBufferSourceNode`), pre-fetching the next sentence for
  near-gapless playback. Web Audio plays bytes we already hold, so — unlike an `<audio>`
  element with a `blob:` URL — playback is **not** subject to the page's `media-src` CSP
  and works on every site. Pause/resume is handled by tracking the play offset and
  restarting the source (buffer sources can't be paused). The current sentence (and quote
  span) are highlighted with the **CSS Custom Highlight API** (`::highlight()`), which
  paints ranges without touching the DOM. The transport lives in a **shadow root** so page
  CSS can't distort it.
- **`content.css`** carries only the `::highlight()` rules, which must live at document level.
- **`popup.html` / `popup.js`** configure and test the server URL and offer a one-click start.

## Limitations

- Chrome restricts extensions on some pages (`chrome://`, the Web Store, the built-in PDF
  viewer) — reading won't start there.
- Audio plays via the Web Audio API, so it is **not** affected by any page CSP — the fetch
  goes through the background worker (bypassing `connect-src`) and playback holds the bytes
  in JS (bypassing `media-src`). It works on strict-CSP sites.
- Sentence splitting is heuristic (handles common abbreviations, decimals, quotes);
  unusual formatting may split imperfectly.
- The CSS Custom Highlight API requires Chrome 105+. Everything else still works if it's
  missing; only the in-page highlight is skipped.
- Quote detection highlights/voices the first quoted span per sentence; deeply nested or
  unbalanced quotes fall back to the narrator voice.

## Tampermonkey version

A standalone userscript twin lives in **`../tampermonkey/read-aloud.user.js`** — same
features, but it runs under Tampermonkey/Violentmonkey and uses `GM_xmlhttpRequest` for
the network calls. Note it plays through an `<audio>`/`blob:` element, so on the rare site
with a strict `media-src` CSP the extension (Web Audio) is the more robust of the two. See
that folder's README.

## Reloading after edits

`./reload.sh` (in this folder) reloads the unpacked extension from the command line: it
writes a new timestamp to `dev-reload.txt`, which `background.js` polls every 3 s and
answers with `chrome.runtime.reload()`. Tabs with the reader bar open need a page refresh
afterwards. The popup also has **Reload** and **Extension page** (opens
`chrome://extensions` at this extension) buttons.

## Top-level menu items (split builds)

Chrome nests an extension's context-menu items in a submenu once it has two or more.
`./build-variants.mjs` builds this folder four ways into `../browser-extension-builds/`:
`selection/`, `page/` and `here/` each register one menu item (so each shows at the top
level), and `full/` is the original all-in-one build kept as a backup. Load the three
single-item builds unpacked (not this folder or `full/` at the same time). Re-run the
script after every edit; loaded builds reload themselves. Each build keeps its own
settings (`chrome.storage.local` is per extension).
