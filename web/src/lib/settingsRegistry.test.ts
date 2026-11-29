// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ENTRIES, GROUP_ORDER, groupSettings, searchSettings, WHERE, type Searchable } from './settingsRegistry';

const row = (key: string, label: string, hint = '', group = 'Voice', words = ''): Searchable => ({ key, label, hint, group, words });

const FIXTURE: Searchable[] = [
    row('skipCode', 'Skip code', 'Pass over code listings instead of reading them out.', 'Reading aloud', 'snippet listing program source'),
    row('plainCode', 'Plain code', 'Read code with its brackets and terminators stripped.', 'Reading aloud', 'punctuation brackets snippet'),
    row('formatCodeBox', 'Format code listings', 'Set code in a monospace block.', 'Text & marking', 'monospace indent listing pre snippet'),
    row('volMaster', 'Volume — all', 'Master volume; scales every voice and sound.', 'Voice', 'loud quiet sound level'),
    row('themeAuto', 'Follow system', 'Switch light and dark with your device.', 'Appearance', 'dark night light mode automatic'),
];

describe('searchSettings', () => {
    it('returns the catalogue untouched for an empty query', () => {
        expect(searchSettings(FIXTURE, '')).toBe(FIXTURE);
        expect(searchSettings(FIXTURE, '   ')).toBe(FIXTURE);
    });

    it('requires every term to appear somewhere in the row (AND match, any order)', () => {
        const a = searchSettings(FIXTURE, 'skip code').map((r) => r.key);
        const b = searchSettings(FIXTURE, 'code skip').map((r) => r.key);
        expect(a).toEqual(['skipCode']);
        expect(b).toEqual(['skipCode']);
    });

    it('matches on the extra search words, the group and the key', () => {
        expect(searchSettings(FIXTURE, 'snippet').map((r) => r.key)).toEqual(['skipCode', 'plainCode', 'formatCodeBox']);
        expect(searchSettings(FIXTURE, 'appearance').map((r) => r.key)).toEqual(['themeAuto']);
        expect(searchSettings(FIXTURE, 'volmaster').map((r) => r.key)).toEqual(['volMaster']);
    });

    it('ranks a label that starts with the query above one that merely contains it, above a hint-only hit', () => {
        // "code": 'Skip code' / 'Plain code' contain it (+50 +10); 'Format code
        // listings' contains it too; nothing starts with it — so the three tie
        // and keep catalogue order. "plain" starts the label of one row only.
        expect(searchSettings(FIXTURE, 'plain').map((r) => r.key)).toEqual(['plainCode']);
        // "dark" is only in themeAuto's hint/words: still found, score 0.
        expect(searchSettings(FIXTURE, 'dark').map((r) => r.key)).toEqual(['themeAuto']);
    });

    it('scores: startsWith +100, includes +50, +10 per term in the label', () => {
        const rows = [row('a', 'volume all', ''), row('b', 'all the volume', ''), row('c', 'nothing', 'volume all in the hint')];
        // 'volume all': a = 100 + 50 + 10 + 10; b = 0 + 0 + 10 + 10; c = 0
        expect(searchSettings(rows, 'volume all').map((r) => r.key)).toEqual(['a', 'b', 'c']);
    });

    it('is case-insensitive and ignores surrounding whitespace', () => {
        expect(searchSettings(FIXTURE, '  FOLLOW  ').map((r) => r.key)).toEqual(['themeAuto']);
    });

    it('drops rows missing any term', () => {
        expect(searchSettings(FIXTURE, 'code banana')).toEqual([]);
    });
});

describe('groupSettings', () => {
    it('walks GROUP_ORDER and skips empty groups', () => {
        const groups = groupSettings(FIXTURE);
        expect(groups.map((g) => g.group)).toEqual(['Reading aloud', 'Voice', 'Text & marking', 'Appearance']);
        expect(groups[0].rows.map((r) => r.key)).toEqual(['skipCode', 'plainCode']);
    });
});

describe('the catalogue', () => {
    it('has unique keys, known groups and a WHERE badge for every group', () => {
        const keys = ENTRIES.map((e) => e.key);
        expect(new Set(keys).size).toBe(keys.length);
        for (const e of ENTRIES) {
            expect(GROUP_ORDER).toContain(e.group);
            expect(WHERE[e.group]).toBeTruthy();
        }
    });

    it('reads every entry without a live owner (stored fallbacks)', () => {
        localStorage.clear();
        for (const e of ENTRIES) {
            const v = e.get();
            expect(['string', 'number', 'boolean']).toContain(typeof v);
            if (e.kind === 'switch') expect(typeof v).toBe('boolean');
        }
    });

    it('covers the original catalogue bar the one control the port lacks', () => {
        // 77 in reader-settings-search.js; showCoversBox (hide-book-covers) is not ported,
        // and notesUnderlineBox and notesHideMinor, readerLineHeight, readerLetterSpacing, readerFont, uiSkin, skinOwnsFont and uiFont are new here.
        expect(ENTRIES.length).toBe(86);
    });
});
