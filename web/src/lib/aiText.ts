/**
 * The pure parts of the AI family (Summary, Reports, Ask): text formatting
 * and ordering that the panels show but that need no DOM and no network.
 * Ports of the small helpers inside reader-summary.js, reader-reports.js and
 * reader-ask.js, pulled out so they can be tested on their own.
 */

import type { ReportItem, ReportKind, ReportUnits } from './types';

// ---- elapsed timers ---------------------------------------------------------

/** The Summary sidebar's elapsed count: whole seconds, "12s". */
export function formatElapsedSeconds(ms: number): string {
    return `${Math.max(0, Math.round(ms / 1000))}s`;
}

/** The Reports panel's elapsed count: "45s" under a minute, then "2m 5s". */
export function formatElapsed(ms: number): string {
    const secs = Math.max(0, Math.round(ms / 1000));
    const mins = Math.floor(secs / 60);
    return mins ? `${mins}m ${secs % 60}s` : `${secs}s`;
}

/** A base phrase with the elapsed count after it; either part may be empty. */
export function statusWithElapsed(base: string, elapsed: string): string {
    return `${base} ${elapsed}`.trim();
}

// ---- summaries --------------------------------------------------------------

/** Strip the markdown furniture for a one-line preview, cut at `max` chars. */
export function summaryExcerpt(text: string, max = 130): string {
    const plain = String(text || '')
        .replace(/^#+\s*/gm, '')
        .replace(/[*`]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    return plain.length > max ? plain.slice(0, max) + '…' : plain;
}

/** The meta line under a cached summary: "Mar 4 · brief · from the start of a long section". */
export function summaryMetaLine(entry: { createdAt?: string; style?: string; truncated?: boolean }): string {
    const bits: string[] = [];
    if (entry.createdAt) {
        const when = new Date(entry.createdAt);
        if (!Number.isNaN(when.getTime())) bits.push(when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    }
    if (entry.style === 'brief') bits.push('brief');
    if (entry.truncated) bits.push('from the start of a long section');
    return bits.join(' · ');
}

// ---- reports ----------------------------------------------------------------

export interface ReportKindMeta {
    key: ReportKind;
    tab: string;
    title: string;
    blurb: string;
}

/** The three reports, in the order they appear as tabs. */
export const REPORT_KINDS: ReportKindMeta[] = [
    {
        key: 'sections',
        tab: 'Sections',
        title: 'Every section in this chapter',
        blurb: 'One or two sentences for each heading in this chapter.',
    },
    {
        key: 'paragraphs',
        tab: 'Paragraphs',
        title: 'Every few paragraphs',
        blurb: 'One or two sentences for each group of paragraphs, straight down the chapter.',
    },
    {
        key: 'outline',
        tab: 'Outline',
        title: 'Outline of this chapter',
        blurb: 'A nested outline of the chapter, each point linked to where it starts.',
    },
];

export function reportKindMeta(key: string | null | undefined): ReportKindMeta {
    return REPORT_KINDS.find((k) => k.key === key) || REPORT_KINDS[0];
}

export const REPORT_GROUP_SIZES = [2, 3, 4, 5, 8];

/**
 * A report as text for the clipboard: markdown-ish, outline levels indented,
 * each item tagged with the sentence it starts at as `[sN]`.
 */
export function reportCopyText(head: string, items: ReportItem[]): string {
    const lines = items.map((it) => {
        const indent = it.level ? '  '.repeat(it.level - 1) : '';
        const where = it.startSentence != null ? ` [s${it.startSentence}]` : '';
        return `${indent}- ${it.title ?? ''}${where}${it.summary ? `\n${indent}  ${it.summary}` : ''}`;
    });
    return `${head}\n\n${lines.join('\n')}\n`;
}

/** The cost preview: "12 units · 4 AI jobs · several minutes". Empty when nothing to say. */
export function reportCostLine(c: Pick<ReportUnits, 'units' | 'batches' | 'note'> | null): string {
    if (!c) return '';
    if (!c.units) return 'Not enough text in this chapter to report on.';
    const jobs = c.batches === 1 ? '1 AI job' : `${c.batches} AI jobs`;
    return `${c.units} unit${c.units === 1 ? '' : 's'} · ${jobs}` + (c.batches > 3 ? ' · several minutes' : '') + (c.note ? ` · ${c.note}` : '');
}

/** The meta line under a report: date · count · group size · incomplete · note. */
export function reportMetaLine(entry: { items?: ReportItem[]; createdAt?: string; kind?: string; groupSize?: number; partial?: boolean; note?: string }): string {
    const bits: string[] = [];
    if (entry.createdAt) {
        const when = new Date(entry.createdAt);
        if (!Number.isNaN(when.getTime())) bits.push(when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    }
    const n = entry.items?.length ?? 0;
    bits.push(`${n} item${n === 1 ? '' : 's'}`);
    if (entry.kind === 'paragraphs' && entry.groupSize) bits.push(`every ${entry.groupSize} paragraphs`);
    if (entry.partial) bits.push('incomplete — regenerate to finish');
    let line = bits.join(' · ');
    if (entry.note) line += ` · ${entry.note}`;
    return line;
}

/** The "where" label of a report item: its unit label, or the sentence it starts at. */
export function reportItemWhere(it: ReportItem): string {
    if (it.label && it.label !== it.title) return it.label;
    return Number.isInteger(it.startSentence) ? `from sentence ${it.startSentence}` : 'no anchor';
}

/** The server's progress phases, as the status line reads them. */
export function reportPhaseText(data: {
    phase?: string;
    position?: number;
    units?: number;
    batches?: number;
    batch?: number;
    done?: number;
    total?: number;
}): string | null {
    switch (data.phase) {
        case 'queued':
            return `Waiting for the AI server — ${data.position} job(s) ahead…`;
        case 'starting':
            return `${data.units} unit(s) in ${data.batches} job(s)…`;
        case 'batch':
            return `Job ${data.batch} of ${data.batches} — ${data.done} of ${data.total} done…`;
        case 'retry':
            return `Job ${data.batch} gave an unusable answer — asking again…`;
        default:
            return null;
    }
}

// ---- ask --------------------------------------------------------------------

/** What a stored or in-flight turn needs for the sidebar's grouping. */
export interface AskSidebarTurn {
    role: 'user' | 'assistant';
    note: string;
    chapterIndex: number;
    chapterTitle?: string;
    sentenceIndex?: number | null;
    createdAt?: string;
    /** Part of the exchange still streaming; no note behind it yet. */
    pending?: boolean;
}

/**
 * Turns grouped by section, newest section first; within a section the
 * conversation keeps the order it happened in. A group holding the live
 * exchange is by definition the newest.
 */
export function groupAskTurns<T extends AskSidebarTurn>(turns: T[]): [number, T[]][] {
    const groups = new Map<number, T[]>();
    for (const t of turns) {
        if (!groups.has(t.chapterIndex)) groups.set(t.chapterIndex, []);
        groups.get(t.chapterIndex)!.push(t);
    }
    const rank = (g: T[]) => (g.some((t) => t.pending) ? Infinity : new Date(g[g.length - 1].createdAt ?? 0).getTime());
    return [...groups.entries()].sort((a, b) => rank(b[1]) - rank(a[1]));
}

/** The rail badge counts exchanges (a question and its answer), capped. */
export function askBadge(messageCount: number): string {
    const exchanges = Math.ceil(messageCount / 2);
    if (!exchanges) return '';
    return exchanges > 99 ? '99+' : String(exchanges);
}
