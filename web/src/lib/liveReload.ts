/** Set by vite.config.ts (define); empty under the dev server. */
declare const __BUILD_ID__: string;

/**
 * Reload the page when a new build lands in dist/. The build writes its id
 * into both the bundle (__BUILD_ID__) and /build.json; while the tab is
 * visible this polls the file and reloads once the two differ — so a rebuild
 * shows up without a manual refresh. A dev server (no build id) skips it.
 */
export function initLiveReload(intervalMs = 2000) {
    const mine = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : '';
    if (!mine) return;
    setInterval(async () => {
        if (document.hidden) return;
        try {
            const res = await fetch('/build.json', { cache: 'no-store' });
            if (!res.ok) return;
            const { id } = (await res.json()) as { id?: string };
            if (id && id !== mine) location.reload();
        } catch {
            /* server restarting — try again next tick */
        }
    }, intervalMs);
}
