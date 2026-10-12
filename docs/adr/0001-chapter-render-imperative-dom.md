# Render chapter HTML with imperative DOM, not a React element tree

Chapters arrive from the Library backend as raw, complex HTML (EPUB/PDF markup, inline styles, SVG, images) with `<span data-sentence="N">` markers. The reader injects this via `dangerouslySetInnerHTML` into a container ref, then imperatively (in an effect) queries `[data-sentence]` nodes, builds index↔element maps, attaches `dblclick`-to-seek listeners, fixes image paths, and toggles a `.current` class **directly on the DOM** to highlight the playing sentence — rather than parsing the HTML into React components and driving highlight through state.

We chose this because (1) the existing `styles.css` is tuned against the original markup, so re-emitting it through `html-react-parser` risks layout/CSS drift, and (2) a chapter can contain hundreds–thousands of sentence spans; re-rendering that tree on every sentence change (several times per second during playback) would be far too slow. Direct `classList` mutation is O(1) per change.

## Consequences

- The reader has a deliberate imperative "escape hatch"; sentence highlight/seek state is *not* in React. This is intentional, not a smell — do not "fix" it by lifting highlight into React state.
- Anything React needs to know (current index, progress) flows up through the TTSPlayer callbacks, not from the DOM.
