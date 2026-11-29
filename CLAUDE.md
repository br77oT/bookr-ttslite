# TTSLite — Claude instructions

## Layout (since 2026-11-29)

One repo. The old Dropbox copy and the standalone TTSLiteReact repo were moved to `~/trash/ttslite-2026-11-29/` on 2026-11-29; only `~/Dropbox/projects/NewApps/Mini/TTSLite/pojo/library` remains there (live, symlinked as `server/library`).

| Dir | What |
|---|---|
| `server/` | library backend + web server on 4005 (was `pojo/`). Serves `web/dist/`, proxies `/tts`. |
| `tts-server/` | speech synthesis on 4006 (was `TTSServer/`): Piper in-process, Kokoro via `docker-compose.yml` (8880, `--profile gpu` or `cpu`). |
| `web/` | the React/TypeScript UI (was `~/dev/Productivity/Bookr/TTSLiteReact`, merged with history). A UI change means editing `web/src` and rebuilding; `startup-ui.sh` rebuilds when stale. |
| `extensions/` | `chrome/` Read Aloud extension, `tampermonkey/` userscript twin, `chrome-builds/` (gitignored build output). |
| `readlater/` | read-later mini app + extension. |

`server/library` (25 GB of books) is a **symlink into the Dropbox copy**. `server/data` (user DBs, logins, Dropbox credentials) and `server/store/data` are local and irreplaceable; `scripts/backup-data.sh` copies them nightly (cron, 03:15) to `~/Dropbox/backups/bookr-ttslite` using SQLite's online backup. `server/cache` (3.3 GB of covers) is local and disposable. All four are gitignored. Never commit them, and never commit book text: the repo is public.

## Response style

Be brief and direct. Lead with the answer, then only the context needed to act on it.

- Answer first. No preamble, no restating the question, no summary of what you're about to do.
- Cut hedging and filler. Prefer one good recommendation over a survey of options.
- Use prose for explanation and tables only for genuinely tabular data. Don't pad with headers.
- Code and commands over descriptions of code and commands.
- Name the thing; never use a pronoun for it. Write "the function", "styles.css",
  "the 300 DPI render" — not "it", "this", "that", "these", "they". A pronoun makes
  the reader re-derive what is being referred to, and in technical prose the
  referent is often genuinely ambiguous. (This rule is about things. People always
  keep their pronouns.)
- Skip the closing recap unless the work spanned several steps.
- When a task is done, say what changed and stop.

Brevity never means omitting things the user needs: caveats that change a decision,
failures, uncertainty, and assumptions still get stated — just tersely.
