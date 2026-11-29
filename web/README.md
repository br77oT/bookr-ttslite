# TTSLiteReact — Bkr2 in React

**This is the reader's UI.** Since 2026-10-12 the library backend
(`TTSLite/pojo/server.js`, `:4005`) serves this project's `dist/` build and
proxies `/tts`, so http://localhost:4005/ is this app. The vanilla-JS frontend
it replaced is archived at `~/trash/ttslite-2026-11-29/Mini-TTSLite-vanilla-frontend/` and is served by
nothing; do not port from it or sync with it — every page it had is a route
here. New UI work happens in `src/`; `TTSLite/startup-ui.sh` rebuilds `dist/`
when a source file is newer than it.

The Express host below (`:4010`) and the Vite dev server (`:5173`) remain as
development conveniences; they are not what the rest of the machine opens.

The reader is a real port, not a shell: the `TTSPlayer` engine, quote-aware
multivoice segmentation, MP3-vs-live audio, the decoration passes, the TOC
scroll spy, listen-time tracking and position persistence all came across.

## Running it

```bash
npm install
./start.sh            # build once, serve on http://localhost:4010
./start.sh --dev      # Vite dev server on :5173 with hot reload
./start.sh --down     # stop whatever the script started
```

Both modes check the two backends first and tell you if either is down.

| Piece | Default | What it owns |
|---|---|---|
| **Library backend** ("pojo", `server.js`) | `:4005` | books, chapters, sentences, TOC, images, proper nouns, speakers, avatars, trash, upload/conversion, pre-generated MP3s, accounts |
| **TTS backend** (TTSServer) | `:4006` | live speech synthesis, the voice list, effects |
| **This app** (`server/server.js`) | `:4010` | serves the SPA and puts both backends on its own origin |

Override with `LIBRARY_URL`, `TTS_URL`, `PORT`.

## Why an Express host

The host owns no data. Its whole job is to put both backends on one origin:

```
/api/*, /library/*, /export/*, /js/*  ->  library backend
/login, /demo, /browse, /paste, /status, /store*, /connect/*, /mobile/*  ->  library backend (pages it still owns)
/tts/*                                ->  TTS backend (prefix stripped)
everything else                       ->  index.html (SPA fallback)
```

That means **no CORS anywhere** and neither backend needs a change — and
because it is same-origin, pojo's session cookie (`bkr_session` / `bkr_uid`)
travels automatically, so accounts and per-user data keep working.

One subtlety worth keeping: the trailing slashes in the proxy filter matter.
The SPA owns the bare route `/library` (the bookshelf); the backend owns
`/library/<bookId>/…` (a book's own files). Proxying the bare path too hands
the old vanilla `library.html` to anyone who loads `/library` directly.

The dev server mirrors the same routing, so `npm run dev` and the built app
behave identically.

## Layout

```
server/server.js         Express host: two proxies + SPA fallback
index.html               carries the pre-paint theme/preference script
public/css/              styles.css, theme.css, collections.css — byte copies of pojo's
public/css/app.css       styles this port adds (upload queue, multivoice table, …)
public/css/pages.css     the inline <style> blocks of the vanilla tool pages, scoped per page
src/lib/                 engine + data layer, plus the pure halves of every feature
  ttsPlayer.ts             TTSPlayer (browser voice, reverb, quote carry, skip rules)
  decorations.ts           chapter DOM work; codeDetect.ts / codeFormat.ts / learn.ts
  api.ts / apiPages.ts     typed client for both backends (SSE via sse.ts)
  theme.ts / prefs.ts      night mode + reading colours; the 27 grid/shelf preferences
  storage.ts               per-user localStorage namespace (u<id>: prefix)
  settingsRegistry.ts      every reader setting, for Ctrl+K search and /settings
src/hooks/               one hook per feature: useReader (the engine), usePdfView,
                         useToc, useNotes, useMargin, useNoRead, useSlideshow,
                         usePhotoread*, useSummaries/useReports/useAsk, useLearn,
                         useGlance, useImmersive, useRemoteBridge, …
src/components/reader/   rail, header, TOC, sidebars, flyouts/, modals, transport,
                         slide bar, foot bar, margin column, learn rail
src/components/common/   cards, cover, top nav, share menu, hover preview, import jobs
src/components/collections/, src/components/library/   collections dock/drawer, shelf view
src/pages/               Home, Library, Upload, Reader, Multivoice, Help, Arrange,
                         Bookmarks, Sharing, Public shelf, Collection, Audition,
                         Settings, Fix, PDF pages, Mobile, Import wait
e2e/smoke.cjs            Playwright smoke run over every route and the reader panels
```

## Two rules the port is built around

**1. Chapter content is imperative DOM.** React renders the chapter's HTML
string once (`dangerouslySetInnerHTML` via a ref); highlighting, decorations
and the sentence↔player mapping then work on the live nodes. Re-rendering a
chapter through React on every highlight would re-parse thousands of
`.sentence[data-sentence]` spans twenty times a minute, and would fight the
class the player writes. Every decoration wraps matched runs in spans, so
`textContent` — and therefore the spoken text — never changes.

**2. The player is the source of truth for playback.** `TTSPlayer` owns one
`<audio>` element, the sentence list and every playback setting. Component
state only mirrors what its callbacks report.

**Theme is not a component concern.** `index.html` carries a small blocking
script that puts `data-theme` on `<html>` before first paint; `src/lib/theme.ts`
takes over once the module loads. Without the blocking script every navigation
flashes white — the exact thing night mode exists to prevent.

## Persistence, three tiers (deliberately not collapsed)

- **localStorage** — instant, per-device, namespaced `u<id>:` from the
  `bkr_uid` cookie. Display toggles, zoom, panel state, playback settings.
- **The account** (`/api/me/*`) — reading position, bookmarks & notes, theme,
  import converter. Follows the user to another browser.
- **Shared book metadata** — tags, pins, pin board, voice assignments,
  author contact fields.

Bookmarks and notes write locally first and reconcile with the account: the
server copy wins once it has one (so a delete on another device sticks), but
the first time a book has no server record the local copy is pushed up.

## Tests

```bash
npm test
```

Vitest over the parts worth pinning: quote-aware voice segmentation, the skip
rules, URL rewriting, settings round-trips, MP3 timestamp mapping, image-path
fixing, quote scanning across nodes, citation highlighting, TOC href/page
matching, and the localStorage namespace.

## What is not here

Synced with the vanilla app as of 2026-10-09. Ported: every reader module
(`reader-*.js`), the rail flyouts, collections, the shelf view, hover preview,
share menu, import jobs, and the tool pages (arrange, bookmarks, sharing,
public shelf, audition, fix, PDF pages, mobile, settings, import-wait).

Reader: live TTS and MP3 modes, browser voice, reverb, multivoice with per-quote
overrides, four volumes, mute, sleep timer, chime, preload, every skip rule
including do-not-read marks and rules, fixed-layout PDF view modes (fit width /
height, two-up, paged), slide-show mode, photoreading, immersive mode,
teleprompter, TOC tree with collapse/numbering/to-read marks, bookmarks, notes,
Things to Remember, Deleted panel, margin notes with names beside the text,
bookmark gutter, AI summaries/reports/Ask, Learn and Beside panes, Code panel
and code formatting, key terms, pictures in notes, web search, structure panel,
book panel, share/export, remote-control bridge, letter shortcuts, Ctrl+K
settings search, and the chrome toggles.

Still served by the library backend on its own origin (the host proxies
them): the login page, the demo sign-in, the disk browser (`/browse`, also
embedded in the Files flyout), Paste & Read, the status page, the store and
the design-system page. Out of scope by nature: Read Later and the browser
extensions.

**[`docs/BACKLOG.md`](docs/BACKLOG.md)** lists what remains, the behaviour
differences worth knowing about, and the engineering debt.
