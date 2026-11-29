# Cleanup opportunities

Survey from 2026-10-27. Ordered by value. Commit the pending working-tree
changes (~99 files) before starting so refactor diffs stay reviewable.

## 1. Oversized modules

| File | Lines | useState / useEffect / useRef |
|---|---|---|
| `src/pages/ReaderPage.tsx` | 1861 | 23 / 25 / 12 |
| `src/hooks/useReader.ts` | 1528 | 29 / 16 / 35 |
| `src/pages/ArrangePage.tsx` | 1351 | 28 / 12 / 17 |
| `src/hooks/useMargin.ts` | 1292 | — |

Biggest complexity sink. `ReaderPage` and `useReader` would gain the most from
splitting out focused hooks or modules (playback, navigation, persistence).

## 2. Settings events bypass the helper

`src/lib/settingsRegistry.ts` exports `emitSetting` and `SETTING_EVENT`, but
nothing calls `emitSetting`. These build the event by hand with a string literal:

- `src/components/reader/MarginSettings.tsx:51` (dispatch) and `:37` (listener)
- `src/components/reader/NotesSidebars.tsx:132`, `:138`

Route them through the helper and the constant.

## 3. Duplicated helpers

- HTML escape is written five times: `src/lib/decorations.ts:665`,
  `src/lib/shelf.ts:437`, `src/pages/SentenceTestPage.tsx:20`,
  `src/lib/markdown.ts:11`, `src/lib/learn.ts:677`. Keep one.
- `uid` is written twice: `src/lib/shelf.ts:241`, `src/lib/arrange.ts:18`.

## 4. Dead exports

`npx knip` reports 74 unused exports and 15 unused exported types. Most are
constants exported for no reason, which is harmless. Likely real dead code
(check each before deleting, because knip can miss dynamic uses):

- `alertDialog` (`src/lib/dialog.ts`)
- `installBackgroundLinkClicks`, `installBottomShelfClicks` (`src/lib/linkClicks.ts`)
- `buildSpeakerLegend` (`src/lib/speakerLegend.ts`)
- `registerBook`, `unregisterBook` (`src/lib/bookRegistry.ts`)
- `emitSetting` (see item 2)
- `getTypeEmoji` (`src/lib/api.ts`)
- `e2e/smoke.cjs`, flagged as an unused file

## 5. Escape-key handling is scattered

There are 43 `'Escape'` checks, while the shared `useEscape` hook
(`src/hooks/useEscape.ts`) has 3 users. Some checks are input-specific. The
modal and flyout ones in `BrowsePage`, `ArrangePage`, `Flyouts` and
`CollDrawer` could likely use the hook.

## 6. Minor

- `public/css/styles.css` is 15k lines, but only ~30 of its 1049 top-level
  classes have no match in `src`. Prune those.
- There are 49 uses of `any`, `@ts-ignore` or `eslint-disable` outside tests.

## Suggested order

Do items 2–4 first because they're mechanical and low-risk. Then do item 1.
