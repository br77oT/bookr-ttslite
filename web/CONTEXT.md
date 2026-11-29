# TTSLiteReact

The reader's UI: a React/TypeScript app. The **Library backend** serves this
project's `dist/` build on `:4005` and proxies `/tts`, so that port is the app
the machine opens (hotkeys, phone remote, Claude-in-Browser tile). The vanilla
frontend this replaced is archived at `~/trash/ttslite-2026-11-29/Mini-TTSLite-vanilla-frontend/` and
nothing serves it. The thin Express **Host** on `:4010` and the Vite dev server
are for development only.

## Language

**Library backend** (a.k.a. "pojo server", `localhost:4005`):
The Express app at `TTSLite/pojo/server.js`. Owns books, chapters, sentences,
TOC, images, proper nouns, speakers, character avatars, trash,
upload/conversion, accounts, and pre-generated chapter MP3s. Source of all
*content*.
_Avoid_: "the server" (ambiguous — there are three now), "backend" (ambiguous).

**TTS backend** (a.k.a. "TTSServer", `localhost:4006`):
Fronts Piper and Kokoro. Synthesizes speech from arbitrary text on demand, with
file caching; also serves the voice list and effect presets. Source of *live*
audio only; knows nothing about books.
_Avoid_: "the server", "Piper" (Piper is one engine inside it).

**Host** (`server/server.js`, `localhost:4010`):
This project's Express server. Owns no data. Serves the built SPA and reverse-
proxies `/api`, `/library`, `/export` to the **Library backend** and `/tts` to
the **TTS backend**. The Vite dev server mirrors the same routing.
_Avoid_: calling it a backend — it stores nothing.

**Book**:
An uploaded document (PDF/EPUB/MOBI/AZW3/TXT/RTF/HTML/Markdown) after
conversion, identified by an `id` (also exposed as a URL-friendly `slug`). Has a
TOC and an ordered list of Chapters.

**Chapter**:
A contiguous section of a Book, addressed by integer index. Rendered as raw HTML
with `data-sentence` markers; carries a parallel `sentences` array.

**Sentence**:
The atomic unit of playback. Each has an `index`, `text`, optional
`textForSpeech` (attribution-stripped) and optional `speaker`. Highlighted in
the DOM as it plays. Note that a Sentence's `index` is its `data-sentence` id,
**not** its position in the player's array — the two differ whenever a chapter's
spans are merged, and confusing them is the classic bug here.

**Live TTS mode**:
Playback where each Sentence's audio is fetched on demand from the **TTS
backend** (`/api/tts`). Default when no pre-generated audio exists.
_Avoid_: "streaming".

**MP3 mode**:
Playback of a Book's pre-generated per-chapter MP3 (served by the **Library
backend**), seeked by a timestamps file that maps Sentence index → start/end
time. Preferred when available.

**Multivoice**:
Different Speakers voiced differently. Two separate things share the name: an
MP3-mode variant (`audio_N_multivoice.mp3`, a per-chapter capability) and a
live-TTS mode where the player splits each Sentence into **speech segments**
and fetches a clip per segment.

**Speech segment**:
A run within one Sentence that gets its own voice — narration, a quoted span, or
a parenthetical. What lets “Follow me,” said Clausewitz switch voice
mid-sentence.

**Attribution**:
The "he said / she replied" tail of a Sentence. "Skip attributions" plays
`textForSpeech` instead of `text` so these are not read aloud.

**Proper nouns**:
People/places extracted per Book (`proper-nouns.json`), shown in a reader
sidebar. Distinct from the **POS decorations**, which tag nouns and verbs live
with the compromise tagger.

## Relationships

- A **Book** has many **Chapters**; a **Chapter** has many **Sentences**.
- A **Chapter** may have **MP3 mode** audio, **Multivoice** audio, both, or
  neither; absent that, the reader uses **Live TTS mode**.
- The **Library backend** serves Books, Chapters and pre-generated MP3s; the
  **TTS backend** serves only **Live TTS mode** audio.
- The React app talks to both **through the Host**, so everything is
  same-origin. No CORS is involved and neither backend was modified.
- Because it is same-origin, pojo's session cookies (`bkr_session`, `bkr_uid`)
  are sent automatically — accounts and per-user data work as before.
- Backend URLs are env-configurable on the Host (`LIBRARY_URL`, `TTS_URL`); the
  browser can also be pointed straight at a backend with `VITE_LIBRARY_URL` /
  `VITE_TTS_URL` at build time, which then does require CORS.

## Two rules the port is built around

1. **Chapter content is imperative DOM.** React renders the chapter HTML once;
   highlighting, decorations and the sentence↔player mapping work on the live
   nodes. Decorations wrap matched runs in spans, so `textContent` — and
   therefore the spoken text — never changes.
2. **The player is the source of truth for playback.** `TTSPlayer` owns the
   `<audio>` element, the sentence list and every playback setting. Component
   state only mirrors what its callbacks report.

## Persistence — three tiers that must not be collapsed

- **localStorage**, namespaced `u<id>:` from the `bkr_uid` cookie (instant,
  per-device): display toggles, zoom, opacity, panel state, TOC width and depth,
  every `tts-*` playback setting, `bkr2.theme`, the library tag cart.
- **Account state** (`/api/me/*`): reading position, bookmarks and notes, theme,
  default import converter. Follows the user across browsers.
- **Shared book metadata**: tags, pins, pin board and notes, voice assignments,
  per-quote voice overrides, author contact fields.

Bookmarks and notes write locally first, then reconcile: the account copy is the
authority once it exists, but a book with no server record gets this browser's
copy pushed up.

## Behaviours that are easy to lose

The sentence-span DOM contract (`.sentence[data-sentence]`); rAF-interpolated
progress; the `sendBeacon` flush of listen time on `pagehide`; `visibilitychange`
handling; cross-tab theme sync via the `storage` event; the reader's own
back/forward position history (separate from the browser's); the pre-paint theme
script; and the overscroll threshold that makes auto-advance take a deliberate
second push rather than firing at the section edge.
