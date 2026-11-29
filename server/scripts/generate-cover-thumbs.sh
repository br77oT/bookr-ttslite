#!/usr/bin/env bash
# Resample every library cover to properly-filtered 120px, 360px and 720px
# copies (cover-<n>.jpg beside each cover.jpg). The browser scaling a 1500px cover
# down to a ~170px shelf tile leaves moiré/aliasing; a Lanczos resample at
# build time doesn't. Idempotent: skips thumbs newer than their cover.
# Front-end fallback: anything that shows covers tries cover-360.jpg first
# and falls back to cover.jpg onerror, so running this is safe at any time.
set -u
cd "$(dirname "$0")/../library" || exit 1
made=0 skipped=0 failed=0
# Three sizes (same as utils/coverThumbs.js, which the import worker and
# server startup run): 120 for list rows, 360 for 1x tiles, 720 for 2x screens
# and wide grids. `>` never upscales a small cover.
for c in */cover.jpg; do
    [ -e "$c" ] || continue
    for size in 120 360 720; do
        t="${c%cover.jpg}cover-${size}.jpg"
        if [ -e "$t" ] && [ "$t" -nt "$c" ]; then skipped=$((skipped+1)); continue; fi
        if convert "$c" -strip -filter Lanczos -resize "${size}x>" -quality 88 "$t" 2>/dev/null; then
            made=$((made+1))
        else
            failed=$((failed+1)); echo "FAILED: $c ($size)" >&2
        fi
    done
done
echo "thumbs: $made generated, $skipped up to date, $failed failed"
