## Parent PRD

`issues/prd.md`

## What to build

**Multivoice** support within MP3 mode. When the audio endpoint reports `hasMultivoice` for a chapter, allow requesting the multivoice variant (`?multivoice=true`), with fallback to single-voice if the multivoice request fails. Single-click the audio-mode indicator to toggle single ↔ multi voice (reloading the chapter audio), and reflect the mode in the indicator label/color (🎭 Voices vs 🔊 MP3). Mirrors `reader.js` `loadChapterAudio` multivoice branch + the indicator single-click handler.

## Acceptance criteria

- [ ] Chapters with multivoice audio expose a single-click toggle on the indicator; toggling reloads the correct variant
- [ ] Multivoice request failure falls back to single-voice without breaking playback
- [ ] Indicator label/color distinguishes multi-voice from single-voice MP3
- [ ] Vitest covers the variant-selection + fallback decision logic

## Blocked by

- Blocked by `issues/011-mp3-mode-chapter-advance.md`

## User stories addressed

- User story 9
- User story 18
