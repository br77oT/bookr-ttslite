/**
 * Illustrations for the current slide, beside the text rather than
 * interrupting it: the figures `collectMedia` lifted out of the section,
 * rendered afresh here while the originals stay hidden in the flow. The
 * gutter before the pane is the drag handle for its width — a flex sibling
 * rather than a child, because the pane itself scrolls and an absolute handle
 * inside would scroll away. Empty (and hidden) outside slide mode.
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { SlideshowController } from '../../hooks/useSlideshow';
import { store } from '../../lib/storage';

const MIN_WIDTH = 180;
const MAX_FRACTION = 0.7;

export default function SlideMedia({ slideshow }: { slideshow: SlideshowController }) {
    const { view } = slideshow;
    const mediaRef = useRef<HTMLElement>(null);
    const handleRef = useRef<HTMLDivElement>(null);
    // The width is the reader's, not the book's, so it persists across
    // chapters and sessions. null means the stylesheet's default.
    const [width, setWidth] = useState<number | null>(() => {
        const saved = parseInt(store.get('slideMediaWidth') ?? '', 10);
        return saved > 0 ? saved : null;
    });
    const [dragging, setDragging] = useState(false);

    /**
     * Drag the gutter between the text and the pictures to trade width
     * between them; double-click puts it back.
     */
    const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        const handle = handleRef.current;
        const media = mediaRef.current;
        if (!handle || !media) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        setDragging(true);
        let last: number | null = null;

        const onMove = (ev: PointerEvent) => {
            // Measured from the pane's right edge, which the drag doesn't
            // move — so the width tracks the pointer exactly.
            const right = media.getBoundingClientRect().right;
            const parentWidth = media.parentElement?.clientWidth ?? window.innerWidth;
            last = Math.round(Math.min(Math.max(right - ev.clientX, MIN_WIDTH), parentWidth * MAX_FRACTION));
            setWidth(last);
        };
        const onUp = () => {
            setDragging(false);
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
            handle.removeEventListener('pointercancel', onUp);
            store.set('slideMediaWidth', last ?? media.offsetWidth);
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
    }, []);

    const reset = useCallback(() => {
        setWidth(null);
        store.remove('slideMediaWidth');
    }, []);

    // A pane that is not there has no business holding pointer capture.
    useEffect(() => {
        if (!view.enabled) setDragging(false);
    }, [view.enabled]);

    const style = (width ? { '--slide-media-width': `${width}px` } : {}) as CSSProperties;
    const hidden = view.enabled ? '' : ' hidden';

    return (
        <>
            <div
                ref={handleRef}
                id="slideMediaResize"
                className={`slide-media-resize${dragging ? ' dragging' : ''}${hidden}`}
                title="Drag to resize, double-click to reset"
                onPointerDown={onPointerDown}
                onDoubleClick={reset}
            />
            <aside ref={mediaRef} id="slideMedia" className={`slide-media${hidden}`} aria-label="Illustrations in this section" style={style}>
                {view.enabled &&
                    (view.figures.length ? (
                        view.figures.map((f) => (
                            <figure key={f.key} className="slide-figure">
                                <img src={f.src} srcSet={f.srcset ?? undefined} alt={f.alt} loading="lazy" />
                                {f.caption && <figcaption>{f.caption}</figcaption>}
                            </figure>
                        ))
                    ) : (
                        <p className="slide-media-empty">No illustrations in this section.</p>
                    ))}
            </aside>
        </>
    );
}
