## Parent PRD

`issues/prd.md`

## What to build

The transport settings controls and their persistence: server speed (0.5–2×, re-fetches audio), playback speed (0.5–4×, sets `audio.playbackRate`), pre-load toggle (prefetch N sentences ahead), and skip-attributions toggle (plays `textForSpeech` and applies the `skip-attributions` body class). Wire these to the player methods (`setServerSpeed`, `setPlaybackSpeed`, `setPreloadEnabled`, `setSkipAttributions`) and persist to the global `tts-*` localStorage keys; initialize controls from saved settings. Mirrors `reader.js` settings handlers + `TTSPlayer` setters and `_preloadAhead`.

## Acceptance criteria

- [ ] All four controls reflect and update player state; changes persist to `tts-preload`/`tts-skip-attributions`/`tts-server-speed`/`tts-playback-speed`
- [ ] Changing server speed while playing re-fetches at the new speed; playback speed changes apply immediately
- [ ] Pre-load prefetches ahead via the TTS backend cache; skip-attributions affects spoken text and styling
- [ ] Controls initialize from saved settings on load
- [ ] Vitest covers settings load/save and the preload candidate selection

## Blocked by

- Blocked by `issues/006-live-tts-playback-core.md`

## User stories addressed

- User story 10
- User story 18
