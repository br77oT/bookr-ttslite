#!/usr/bin/env bash
# Start the Bkr2 React app.
#
#   ./start.sh          build once, serve on :4010 (production-ish)
#   ./start.sh --dev    Vite dev server on :5173 with hot reload
#   ./start.sh --down   stop whatever this script started
#
# It only ever stops the instance *this script* started (pid file), so a second
# project on another port is left alone. Both modes put the two backends on the
# app's own origin, so nothing here needs CORS.
set -euo pipefail
cd "$(dirname "$0")"

PORT="${PORT:-4010}"
DEV_PORT="${DEV_PORT:-5173}"
LIBRARY_URL="${LIBRARY_URL:-http://localhost:4005}"
TTS_URL="${TTS_URL:-http://localhost:4006}"
PIDFILE=".start.pid"

stop() {
    if [[ -f "$PIDFILE" ]]; then
        local pid
        pid=$(cat "$PIDFILE")
        if kill -0 "$pid" 2>/dev/null; then
            echo "Stopping previous instance (pid $pid)…"
            kill "$pid" 2>/dev/null || true
            for _ in $(seq 1 20); do
                kill -0 "$pid" 2>/dev/null || break
                sleep 0.1
            done
            kill -9 "$pid" 2>/dev/null || true
        fi
        rm -f "$PIDFILE"
    fi
}

wait_for() {
    local url=$1 label=$2
    for _ in $(seq 1 100); do
        if curl -fsS -o /dev/null --max-time 1 "$url" 2>/dev/null; then
            return 0
        fi
        sleep 0.2
    done
    echo "  ! $label did not come up at $url"
    return 1
}

open_browser() {
    local url=$1
    if command -v xdg-open >/dev/null 2>&1; then xdg-open "$url" >/dev/null 2>&1 &
    elif command -v open >/dev/null 2>&1; then open "$url" >/dev/null 2>&1 &
    fi
}

if [[ "${1:-}" == "--down" ]]; then
    stop
    echo "Stopped."
    exit 0
fi

stop

# The app is only a front end — warn early rather than showing empty shelves.
echo "Checking backends…"
curl -fsS -o /dev/null --max-time 2 "$LIBRARY_URL/api/library" \
    && echo "  ✓ library backend  $LIBRARY_URL" \
    || echo "  ! library backend  $LIBRARY_URL is not answering — books and chapters will fail to load"
curl -fsS -o /dev/null --max-time 2 "$TTS_URL/api/health" \
    && echo "  ✓ TTS backend      $TTS_URL" \
    || echo "  ! TTS backend      $TTS_URL is not answering — live playback will fail (pre-rendered MP3s still work)"

if [[ "${1:-}" == "--dev" ]]; then
    echo "Starting the Vite dev server on :$DEV_PORT…"
    LIBRARY_URL="$LIBRARY_URL" TTS_URL="$TTS_URL" PORT="$DEV_PORT" npm run dev -- --port "$DEV_PORT" &
    echo $! > "$PIDFILE"
    trap 'stop' INT TERM
    wait_for "http://localhost:$DEV_PORT/" "the dev server" && open_browser "http://localhost:$DEV_PORT/"
    wait
else
    echo "Building…"
    npm run build
    echo "Serving on :$PORT…"
    PORT="$PORT" LIBRARY_URL="$LIBRARY_URL" TTS_URL="$TTS_URL" node server/server.js &
    echo $! > "$PIDFILE"
    trap 'stop' INT TERM
    wait_for "http://localhost:$PORT/" "the app" && open_browser "http://localhost:$PORT/"
    wait
fi
