# startup-ui notes

PORT: 4010

The `PORT:` line above is the machine-readable bit — tooling reads the first
`PORT: <number>` in this file to find this project's UI (that is how the
Claude-in-Browser tile header shows `:4010` and its up/down light). Change it
here and in `startup-ui.sh` together.

- **UI:** http://localhost:4010/ — a development host. **The main instance is
  http://localhost:4005/**: the library backend (`TTSLite/pojo`) serves this
  project's `dist/` directly and proxies `/tts`. Use `TTSLite/startup-ui.sh`
  for that; it rebuilds `dist/` when stale. `:4010` only matters when you want
  this project's own host or the Vite dev server (`./start.sh --dev`).
- **Start / open:** `./startup-ui.sh` — idempotent; a healthy server is opened,
  not restarted. `-f` forces a restart.
- **Stop:** `./startup-ui.sh --stop`
- **Is it up?** `./startup-ui.sh --status` (exit 0 = up, 1 = down)
- **Headless:** `NO_OPEN=1 ./startup-ui.sh`

## How it starts

`startup-ui.sh` is a thin wrapper over `~/.claude/skills/startup-ui/lib.sh`.
It runs:

```
bash "$DIR/start.sh"
```

4010 is the built app. start.sh also runs a Vite dev server on DEV_PORT (5173) — that one is not what this lamp tracks.

## Gotchas

- Any HTTP answer counts as up — a redirect to a login page (307) or even a 500
  means the server is listening. Only a refused connection is down.
- The lib never kills a process unless `/proc/<pid>/cwd` is this directory, and
  refuses to start when the port is held by a different project.
