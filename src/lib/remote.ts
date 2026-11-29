// Pure helpers for the phone-remote bridge (port of the REMOTE_* code in
// reader.js 10574–10765).

/** The playback-speed steps the desktop select can show. */
export const REMOTE_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4];

/**
 * Snap to a listed step: anything else would blank the select, and the remote
 * has no business inventing speeds the desktop cannot show.
 */
export function snapSpeed(speed: unknown): number {
    const wanted = Number(speed);
    if (!Number.isFinite(wanted) || wanted <= 0) throw new Error('bad speed');
    return REMOTE_SPEEDS.reduce((best, step) => (Math.abs(step - wanted) < Math.abs(best - wanted) ? step : best), REMOTE_SPEEDS[0]);
}

/** Accept 0–100 or 0–1, as the URL override does; clamp to 0–1. */
export function normalizeVolume(value: unknown): number {
    let v = Number(value);
    if (!Number.isFinite(v)) throw new Error('bad volume');
    if (v > 1) v = v / 100;
    return Math.min(1, Math.max(0, v));
}

/** A TOC button's own text nodes are the title — the twisty, number and duration badge are child spans. */
export function tocTitleOf(btn: Element): string {
    return Array.from(btn.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join('')
        .trim();
}

export type RemoteReason = 'hello' | 'bye' | 'play' | 'pause' | 'seek' | 'sentence' | 'state' | 'speed' | 'volume' | 'mute' | 'note';
