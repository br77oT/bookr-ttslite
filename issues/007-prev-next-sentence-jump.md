## Parent PRD

`issues/prd.md`

## What to build

Transport prev/next and double-click-to-jump. Add prev/next buttons that move one sentence, and cross chapter boundaries when at the first/last sentence (load the adjacent chapter, continuing playback if it was playing). Make each rendered sentence double-clickable to jump the player to that sentence (`player.goTo(arrayIndex)`), clearing any text selection. Mirrors `reader.js` prevBtn/nextBtn handlers and the `initSentences` dblclick wiring.

## Acceptance criteria

- [ ] Next/prev move one sentence and update highlight + progress
- [ ] At a chapter edge, next/prev load the adjacent chapter and resume playback if playing
- [ ] Double-clicking a sentence jumps the player there (and seeks audio appropriately in whichever mode is active)
- [ ] Vitest covers the edge-crossing index logic (first/last sentence → adjacent chapter)

## Blocked by

- Blocked by `issues/005-toc-sidebar-navigation.md`
- Blocked by `issues/006-live-tts-playback-core.md`

## User stories addressed

- User story 7
- User story 18
