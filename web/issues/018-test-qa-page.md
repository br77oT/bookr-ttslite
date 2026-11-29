## Parent PRD

`issues/prd.md`

## What to build

The developer **Test/QA** page (`/test`). Two tools: (1) a conversion-verification view backed by `GET /api/test` — per-book metadata, TOC samples, cover/screenshot thumbnails, first/third/last chapter iframes + file paths, original-file links; and (2) the sentence-processing visualizer backed by `GET /api/test/sentence-processing/files`, `POST /api/test/sentence-processing/process` (with the `markAttributions` option and colored sentence spans), and `POST /api/test/sentence-processing/save`. Port `pojo/public/test.html` to a React route.

## Acceptance criteria

- [ ] `/test` lists books from `/api/test` with TOC samples, covers/screenshots, chapter iframes, and original-file links
- [ ] The sentence-processing tool lists example files, processes a selected file (with markAttributions), and shows the colored sentence output
- [ ] Processed output can be saved via the save endpoint
- [ ] Errors from the endpoints are surfaced
- [ ] Vitest covers any client-side transformation/formatting used by the page

## Blocked by

- Blocked by `issues/001-scaffold-cors-library.md`

## User stories addressed

- User story 17
- User story 18
