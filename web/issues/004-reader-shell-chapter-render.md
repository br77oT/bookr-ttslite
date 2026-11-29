## Parent PRD

`issues/prd.md`

## What to build

The **Reader** spine (`/reader/:slug`): resolve the book id/slug from the path, fetch book metadata (`GET /api/books/:id`) and show the title, then fetch and render a chapter (`GET /api/books/:id/chapters/:index`) via `dangerouslySetInnerHTML` into a container ref. Apply the image-path fixing from `reader.js`'s `fixImagePaths` (xlink:href→src; `../Images/`, `Images/`, `OEBPS/` → absolute `${VITE_LIBRARY_URL}/library/<id>/OEBPS/...`). Discover `[data-sentence]` nodes, sort them, and build the index↔element maps (`_arrayIndex`, `_sentenceData`, `globalSentence`) needed by later slices. This is the substrate other reader slices build on; per ADR-0001 highlight/seek will be imperative DOM, not React state. No playback yet.

Reference: `pojo/public/js/reader.js` (`loadBook`, `loadChapter`, `fixImagePaths`, `initSentences`), `reader.html` layout.

## Acceptance criteria

- [ ] Opening `/reader/:slug` shows the book title and renders chapter 0 (or full content for single-file books)
- [ ] Images in chapter content resolve and display (path-fixing correct for EPUB/PDF)
- [ ] `[data-sentence]` elements are discovered and mapped to the chapter's `sentences` array; counts logged/exposed for later slices
- [ ] Error states (no slug, book/chapter not found) render a clear message
- [ ] Vitest covers `fixImagePaths` and the sentence index↔element mapping as pure functions

## Blocked by

- Blocked by `issues/001-scaffold-cors-library.md`

## User stories addressed

- User story 5
- User story 18
