#!/usr/bin/env bash
# startup-ui.sh — bring the TTSLite reader up and open it.
#
#   ./startup-ui.sh             start it if it is not already up, then open the UI
#   ./startup-ui.sh -f          restart even if it is already up
#   ./startup-ui.sh --stop      stop both servers and exit
#   ./startup-ui.sh --status    print up/down (exit 0 = up, 1 = down) and exit
#   ./startup-ui.sh --port      print the port and exit
#   NO_OPEN=1 ./startup-ui.sh   do not open a browser (headless / CI / tooling)
#
# TWO servers, in subdirectories of this root:
#   server/    the library backend AND the UI's web server, on $PORT
#   tts-server/ speech synthesis, on $TTS_PORT
#
# The UI itself is the React app in $UI_DIR (web/):
# pojo serves its dist/ build and proxies /tts. This script rebuilds that
# dist/ when a source file is newer than it, so a fresh edit is what you see.
# The old vanilla frontend is archived in ../TTSLite-vanilla-frontend/ and is
# not served by anything.
#
# ...and one optional third, in its own project: the phone remote control at
# $REMOTE_DIR. It is started and stopped through its own startup-ui.sh so the
# port and the health probe stay defined in one place. A missing or broken
# remote never blocks the reader.
#
# Prefer this over run.sh: that script clears the ports with
# `pkill -f "node --watch server.js"` and `fuser -k`, both of which match on
# pattern or port alone and will happily kill an unrelated project on this
# machine. Everything here is verified against /proc/<pid>/cwd first.
#
# PORT is not overridable: server/server.js hardcodes `const PORT = 4005`.
set -u

NAME="ttslite"
PORT=4005                      # server/ reader — the UI, and what the lamp tracks
TTS_PORT="${TTS_PORT:-4006}"   # tts-server/
HEALTH_PATH="/"
REMOTE_DIR="${REMOTE_DIR:-$HOME/dev/Productivity/Bookr/Bookr_AndroidAppToControlPC}"   # phone remote, optional
UI_DIR="${UI_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/web}"   # the React UI; server/ serves its dist/

# The two servers run from subdirectories, so ownership is "inside this project",
# not "exactly this directory" as the lib's default helper assumes.
pid_on() { ss -ltnp "( sport = :$1 )" 2>/dev/null | grep -oP 'pid=\K[0-9]+' | head -1; }
# Ours when the process's cwd is inside the project — or when the script it
# runs is (something else sometimes starts server/server.js by absolute path
# from its own directory; that is still this project's server).
ours() {
    local cwd script
    cwd="$(readlink "/proc/$1/cwd" 2>/dev/null)" || return 1
    [ "$cwd" = "$DIR" ] && return 0
    [ "${cwd#"$DIR"/}" != "$cwd" ] && return 0
    script="$(tr '\0' '\n' < "/proc/$1/cmdline" 2>/dev/null | sed -n 2p)"
    [ -n "$script" ] && [ "${script#"$DIR"/}" != "$script" ]
}
tts_up() { (exec 3<>/dev/tcp/127.0.0.1/"$TTS_PORT") 2>/dev/null; }

# :$TTS_PORT belongs to this project's TTS server and nothing else. Whatever
# else is holding it — a copy started from another cwd, a stray from a crashed
# run — is killed so the real one can start. The one deliberate exception to
# the verify-the-owner rule, and only for this port.
# ensure_tts can run before the lib is sourced (see the case block at the
# foot), so the lib's TERM-then-KILL helper gets a stand-in until then.
if ! declare -F kill_gently >/dev/null; then
    kill_gently() {
        kill "$1" 2>/dev/null || return 0
        for _ in $(seq 1 40); do kill -0 "$1" 2>/dev/null || return 0; sleep 0.1; done
        echo "  did not exit on TERM — sending KILL"
        kill -9 "$1" 2>/dev/null
    }
fi

clear_tts_port() {
    local pid; pid="$(pid_on "$TTS_PORT")"
    [ -n "${pid:-}" ] || return 0
    echo "→ :$TTS_PORT is held by pid $pid ($(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | cut -c1-80), cwd $(readlink "/proc/$pid/cwd" 2>/dev/null)) — killing it"
    kill_gently "$pid"
    for _ in $(seq 1 20); do tts_up || break; sleep 0.25; done
}

# Rebuild the React UI when dist/ is missing or older than any source file.
# A failed build keeps the previous dist/ (vite writes it only on success),
# so the reader still starts; the error is in the log and on screen.
ui_stale() {
    local idx="$UI_DIR/dist/index.html"
    [ -f "$idx" ] || return 0
    [ -n "$(command find "$UI_DIR/src" "$UI_DIR/public" "$UI_DIR/index.html" "$UI_DIR/vite.config.ts" "$UI_DIR/package.json" -newer "$idx" -print -quit 2>/dev/null)" ]
}
build_ui() {
    if [ ! -d "$UI_DIR" ]; then
        echo "  ! UI project not found at $UI_DIR — pojo will answer 503 for pages" >&2
        return 0
    fi
    if ui_stale; then
        echo "→ Building the React UI in $UI_DIR (log: $LOG)"
        (cd "$UI_DIR" && npm run build >> "$LOG" 2>&1) \
            && echo "  UI built" \
            || echo "  ! UI build failed — see $LOG (serving the previous build, if any)" >&2
    else
        echo "  UI build is current"
    fi
}

# Our TTS server on :$TTS_PORT, whatever was there before. Idempotent.
ensure_tts() {
    local tts_pid; tts_pid="$(pid_on "$TTS_PORT")"
    if [ -n "${tts_pid:-}" ] && ours "$tts_pid"; then
        echo "  TTS server already up on :$TTS_PORT"
        return 0
    fi
    clear_tts_port
    echo "→ Starting TTS server on :$TTS_PORT (log: $DIR/tts.log)"
    # setsid -f: the launcher forks and returns at once. With a plain `&` a
    # subshell lingers (waiting on node) and holds the caller's pipe, so
    # `./startup-ui.sh | tail` never returned.
    (cd "$DIR/tts-server" && setsid -f nohup node server.js > "$DIR/tts.log" 2>&1 < /dev/null)
    for _ in $(seq 1 40); do tts_up && break; sleep 0.5; done
    tts_up || echo "  ! TTS server did not come up — see $DIR/tts.log (reader will still start)" >&2
}

start_server() {
    ensure_tts
    if [ -x "$REMOTE_DIR/startup-ui.sh" ]; then
        NO_OPEN=1 "$REMOTE_DIR/startup-ui.sh" >/dev/null 2>&1 \
            && echo "  Phone remote on :$("$REMOTE_DIR/startup-ui.sh" --port)" \
            || echo "  ! Phone remote did not start — see $REMOTE_DIR/server.log" >&2
    fi
    build_ui
    echo "→ Starting reader on :$PORT (log: $LOG)"
    (cd "$DIR/server" && setsid -f nohup node server.js > "$LOG" 2>&1 < /dev/null)
    return 0
}

stop_server() {
    local p pid
    clear_tts_port
    for p in "$PORT"; do
        pid="$(pid_on "$p")"
        [ -n "${pid:-}" ] || continue
        if ours "$pid"; then
            echo "→ Stopping $NAME (pid $pid, holding :$p)"
            kill_gently "$pid"
        else
            echo "  ! :$p is held by something outside this project (pid $pid) — leaving it" >&2
        fi
    done
    [ -x "$REMOTE_DIR/startup-ui.sh" ] && "$REMOTE_DIR/startup-ui.sh" --stop >/dev/null 2>&1
    rm -f "$PID_FILE"
    return 0
}

# The lib leaves a healthy reader alone without calling start_server, so a
# TTS server that died on its own would stay down. On a plain start, make
# sure of it here first (DIR is what the lib would compute).
case " $* " in
    *" --stop "*|*" --status "*|*" --port "*) ;;
    *) DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ensure_tts ;;
esac

source "${STARTUP_UI_LIB:-$HOME/.claude/skills/startup-ui/lib.sh}"
