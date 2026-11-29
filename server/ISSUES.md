# Bkr2 — issues to fix

Open work, newest first. Each entry says what's wrong, where it lives, and what
"done" looks like — enough to pick up cold.

---

## 1. Offline audio ignores every text-cleanup setting

**Status:** open

Pre-generated MP3 audio is rendered straight from the stored sentence text:

```js
// utils/audio/generateChapterAudio.js:365
const text = sentence.textForSpeech || sentence.text;
```

Every rewrite the reader applies before speaking lives only in the browser
player (`public/js/tts-player.js`) and never reaches this generator:

| Setting | Live TTS | Offline MP3 |
| --- | --- | --- |
| Plain code (strip `( ) { } [ ] ; :`) | yes | **no** |
| Skip code | yes | **no** |
| Skip (parens) / Skip citations | yes | **no** |
| Say "web link" / Shorten links | yes | **no** |
| Skip attributions | yes | yes (via `textForSpeech`) |

So a book generated to MP3 reads its code snippets as a stream of "open paren,
close brace, semicolon" no matter what the toggles say — the toggles simply have
no effect once you're on the pre-rendered track. Same for parenthetical
citations and long URLs.

**The blocker.** `isCode` is decided *in the browser*, by the font/heuristic
pass in `public/js/reader.js` (`data.isCode = a.monoLen / a.totalLen >= 0.5`,
around line 5421, plus the `_isCodeEl` element pass). Nothing server-side knows
which sentences are code — `utils/post-processing/sentenceProcessor.js` has no
code detection at all. So the generator can't honour "plain code" until the flag
exists outside the reader.

**Done looks like:**

1. Move the code-detection heuristic into a module both sides can require
   (`utils/post-processing/` alongside the sentence processor), and persist
   `isCode` onto the stored sentences at import time — so the reader stops
   recomputing it on every chapter load too.
2. Extract the spoken-text rewrites (`_plainCodeText`, `_replaceUrls`, the paren
   and citation handling) out of `TTSPlayer` into a shared, dependency-free
   module. The player and the generator then run the same function.
3. Have `generateChapterAudio.js` take the rewrite options and apply them, and
   record which options a track was generated with next to the MP3, so the
   reader can warn when the pre-rendered audio was made under different
   settings than the ones currently switched on.

Until (3) lands the "MP3 audio" toggle silently overrides the code and paren
settings; the Plain code tooltip says "Live TTS only" as a stopgap.

---

## 2. Slide-show reading mode

**Status:** first cut built — `public/js/reader-slideshow.js`

A wall of text is discouraging. Slide-show mode keeps the reader page exactly
where it is but shows **one TOC section at a time**, so the page in front of you
is only ever as long as the section you're on.

Shipped in the first cut:

- Rail toggle (the screen icon, under the TOC button). Preference persists.
- One TOC entry = one slide. Sections are found from the same anchor targets the
  TOC scroll-spy already resolves, so no new parsing.
- Sticky bar at the top of the reader area: `‹` previous, a dropdown naming
  every section in the chapter (so the neighbours are visible), `›` next, and a
  position count. Past either end it steps into the neighbouring chapter.
- Text stays in the left column, unchanged. Illustrations are lifted out of the
  flow into a right-hand pane; small inline images (under 80px) stay in the text
  where they belong.
- Playback follows: when read-aloud crosses into the next section the slide
  advances with it.

Slides are cut at the TOC anchors themselves, by document position, not at the
enclosing tag — an earlier cut sliced by the top-level block holding each
anchor, which let the markup rather than the contents list decide where a
section began. Granularity follows the TOC's own 1 / 2 / All depth control, so
the same chapter is 1, 6 or 36 slides depending on how deep you want to go.

Still to decide:

- **Books with no TOC anchors.** Currently the whole chapter is one slide. A
  fallback that splits on `h2`/`h3` would cover most of them.
- **Keyboard.** No bindings yet — `←`/`→` already move by sentence when "Arrow
  keys" is on, so slide nav needs its own pair.
- **Media pane on narrow screens.** Hidden below 1100px; the images stay in the
  text there instead.
