# Bkr2 — One-Pager

**Read it, or have it read to you.**

## What it is
Bkr2 is a **self-hosted reading room**. Import any book or document — EPUB, PDF, MOBI, TXT, RTF, HTML, or Markdown — read it in a clean reader with a real table of contents, and let a **local** text-to-speech engine read it aloud **sentence by sentence**, highlighting each line and scrolling to keep pace. Novels get **per-character voices**. Everything runs on your own machine; no cloud, no API bills.

## The problem
Turning your own library into an audiobook means either paying per-title for narration you don't own, or wiring up brittle TTS scripts with no reading UI, no sync, and no way to share. Dense PDFs and DRM-free ebooks are especially poorly served.

## The product, in one breath
Import → auto-convert & split into sentences → read with TOC, search, notes, night mode, and proper-noun lookup → listen with local TTS (live or pre-rendered offline MP3) → cast per-character voices for fiction → export, publish, or list for rent/purchase a self-contained, no-server copy for anyone.

## Why it's different
- **Fully offline** — local Piper + Kokoro engines, flat-file storage, exports that read from `file://`.
- **Sentence-synced narration** — highlight-as-it-reads with true seek/scrub via per-sentence timestamps, plus "smooth speed" that stays crisp past 1.5× where model-native speed-up turns to mush.
- **Multivoice** — automatic speaker detection (gender/age inference, first-person narrator mapping) plus a casting page that gives each character a distinct voice, switching mid-sentence between narration and dialogue.
- **Built for long reads** — five theme presets plus custom reading colors with a live contrast readout, applied before first paint so nothing ever flashes white; fixed-layout PDFs invert instead of glaring.
- **Knows your habit** — real listening time tracked per book and bucketed by hour of day, shown as a vacuum-tube clock and a by-hour chart.
- **Owns its data** — accounts, per-user progress/notes/bookmarks/tags/preferences, private vs shared books, all in readable JSON; one small SQLite file for the store and stats.
- **Share, or sell** — one-file offline reader with optional AES-256-GCM password, one-click publish to GitHub Pages / your own VPS, or a branded storefront where readers rent or buy from your shelf.
- **Reads the rest of the web too** — a Chrome extension and a Tampermonkey userscript speak any page's selection through the same TTS server.

## Who it's for
Self-hosters & power readers · commuters who listen offline · fiction lovers who want a cast · researchers reading dense PDFs · night readers on a phone · anyone sharing or selling a finished book.

## Capability map
| Pillar | Highlights |
|---|---|
| **Read** | Clean reader, nested TOC with durations, full-text search, proper-noun & web-search panels, author/similar/reviews discovery, bookmarks/notes/section notes, code & citation highlighting, night mode + custom reading colors |
| **Listen** | Two-speed + three-band-volume playback, smooth speed, effect presets, skip code/attributions/citations, sleep timer, offline MP3 pre-render with sync, listening stats by hour of day |
| **Cast** | Speaker detection, per-character voice assignment, procedural avatars, "who's speaking" HUD |
| **Manage** | Library grid, type/tag filters, bulk tagging & tag cart, pinning, pin board with notes, PDF reflow variants, trash & orphan cleanup, status page |
| **Share** | Self-contained export, password encryption, ZIP / GitHub Pages / VPS publish, rent-or-buy storefront with admin branding |
| **System** | scrypt accounts + sessions, local/demo users, per-user data & preferences, localhost companion scripts, Read Later companion + Chrome extension, Read Aloud extension & userscript |

## Tech at a glance
Node 20 + Express · vanilla-JS front end (React port in progress) · SQLite for store + listening stats · Piper (local models) + Kokoro (TTS server, :4006) · pdf2htmlEX & poppler & Calibre & ffmpeg for conversion · optional Claude call for author lookup · Docker-deployable · books app + store :4005, Read Later :4007.

## Status
Shipping and in active use; being ported to React. Full detail in [`PRD.md`](./PRD.md) (or [`prd.html`](./prd.html) for the readable version).
