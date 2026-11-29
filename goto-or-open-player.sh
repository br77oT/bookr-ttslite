#!/usr/bin/env bash
# goto-or-open-player.sh — goto-player.sh, but when no reader tab is open it
# puts the last-opened book in a new browser window instead of giving up.
# A hotkey-sized name for `goto-player.sh --open`; the logic lives there,
# including the SlickRun step that switches to the tab and its virtual desktop.
exec "$(cd "$(dirname "$0")" && pwd)/goto-player.sh" --open "$@"
