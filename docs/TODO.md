# TODO

Potential future work. Not scheduled — ideas to revisit.

## Smooth speed: optional iso-tempo matching mode

**Context.** "Smooth speed" (`smoothSpeed=1` on `/api/tts`) splits high speeds into a
capped Kokoro render (`config.nativeSpeedCap`, default 1.5×) plus a pitch-preserving
ffmpeg `rubberband` time-stretch, so words stop running together at speed. Added
2026-08-04; toggle exists in the reader, the browser extension, and the Tampermonkey
userscript.

**The wrinkle.** Kokoro's native `speed` param is strongly **sublinear** — measured on a
sample sentence (natural = 4.03s):

| Setting | Native real speed-up | Smooth real speed-up |
|---------|----------------------|----------------------|
| 2×      | ~1.85×               | ~2.05×               |
| 3×      | ~2.32×               | ~3.07×               |

`rubberband` is linearly exact, so Smooth genuinely hits the requested multiple while
native under-delivers it. Net: at the *same slider setting*, Smooth is both faster and
crisper. That's arguably the correct behavior ("3× means 3×"), but it means the on/off
A/B changes tempo as well as clarity, so it isn't a clean clarity-only comparison.

**The idea.** Add an optional **iso-tempo** mode where Smooth reproduces native's
*actual* real-time duration at each setting, so the toggle changes only articulation, not
speed. Needs a way to know native's sublinear curve without a second synth — e.g. a small
per-voice calibration table, or a one-time measured curve, or accept a cheap extra render.

**Decision to make.** Keep Smooth as true-linear (honest speed, current), or offer
iso-tempo as a second mode / config flag for a pure clarity A/B.

**Also worth tuning:** `nativeSpeedCap` in `TTSServer/config.js` — lower (1.25) shifts more
work to rubberband (crisper, more stretch artifacts); higher (1.75) stays closer to
model-native. Pick by ear.

**Touch points:** `TTSServer/server.js` (`renderAudio`), `TTSServer/lib/effects.js`
(`applyTempo`/`tempoFilter`), `TTSServer/config.js` (`nativeSpeedCap`).

## Re-import the remaining 8 books whose code listings were lost at import

*React Design Patterns re-imported 2026-09-28 — 467/467 listings, 20,361 → 20,902 sentences,
notes and position re-anchored. The other eight are still to do.*

**Context.** Two import bugs destroyed `<pre>` blocks, so the listings reached the
reader as blobs of prose and the voice read the code aloud (noticed in *React Design
Patterns*, chapter 1). Both fixed 2026-09-28:

- `utils/post-processing/sentenceProcessor.js` — `unmixListingContainers()`. A container
  with its own text *and* a nested listing (Packt puts a whole example inside an `<li>`)
  was rebuilt from `$elem.text()`, which replaced every child and destroyed the `<pre>`.
- `utils/converters/epub.js` — `expandSelfClosing()`. Chapters parse as XML but are handed
  on as HTML, where cheerio's `<span class="index-entry"/>` is an *open* span that swallows
  the rest of the paragraph, listing included. Applied on the raw path too (`epub-raw.js`).

**Why a re-import.** The stored `chapters/chapter_N.html` no longer contains the `<pre>` at
all, so `scripts/reprocess-book-sentences.js` cannot recover the listings — each book has to
be converted again from its `.epub`, which is still in the book's own folder.

**The cost.** Sentence numbering shifts (React Design Patterns: 20,361 → 20,902 sentences),
so saved reading position, notes, bookmarks, Things to Remember and do-not-read marks
anchored by sentence index drift for that book. Decide whether to re-anchor or accept the
drift before running a batch.

**Verified.** Re-converting *React Design Patterns* into a scratch dir with the fixes in
place: 467 of 467 listings kept (was 434), loose code sentences 37 → 1 (the last is the
book's own stray `// app/data/getProductData.ts` in a `<p>`).

**How** (dry run first; each step prints what it would do):

```
node pojo/scripts/reanchor-userdata.js capture <bookDir>       # position needs its text read first
node pojo/scripts/reimport-book.js      <bookDir> --write
node pojo/scripts/reanchor-userdata.js apply   <bookDir> --write
```

**Books to re-import** (`node pojo/scripts/scan-missed-code.js --all --brief` re-checks):

| Listings lost | Book |
|---------------|------|
| 56 | Using_Amazon_Bedrock_…_1784662473733 |
| ~~33~~ | ~~React_Design_Patterns_…_1790535597081~~ (done) |
| 22 | Real-World_Next-js-2_Edition_…_1790220437970 |
| 20 | AI_Agents_on_AWS_…_1784667810449 |
| 8  | Apache_Spark_for_Machine_Learning_… |
| 5  | architecting-generative-ai-applications-production_1789082020559 |
| 3  | Building_AI_Agents_for_Finance_… |
| 3  | The_Self-Taught_Cloud_Computing_Engineer_… |
| 1  | Growth_Engineering_… |

**Touch points:** `pojo/scripts/scan-missed-code.js` (the scanner: lost listings + loose
code, with chapter and `data-sentence` index), `pojo/scripts/reimport-book.js` (convert in
place, keep the library record, back up what it replaces),
`pojo/scripts/reanchor-userdata.js` (move position/notes onto the new indices by text).
