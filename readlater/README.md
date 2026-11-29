# Read Later

Pocket-style save-for-later: a Chrome extension captures the current page and
POSTs it to a small local server, which stores each article in its own folder
and serves a list/reader UI that can speak articles aloud via the TTSServer.

Deliberately separate from the TTSLite book app — only the TTS engine is shared.

## Ports

| App              | Port |
|------------------|------|
| TTSLite (books)  | 4005 |
| TTSServer (TTS)  | 4006 |
| **Read Later**   | **4007** |

## Run the server

```bash
cd readlater
node server.js        # uses express from ../node_modules
```

List UI: http://localhost:4007
Articles are stored in `readlater/articles/<id>/` as:

- `article.json` — metadata, tags, reading progress
- `content.html` — clean article extraction (Mozilla Readability)
- `raw.html` — full page snapshot as fallback

## Install the extension

1. Open `chrome://extensions`, enable **Developer mode**
2. **Load unpacked** → select `readlater/extension/`
3. Optional: adjust the shortcut at `chrome://extensions/shortcuts`

## Use

- **Alt+Shift+S** — save the current page instantly (no tags). The toolbar
  badge flashes ✓ (or ✗ if the server is down / page not capturable).
- **Click the toolbar icon** — popup with editable title + tag field
  (autocompletes your existing tags). Enter saves.
- Re-saving the same URL refreshes the content and merges tags.
- In the list UI: filter by tag chips or search; `#tags` edits tags;
  `raw` opens the full-page snapshot; ▶ listen opens the reader and plays.
- Reader keys: **Space** play/pause · **←/→** prev/next sentence ·
  **Esc** back. Click any sentence to jump there. Progress is saved and
  resumes automatically.

## Accounts

Uses the same accounts as the main reader app (shared `../data/users.json`
and sessions). Signing in on either port covers both, since cookies are
per-host. Articles are per-user; ones saved before accounts existed belong
to the built-in Local account (used automatically from localhost). The extension sends the session cookie with each save — if you
see "Not signed in", open http://localhost:4007 and log in once.

## Notes

- TTS playback needs the TTSServer running on port 4006.
- Chrome can't inject into `chrome://` pages or the Web Store — saving
  there fails by design.
