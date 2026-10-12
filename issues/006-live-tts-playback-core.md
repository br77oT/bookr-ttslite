## Parent PRD

`issues/prd.md`

## What to build

The playback engine and minimal transport. Port `tts-player.js` → `src/player/TTSPlayer.ts` (a TS class, kept ~verbatim per PRD), wrapped in a `useTTSPlayer` hook + reader Context that bridges its callbacks (`onSentenceChange`, `onPlayStateChange`, `onProgressUpdate`, `onChapterEnd`, `onServerError`) to React. Build the transport play/pause button. In **live TTS mode**, each sentence's audio is fetched on demand from the TTS backend (`GET ${VITE_TTS_URL}/api/tts?...&format=mp3`), played via the class's `Audio`, and the current sentence is highlighted by toggling the `.current` class directly on its DOM node (ADR-0001) and scrolled into view. Includes the TTS-server availability check + the "server not available" error surface.

Reference: `tts-player.js` (`play`, `_speak`, `_speakWithTTSServer`, `_onSpeechEnd`, `checkTTSServer`), `reader.js` `highlightSentence` + the `TTSPlayer` callback wiring.

## Acceptance criteria

- [ ] Pressing play synthesizes and plays the current sentence from the TTS backend; sentences advance automatically to chapter end
- [ ] The playing sentence gets the `.current` highlight (via classList, not React re-render) and auto-scrolls into view
- [ ] Play/pause button reflects state; pausing stops audio
- [ ] If the TTS backend is unreachable, a clear error is shown (availability check)
- [ ] Vitest covers TTSPlayer state transitions (play/pause/advance/end) with `Audio` and `fetch` mocked

## Blocked by

- Blocked by `issues/004-reader-shell-chapter-render.md`

## User stories addressed

- User story 6
- User story 18
