#!/usr/bin/env bash
# startup-ui.sh — bring the ttslitereact UI up and open it.
#
#   ./startup-ui.sh             start it if it is not already up, then open the UI
#   ./startup-ui.sh -f          restart even if it is already up
#   ./startup-ui.sh --stop      stop the running instance and exit
#   ./startup-ui.sh --status    print up/down (exit 0 = up, 1 = down) and exit
#   ./startup-ui.sh --port      print the port and exit
#   PORT=9000 ./startup-ui.sh   use a different port
#   NO_OPEN=1 ./startup-ui.sh   do not open a browser (headless / CI / tooling)
#
# The flags, the idempotence, the readiness wait and the browser launch all come
# from the shared startup-ui lib; only what is specific to this project lives
# here. The port must match the PORT: line in startup-ui.notes.md.
set -u

NAME="ttslitereact"
PORT="${PORT:-4010}"
HEALTH_PATH="/"

# This project's start.sh runs the server in the FOREGROUND and waits on it, so
# it has to be launched detached: called directly, start_server would never
# return, and whatever timeout eventually fired would kill the server with it.
# NO_OPEN=1 keeps start.sh from opening a second browser tab — the lib opens one.
start_server() {
    setsid nohup env NO_OPEN=1 PORT="$PORT" bash "$DIR/start.sh" > "$LOG" 2>&1 < /dev/null &
    return 0
}

source "${STARTUP_UI_LIB:-$HOME/.claude/skills/startup-ui/lib.sh}"
