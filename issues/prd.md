# PRD — TTSLiteReact

> **Status: built.** All 18 stories below are implemented; see `README.md`
> for what shipped and what was left out. Two decisions changed during the
> build: the app is served by its own Express host that proxies both
> backends onto one origin (so pojo got no CORS middleware — see ADR 0003),
> and the TTS URL defaults to that host's `/tts` path rather than
> `hostname:4006`.

A React rewrite of the vanilla-JS reading UI currently served from `TTSLite/pojo/public/`. It is a **pure frontend**: it talks to the two existing backends unchanged (except a CORS middleware on pojo) and adds no server of its own.

See also: [`CONTEXT.md`](../CONTEXT.md) for domain language, [`docs/adr/0001`](../docs/adr/0001-chapter-render-imperative-dom.md) and [`docs/adr/0002`](../docs/adr/0002-separate-origin-spa-with-cors.md).

## Background

The existing UI (5 HTML pages + ~4,500 lines of JS) depends on two backends:

- **Library backend / pojo** (`localhost:4005`) — books, chapters, sentences, TOC, images, proper nouns, trash, upload/conversion, pre-generated per-chapter MP3s (with timestamp maps). Also currently serves the vanilla UI.
- **TTS backend / TTSServer** (`localhost:4006`) — Piper TTS, synthesizes speech from arbitrary text on demand, file-cached. Already sends `Access-Control-Allow-Origin: *`.

## Goals

- Full 1:1 feature parity with the existing UI, rebuilt in React.
- Visual parity by reusing `styles.css` verbatim.
- No behavioral change to either backend (pojo gets only an additive CORS middleware).

## Non-goals

- No new backend features or endpoints.
- No migration of existing localStorage data (new origin starts fresh).
- No SSR/PWA/offline.

## Tech decisions (locked)

- **Language:** TypeScript. **Build/router:** Vite + React Router (BrowserRouter).
- **Origin:** separate origin from pojo; pojo gets a CORS middleware; base URLs are env-configurable (`VITE_LIBRARY_URL` → :4005, `VITE_TTS_URL` → :4006). Dev: Vite :5173 proxies `/api` + `/library` to :4005.
- **Styling:** reuse `styles.css` verbatim, same class names.
- **Player:** port `TTSPlayer` to a TS class ~verbatim, wrapped in `useTTSPlayer` hook + Context.
- **Chapter render:** `dangerouslySetInnerHTML` + ref wiring + classList highlight (ADR-0001).
- **State:** Context + custom hooks; component-local `useState` for UI toggles.
- **Data fetching:** typed `api.ts` (port of `api.js`) + small hooks.
- **Persistence:** localStorage only, same key schema as today.
- **Testing:** Vitest unit tests on core logic.
- **Package manager:** npm. **App name:** "Bkr2". **TTS transport:** HTTP `GET /api/tts`.

## URL scheme

- `/` Home, `/library` Library, `/upload` Upload, `/reader/:slug` Reader, `/test` Test.
- Reading position lives in the URL hash (`#ch=N&s=M`), as today.
- Production static host must serve `index.html` as SPA fallback.

## localStorage schema (per book unless noted)

- `reader-position-${bookId}` — `{ chapterIndex, sentenceIndex, absolutePosition, totalSentences, progressPercent, timestamp }`
- `tts-position-${bookId}` — `{ chapterIndex, sentenceIndex, timestamp }`
- `reader-notes-${bookId}` — `{ bookmarks: [], notes: [] }`
- `reader-noun-details-${bookId}` — `{ [nounName]: details }`
- Global TTS settings: `tts-preload`, `tts-skip-attributions`, `tts-server-speed`, `tts-playback-speed`

## User stories

1. As a reader, I can scaffold-run the app: `npm run dev` brings up the React app, it loads against the two backends, and the shell (routes + global styles) renders.
2. As a reader, I can browse the **Library** page: see all non-trashed books as cards (cover/type emoji, title, author, word count, date, reading-progress bar) sorted newest-first.
3. As a reader, on the **Home** page I see recent books and can expand/manage **Trash** (restore, permanently delete, empty trash).
4. As a reader, I can **Upload** a document (PDF/EPUB/TXT/RTF/HTML) with drag-drop or file picker, see conversion progress/errors, and land on the new book.
5. As a reader, I can open a book in the **Reader**, see its title, TOC (or chapters-as-TOC), and the first chapter (or my saved position) rendered with correct images.
6. As a reader, I can **play/pause** TTS in **live mode** (per-sentence audio from the TTS backend), with the current sentence highlighted and auto-scrolled.
7. As a reader, I can use **prev/next**, **double-click a sentence** to jump, and **click the progress bars** to seek within chapter or book; my position persists across reloads (hash + localStorage).
8. As a reader, I get **MP3 mode** automatically when a chapter has pre-generated audio (seek by timestamps), and can toggle to live TTS; chapter-end advances to the next chapter.
9. As a reader, I can toggle **multivoice** audio when available for a chapter.
10. As a reader, I can adjust **server speed, playback speed, pre-load, and skip-attributions**, and these persist.
11. As a reader, I can open the **TOC** sidebar and navigate to any chapter/anchor.
12. As a reader, I can open the **Proper Nouns** sidebar, navigate to occurrences, and keep per-noun notes (localStorage).
13. As a reader, I can **search** the whole book (client-side over all chapters' sentences) and jump to a result.
14. As a reader, I can create/view **Notes** and **Bookmarks** (right-click / long-press a sentence), and navigate to them (localStorage).
15. As a reader, I can open the **Images** sidebar listing all images in the book and jump to their location.
16. As a reader on localhost, I can open the book folder and (for PDFs) view the raw converted HTML.
17. As a developer, I can use the **Test/QA** page: conversion verification table and the sentence-processing visualizer.
18. As a developer, core logic is covered by **Vitest** unit tests (player state, api client, image-path fixing, sentence-index mapping, localStorage schemas).
