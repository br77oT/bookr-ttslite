# Bkr2 — Product Requirements Document

**Product:** Bkr2 (working codename "TTS Lite")
**Type:** Self-hosted personal reading room with sentence-synced text-to-speech
**Owner:** (project owner)
**Status:** Living document — reverse-engineered from the shipping codebase
**Last updated:** 2026-08-11 (feature-complete sweep ahead of the React port)

---

## 1. Overview

Bkr2 is a personal, self-hosted **reading room**: you import a book or document, read it in a clean reader with a real table of contents, and let a text-to-speech engine read it aloud **sentence by sentence** — highlighting each sentence and following along as it goes. It turns any EPUB/PDF/MOBI/TXT/RTF/HTML/Markdown file into both a readable and a *listenable* book, with multi-voice narration that gives each character in a novel their own voice.

Everything runs locally. There is no cloud dependency for reading or listening; TTS is produced by local engines (Piper and Kokoro). Books, audio, and per-user data live on disk. Finished books can be **exported** as self-contained offline readers, **published** to GitHub Pages or a private server, or **listed in a built-in storefront** where readers rent or buy them.

### One-line pitch
> *"Read it, or have it read to you."*

### Product surface (the three primary pages)
- **📚 Library** — every imported book, with covers, audio badges, tags, and reading progress.
- **⬆️ Upload / Import** — bring in files by drag-drop, disk browser, or pasted text.
- **📖 Reader** — where users spend their time: read, listen, annotate, and share.

Supporting surfaces: a **Multivoice** casting page, a **Storefront** (store / cart / my-shelf / admin), a **Read Later** article-saver with a Chrome extension, a **Read Aloud** browser extension + Tampermonkey userscript for any web page, a **Status** page, a **Help** page, and a **Design-system** page.

---

## 2. Goals & Non-Goals

### Goals
- Make any document both **readable and listenable** with near-zero setup friction.
- Produce **high-quality, sentence-synchronized narration** that highlights as it reads.
- Give fiction **per-character voices** ("multivoice") with automatic speaker detection.
- Keep the experience **fully offline-capable** — local TTS, local storage, offline exports.
- Let a reader **annotate** (bookmarks, notes, section notes) and have it follow their account across devices.
- Be comfortable to read for hours — **night mode and user-chosen reading colors** on every surface, phone included.
- Let an owner **share a finished book** publicly or privately with no server required by the reader, or **sell/lend** it from a branded storefront.
- Give the reader a sense of their own habit — **time listened, by book and by hour of day**.

### Non-Goals
- Not a cloud SaaS; no external TTS/API billing is required. (The one optional AI call — author lookup — degrades to "unavailable" without a key.)
- Not a DRM store — the storefront tracks entitlements, not encryption; imported files are the user's own; sharing is opt-in.
- Not a payment processor — checkout records the acquisition; no card is taken.
- Not a social/collaborative reader — annotations are per-user, not shared threads.
- Read Later is deliberately a **separate** app that only shares the TTS engine and accounts.

---

## 3. Target Users & Personas

- **The self-hoster / power reader** — runs Bkr2 on their own machine, imports their library, wants offline listening and full control of their data.
- **The commuter / multitasker** — pre-renders books to MP3 and listens offline with no TTS server running.
- **The fiction listener** — wants immersive multi-voice narration where each character sounds distinct.
- **The researcher / student** — reads dense PDFs, needs proper-noun lookup, in-book search, notes, citation/code skipping, and a companion script that opens the book's notebook or website.
- **The night reader** — reads in the dark on a phone; needs a true black/night surface with no white flash between pages.
- **The sharer / small publisher** — finishes a book and publishes it (optionally password-protected), or lists a shelf of titles in a branded storefront for others to rent or buy.

---

## 4. System Architecture (context)

| Component | Port | Role |
|---|---|---|
| **Bkr2 books app** (`server.js`) | 4005 | Library, reader, import/convert, export, accounts, storefront |
| **TTSServer** (external) | 4006 | Fronts the Kokoro engine (and Piper); serves `/api/tts`, `/api/voices`, `/api/effects`, `/api/health`, `/api/cache/stats` |
| **Read Later** (`readlater/server.js`) | 4007 | Pocket-style article saver, shares accounts + TTS |

- **Stack:** Node.js 20 + Express 4; vanilla JS front end (no SPA framework); `cheerio` for HTML parsing; `adm-zip` for exports; `multer` for uploads; `marked` for Markdown; `sanitize-filename`; `better-sqlite3` for the store/analytics DB; `@anthropic-ai/sdk` (optional) for AI author lookup.
- **TTS engines:** **Piper** (local `.onnx` voice models via CLI) and **Kokoro** (an OpenAI-compatible sidecar the TTSServer proxies, auto-discovering its voice list). A shared PCM pipeline (ffmpeg resampling to mono/16-bit/22050 Hz) lets a single book mix engines per speaker.
- **Storage:** mostly flat files — book content + audio under `library/<id>/`; shared index in `library/metadata.json`; accounts in `data/users.json` + `data/sessions.json`; per-user blobs in `data/userdata/<id>.json`; curated demo shelf in `data/demo-books.json`. The **one real database** is `store/data/store.db` (SQLite, WAL) holding the storefront catalog, acquisitions, book-opens, and listen-time buckets.
- **External tools:** `pdf2htmlEX` (bundled) or `pdftohtml` (poppler) for PDF; `pdftoppm` for PDF covers **and page-background rasterization**; **Calibre** `ebook-convert` for MOBI/AZW3; `ffmpeg` (+`rubberband`) for audio; `git` + GitHub REST for Pages publish; `rsync`/SSH for VPS publish.
- **Theme layer:** `css/theme.css` defines every color as a semantic token; `js/theme.js` is loaded **synchronously in `<head>`** on every page so `html[data-theme]` is set before first paint (no white flash). App CSS never contains a raw hex.
- **Deploy:** `Dockerfile` (`node:20-slim` + Calibre), `deploy/` (docker-compose, start script). Domain config present (`book2tts.app`). `./run.sh` starts the servers without file-watch (watch instances fight over ports).

---

## 5. Feature Requirements

### 5.1 Import & Conversion

**Supported input formats:** `.pdf`, `.epub`, `.mobi`, `.azw3`, `.txt`, `.rtf`, `.html`/`.htm`, `.md`/`.markdown`.

**Import methods**
- **Drag-and-drop / file picker** on the Home page (single file) and **Upload page** (multi-file queue).
- **Upload queue** with per-file status (pending → uploading → processing → audio → done/error), progress bars, per-item remove, "Upload All", and duplicate detection by name+size.
- **Upload options** (persisted): "Generate MP3 audio" on import, "Private (only me)", "Auto-open single file in reader", PDF-converter choice.
- **Drop-to-import from inside the reader** — dropping a file on the reader's header or transport bar imports it and opens it in a **new tab**, so the book you're reading keeps its place. A full-viewport hint appears while a file is over a drop zone; only real file drags trigger it (not text selections or dragged library cards). Uses the account's default PDF converter preference.
- **Disk file browser** (`browse.html`) — navigate the server's home directory (confined to `os.homedir()`, blocks `../` escapes), with breadcrumbs, filter, sort (name/size/date/tag, reversible), list/grid views, and "open folder in OS file manager" (localhost only). Import a file in place; already-imported files show "In library."
- **Paste & Read** (`paste.html`) — paste HTML/text and read immediately (client-side only; not added to the library).
- **CLI batch import** — `import-books.js` (folder import, optional `--with-audio`, `--voice <id>`) and example scripts.

**Conversion pipeline**
- Format-dispatched converter emits `content.html`, `chapters.json`, `toc.json`, `chapters/chapter_N.html`, `chapters/sentences_N.json`.
- **PDF:** user-selectable converter — `pdf2htmlEX` (fidelity, fixed layout, bakes absolute resource URLs) or poppler `pdftohtml` (reflowing, selectable text). The account-level **default import converter** (Settings flyout, `/api/me/preferences`) decides what drag-and-drop uses; it defaults to the reflow converter.
- **EPUB:** parsed from zip via OPF/NCX manifest. Chapters must be parsed with cheerio **`xmlMode`** — otherwise self-closing tags in Kobo/O'Reilly EPUBs swallow the content and the book imports empty.
- **MOBI/AZW3:** via Calibre `ebook-convert`.
- **TXT/RTF/HTML/Markdown:** dedicated converters; single- or multi-section.
- Failed conversions clean up their partial book directory.

**PDF page-image mode (background rasterization)**
- pdf2htmlEX's bundled 2021 renderer blanks certain embedded images (screenshots, diagrams), leaving empty boxes. `rasterize-bg.js` re-renders each page background from the source PDF with `pdftoppm` at 144 DPI, mapping page → `bgXX.png` via each page's own `<img class="bi">`.
- Because the raster now contains the page text, such books are shown in **page-image mode** (`pageImageMode` on the record): the HTML text layer is kept for selection/TTS/search but made transparent so it doesn't ghost over the image.
- `scripts/rebuild-pdf-backgrounds.js <bookId | --all>` backfills this for already-imported books.

**Conversion variants (reflow siblings)**
- A PDF book can generate its **reflowed sibling** on demand (`POST /api/books/:id/reflow`): the source PDF is copied into a fresh book folder and re-converted with `pdftohtml`, linked to the original by a shared `variantGroup` (title, author, and cover carried over).
- The reader shows a **format-variant switcher**; switching between fixed-layout and reflowed is just navigation. `GET /api/books/:id/variants` lists the group.

**Metadata & cover extraction**
- Extracts title, author, ISBN, publish date, publisher, file created/modified.
- Title cleaned of libgen/z-library "download tags" via `stripLibraryTags`.
- **Covers:** PDF via `pdftoppm` first page; EPUB via OPF cover metadata / manifest / filename heuristic → `cover.jpg`. Fallback type emoji per format.
- **Scan covers** action in browse for not-yet-imported PDFs/EPUBs (cached thumbnails).

**Post-import processing**
- **Sentence splitting** with abbreviation guards; each sentence wrapped in a `.sentence[data-sentence]` span for TTS + highlight sync.
- **Merge/rejoin heuristics** (non-capital continuations, unclosed brackets, attribution fragments, dialogue-then-attribution), capped so code listings don't chain-merge.
- **Config-driven cleanups** (`processing-config.json`, hot-reloaded): split ALL-CAPS heading runs, split bullet/numbered list items, **de-hyphenate** words broken across PDF line breaks using a book-wide word-frequency vocabulary.
- **Page-furniture stripping** (headers/footers/page numbers/watermarks/running heads).
- **TOC synthesis** — builds a 2-level TOC from chapter headings when the real TOC is flat/under-covering.
- **Proper-noun extraction** → `proper-nouns.json` (categorized person/place/organization/product/event/work/other).
- **Regression fixtures:** `npm run test:sentences` (sentence splitting), `npm run test:speakers` (speaker attribution against hand-labeled fixtures), `npm run test:clean-filename`, plus browser test harnesses at `/test` and `public/tests/`.

### 5.2 Library Management

- **Grid of book cards**: cover/emoji, title, author, word count, date added, offline-audio badge, tag chips, reading-progress bar, per-card actions.
- **Format-type badge** on cards *and* in the reader's library flyout (PDF/EPUB/MOBI/…).
- **Sorting:** pinned first (most-recently-pinned on top), then newest added.
- **Filter by type** (All/PDF/EPUB/TXT/RTF/HTML) and independent **filter by tag** (All / Untagged / specific tag with counts); URL-driven & shareable; remembered in localStorage.
- **Recent books strip** on Home.
- **Offline-audio badge:** none / partial (`X/Y chapters`) / full, with a 🎭 multivoice indicator.
- **Reading progress** shown per card (from per-user server state, with localStorage fallback).

**Tags**
- Per-user tags overlay shared metadata; standalone tag vocabulary (tags not on any book).
- Inline per-card tag editor (type new, one-click add existing, remove).
- **Bulk tagging** via multi-select mode (select-all-shown, add/remove one tag across selection).
- **Tag cart** — drag cards (or a selection) into a persistent, collapsible cart and tag the whole pile at once; survives reloads; touch-friendly 🛒 button with a keyboard/touch path for when dragging isn't practical.
- Browse page has a parallel tag system for **un-imported files** (path-keyed sidecar tags that migrate onto the book on import).
- Create tag / delete tag everywhere (removes from vocab and off every book).

**Pinning, pin board, delete, trash, orphans**
- Per-user **pin/unpin** (pins sort to top).
- **Pin board** — a separate, short shelf of "books I'm currently getting through," independent of pins (which only reorder the library). Added from the library, from the board flyout, or from a book's 📖 button; surfaced as its own rail flyout in the reader. Each board book can carry a **board note** (up to 2000 chars) saying why you're working through it.
- **Soft delete** → moves the book folder to `.trash/` and marks `trashedAt`.
- **Trash UI** (Home): restore, permanent delete, empty trash.
- **Orphan cleanup** (localhost, dry-run supported) — removes on-disk book folders missing from the index and reports bytes freed.

**Status page** (`status.html`)
- Every on-disk book folder with size, audio-coverage badge, and inLibrary/trashed/orphan flags; per-folder byte/page totals; grand total library size; orphan-removal action; open-folder buttons (localhost).

### 5.3 Reader — Reading Experience

**Shell & layout**
- Full-height **icon rail**: TOC, Library, **Pin board**, **Listening stats**, Upload, Browse, Paste, **Night-mode toggle**, **Settings**, Help — plus the signed-in user chip.
- `.reader-layout` is a **CSS grid** (rail / column / bottom); on mobile the grid-areas swap so the rail ends at the progress bar.
- Book title (click → book-info popover: author, type, chapter/sentence counts, audio status, date, ID) and the **format-variant switcher**.
- Collapsible **tools overlay** grouped into rows (Read, Tools, Display, Debug, Multivoice, Dialogue), with a rarely-used debug row; state persisted.
- Reader assets are cache-busted with `?v=` on `styles.css`/`reader.js` — bumped after edits, or browsers serve stale files.

**Navigation**
- Browser-style **back/forward position history** (undo an accidental jump).
- Prev/next sentence (crosses chapter boundaries), ±5-sentence jumps, double-click or right-click "play from here."
- **Auto-advance/retreat** past a section's edge (overscroll or PgDn/PgUp/↓/↑), toggleable "Auto-scroll sections"; "End of section → Next" marker; floating "jump to top of section."
- **Scroll spy** keeps the active TOC entry synced.
- Position persisted to URL hash, localStorage, and the server account; deep links via `?chapter`/`?sentenceIndex`.

**Table of Contents**
- Collapsible sidebar; nested EPUB TOC or chapters-as-TOC; "No TOC" state.
- **Depth filter** (1 / 2 / All levels), **sync-to-position** button (📍), per-entry **estimated duration** badge, active-entry highlight, drag-to-resize (persisted).

**Progress tracking**
- Chapter + book **progress bars** with hover tooltips and click-to-seek; smooth rAF-animated fill interpolated within the current sentence.
- Progress text: current/total sentences (zero-padded aligned columns), percentage, **time-remaining ETA**, pages-read fraction.
- Floating **"p. X / Y"** page badge and **jump-to-page** input (PDF physical page).

**Appearance / night mode** (Settings flyout → Appearance)
- Five **presets** — Day, Sepia, Grey, Night, Black — each carrying both the UI base (`light`/`dark`) and the reading pair, so one click is always coherent. Preset chips paint themselves in the colors they apply.
- **Custom reading colors**: background + text pickers with live preview and typed-hex entry; everything else on the reading surface (dim text, rules, code slabs) is `color-mix`-derived from the pair, so any combination stays legible.
- Live **WCAG contrast readout** ("Easy to read / Comfortable / Low contrast — tiring over long reads / Too low"), with the exact ratio.
- **Follow system theme** (`auto`) option, reacting live to OS changes.
- **Recolor publisher content** — neutralizes colors baked into the book's own markup when the page under it is dark (default on for dark surfaces, overridable).
- **Invert fixed-layout pages** — fixed-layout PDFs are rasters that nothing can recolor, so a dark surface inverts the image instead (default follows the surface, overridable).
- `<meta theme-color>` is repainted so phone browser chrome matches the page.
- Preference is stored in localStorage (instant, works logged-out), mirrored to `/api/me/preferences` so it follows the account, and synced across open tabs via the `storage` event.

**Highlighting & text decorations** (all persisted, non-destructive to TTS text)
- Current-sentence highlight; "soft highlight" mode.
- **Underline quotes** (dialogue), **underline / double-underline proper nouns**, **highlight verbs** (compromise POS), **highlight citations/attributions**.
- **Code syntax highlighting** (auto Python/JS detection).
- Debug: show sentence boundaries, keep/strip the book's embedded styles, live code/sentence counts, re-scan, card-deck preview without playback.

**Panels & tools**
- **Search** (Ctrl/⌘+F) — debounced full-text search across chapters, highlighted snippets, click-to-navigate.
- **People & places** — extracted proper nouns per chapter with category badges & counts; per-noun edit (image URL, description, link); "find in chapter"; **look-ahead** bar showing names/places coming up.
- **Web search** — DuckDuckGo via server proxy in a side panel, in-panel sandboxed viewer + open-in-tab; "search the web" from the sentence context menu.
- **Images** — thumbnail grid, click to jump.
- **Quotes / Speakers** — every detected quote in the chapter with color-coded speaker chips + avatars, per-quote voice override, "show speakers" debug labels, inline "quote avatars."
- **Characters flyout** — all speakers aggregated across the book; upload/drag/generate avatars; "find a picture" web image search.
- **Discover flyouts** (three rail panels of outbound links built from title + author, all opening in a new tab, nothing fetched or embedded):
  - **Author** — the author's other books, Amazon author page, personal website, author email, publisher email. Website + the two emails are stored on the shared book record (`PUT /api/books/:id/discover`) so once anyone fills them in, everyone sees them.
  - **Similar** — this book and books like it on Amazon and Google.
  - **Reviews** — Amazon and Goodreads reviews, plus YouTube and article searches.
  - A single `AMAZON_AFFILIATE_TAG` / `AMAZON_HOST` constant pair drives affiliate tagging and marketplace for every Amazon link.
- **AI author enrichment** (optional) — `POST /api/books/:id/discover/ai-enrich` asks Claude (with the web-search tool) to look the author up and returns **suggestions only**, which prefill the editable fields for the user to review before saving. Prompted never to invent an email or URL. Degrades gracefully: SDK missing → 501, no API key → 502 with setup guidance, model declines → `{ refused: true }`.
- **Book companion (localhost only)** — a per-book shell snippet with a ▶ button, e.g. to open the book's Jupyter notebook or companion website when you start reading. Optional autorun; runs from the book's own library folder so relative paths resolve; gated to localhost because it executes arbitrary shell.
- **Listening stats flyout** — see below.

**Annotation**
- **Bookmarks** — right-click/long-press (multi-sentence aware) or quick-bookmark button / **B** (grabs current + previous sentence without stopping); in-text indicators; list; localStorage + server-account sync with one-time migration.
- **Notes** — sentence-anchored notes with preview + textarea; list with excerpts; copy text.
- **Section notes** — one free-form autosaving note per section.

**View & display**
- Content **zoom** (50–300%, Ctrl+scroll), content **opacity** slider, **reading mode** (text-only), **reading width** toggle, **"follow along"** auto-scroll band, mobile mode (compact layout; panels auto-close after navigation).
- Mobile is a first-class target: tested on a phone over the LAN, with a `mobile-chrome.sh` emulator helper (see `MOBILE-TESTING.md`).

**Keyboard shortcuts**
- Space play/pause; +/−/= speed; M mute; B bookmark; ←/→ jump (Shift = single step); Ctrl/⌘+F search; PgDn/PgUp section; Ctrl+scroll zoom; "?" opens a grouped shortcuts reference; Esc closes panels/modes.

### 5.4 Text-to-Speech Playback

- **Reusable `TTSPlayer`** class: play/pause/stop, next/prev/go-to-sentence.
- **Two speed controls:** *server/generation speed* (0.5–2×) and *local playback speed* (0.5–4×, instant).
- **Smooth speed** (`smoothSpeed=1`) — Kokoro's native speed-up is sublinear and mushes word boundaries past ~1.5×, so the server renders at most `nativeSpeedCap` (default 1.5×) natively and applies the remainder as a pitch-preserving `rubberband` time-stretch (`atempo` fallback). The result genuinely hits the requested multiple and stays crisp. Toggleable in the reader, the browser extension, and the userscript; part of the client-side clip cache key.
- **Three-band volume mixing:** master, narrator, and character voices (MP3 mode honors master only).
- **Mute** that survives clip swaps; all settings persisted and restored.
- **Audio effect presets** served by the TTS server (`/api/effects`): none, warm, bright, room, hall, chorus, radio, podcast, audiobook — ffmpeg filter chains applied at render time and folded into the cache key.
- **TTS server health check** before playback with a boot-and-resume flow if the server is down (`POST /api/tts-server/start`).
- The frontend derives the TTS URL from `location.hostname:4006`, so audio also works when the app is opened from another device.
- **Look-ahead pre-loading** (default 5 sentences) to keep playback gapless.
- **Live streaming mode** — per-sentence MP3 blobs fetched on demand from `/api/tts`; the server caches every rendered clip on disk keyed by text+voice+speed+volume+format+effect+smooth.
- **Speech transforms/skips:** skip attributions, skip code snippets, replace URLs with "web link", skip parentheticals, skip citation-style parens, or read parens quietly; auto-skip empty/too-short sentences.
- **Chapter-end auto-continue** into the next chapter.
- **Sleep timer** (Off–90 min) with fade-out + "still listening?" resume prompt.
- **Heading chime** (two-tone WebAudio bell at H1/H2).
- **URL setting overrides** for shared links (`?speed`, `?serverSpeed`, `?volume`, `?mute`, `?sleep`).

### 5.5 Offline / Pre-Rendered Audio (MP3 mode)

- **Pre-render the whole book to MP3** (🎵) so it plays offline with no TTS server.
- Per-chapter generation: each sentence → PCM, concatenated with 0.3 s pauses → WAV → MP3 (ffmpeg VBR, mono); **per-sentence PCM disk cache** keyed by voice+speaker for reuse.
- **Timestamps JSON** per chapter (per-sentence start/end/duration, speaker, voice, engine, mode) for seek + highlight sync.
- **MP3 playback mode**: single pre-mixed MP3 with `timeupdate`-driven sentence tracking, scrub/seek to a sentence's timestamp, smooth progress interpolation, end-of-audio auto-advance.
- **Audio-mode indicator**: single-click toggles single↔multivoice MP3, double-click toggles MP3↔live TTS.
- Server orchestration: background generate-audio jobs with `onlyMissing`, progress polling, and metadata flags (`hasAudio`, `audioChapters`, `hasMultivoiceAudio`, …).

### 5.6 Multivoice — Per-Character Narration

**Speaker detection & attribution** (`dialogueProcessor.js`)
- Large **speech-verb lexicon** with forward ("Name said"), inverted ("said Name"), and vocative ("…, Kovacs") patterns; title patterns ("the detective said").
- **Character extraction** from full text (speech-tagged names, non-person speakers like "The Hotel", recurring names via possessives/person-verbs).
- **Gender inference** (pronoun proximity) and **age-band inference** (child/young/adult/senior) from descriptor cues.
- **First-person narrator detection** — maps "I" quotes to the narrator identified via most-addressed vocative.
- Paragraph-aware HTML tagging: `data-speaker`, `data-speaker-confidence`, `data-dialogue`, `data-quote-part`; multi-sentence quote handling; turn-taking inference for "Unknown" quotes; confidence levels; honorific stripping.
- **Known limitation:** no coreference merging — a character referred to by both a first name and a surname (e.g. "Kristin" and "Ortega") is treated as two speakers.

**Casting** (`multivoice.html`)
- Per-character row: avatar, chapter/quote counts, inferred+editable **gender** and **age band**, and a **voice dropdown** (voices from the TTS server, grouped by engine, gender-labeled).
- **Auto-assign** (round-robin within gender pool, most-quoted first, keeping manual picks), reset-all, re-scan (`?refresh=1`), per-character **voice preview**.
- Per-book **enable/disable multivoice**; assignments saved per-user.

**Runtime application**
- Reader splits each sentence into narration/quote/paren **speech segments** so voices can switch mid-sentence ("'Follow me,' said Clausewitz"), with a short breath at voice-change boundaries.
- **Per-quote voice overrides** from the Quotes panel take precedence over character assignments.
- **Global "quote voice" mode** — one dedicated voice for all dialogue without per-character casting.

**Character avatars** (`avatarGenerator.js`)
- Procedural deterministic **SVG avatars** in three styles: **portrait** (face shaped by gender/age), **cameo** (Victorian silhouette), **monogram** (initials tile).
- Upload / drag-drop / from-URL / delete; "generate missing avatars" bulk action; per-row 🎲 regenerate.
- **Speaking-avatar HUD** during multivoice playback: "float" (current speaker) or "stack" (recent-speakers deck), hidden on Narrator sentences.

### 5.7 Listening Stats & Reading Activity

- **Listen-time tracking** — a 1 s ticker counts only real playback (playing and not muted), batching seconds to `POST /api/me/listen/:bookId` every 20 s, on pause, and on tab-hide/close via `sendBeacon`, so nothing is lost. The client sends its **local** `YYYY-MM-DDTHH` bucket, so hours match the listener's own clock.
- **Vacuum-tube clock** in the transport — `HH:MM:SS` with every leading zero dimmed up to the first significant digit. Two faces: total time in this book, and the rolling **last 24 hours across all books** (re-read on the hour, since buckets age out and other devices contribute).
- **Hide the timer** — a persisted preference for readers who find a live-updating clock distracting; time is still tracked, only the display hides.
- **Listening stats flyout** (rail) — a **by-hour-of-day bar chart** folding all absolute hour buckets into 24 slots, with per-bar hover labels, 6-hourly ticks, an empty state, and a summary: total time, how many times the book was opened, and last-24h across all books.
- **Book opens** are logged per user per book (`book_opens`), giving open counts and recency.
- Storage lives in SQLite (`listen_time` keyed by user+book+hour, upserted so concurrent heartbeats accumulate; `book_opens` append-only).

### 5.8 Storefront (rent & buy)

A publisher-facing storefront mounted at the app root, sharing the app's accounts and library.

- **Store mode takeover** — `?store=1` sets a sticky `storeMode` cookie that turns the storefront on as the front surface; `?store=0` clears it.
- **Pages:** `/store` (catalog), `/store/cart`, `/store/shelf` ("My Library"), `/store/admin` (admin-only, redirects otherwise).
- **Catalog** — only **shared** library books (never someone's private import) can be listed. Each entry carries `listed`, `rentable`, `purchasable`, `isFree`, and `priceCents`. The catalog seeds itself once from the shared library so a first run isn't empty; later admin edits are never overwritten.
- **Cart** — client-side, in localStorage (one entry per book, rent or buy), with a rail badge and toasts. No cart table needed.
- **Checkout** — records acquisitions per item with per-item errors (not available / already in your library / not rentable / rental limit reached). Rentals get an expiry `loanDays` out; purchases don't expire. No payment is taken.
- **Entitlements** — an owned copy beats a rental; rentals expose live `status` (active/expired/returned) and `daysLeft`. **Rental limit** caps concurrent active rentals; **early return** frees a slot.
- **My shelf** — everything acquired (minus returns) with book metadata, active-rental count, and store terms.
- **Admin** — brand the store (name, page title, tagline, currency symbol, loan days, rental limit, **logo upload** ≤5 MB, image types only) and edit per-book catalog terms from a table of every shared book. Branding is a small JSON singleton read by every store page.
- `GET /api/store/status?book_id=` exposes one book's listing + entitlement for a reader-side badge.

### 5.9 Export & Sharing

- **Self-contained static export** (`exportBook`) — a folder (`index.html`, `standalone.css/js`, `audio/`, `README.txt`) that reads with **no server**; whole book inlined as `window.BOOK_PAYLOAD` (works from `file://`); images & avatars inlined as data URIs (per-image 1.5 MB / total 24 MB budgets).
- **Offline single-file reader** (`standalone.js`) — TOC, sentence-synced highlight, click-to-play, prev/next sentence & chapter, seek, speed (0.5–3×), volume, width toggle, underline-quotes, speaker badge + avatar, resume position, deep-link params, keyboard shortcuts.
- **Audio inclusion** (default on) — copies per-section MP3s, preferring `*_multivoice.mp3`, with sentence-start timestamps for sync.
- **Password protection** — AES-256-GCM (PBKDF2-SHA256, 210k iterations); browser derives the key via WebCrypto behind a password gate (encrypted exports must be served over http(s)).
- **ZIP download** (`/export/zip`).
- **GitHub Pages publish** (`/export/github`) — creates/reuses a repo via a personal access token (never stored, scrubbed from errors), force-pushes, writes `.nojekyll`, enables Pages, returns the Pages URL. Supports private repos.
- **VPS/SSH publish** (`/export/vps`) — `rsync -az --delete` over SSH using the server's key; shell-metachar guard; optional public base URL for the result link.
- **Export preview** (`/export/preview`) — reports what a share would contain (sections, sections-with-audio, MB) without building it.
- **Share modal** in the reader with tabs (Zip / GitHub / Your server), audio-mode selector (None / Single / Single+quote / Multivoice) with coverage messaging, narrator + quote-voice pickers, "generate missing audio before sharing" with live progress, and optional password.
- **Readers need no login** — published books are static.

### 5.10 Accounts & Auth

- **User accounts** (username 2–32 + email + password ≥4) in `data/users.json`; first account is admin.
- **Password hashing** with Node `scrypt` + per-user salt + `timingSafeEqual` (no external deps).
- **Cookie sessions** — httpOnly `bkr_session` + JS-readable `bkr_uid` (namespaces client localStorage as `u<id>:`); 180-day TTL; opportunistic expiry cleanup.
- **Auth gate** — everything except `/login`, `/api/auth/*`, `/favicon`, `/demo` requires a session (API → 401, pages → redirect).
- **Login page** — sign-in / create-account toggle, demo button, "continue without an account (this machine)."
- **Local user** — built-in admin auto-applied to loopback requests (own machine needs no login); owns legacy pre-accounts data; disabled behind a reverse proxy unless `BKR_TRUST_LOCAL=1`.
- **Demo user** (`/demo`) — shareable no-password session; curated shelf only; blocked from shared/destructive/library-mutating actions; `?reset=1` wipes progress; `?next=` deep-links.
- **Per-user data** (`data/userdata/<id>.json`) — reading positions, bookmarks, notes, tags, sidecar file-tags, tag vocabulary, pins, pin board + board notes, companion scripts, and **preferences** (theme, default import converter); bookmarks/notes capped at 5000, migrated off localStorage.
- **Private vs shared books** — `ownerId === null` shared, else private; visibility enforced (`canSeeBook`) on library and per-book endpoints (403 for others' private books).

### 5.11 Read Aloud — any web page (extension + userscript)

Two twins that read the current page's **selection** aloud sentence by sentence through the local TTSServer:

- **Chrome extension (MV3)** in `browser-extension/` — context-menu item, toolbar popup, and **Ctrl+Shift+S**; a background service worker proxies audio fetches so page CSP can't block them.
- **Tampermonkey/Violentmonkey userscript** in `tampermonkey/read-aloud.user.js` — same behavior, but fetches with `GM_xmlhttpRequest`, which bypasses page CSP and CORS entirely; server URL set from the userscript menu (`GM_setValue`).
- Both provide: a **mini transport** pinned to the top of the page (play/pause, prev/next sentence, speed 0.5–4×, narrator + quote voice pickers, progress), **in-place per-sentence highlighting** that doesn't disturb layout, a **separate quote voice** toggle, **smooth speed**, and **🐞 debug tools** (paint every parsed sentence at once; verbose `[ReadAloud]` console logging of request URLs, byte counts, and errors).
- Keyboard: Space play/pause, ←/→ step sentence, Esc close. Preferences persist and are shared with the popup.
- Server URL is configurable (default `http://localhost:4006`); a LAN/Tailscale address lets a phone read against the laptop's server. `Test` reports reachability and voice count.
- Rationale: the Web Speech API depends on OS voices, which frequently don't exist on Linux or headless Chrome — it silently plays nothing.

### 5.12 Read Later (companion app)

- **Pocket-style save-for-later** on port 4007; each article stored in `readlater/articles/<id>/` (`article.json`, `content.html`, `raw.html`).
- **Chrome extension (MV3)** — captures the current page via **Mozilla Readability**, POSTs clean + raw HTML with the shared session cookie.
- **Instant save** (Alt+Shift+S, badge ✓/✗) and **popup save** with editable title + tag autocomplete; re-saving a URL refreshes content and merges tags.
- **List/reader UI** — tag-chip + search filtering, per-card progress, in-browser reader that speaks articles sentence-by-sentence via the TTSServer (Space/←/→/Esc, click-to-jump, auto-resume).
- **Shared accounts** with the main app (cookies per-host); articles are per-user with a path-traversal guard.

### 5.13 Supporting Pages & Utilities

- **Help page** — documents the three pages, TOC depth/position tracking, auto-scroll, transport + voice/speed, offline MP3 pre-render, skip-code/skip-attributions, header tools, and keyboard shortcuts.
- **Design-system page** — styled component/token reference.
- **Test harnesses** — `/test` (sentence processing: run, compare, save fixtures), `public/tests/dialogueTagging/` (speaker attribution viewer + `verify-speakers.js`), `pdf-toc-test.html`.
- **Library tag purge** (`purge-library-tags.js`) — one-time cleanup stripping download-source tags from titles and directory ids, rewriting baked-in resource refs, with a reversible backup + id map (dry-run by default).
- **Path repair** (`fix-book-paths.js`) — repairs dangling in-file resource references after a book-directory rename (pdf2htmlEX bakes absolute URLs).
- **Proper-noun extraction CLI** (`extract-proper-nouns.js`), **multivoice generation script**, **PDF background rebuild** (`scripts/rebuild-pdf-backgrounds.js`).
- **Admin shutdown** endpoint and **TTS-server start** endpoint (localhost).
- **Docker deploy** — `node:20-slim` + Calibre image on port 4005.

---

## 6. Data Model (key entities)

- **Book** (`library/metadata.json`): `id`, `title`, `author`, `isbn`, `publishDate`, `publisher`, **`description`** (publisher blurb, from EPUB `dc:description`), `fileCreated/Modified`, `type`, `converter`, `originalFilename`, `sourcePath`, `ownerId`, `dateAdded`, `lastOpened`, `tocAvailable`, **`tocTop`** (the first 10 top-level TOC entries, snapshotted at import), **`spine`** (`{v, color, ink, band, width, heightPct, html}` — the shelf view's fake spine, generated once and stored so a book keeps its look), `pageCount`, `totalSentences`, `totalWords`, audio flags (`hasAudio`, `audioChapters`, `hasMultivoiceAudio`, …), `tags`, `trashedAt`, plus **`variantGroup`** (links fixed-layout and reflowed siblings), **`pageImageMode`** (raster page layer), and the shared discover fields **`authorWebsite`**, **`authorEmail`**, **`publisherEmail`**.
- **Per-book files**: `content.html`, `chapters.json`, `toc.json`, `chapters/chapter_N.html`, `chapters/sentences_N.json`, `chapters/audio_N[...].mp3` + `audio_N_timestamps.json`, `cover.jpg`, `proper-nouns.json`, `characters-cache.json`, `character-avatars.json`, `voice-assignments[.u<id>].json`, `voice-overrides.u<id>.json`.
- **User** (`data/users.json`): `id`, `username`, `email`, `passwordHash`, `isAdmin`.
- **User data** (`data/userdata/<id>.json`): `positions`, `bookmarks`, `notes`, `tags`, `fileTags`, `tagList`, `pins`, `board`, `boardNotes`, `companions`, `preferences` (`{ theme: {preset, base, bg, tx, recolor, invert}, importConverter }`).
- **Store DB** (`store/data/store.db`, SQLite/WAL):
  - `catalog(book_id PK, in_store, rentable, purchasable, is_free, price_cents, added_at)`
  - `acquisitions(id, user_id, book_id, kind 'rent'|'buy', acquired_at, expires_at, returned_at, price_cents)`
  - `book_opens(id, user_id, book_id, opened_at)`
  - `listen_time(user_id, book_id, hour 'YYYY-MM-DDTHH', seconds, PK(user_id, book_id, hour))`
  - Store branding singleton: `store/data/store-config.json`.
- **Article** (Read Later): metadata + tags + reading progress + `content.html`/`raw.html`.

---

## 7. Non-Functional Requirements

- **Offline-first:** reading, listening (pre-rendered MP3), and exports work with no internet.
- **No mandatory external services:** TTS is local; publishing, web search, and AI enrichment are optional and degrade with a clear message.
- **Local-privacy:** flat-file storage; per-user data isolation; private books hidden from other accounts and never listable in the storefront.
- **Security:** scrypt password hashing, httpOnly sessions, path-traversal guards on the file browser & Read Later, shell-metachar guards on VPS publish, tokens never persisted and scrubbed from errors, companion scripts and folder-opening restricted to localhost, store admin endpoints behind `isAdmin`, logo upload restricted by extension and size.
- **Resilience:** hot-reloaded processing config; failed conversions self-clean; audio caching (both server-side clip cache and per-sentence PCM cache) for cheap re-runs; graceful "TTS server down" boot-and-resume; listen-time flushed on hide/close so a closed tab doesn't lose its tail.
- **Performance:** sentence pre-loading for gapless playback; rAF-chunked DOM decoration; PCM + rendered-clip caches; parallel synthesis batches; SQLite WAL with upserting heartbeats.
- **Perceived quality:** theme applied before first paint (no white flash on navigation); asset cache-busting so an edited reader never serves stale; `<meta theme-color>` kept in sync on mobile.

---

## 8. Open Items / Future Considerations

- **Iso-tempo smooth speed** (see `TODO.md`): Kokoro's native speed is sublinear (3× ≈ 2.32× real), while rubberband is exact — so toggling Smooth changes tempo as well as clarity. Decide between keeping true-linear (honest) or adding an iso-tempo mode for a pure clarity A/B; `nativeSpeedCap` is also worth tuning by ear.
- `.md`/`.markdown` are importable but the library type-filter bar exposes only PDF/EPUB/TXT/RTF/HTML — add MOBI/MD chips.
- No generic **import-from-URL** for whole books (only Read Later articles and character avatars).
- Paste & Read is client-side only (not persisted to the library) — consider optional save.
- pdf2htmlEX bakes absolute resource paths — renames need `fix-book-paths.js`; a relative-path export would remove that fragility.
- **Speaker coreference:** merge first-name/surname aliases for the same character.
- The storefront's `/api/store/status` exists for a **reader-side badge that isn't wired up yet** — the reader has no store affordance, and store mode is a separate takeover surface.
- Checkout records entitlements but takes no payment and does not gate reading — decide whether entitlements should actually restrict library/reader access.
- The design-system page appears to be a repurposed template rather than app-specific docs.

---

## Appendix A — Notes for the React port

Recorded because the current front end is vanilla JS with no build step, and these are the parts a port has to consciously preserve.

**Routes / surfaces to reproduce:** `/` (home + recent + trash), `/library`, `/upload`, `/browse`, `/paste`, `/reader/:id`, `/multivoice`, `/status`, `/help`, `/login`, `/demo`, `/test`, and the storefront set `/store`, `/store/cart`, `/store/shelf`, `/store/admin`.

**Module → component map (rough):** `reader.js` (~5.3k lines) is the monolith and splits along its existing seams — transport/player, TOC + scroll spy, decorations (underline/POS/code), library & board flyouts, listening stats, companion, variants, zoom/display. The already-separate reader modules (`reader-notes`, `reader-quotes`, `reader-characters`, `reader-search`, `reader-nouns`, `reader-share`, `reader-discover`, `reader-websearch`, `reader-section-notes`, `reader-dropimport`, `reader-settings`) map close to 1:1 onto feature components. `tts-player.js` is engine-shaped, not view-shaped — port it as a framework-agnostic class behind a hook, not as component state.

**Theme is not a component concern.** It must stay a pre-paint side effect on `<html>` (a blocking inline script or an SSR-set attribute), reading the same localStorage key, or every navigation flashes white. Colors must remain semantic tokens in CSS; no raw hex in component styles.

**Persistence has three tiers that must not be collapsed:** localStorage (instant, per-device, namespaced `u<id>:`), `/api/me/*` account state (positions, bookmarks/notes, preferences), and shared book metadata. Roughly 60 localStorage keys exist today (`tts-*` playback settings, `reader-*` display toggles, `toc*`, `library-*`, `reader-position-*`, `bkr2.theme`) — inventory them before replacing with a store.

**Behaviors that are easy to lose in a port:** sentence-span DOM contract (`.sentence[data-sentence]`, `data-speaker*`, `data-quote-part`) that both highlighting and TTS segmentation depend on; rAF-interpolated progress; the `sendBeacon` flush on pagehide; `visibilitychange` handling; cross-tab sync via the `storage` event; the reader's back/forward position history; and drag-and-drop that must ignore non-file drags.

---

*This PRD documents the product as it exists in the codebase. It is intended as a shared reference for planning, onboarding, and prioritization — not a snapshot of a single release.*
