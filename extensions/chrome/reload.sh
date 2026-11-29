#!/usr/bin/env bash
# Reload the unpacked Read Aloud extension in Chrome from the command line.
# background.js polls dev-reload.txt every 3 s and reloads itself when it changes.
set -euo pipefail
cd "$(dirname "$0")"
date +%s%N > dev-reload.txt
echo "Reload requested — Chrome picks it up within ~3 s (pages with the reader bar open need a refresh)."
