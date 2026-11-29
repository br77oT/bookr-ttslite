## Parent PRD

`issues/prd.md`

## What to build

Pre-generated **MP3 mode** and chapter-end auto-advance. On chapter load, query `GET /api/books/:id/chapters/:index/audio`; if available, enable MP3 mode (load the chapter MP3, build the sentence→timestamp map, track playback time to drive highlight/progress, and seek by timestamp on jump). Show the audio-mode indicator; double-click it to toggle between MP3 and live TTS, hiding/showing the server-speed + preload controls accordingly. When a chapter (in either mode) ends, auto-load the next chapter and continue playing. Mirrors `reader.js` `loadChapterAudio`/`updateAudioModeUI`/`onChapterEnd` + `TTSPlayer` MP3 methods (`enableMp3Mode`, `_setupMp3TimeTracking`, `_mp3GoToSentence`, `disableMp3Mode`).

## Acceptance criteria

- [ ] A chapter with pre-generated audio auto-enters MP3 mode; highlight + progress follow audio time; jumps seek by timestamp
- [ ] The audio-mode indicator shows current mode; double-click toggles MP3 ↔ live TTS and shows/hides the relevant controls
- [ ] Chapter end auto-advances to the next chapter and continues playback in both modes
- [ ] Falls back to live TTS when no audio exists or the audio request fails
- [ ] Vitest covers timestamp→sentence lookup and the end-of-chapter advance logic

## Blocked by

- Blocked by `issues/006-live-tts-playback-core.md`

## User stories addressed

- User story 8
- User story 18
