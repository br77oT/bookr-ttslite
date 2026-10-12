/**
 * The bookmark gutter's overlay (reader.html #bookmarkGutter): a flag beside
 * the pane with a leader line to the sentence. Flags are built and positioned
 * by useBookmarkGutter against the same viewport band the text scrolls
 * through; this element never scrolls and never takes a click except on a flag.
 */

import type { BookmarkGutterHandle } from '../../hooks/useBookmarkGutter';

export default function BookmarkGutter({ gutter }: { gutter: BookmarkGutterHandle }) {
    return <div id="bookmarkGutter" className="bookmark-gutter hidden" aria-label="Bookmarks in the margin" ref={gutter.layerRef} />;
}
