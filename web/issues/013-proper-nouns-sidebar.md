## Parent PRD

`issues/prd.md`

## What to build

The **Proper Nouns** sidebar. Fetch `GET /api/books/:id/proper-nouns`, list people/places (with counts, per-chapter awareness), and let the reader click an entry to navigate to its chapter/sentence occurrence. Support per-noun user notes persisted to `reader-noun-details-${bookId}` in localStorage. Header toggle opens the sidebar (and collapses the TOC, which shares the left side). Port `pojo/public/js/reader-nouns.js` (`ReaderNouns`) into a `useNouns` hook + `NounsSidebar` component.

## Acceptance criteria

- [ ] Sidebar lists proper nouns from pojo with counts; empty-state when none
- [ ] Clicking a noun navigates to the relevant chapter/sentence
- [ ] Per-noun notes save/load to `reader-noun-details-${bookId}` (schema matches PRD)
- [ ] Opening nouns collapses the TOC; toggle works from the header
- [ ] Vitest covers the noun-details localStorage round-trip

## Blocked by

- Blocked by `issues/004-reader-shell-chapter-render.md`

## User stories addressed

- User story 12
- User story 18
