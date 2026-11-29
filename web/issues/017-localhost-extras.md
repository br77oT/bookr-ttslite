## Parent PRD

`issues/prd.md`

## What to build

Localhost-only reader conveniences. When the app is on `localhost`/`127.0.0.1`, show an "open folder" button that POSTs `/api/books/:id/open-folder` (pojo opens the book dir via `xdg-open`), and for PDF books show a "Raw" link to the original converted HTML (`/library/<id>/pages/<file>.html`). Both are hidden off-localhost. Mirrors `reader.js` `openFolderBtn` + `viewOriginalBtn` logic.

## Acceptance criteria

- [ ] On localhost, the open-folder button appears and triggers the pojo endpoint
- [ ] For PDF books on localhost, the Raw link points to the converted HTML and opens in a new tab
- [ ] Both controls are hidden when not on localhost
- [ ] Vitest covers the localhost gating + Raw URL construction

## Blocked by

- Blocked by `issues/004-reader-shell-chapter-render.md`

## User stories addressed

- User story 16
- User story 18
