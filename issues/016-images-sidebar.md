## Parent PRD

`issues/prd.md`

## What to build

The **Images** sidebar. Fetch `GET /api/books/:id/images`, render thumbnails (lazy-loaded, hide-on-error) with their chapter labels, and on click navigate to the image's chapter/sentence location. Apply the same relative→absolute path fixing used for chapter content. Header toggle opens the sidebar (closing conflicting panels). Mirrors `reader.js` `loadImages` + the images toggle.

## Acceptance criteria

- [ ] Sidebar lists all images from pojo with chapter labels; empty-state when none
- [ ] Thumbnails resolve (path-fixing) and broken ones hide gracefully
- [ ] Clicking an image navigates to its chapter/sentence
- [ ] Toggle works from the header and closes conflicting panels
- [ ] Vitest covers the image `src` normalization logic

## Blocked by

- Blocked by `issues/004-reader-shell-chapter-render.md`

## User stories addressed

- User story 15
- User story 18
