#!/usr/bin/env bash
# Bring the app up in dev mode and open it in a browser.
#
# Thin wrapper over ./start.sh — that script already checks the two backends,
# starts Vite with hot reload, waits for the port and opens the UI. This file
# just gives that flow a self-documenting name.
#
# Usage:
#   ./start-dev-show-ui.sh         # dev server + open the UI
#   ./start-dev-show-ui.sh --down  # tear down (passed through to start.sh)
set -euo pipefail
cd "$(dirname "$0")"
if [[ "${1:-}" == "--down" ]]; then
    exec ./start.sh --down
fi
exec ./start.sh --dev "$@"
