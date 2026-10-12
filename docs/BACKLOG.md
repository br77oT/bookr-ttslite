# Backlog — what the React port does not do yet

Rewritten 2026-10-09 after the second sync with the vanilla app (everything the
original gained between August and October was ported: ~40 reader modules, the
rail flyouts, collections, the shelf view and the tool pages). See `README.md`
for what ships. Items are ordered roughly by how much a reader would miss them.

---

## A. Whole surfaces still served by the library backend

These are proxied by the host, so they work from this origin — they just are
not React pages.

| # | Surface | Vanilla source | Notes |
|---|---|---|---|
| A1 | **Disk file browser** | `browse.html` (2452 lines) | Navigate the server's home dir, filter/sort, list/grid, import in place, cover scanning, path-keyed tag sidecars. The reader's Files flyout and the Books flyout's Files column embed it as `/browse?embed=1`, which is why `/js/` is proxied too. The largest remaining page. |
| A2 | **Paste & Read** | `paste.html` | Paste HTML/text and read it immediately. Self-contained. |
| A3 | **Login page** | `login.html` | The app links to `/login`; works as-is. |
| A4 | **Status page** | `status.html` | On-disk book folders, orphans, totals. `/api/library/status` is already wrapped in `api.ts`. |
| A5 | **Storefront** | `/store`, `/store/*` | Separate product surface. |
| A6 | **Design-system and test pages** | `design-system.html`, `test.html`, `pdf-toc-test.html` | Developer tools. |

Out of scope by nature: **Read Later** (`:4007`), the **Chrome extension**, the
**Tampermonkey userscript**.

---

## B. Smaller gaps inside ported features

| # | Gap | Where |
|---|---|---|
| B1 | **Settings catalogue entry "Show covers"** is the one of the original's 77 settings-search entries not registered (`hide-book-covers` is a chrome toggle here, not a settings-flyout box). | `src/lib/settingsRegistry.ts` |
| B2 | **Learn pane's Ask input** opens the Ask dialog on Enter only; the original also opened it on focus/click. | `LearnFlyout.tsx`, `useAsk.ts` |
| B3 | **Picture panel closes the Notes panel** because right-hand panels are one `SidePanel` state; the original kept Notes open beside it. | `ReaderPage.tsx` |
| B4 | **Glance/Learn jumps do not reveal the slide** in slide-show mode (`reader.revealElementRef` exists; the two jump paths do not call it yet). | `useGlance.ts`, `useLearn.ts` |
| B5 | **Photoread Esc inside the note composer** does not leave photoreading (the original did). | `usePhotoreadMode.ts` |
| B6 | **Re-import button** is gated to localhost (the route itself is localhost-only; the original showed the button always). | `ReaderHeader.tsx` |
| B7 | **Old raw localStorage keys** of the tool pages (`arrange-*`, `bookmarksPage`, `audition-setup`, `pdfPagesBook`, `shelf-*`) are not read: the port namespaces everything per user via `store`. First visit starts fresh. | `src/lib/storage.ts` |

---

## C. Known behaviour differences

| # | Difference | Detail |
|---|---|---|
| C1 | **localStorage does not carry over from the old origin** (`:4005` → `:4010`). Positions, bookmarks, notes, theme and preferences sync through the account; display toggles and `tts-*` settings start fresh. Settings ▸ Export/Import JSON can move them. |
| C2 | **Upload progress** now follows the backend's import jobs (queued position, step, fast-open), so the old indeterminate bar is gone. |
| C3 | **Book info is a side panel** (the original's `ReaderBookInfo`), not the earlier modal; the modal component is kept but unused. |
| C4 | **Report-a-problem dialog ids** differ from the original (`reportProblemStatus`, `reportProblemCancelBtn`) on purpose: the original reused the Reports sidebar's ids and its Cancel button never worked. Reports also mark the TOC here, which the original wired but never called. |
| C5 | **Sentence colour debug classes** are `.snc0–.snc3` (the original's) — the first port used `.sc0`, which pdf2htmlEX collides with. |
| C6 | **Transport time readouts** use the HH:MM clock format with dimmed leading zeros (the original's current form); `formatApproxTime` in `api.ts` keeps the old "1h 2m" for other callers. |
| C7 | **Asset cache-busting**: Vite content-hashes filenames; do not reintroduce the `?v=` bumps. `/js/*` is proxied only for the embedded browse page. |

---

## D. Engineering debt

| # | Item | Notes |
|---|---|---|
| D1 | **E2E coverage is a smoke run, not a suite.** `e2e/smoke.cjs` visits every route and pokes every reader panel for runtime errors (run it against a built app with `CHROMIUM=/usr/bin/chromium node e2e/smoke.cjs`). It has no assertions about behaviour; the Playwright flows that verified the first port still live outside the repo. |
| D2 | **No error boundary.** One boundary around the routes is ~20 lines. |
| D3 | **`ReaderPage.tsx` is large** (~1 500 lines) because every feature hook mounts there. The hooks themselves are self-contained; a `useReaderFeatures()` composition hook would halve the page. |
| D4 | **Accessibility pass not done** for the new flyouts, drawers and dialogs (focus traps, roving focus in the context menu). |
| D5 | **Mobile verified only at emulated viewport.** The photoread bar's offset over the transport bar and the bottom-sheet play options want a real phone over the LAN. |
| D6 | **Bundle is one 1 MB chunk** (plus compromise lazily). Route-level `React.lazy` for the tool pages (arrange, audition, pdf-pages) would cut the reader's first load. |
| D7 | **No deploy config.** pojo has a `Dockerfile` and `deploy/`; the host has `start.sh`/`startup-ui.sh` only. |
| D8 | **`pages.css` relies on CSS nesting** (Chrome 120+, Firefox 117+, Safari 17.2+). |
| D9 | **`http-proxy-middleware` emits a `util._extend` deprecation warning.** Cosmetic. |

---

## E. In the PRD, but not in the shipping vanilla code either

Still true after the second sync: **audio effect presets** (`/api/effects` exists;
no client sends `effects`), **reading-width toggle**, **"generate missing
avatars" in the reader** (the Multivoice page has it), the **reader-side store
badge**, speaker coreference, import-from-URL, the iso-tempo smooth-speed mode.
