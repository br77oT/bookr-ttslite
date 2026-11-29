## Parent PRD

`issues/prd.md`

## What to build

The **Home** route (`/`): a header/tagline, a recent-books grid (most-recently-opened first), a link to the Library, and a collapsible **Trash** section. Trash supports restore, permanent delete, and empty-trash. Extend `src/lib/api.ts` with `getRecentBooks(limit)`, `getTrash()`, `restoreBook(id)`, `permanentlyDelete(id)`, `emptyTrash()`. Reuse the book-card component from issue 001. Mirrors `pojo/public/js/home.js` + `index.html`.

Note: the Upload dropzone also lives on Home in the original; the actual upload behavior is built in issue 003 — here, render the dropzone shell and recents/trash.

## Acceptance criteria

- [ ] `/` shows recent books (via `GET /api/library/recent`) using the shared card, or an empty-state message
- [ ] Trash section toggles open/closed and shows a count
- [ ] Restore moves a book back (`POST /api/trash/:id/restore`) and updates both lists
- [ ] Permanent delete (`DELETE /api/trash/:id`) and Empty Trash (`DELETE /api/trash`) work with confirmation
- [ ] Vitest covers the recents/trash list rendering logic (e.g. empty vs populated)

## Blocked by

- Blocked by `issues/001-scaffold-cors-library.md`

## User stories addressed

- User story 3
- User story 18
