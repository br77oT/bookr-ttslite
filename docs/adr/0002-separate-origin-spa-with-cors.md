# React SPA runs on its own origin; pojo gets a CORS middleware

> **Superseded by [0003](0003-express-host-single-origin.md).** The app is
> served by its own Express host that reverse-proxies both backends onto one
> origin, so no CORS middleware was added to pojo after all and the session
> cookie keeps working. The reasoning below is kept for the record.

The React app is served from its own origin (Vite dev server, and a separate static host/`vite preview` in production), not served by the Library backend (pojo). Because the browser then calls pojo cross-origin, pojo receives a small additive CORS middleware (`Access-Control-Allow-Origin`). The TTS backend already sends `Access-Control-Allow-Origin: *`, so it needs no change. Backend base URLs are env-configurable (`VITE_LIBRARY_URL`, `VITE_TTS_URL`).

## Considered options

- **Build into `pojo/public` for same-origin (rejected).** This would have needed zero CORS, allowed relative `/api` calls, and preserved existing `localStorage` (reading positions, notes, bookmarks) since localStorage is per-origin. We rejected it to keep the React project self-contained in its own repo/build, decoupled from pojo's static dir, at the cost of those benefits.

## Consequences

- pojo is edited (CORS only); its behavior is otherwise unchanged. This is the single allowed change to either backend.
- Existing `localStorage` from the old same-origin UI does **not** carry over to the new origin — users start fresh. A one-time import could be added later if needed.
- In production, the static host must serve `index.html` as an SPA fallback so deep links like `/reader/:id` resolve.
