/**
 * Tables wider than the column get a horizontal-scroll box, so a wide data
 * table scrolls on its own instead of pushing the whole pane sideways. Port
 * of wrapWideTables in public/js/reader.js (1381–1412). The pass re-runs
 * whenever the column's width changes — the TOC, the Learn panel, the margin
 * and the slide media pane all take width from it, which no scroll or resize
 * event covers, hence the ResizeObserver.
 */

import { useEffect } from 'react';

export function wrapWideTables(viewer: HTMLElement | null) {
    if (!viewer) return;
    // The content box, not the border box: the viewer's own side padding is
    // generous, and a table 20px narrower than the element still pushes the
    // pane sideways by the width of that padding.
    const cs = getComputedStyle(viewer);
    const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const room = viewer.clientWidth - pad;
    if (room <= 0) return;
    for (const table of Array.from(viewer.querySelectorAll('table'))) {
        if (table.parentElement?.classList.contains('table-scroll')) continue;
        // A table nested inside another one is carried by its parent.
        if (table.parentElement?.closest('table')) continue;
        if (table.scrollWidth <= room + 4) continue;
        const box = document.createElement('div');
        box.className = 'table-scroll';
        table.parentNode?.insertBefore(box, table);
        box.appendChild(table);
    }
}

export function useWideTables(viewerRef: React.RefObject<HTMLElement | null>, chapterIndex: number, loadingChapter: boolean) {
    useEffect(() => {
        const viewer = viewerRef.current;
        if (!viewer || loadingChapter) return;
        wrapWideTables(viewer);
        if (!('ResizeObserver' in window)) return;
        let queued = false;
        const ro = new ResizeObserver(() => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => {
                queued = false;
                wrapWideTables(viewerRef.current);
            });
        });
        ro.observe(viewer);
        return () => ro.disconnect();
    }, [viewerRef, chapterIndex, loadingChapter]);
}
