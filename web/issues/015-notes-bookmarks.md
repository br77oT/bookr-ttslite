## Parent PRD

`issues/prd.md`

## What to build

**Notes** and **Bookmarks**. Right-click (or long-press on touch) a sentence to add a bookmark or a note; render Notes and Bookmarks sidebars with counts, navigation to the source sentence, and "play from here" (jump the player to that sentence). Persist to `reader-notes-${bookId}` as `{ bookmarks: [], notes: [] }`. Header toggles open each sidebar and close the others. Port `pojo/public/js/reader-notes.js` (`ReaderNotes`) into a `useNotes` hook + sidebar components, wiring `onNavigate`, `onPlayFromSentence`, and `getChapterTitle` as in `reader.js`.

## Acceptance criteria

- [ ] Right-click / long-press a sentence offers add-bookmark / add-note; entries persist to `reader-notes-${bookId}` (schema matches PRD)
- [ ] Notes and Bookmarks sidebars list entries with counts and empty-states; clicking navigates to the sentence
- [ ] "Play from here" jumps the player to the entry's sentence
- [ ] Opening one panel closes the conflicting ones
- [ ] Vitest covers the notes/bookmarks localStorage round-trip and add/remove logic

## Blocked by

- Blocked by `issues/004-reader-shell-chapter-render.md`
- Blocked by `issues/006-live-tts-playback-core.md`

## User stories addressed

- User story 14
- User story 18
