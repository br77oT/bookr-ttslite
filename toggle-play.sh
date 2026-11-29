#!/usr/bin/env bash
# toggle-play.sh — play/pause the reader tab that played last. Meant for a
# global hotkey or media key.
#
#   1. A tab has played since the relay started → toggle that tab.
#   2. Tabs are open but none has played       → play the most recently
#      opened/focused one (or the one pinned on the phone remote).
#   3. No reader tab is open                    → open the last-opened book
#      and play it once its sentences have loaded.
#
# Goes through the phone-remote relay (BookrRemoteControl, :17674), which every
# reader tab already connects to. Starts the servers via startup-ui.sh if the
# relay is down.
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
REMOTE_DIR="${REMOTE_DIR:-$HOME/dev/Productivity/Bookr/Bookr_AndroidAppToControlPC}"
RELAY="${RELAY:-http://localhost:17674}"
READER="${READER:-http://localhost:4005}"
OPEN_WAIT_SECS="${OPEN_WAIT_SECS:-30}"

sessions() { curl -sf "$RELAY/api/sessions"; }

send() {   # send <action> <tabId>
    curl -sf -X POST "$RELAY/api/command" -H 'Content-Type: application/json' \
        -d "$(jq -nc --arg a "$1" --arg t "$2" '{action: $a, tabId: $t}')" >/dev/null \
        || { echo "toggle-play: relay refused '$1' for $2" >&2; exit 1; }
}

snap=$(sessions)
if [ -z "$snap" ]; then
    NO_OPEN=1 "$HERE/startup-ui.sh" >/dev/null 2>&1
    NO_OPEN=1 "$REMOTE_DIR/startup-ui.sh" >/dev/null 2>&1
    sessions >/dev/null || { echo "toggle-play: relay not reachable at $RELAY" >&2; exit 1; }
    # Open tabs retry the relay on a backoff capped at 10s; give them a chance
    # to report in before deciding nothing is open.
    for _ in $(seq 24); do
        snap=$(sessions)
        [ "$(jq '.sessions | length' <<<"$snap")" -gt 0 ] && { sleep 1; snap=$(sessions); break; }
        sleep 0.5
    done
fi

# 1. The tab that played last
tab=$(jq -r '[.sessions[] | select(.lastPlayedAt)] | max_by(.lastPlayedAt) | .tabId // empty' <<<"$snap")
if [ -n "$tab" ]; then
    send toggle "$tab"
    exit 0
fi

# 2. Nothing played yet: the tab the relay considers current
tab=$(jq -r '.activeTabId // empty' <<<"$snap")
if [ -n "$tab" ]; then
    send play "$tab"
    exit 0
fi

# 3. No tab open: open the last-opened book, wait for it to load, then play
slug=$(curl -sf "$READER/api/library" \
    | jq -r 'map(select(.lastOpened and (.trashedAt | not))) | max_by(.lastOpened) | .slug // .id // empty')
[ -n "$slug" ] || { echo "toggle-play: no book has been opened yet" >&2; exit 1; }
xdg-open "$READER/reader/$slug" >/dev/null 2>&1 &

for _ in $(seq $((OPEN_WAIT_SECS * 2))); do
    sleep 0.5
    tab=$(sessions | jq -r '[.sessions[] | select((.totalSentences // 0) > 0)][0].tabId // empty')
    if [ -n "$tab" ]; then
        send play "$tab"
        exit 0
    fi
done
echo "toggle-play: opened $slug but its tab did not report in within ${OPEN_WAIT_SECS}s" >&2
exit 1
