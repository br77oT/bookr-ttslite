// Pure helpers for the Share / export modal (port of reader-share.js).

import type { ExportPreview } from './types';

export type ShareAudioMode = 'none' | 'single' | 'quote' | 'multivoice';
export type ShareTab = 'zip' | 'github' | 'vps';

export const SHARE_TABS: { id: ShareTab; label: string }[] = [
    { id: 'zip', label: 'Zip file' },
    { id: 'github', label: 'GitHub Pages' },
    { id: 'vps', label: 'Your server' },
];

export function modeLabel(mode: string): string {
    return ({ single: 'single-voice', quote: 'quote-voice', multivoice: 'multivoice' } as Record<string, string>)[mode] || mode;
}

/** The filename a Content-Disposition header carries, or the fallback. */
export function parseExportFilename(contentDisposition: string | null | undefined, fallback = 'book.zip'): string {
    const m = (contentDisposition || '').match(/filename="([^"]+)"/);
    return m ? m[1] : fallback;
}

/** A GitHub-safe repo name from the book's title. */
export function repoSlug(title: string | null | undefined): string {
    return (title || 'book')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
}

export function mbText(bytes: number): string {
    return `${(bytes / 1048576).toFixed(1)} MB`;
}

/** "3 sections, 2 with audio (1.2 MB)." */
export function summaryText(d: ExportPreview): string {
    const mb = d.audioBytes ? ` (${mbText(d.audioBytes)})` : '';
    return `${d.chapters} section${d.chapters === 1 ? '' : 's'}, ${d.withAudio} with audio${mb}.`;
}

/** The audio mode with the most existing coverage, else none. */
export function bestMode(coverage: ExportPreview['coverage'] | undefined): ShareAudioMode {
    const cov = coverage || ({} as Record<string, number>);
    const best = (['multivoice', 'quote', 'single'] as const).find((m) => (cov as Record<string, number>)[m] > 0);
    return best || 'none';
}

/** Sections lacking audio in the chosen mode (0 for text-only). */
export function missingFor(mode: ShareAudioMode, preview: ExportPreview | null): { total: number; cov: number; missing: number } {
    const needsVoice = mode === 'single' || mode === 'quote' || mode === 'multivoice';
    const cov = (preview?.coverage as Record<string, number> | undefined)?.[mode] ?? 0;
    const total = preview?.chapters ?? 0;
    return { total, cov, missing: needsVoice ? Math.max(0, total - cov) : 0 };
}

export const NO_VOICES_TEXT = 'No local (Piper) voices are installed, so audio can’t be generated here.';

export function coverageText(mode: ShareAudioMode, preview: ExportPreview | null, noVoices: boolean): string {
    if (mode === 'none') return '';
    if (noVoices) return NO_VOICES_TEXT;
    const { total, cov, missing } = missingFor(mode, preview);
    return missing === 0
        ? `All ${total} sections already have ${modeLabel(mode)} audio.`
        : `${cov} of ${total} sections have ${modeLabel(mode)} audio — ${missing} still to render.`;
}

export function genLabel(missing: number): string {
    return `Generate the ${missing} missing section${missing === 1 ? '' : 's'} before sharing`;
}

export const PASSWORD_NOTE =
    'With a password the copy is encrypted, so it must be opened over http(s) — a GitHub/server link works, but double-clicking the file will not.';
