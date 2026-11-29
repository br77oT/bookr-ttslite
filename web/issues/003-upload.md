## Parent PRD

`issues/prd.md`

## What to build

The **Upload** flow (`/upload`, and the dropzone on Home): drag-and-drop or click-to-pick a document (`.pdf,.epub,.txt,.rtf,.html,.htm`), show converting progress and surface conversion errors, then navigate to the new book's reader on success. Extend `src/lib/api.ts` with `upload(file, { pdfConverter })` (multipart `POST /api/upload`, cross-origin). Mirrors `pojo/public/upload.html` + the upload section of `home.js`.

## Acceptance criteria

- [ ] Drag-drop and file-picker both trigger upload; file-type filter matches the accept list
- [ ] During conversion a progress/working indicator is shown; on error the message from pojo is displayed
- [ ] On success, navigate to `/reader/:slug` of the returned book
- [ ] PDF converter option is passed through as the `pdfConverter` query param
- [ ] Vitest covers client-side file-type validation and the success/error state transitions (api mocked)

## Blocked by

- Blocked by `issues/001-scaffold-cors-library.md`

## User stories addressed

- User story 4
- User story 18
