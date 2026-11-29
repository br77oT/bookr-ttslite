#!/bin/bash
# Launch Chrome/Chromium in mobile-emulation mode against the TTS reader.
#
# Why this exists: iterating on the phone (adb + screencap) is slow and flaky.
# A desktop Chrome sized to a phone viewport triggers the exact same responsive
# CSS (the reader's breakpoint is 768px), so mobile layout bugs — like the TOC
# header wrapping — show up identically, but scriptable and cache-free.
#
# Auth: the reader needs a session, so we go in via /demo?next=/reader/<slug>,
# which sets the demo cookie and lands straight in a book. No login typing.
#
# Usage:
#   ./mobile-chrome.sh                       # headed window, mobile-sized, opens the demo reader
#   ./mobile-chrome.sh --shot out.png        # headless screenshot to out.png
#   ./mobile-chrome.sh --url /library        # any app path (still demo-authed)
#   ./mobile-chrome.sh --book <slug>         # a specific book slug
#   ./mobile-chrome.sh --size 412x915        # override the viewport (WxH)
#   ./mobile-chrome.sh --port 4005 --host localhost
#
# Env overrides: BOOK, SIZE, PORT, HOST, DPR.

set -u

# ---- defaults ----
HOST="${HOST:-localhost}"
PORT="${PORT:-4005}"
SIZE="${SIZE:-390x844}"          # iPhone-12-ish logical viewport
DPR="${DPR:-3}"
BOOK="${BOOK:-Fluent_Python-2nd_Edition-Luciano_Ramalho_1784367731526}"
PATH_OVERRIDE=""                 # if set, used instead of the reader/<book> path
SHOT=""                          # screenshot output path -> implies headless
HEADLESS=0

# ---- args ----
while [ $# -gt 0 ]; do
    case "$1" in
        --shot)      SHOT="$2"; HEADLESS=1; shift 2 ;;
        --headless)  HEADLESS=1; shift ;;
        --url)       PATH_OVERRIDE="$2"; shift 2 ;;
        --book)      BOOK="$2"; shift 2 ;;
        --size)      SIZE="$2"; shift 2 ;;
        --dpr)       DPR="$2"; shift 2 ;;
        --port)      PORT="$2"; shift 2 ;;
        --host)      HOST="$2"; shift 2 ;;
        -h|--help)   grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "unknown arg: $1" >&2; exit 2 ;;
    esac
done

# ---- find a Chromium-family browser ----
BROWSER=""
for c in google-chrome-stable google-chrome chromium chromium-browser brave-browser; do
    if command -v "$c" >/dev/null 2>&1; then BROWSER="$c"; break; fi
done
if [ -z "$BROWSER" ]; then
    echo "No Chrome/Chromium found (looked for google-chrome, chromium, brave-browser)." >&2
    exit 1
fi

# ---- build the target URL (demo-authenticated) ----
if [ -n "$PATH_OVERRIDE" ]; then NEXT="$PATH_OVERRIDE"; else NEXT="/reader/$BOOK"; fi
URL="http://${HOST}:${PORT}/demo?next=${NEXT}"

# ---- geometry ----
W="${SIZE%x*}"; H="${SIZE#*x}"
UA="Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36"

# Throwaway profile so we never touch the user's real Chrome profile / cookies.
PROFILE="$(mktemp -d "${TMPDIR:-/tmp}/mobile-chrome.XXXXXX")"
cleanup() { rm -rf "$PROFILE"; }
trap cleanup EXIT

COMMON=(
    --user-data-dir="$PROFILE"
    --no-first-run
    --no-default-browser-check
    --user-agent="$UA"
    --window-size="${W},${H}"
    --force-device-scale-factor="$DPR"
    --touch-events=enabled
    --disable-features=Translate
)

echo "Browser : $BROWSER"
echo "Viewport: ${W}x${H} @ DPR ${DPR}   (reader breakpoint is 768px, so this hits the mobile CSS)"
echo "URL     : $URL"

if [ "$HEADLESS" = "1" ]; then
    OUT="${SHOT:-$PROFILE/shot.png}"
    echo "Mode    : headless -> $OUT"
    "$BROWSER" --headless=new --hide-scrollbars \
        --virtual-time-budget=6000 \
        --screenshot="$OUT" "${COMMON[@]}" "$URL" >/dev/null 2>&1
    RC=$?
    if [ -n "$SHOT" ]; then trap - EXIT; fi   # keep the profile? no — only keep the shot
    if [ -n "$SHOT" ]; then rm -rf "$PROFILE"; fi
    [ -s "$OUT" ] && echo "Wrote $OUT ($(stat -c%s "$OUT") bytes)" || { echo "screenshot failed" >&2; exit 1; }
    exit $RC
else
    echo "Mode    : headed window (Ctrl+C to close)"
    "$BROWSER" --new-window "${COMMON[@]}" "$URL"
fi
