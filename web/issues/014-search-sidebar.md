## Parent PRD

`issues/prd.md`

## What to build

The client-side **Search** sidebar. Fetch each chapter's sentences (`GET /api/books/:id/chapters/:i/sentences`) and match the query locally across the whole book, listing results (chapter + snippet) and jumping to the chosen chapter/sentence on click. Wire the header search toggle and the Ctrl/Cmd+F shortcut (open + focus the input), closing other left/right panels as appropriate. Port `pojo/public/js/reader-search.js` (`ReaderSearch`) into a `useSearch` hook + `SearchSidebar` component.

## Acceptance criteria

- [ ] Typing a query searches all chapters' sentences and lists matches with context
- [ ] Clicking a result navigates to that chapter/sentence
- [ ] Ctrl/Cmd+F opens and focuses search; toggle works from the header
- [ ] Results count and empty-state are shown
- [ ] Vitest covers the matching/snippet logic as a pure function

## Blocked by

- Blocked by `issues/004-reader-shell-chapter-render.md`

## User stories addressed

- User story 13
- User story 18
