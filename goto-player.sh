#!/usr/bin/env bash
# goto-player.sh — bring the reader tab that played last to the front of the
# desktop. The sibling of toggle-play.sh: that one plays/pauses it without
# looking at it, this one goes to it. Meant for a global hotkey.
#
#   1. A tab has played since the relay started → raise that tab's window.
#   2. Tabs are open but none has played       → raise the most recently
#      opened/focused one (the relay's activeTabId).
#   3. No reader tab is open                    → say so and stop, unless
#      --open is given: then the last-opened book goes into a new browser
#      window. (goto-or-open-player.sh is that flag, ready to bind.) Neither
#      form starts playback — toggle-play.sh is the one that plays.
#
# The phone-remote relay (BookrRemoteControl, :17674) says which tab that is;
# a page cannot raise its own window, so something else has to. SlickRun's tab
# bridge goes first: its browser extension makes the tab the visible one in its
# window, then wmctrl activates that window, which also switches to the virtual
# desktop the window is on. The relay's own raise is the fallback — it finds
# the window by the title the tab has tagged, so it only works when the tab is
# already the visible one. Starts the servers via startup-ui.sh if the relay
# is down.
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
REMOTE_DIR="${REMOTE_DIR:-$HOME/dev/Productivity/Bookr/Bookr_AndroidAppToControlPC}"
RELAY="${RELAY:-http://localhost:17674}"
READER="${READER:-http://localhost:4005}"
OPEN_WAIT_SECS="${OPEN_WAIT_SECS:-30}"
SLICKRUN_DIR="${SLICKRUN_DIR:-$HOME/Dropbox/projects/NewApps/Mini/SlickRun}"

open_if_missing=false
[ "${1:-}" = "--open" ] && open_if_missing=true

# The browser to open a new window in: $READER_BROWSER, else one that is
# already on the desktop (a new window belongs in the browser being used, and
# the xdg default is often some other browser that is not even running), else
# the xdg default's .desktop Exec line minus its %U field code, else the first
# one installed. All four take --new-window; xdg-open does not, and would only
# add a tab to whatever window is already there.
BROWSERS="google-chrome brave-browser chromium firefox"

browser_cmd() {
    if [ -n "${READER_BROWSER:-}" ]; then echo "$READER_BROWSER"; return; fi
    local b classes desktop exec_line d
    # wmctrl's WM_CLASS column is "instance.Class"; the instance is the binary
    classes=$(wmctrl -lx 2>/dev/null | awk '{print $3}' | cut -d. -f1 | sort -u)
    for b in $BROWSERS; do
        grep -qx "$b" <<<"$classes" && command -v "$b" >/dev/null 2>&1 && { echo "$b"; return; }
    done
    desktop=$(xdg-settings get default-web-browser 2>/dev/null) || desktop=""
    if [ -n "$desktop" ]; then
        for d in "$HOME/.local/share/applications" /usr/share/applications; do
            [ -f "$d/$desktop" ] || continue
            exec_line=$(sed -n 's/^Exec=//p' "$d/$desktop" | head -1 | sed 's/ *%[A-Za-z].*//')
            [ -n "$exec_line" ] && { echo "$exec_line"; return; }
        done
    fi
    for b in $BROWSERS; do
        command -v "$b" >/dev/null 2>&1 && { echo "$b"; return; }
    done
}

# Go to the browser tab matching a query, through SlickRun's open-tab.sh in its
# focus-only form (no url, so a miss opens nothing). Prints the tab's title;
# fails when SlickRun is down, its extension is not connected, nothing matches,
# or the tab's window could not be raised. The query must not start with
# http(s):// — open-tab.sh would take that as a url to open.
slickrun_focus() {
    local reply
    [ -x "$SLICKRUN_DIR/open-tab.sh" ] || return 1
    reply=$("$SLICKRUN_DIR/open-tab.sh" "$1" 2>/dev/null)
    [ "$(jq -r '.success // false' <<<"$reply" 2>/dev/null)" = "true" ] || return 1
    jq -r '.matched.title // "reader tab"' <<<"$reply"
}

# Open the last-opened book in a new window and wait for its tab to reach the
# relay, so "opened" means the reader is actually running, not just launched.
# A tab the browser has put to sleep is open but unknown to the relay, so look
# for the book among the open tabs before adding a window.
open_new_window() {
    local slug cmd title
    slug=$(curl -sf "$READER/api/library" \
        | jq -r 'map(select(.lastOpened and (.trashedAt | not))) | max_by(.lastOpened) | .slug // .id // empty')
    [ -n "$slug" ] || { echo "goto-player: no book has been opened yet" >&2; exit 1; }
    if title=$(slickrun_focus "/reader/$slug"); then
        echo "goto-player: went to $title (already open)"
        exit 0
    fi
    cmd=$(browser_cmd)
    [ -n "$cmd" ] || { echo "goto-player: no browser found to open a window with" >&2; exit 1; }
    # shellcheck disable=SC2086 -- the Exec line may carry its own flags
    setsid $cmd --new-window "$READER/reader/$slug" >/dev/null 2>&1 &
    for _ in $(seq $((OPEN_WAIT_SECS * 2))); do
        sleep 0.5
        tab=$(sessions | jq -r '[.sessions[] | select((.totalSentences // 0) > 0)][0].tabId // empty')
        if [ -n "$tab" ]; then
            echo "goto-player: opened $slug in a new window ($tab)"
            exit 0
        fi
    done
    echo "goto-player: opened $slug but its tab did not report in within ${OPEN_WAIT_SECS}s" >&2
    exit 1
}

sessions() { curl -sf "$RELAY/api/sessions"; }

snap=$(sessions)
if [ -z "$snap" ]; then
    NO_OPEN=1 "$HERE/startup-ui.sh" >/dev/null 2>&1
    NO_OPEN=1 "$REMOTE_DIR/startup-ui.sh" >/dev/null 2>&1
    sessions >/dev/null || { echo "goto-player: relay not reachable at $RELAY" >&2; exit 1; }
    # Open tabs retry the relay on a backoff capped at 10s; give them a chance
    # to report in before deciding nothing is open.
    for _ in $(seq 24); do
        snap=$(sessions)
        [ "$(jq '.sessions | length' <<<"$snap")" -gt 0 ] && { sleep 1; snap=$(sessions); break; }
        sleep 0.5
    done
fi

tab=$(jq -r '[.sessions[] | select(.lastPlayedAt)] | max_by(.lastPlayedAt) | .tabId // empty' <<<"$snap")
[ -n "$tab" ] || tab=$(jq -r '.activeTabId // empty' <<<"$snap")
if [ -z "$tab" ]; then
    $open_if_missing || { echo "goto-player: no reader tab is open" >&2; exit 1; }
    open_new_window
fi

# SlickRun first. The tab is matched by its url minus the host: with the
# #ch=…&s=… position when the same book is open in two tabs, without it when
# the position has moved on since the tab last reported.
url=$(jq -r --arg t "$tab" '.sessions[] | select(.tabId == $t) | .url // empty' <<<"$snap")
if [ -n "$url" ]; then
    path="/${url#*://*/}"
    if title=$(slickrun_focus "$path") || title=$(slickrun_focus "${path%%#*}"); then
        echo "goto-player: went to $title ($tab)"
        exit 0
    fi
fi

# The relay answers as soon as it has a tab to raise; the raise itself takes up
# to 2.5s and its result comes back over the socket, not in this reply. A tab
# that is not the visible tab in its own window cannot be found by title, so
# the window stays put and nothing here can tell.
reply=$(curl -sf -X POST "$RELAY/api/command" -H 'Content-Type: application/json' \
    -d "$(jq -nc --arg t "$tab" '{action: "front", tabId: $t}')") \
    || { echo "goto-player: relay refused 'front' for $tab" >&2; exit 1; }

echo "goto-player: raising $(jq -r '.title // "reader tab"' <<<"$reply") ($tab)"
