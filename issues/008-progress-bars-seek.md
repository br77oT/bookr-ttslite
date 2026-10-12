## Parent PRD

`issues/prd.md`

## What to build

The chapter and book progress bars with hover tooltips and click-to-seek, plus the transport info line (chapter name, `current / total`, estimated time remaining in chapter and book). Clicking the chapter bar seeks within the current chapter (`player.goTo`); clicking the book bar resolves the target absolute sentence to the right chapter (via cumulative `startSentence`/`sentenceCount`) and loads/seeks there. Mirrors `reader.js` `updateProgressDisplay` and `setupProgressHover`.

## Acceptance criteria

- [ ] Chapter and book progress fills and text update as playback advances
- [ ] Hover shows a tooltip with percent and position; clicking seeks (chapter bar within chapter, book bar across chapters)
- [ ] Estimated time-remaining for chapter and book is shown and scales with server×playback speed
- [ ] Vitest covers the book-position→(chapter, sentence) resolution and time-remaining formatting

## Blocked by

- Blocked by `issues/005-toc-sidebar-navigation.md`
- Blocked by `issues/006-live-tts-playback-core.md`

## User stories addressed

- User story 7
- User story 18
