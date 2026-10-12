import { describe, expect, it } from 'vitest';
import {
    askBadge,
    formatElapsed,
    formatElapsedSeconds,
    groupAskTurns,
    reportCopyText,
    reportCostLine,
    reportItemWhere,
    reportMetaLine,
    reportPhaseText,
    statusWithElapsed,
    summaryExcerpt,
    summaryMetaLine,
} from './aiText';

describe('elapsed timers', () => {
    it('summary counts whole seconds', () => {
        expect(formatElapsedSeconds(0)).toBe('0s');
        expect(formatElapsedSeconds(4400)).toBe('4s');
        expect(formatElapsedSeconds(4600)).toBe('5s');
        expect(formatElapsedSeconds(-10)).toBe('0s');
    });

    it('reports switch to minutes after sixty seconds', () => {
        expect(formatElapsed(59_000)).toBe('59s');
        expect(formatElapsed(60_000)).toBe('1m 0s');
        expect(formatElapsed(125_400)).toBe('2m 5s');
    });

    it('joins a base phrase and the count without stray spaces', () => {
        expect(statusWithElapsed('Working…', '5s')).toBe('Working… 5s');
        expect(statusWithElapsed('', '5s')).toBe('5s');
        expect(statusWithElapsed('Working…', '')).toBe('Working…');
    });
});

describe('summaries', () => {
    it('strips markdown furniture and cuts long text', () => {
        expect(summaryExcerpt('## Heading\n\nSome **bold** and `code`  text')).toBe('Heading Some bold and code text');
        const long = 'x'.repeat(200);
        expect(summaryExcerpt(long)).toBe('x'.repeat(130) + '…');
        expect(summaryExcerpt('')).toBe('');
    });

    it('builds the meta line from what the record carries', () => {
        expect(summaryMetaLine({ style: 'brief', truncated: true })).toBe('brief · from the start of a long section');
        expect(summaryMetaLine({ style: 'full' })).toBe('');
        expect(summaryMetaLine({ createdAt: 'not a date', style: 'brief' })).toBe('brief');
        expect(summaryMetaLine({ createdAt: '2026-03-04T10:00:00Z' })).toMatch(/Mar/);
    });
});

describe('reports', () => {
    it('copies as markdown-ish text with [sN] anchors and outline indents', () => {
        const text = reportCopyText('Chapter 2 — Outline of this chapter', [
            { title: 'Top', summary: 'About the top.', level: 1, startSentence: 3 },
            { title: 'Nested', level: 2, startSentence: 9 },
            { title: 'Orphan', summary: 'No anchor.', level: 2 },
        ]);
        expect(text).toBe(
            'Chapter 2 — Outline of this chapter\n\n' +
                '- Top [s3]\n  About the top.\n' +
                '  - Nested [s9]\n' +
                '  - Orphan\n    No anchor.\n',
        );
    });

    it('treats a missing level as top level', () => {
        expect(reportCopyText('H', [{ title: 'A', startSentence: 0 }])).toBe('H\n\n- A [s0]\n');
    });

    it('says what a run will cost', () => {
        expect(reportCostLine(null)).toBe('');
        expect(reportCostLine({ units: 0, batches: 0 })).toBe('Not enough text in this chapter to report on.');
        expect(reportCostLine({ units: 1, batches: 1 })).toBe('1 unit · 1 AI job');
        expect(reportCostLine({ units: 80, batches: 8, note: 'long chapter' })).toBe('80 units · 8 AI jobs · several minutes · long chapter');
    });

    it('describes a report in its meta line', () => {
        expect(reportMetaLine({ items: [{}, {}], kind: 'paragraphs', groupSize: 3, partial: true, note: 'n' })).toBe(
            '2 items · every 3 paragraphs · incomplete — regenerate to finish · n',
        );
        expect(reportMetaLine({ items: [{}], kind: 'sections' })).toBe('1 item');
    });

    it('labels where an item points', () => {
        expect(reportItemWhere({ title: 'T', label: '¶ 3–5', startSentence: 12 })).toBe('¶ 3–5');
        expect(reportItemWhere({ title: 'T', label: 'T', startSentence: 12 })).toBe('from sentence 12');
        expect(reportItemWhere({ title: 'T' })).toBe('no anchor');
    });

    it('reads the server phases', () => {
        expect(reportPhaseText({ phase: 'queued', position: 2 })).toBe('Waiting for the AI server — 2 job(s) ahead…');
        expect(reportPhaseText({ phase: 'starting', units: 12, batches: 3 })).toBe('12 unit(s) in 3 job(s)…');
        expect(reportPhaseText({ phase: 'batch', batch: 2, batches: 3, done: 4, total: 12 })).toBe('Job 2 of 3 — 4 of 12 done…');
        expect(reportPhaseText({ phase: 'retry', batch: 2 })).toBe('Job 2 gave an unusable answer — asking again…');
        expect(reportPhaseText({ phase: 'empty-batch', batch: 2 })).toBeNull();
    });
});

describe('ask', () => {
    it('groups turns by section, newest section first, order kept inside', () => {
        const turns = [
            { role: 'user' as const, note: 'q1', chapterIndex: 0, createdAt: '2026-01-01T00:00:00Z' },
            { role: 'assistant' as const, note: 'a1', chapterIndex: 0, createdAt: '2026-01-01T00:00:05Z' },
            { role: 'user' as const, note: 'q2', chapterIndex: 3, createdAt: '2026-01-02T00:00:00Z' },
            { role: 'assistant' as const, note: 'a2', chapterIndex: 3, createdAt: '2026-01-02T00:00:05Z' },
            { role: 'user' as const, note: 'q3', chapterIndex: 0, createdAt: '2026-01-03T00:00:00Z' },
            { role: 'assistant' as const, note: 'a3', chapterIndex: 0, createdAt: '2026-01-03T00:00:05Z' },
        ];
        const groups = groupAskTurns(turns);
        expect(groups.map(([c]) => c)).toEqual([0, 3]);
        expect(groups[0][1].map((t) => t.note)).toEqual(['q1', 'a1', 'q3', 'a3']);
    });

    it('puts the section holding the live exchange first', () => {
        const groups = groupAskTurns([
            { role: 'user' as const, note: 'old', chapterIndex: 5, createdAt: '2030-01-01T00:00:00Z' },
            { role: 'user' as const, note: 'live', chapterIndex: 1, pending: true },
            { role: 'assistant' as const, note: '', chapterIndex: 1, pending: true },
        ]);
        expect(groups.map(([c]) => c)).toEqual([1, 5]);
    });

    it('counts exchanges for the rail badge and caps at 99+', () => {
        expect(askBadge(0)).toBe('');
        expect(askBadge(1)).toBe('1');
        expect(askBadge(2)).toBe('1');
        expect(askBadge(3)).toBe('2');
        expect(askBadge(200)).toBe('99+');
    });
});
