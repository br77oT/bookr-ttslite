## Parent PRD

`issues/prd.md`

## What to build

The **TOC sidebar** and chapter navigation in the reader. Render `book.toc` as a nested list (levels), or fall back to chapters-as-TOC when there's no TOC and >1 chapter, or an empty-state. Clicking a TOC item loads the matching chapter (resolving EPUB `href` matches and PDF `#page-N` → chapter via page ranges), scrolls to the anchor when present, and sets the active item. Include the header TOC toggle (collapse/expand). Mirrors `reader.js` `renderToc`, `handleTocClick`, `renderChaptersAsToc`, `updateTocActiveState`.

## Acceptance criteria

- [ ] TOC renders from `book.toc` with correct nesting; falls back to chapter list or empty-state appropriately
- [ ] Clicking an entry loads the right chapter (EPUB href and PDF page-range matching both work) and scrolls to the anchor if any
- [ ] Active TOC item is highlighted and stays in sync when the chapter changes
- [ ] TOC sidebar toggles open/collapsed from the header
- [ ] Vitest covers the href→chapter and page→chapter resolution logic as pure functions

## Blocked by

- Blocked by `issues/004-reader-shell-chapter-render.md`

## User stories addressed

- User story 11
- User story 18
