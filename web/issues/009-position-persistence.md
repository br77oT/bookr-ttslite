## Parent PRD

`issues/prd.md`

## What to build

Reading-position persistence. Save position to the URL hash (`#ch=N&s=M`) and to localStorage under both `reader-position-${bookId}` (with `absolutePosition`, `totalSentences`, `progressPercent`) and `tts-position-${bookId}` (the player's own key), on sentence change and navigation. On reader load, restore from hash first, then localStorage; handle `hashchange` (back/forward) to switch chapter/sentence. Keep the exact key schema from the PRD so the Library progress bars (issue 001) read it correctly. Mirrors `reader.js` `savePosition`/`loadSavedPosition` + `TTSPlayer._savePosition`/`_loadPosition`.

## Acceptance criteria

- [ ] Position is written to the URL hash and both localStorage keys on change
- [ ] Reopening the book restores the saved chapter + sentence and scrolls/highlights it
- [ ] Browser back/forward (hashchange) navigates to the encoded position
- [ ] Stored shapes match the PRD schema exactly (verified against Library progress reading)
- [ ] Vitest covers save/load round-trips and the hash parse/format

## Blocked by

- Blocked by `issues/006-live-tts-playback-core.md`

## User stories addressed

- User story 7
- User story 18
