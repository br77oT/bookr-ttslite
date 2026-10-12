## Parent PRD

`issues/prd.md`

## What to build

The tracer-bullet slice that proves the whole stack end-to-end. Scaffold a Vite + React + TypeScript + React Router app in the repo root (alongside the existing shell scripts), import `styles.css` verbatim, set up env-configurable base URLs (`VITE_LIBRARY_URL` → :4005, `VITE_TTS_URL` → :4006) and a Vite dev proxy for `/api` + `/library` to :4005. Add an additive CORS middleware to `TTSLite/pojo/server.js` (the only allowed backend edit, per ADR-0002). Port `api.js` → a typed `src/lib/api.ts` (start with `getLibrary`, plus the `Book` type and helpers like `formatDate`/`formatWordCount`/`getBookProgress`). Build the **Library** route (`/library`) that fetches real books from pojo and renders them as cards (cover/type emoji, title, author, word count, date, reading-progress bar) sorted newest-first, including delete-to-trash. Establish Vitest with one smoke test.

Reference: PRD "Tech decisions", "URL scheme", ADR-0002. Card markup mirrors `createBookCard` in `pojo/public/js/api.js`.

## Acceptance criteria

- [ ] `npm run dev` serves the app on :5173; routes `/`, `/library`, `/upload`, `/reader/:slug`, `/test` resolve (placeholders OK except Library)
- [ ] `styles.css` is imported once and global styles apply
- [ ] Base URLs come from env (`VITE_LIBRARY_URL`, `VITE_TTS_URL`) with :4005/:4006 defaults
- [ ] pojo serves `Access-Control-Allow-Origin` (and OPTIONS) so cross-origin calls from the React origin succeed
- [ ] `/library` lists all non-trashed books from pojo as cards, newest-first, with progress bars from localStorage
- [ ] Delete button moves a book to trash via `DELETE /api/books/:id` and removes the card
- [ ] `npm run build` produces a static `dist/`; `npm test` runs Vitest (≥1 passing test, e.g. `formatWordCount`/`getBookProgress`)

## Blocked by

None - can start immediately.

## User stories addressed

- User story 1
- User story 2
- User story 18 (Vitest harness established)
