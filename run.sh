#!/bin/bash
# Launch both TTS Lite servers with NO file watching.
# One instance each: reader (server/) on 4005, TTS server on 4006.
# After editing source you must refresh the browser manually — that's the trade-off
# for avoiding the --watch restarts that were fighting over the ports.

set -u
ROOT="$(cd "$(dirname "$0")" && pwd)"

echo "Clearing any existing instances / stray watchers..."
# Kill lingering --watch supervisors from `npm run dev`, and free the two ports.
pkill -f "node --watch server.js" 2>/dev/null
fuser -k 4005/tcp 2>/dev/null
fuser -k 4006/tcp 2>/dev/null
sleep 1

echo "Starting TTS server (port 4006)..."
( cd "$ROOT/tts-server" && node server.js ) &
TTS_PID=$!

echo "Starting reader (port 4005)..."
( cd "$ROOT/server" && node server.js ) &
READER_PID=$!

# Laptop LAN IP, for opening on a phone on the same WiFi.
LAN_IP="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^192\.168\.' | head -1)"

echo ""
echo "TTS Lite is running (no file watching):"
echo "  - Reader (this machine): http://localhost:4005"
[ -n "$LAN_IP" ] && echo "  - Reader (phone/LAN):    http://$LAN_IP:4005"
echo "  - TTS server:            http://localhost:4006"
echo ""
echo "Edit source? Just refresh the browser — no auto-restart."
echo "Press Ctrl+C to stop both servers."

trap 'echo; echo "Stopping..."; kill "$TTS_PID" "$READER_PID" 2>/dev/null; exit 0' SIGINT SIGTERM
wait
