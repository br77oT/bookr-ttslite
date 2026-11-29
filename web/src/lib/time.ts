/**
 * Timer-style durations, shared by the TOC badges and anything else that
 * estimates reading time from a sentence count (5 s per sentence at 1x).
 */

/**
 * HH:MM rather than unit letters ("00:19", "02:13") — reads the same in any
 * locale. Sub-minute remainders round up to 00:01.
 */
export function formatClock(seconds: number): string {
    const mins = Math.max(1, Math.ceil(seconds / 60));
    const hours = Math.floor(mins / 60);
    return `${String(hours).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

/**
 * The same, without the scaffolding a column of durations doesn't need: "15"
 * beside a chapter title is unambiguous. Over an hour the colon stays
 * ("1:16") so the hours still read.
 */
export function formatTimer(seconds: number): string {
    return formatClock(seconds)
        .replace(/^00:/, '')
        .replace(/^0(?=\d)/, '');
}
