# startup-ui notes

PORT: 4005

The `PORT:` line above is the machine-readable bit — tooling reads the first
`PORT: <number>` in this file to find this project's UI (that is how the
Claude-in-Browser tile header shows `:4005` and its up/down light).

- **UI:** http://localhost:4005/ — the React app (`web/`),
  served by server/ from that project's `dist/`. **The vanilla frontend is gone:**
  `server/public/` was moved to `~/trash/ttslite-2026-11-29/Mini-TTSLite-vanilla-frontend/` on 2026-10-12 and
  nothing serves it. Edit the UI in web/; `./startup-ui.sh` rebuilds
  `dist/` when a source file is newer than it (`-f` to restart after a build).
- **Android APK download:** http://localhost:4005/mobile — no login needed; version/notes in `server/mobile/version.json`, published by `BookrAndroid/AndroidApp/deploy-apk.sh`
- **Start / open:** `./startup-ui.sh` — idempotent; a healthy server is opened,
  not restarted. `-f` forces a restart.
- **Stop:** `./startup-ui.sh --stop` (stops both servers)
- **Is it up?** `./startup-ui.sh --status` (exit 0 = up, 1 = down)
- **Headless:** `NO_OPEN=1 ./startup-ui.sh`

## Two servers

| dir | port | what |
|---|---|---|
| `server/` | 4005 | library backend + web server for the React UI's `dist/`; proxies `/tts` to 4006; what the lamp tracks |
| `tts-server/` | 4006 | speech synthesis; answers API routes, not `/` |

`startup-ui.sh` treats 4006 as exclusively the TTS server's: anything else holding the port (a copy started from another directory, a stray) is killed on start and on `--stop`, owner unchecked. 4005 keeps the usual owner check.
| `web/` | — | the UI source. `npm run build` there, or let `startup-ui.sh` do it. `UI_DIST=` on server/ points at another build; its own `:4010` host and Vite dev server (`./start.sh --dev`) remain for development only |

`startup-ui.sh` starts TTS first, then the reader; `--stop` stops both. Logs go to
`startup-ui.log` (reader) and `tts.log` (TTS) — both servers are launched
detached, so their errors never reach your terminal.

The reader header carries a **Remote** up/down light for the phone relay, with a
click to restart it — `GET /api/remote-control/status` and
`POST /api/remote-control/restart` (localhost only), which drive
`$REMOTE_DIR/startup-ui.sh`. The light only appears on a reader opened at
localhost, never on one reached over the LAN.

**4005 is not overridable.** `server/server.js` hardcodes `const PORT = 4005`;
`PORT=… ./startup-ui.sh` would only move the probe, not the server. Change it in
`server/server.js` and here together. `TTS_PORT=…` does work.

## Prefer this over run.sh

`run.sh` clears the ports with `pkill -f "node --watch server.js"` and
`fuser -k 4005/tcp`. Both match on a pattern or on the port alone, so on this
machine — which runs a dozen apps that are all `node server.js` — they can kill
an unrelated project. `startup-ui.sh` verifies `/proc/<pid>/cwd` is inside this
project before signalling anything, and says so and stops if it is not.

Note `server/server.js` and `tts-server/server.js` each run their own `fuser -k` on
their port at startup, so starting them still clears whatever holds those two
ports. That is theirs to fix, not the launcher's.

## Book imports run out-of-process

Conversion no longer happens on the reader's event loop. `/api/upload` answers
`202 {jobId}` and forks `server/utils/import-worker.js`; clients poll
`GET /api/jobs/:id`. `DELETE /api/jobs/:id` cancels.

Workers are their own process group, so a cancel or timeout also reaps the
converter grandchildren (pdf2htmlEX's AppImage, pdftoppm) — those used to
survive their own exec timeout and keep burning CPU.

| env | default | what |
|---|---|---|
| `IMPORT_CONCURRENCY` | 1 | imports running at once |
| `IMPORT_TIMEOUT_MS` | 1800000 | per-import wall clock, then SIGKILL the group |
| `IMPORT_MAX_HEAP_MB` | 2048 | worker heap cap |

Worker stdout/stderr is prefixed `[import <jobId>]` in `startup-ui.log`, and the
tail is kept on the job so a failed import explains itself via the API.

## AI features and the socket server

Summaries, chapter Reports, Learn's AI pass and the foot bar's Ask box all queue
jobs through **ClaudeInBrowserSocket** on `:8787` (`../ClaudeInBrowserSocket`),
which drives the local `claude` CLI — no API key. It runs one job at a time, so
a Reports run over a long chapter is several jobs back to back: budget roughly
15s per job, and `GET /api/books/:id/reports/:index/:kind/units` says how many a
run will take before you start it. `GET /api/ai/status` reports whether the
socket server is up; `POST /api/ai/start` brings it up.

Reports are cached in `library/<bookId>/reports.json` beside `summaries.json`.

## Hotkey play/pause

`./toggle-play.sh` toggles the reader tab that played last (via the phone-remote
relay on :17674); if no tab has played it plays the current tab; if no reader tab
is open it opens the last-opened book and plays it. Bind it to a global shortcut.
