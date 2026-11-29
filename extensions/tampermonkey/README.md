# Read Aloud — Sentence Reader (Tampermonkey userscript)

`read-aloud.user.js` is the userscript twin of the `../browser-extension/` Chrome
extension. Same behaviour — select text, hear it read sentence by sentence by your local
`TTSServer` (port 4006), with a mini transport, per-sentence highlighting, a separate
quote voice, adjustable speed, and 🐞 debug tools.

The difference: it runs under **Tampermonkey / Violentmonkey** and fetches audio with
**`GM_xmlhttpRequest`**, which bypasses the page's Content-Security-Policy and CORS —
so it works even on sites where a normal page fetch (or the extension's `blob:` audio)
would be blocked.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) (or Violentmonkey) in your browser.
2. Open `read-aloud.user.js` in the browser (or copy its contents into a new userscript in
   the Tampermonkey dashboard → **+** → paste → save).
3. On first use Tampermonkey will ask permission to connect to your TTS server host
   (`localhost` / `127.0.0.1`, or a LAN IP) — allow it.

## Use

1. **Select** text on any page.
2. Trigger it either way:
   - **Ctrl+Shift+S**, or
   - the Tampermonkey menu → **▶ Read selection aloud**.
3. The transport bar appears at the top: play/pause, prev/next sentence, speed, narrator +
   quote voices, highlight toggle, and the 🐞 **All** / **Log** debug switches.
   **Space** play/pause, **←/→** step sentence, **Esc** close.

## Configure the server

Tampermonkey menu → **⚙ Set TTS server URL…** (default `http://localhost:4006`). Use the
laptop's LAN/Tailscale address when reading from a phone or another device. The choice is
saved with `GM_setValue`.

## Notes

- The server (`TTSServer`, port 4006) must be running.
- `@match *://*/*` means the script is available on every page, but it does **nothing**
  until you trigger it — no auto-start, no background activity.
- `@connect *` is declared so you can point it at any LAN/Tailscale host; Tampermonkey
  still prompts before the first cross-origin call to a new host.
- Preferences (server URL, speed, voices, quote/highlight/debug toggles) persist via
  `GM_getValue`/`GM_setValue`, separately from the extension's `chrome.storage`.
