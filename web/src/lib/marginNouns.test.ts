import { describe, expect, it } from 'vitest';
import { LINE, PER_LINE, PER_SENTENCE, capitalized, clean, extractNames, isStopword, namesIn, rowsFor, visibleItems, vouchedWords } from './marginNouns';

describe('clean', () => {
    it('strips surrounding punctuation and quotes', () => {
        expect(clean('“Mara,”')).toBe('Mara');
        expect(clean('(Vega).')).toBe('Vega');
        expect(clean('[NASA]')).toBe('NASA');
    });

    it('keeps the apostrophe inside a name but drops a possessive s', () => {
        expect(clean("O'Brien")).toBe("O'Brien");
        expect(clean("Sarah's")).toBe('Sarah');
        expect(clean('Sarah’s')).toBe('Sarah');
    });

    it('drops a footnote marker run into the word', () => {
        expect(clean('America.16')).toBe('America');
    });

    it('handles empty input', () => {
        expect(clean('')).toBe('');
        expect(clean(null)).toBe('');
    });
});

describe('capitalized', () => {
    it('wants a capital at the front and at least two letters', () => {
        expect(capitalized('Mara')).toBe(true);
        expect(capitalized('mara')).toBe(false);
        expect(capitalized('A')).toBe(false);
    });

    it('allows short acronyms but not shouted words', () => {
        expect(capitalized('NASA')).toBe(true);
        expect(capitalized('MCP')).toBe(true);
        expect(capitalized('SHOUTING')).toBe(true); // 8 letters, still an acronym
        expect(capitalized('SHOUTINGS')).toBe(false);
    });
});

describe('isStopword', () => {
    it('is case-insensitive and normalises curly apostrophes', () => {
        expect(isStopword('The')).toBe(true);
        expect(isStopword('the')).toBe(true);
        expect(isStopword('Don’t')).toBe(true);
        expect(isStopword('Mara')).toBe(false);
    });
});

describe('vouchedWords', () => {
    it('collects capitals seen away from a sentence start, minus stopwords', () => {
        const v = vouchedWords([
            ['Mara', 'met', 'Kovacs', 'in', 'The', 'city.'],
            ['Kovacs', 'left.'],
        ]);
        expect(v.has('kovacs')).toBe(true);
        expect(v.has('mara')).toBe(false); // only ever opened a sentence
        expect(v.has('the')).toBe(false);
    });
});

describe('namesIn', () => {
    const none = new Set<string>();

    it('takes runs of capitalised tokens as one name', () => {
        expect(namesIn('She met Mara Vega in Baton Rouge.'.split(' '), none)).toEqual(['Mara Vega', 'Baton Rouge']);
        // "New" is grammar as often as it is a name, so it is a stopword and
        // "New Orleans" reads as "Orleans" — the same trade the original makes.
        expect(namesIn('She flew to New Orleans.'.split(' '), none)).toEqual(['Orleans']);
    });

    it('drops a sentence-opening capital unless vouched for', () => {
        expect(namesIn('Perhaps Mara knew.'.split(' '), none)).toEqual(['Mara']);
        expect(namesIn('Chemically alert, I waited.'.split(' '), none)).toEqual([]);
        expect(namesIn('Kovacs waited.'.split(' '), new Set(['kovacs']))).toEqual(['Kovacs']);
    });

    it('lets a second capital vouch for the opening word', () => {
        expect(namesIn('Takeshi Kovacs said nothing.'.split(' '), none)).toEqual(['Takeshi Kovacs']);
    });

    it('folds a title into the name after it and drops a lone title', () => {
        expect(namesIn('He asked Dr. Elias Moss.'.split(' '), none)).toEqual(['Elias Moss']);
        expect(namesIn('He asked the Captain again.'.split(' '), none)).toEqual([]);
    });

    it('filters stopwords inside and around runs', () => {
        expect(namesIn('Then It was Mara And Vega.'.split(' '), none)).toEqual(['Mara', 'Vega']);
    });

    it('lists each name once and stops at PER_SENTENCE', () => {
        const words = 'We saw Anna with Ben and Anna then Carl and Dora.'.split(' ');
        const out = namesIn(words, none);
        expect(out).toEqual(['Anna', 'Ben', 'Carl']);
        expect(out.length).toBe(PER_SENTENCE);
    });

    it('runs neighbouring capitals together even across commas', () => {
        // Punctuation is stripped from the tokens, so a comma does not end a run.
        expect(namesIn('We saw Anna, Ben.'.split(' '), none)).toEqual(['Anna Ben']);
    });

    it('caps a run at four tokens', () => {
        expect(namesIn('At Royal Bank Of Canada Tower Plaza'.split(' '), none)).toEqual(['Royal Bank', 'Canada Tower Plaza']);
    });
});

describe('extractNames', () => {
    it('runs both passes over the chapter', () => {
        const out = extractNames(['Kovacs looked up.', 'Then Mara saw Kovacs.', 'It rained.', '']);
        expect(out).toEqual([['Kovacs'], ['Mara', 'Kovacs'], [], []]);
    });
});

describe('rowsFor', () => {
    it('merges lines closer than LINE px and keeps names unique', () => {
        const rows = rowsFor(
            [
                { top: 10, names: ['Mara'], ref: 'a' },
                { top: 10 + LINE - 1, names: ['Mara', 'Vega'], ref: 'b' },
                { top: 10 + LINE + 20, names: ['Kovacs'], ref: 'c' },
            ],
            500,
        );
        expect(rows.length).toBe(2);
        expect(rows[0].items).toEqual([
            { name: 'Mara', ref: 'a' },
            { name: 'Vega', ref: 'b' },
        ]);
        expect(rows[1].items).toEqual([{ name: 'Kovacs', ref: 'c' }]);
    });

    it('leaves out lines above or below the column', () => {
        const rows = rowsFor(
            [
                { top: -LINE - 1, names: ['Gone'], ref: 1 },
                { top: -LINE, names: ['Edge'], ref: 2 },
                { top: 100, names: ['In'], ref: 3 },
                { top: 101, names: ['Below'], ref: 4 },
            ],
            100,
        );
        expect(rows.map((r) => r.items.map((i) => i.name))).toEqual([['Edge'], ['In']]);
    });

    it('shows at most PER_LINE names on one row while the title keeps them all', () => {
        const rows = rowsFor(
            [
                { top: 0, names: ['A', 'B', 'C'], ref: 1 },
                { top: 5, names: ['D', 'E', 'F'], ref: 2 },
            ],
            100,
        );
        expect(rows.length).toBe(1);
        expect(rows[0].items.length).toBe(6);
        expect(visibleItems(rows[0]).map((i) => i.name)).toEqual(['A', 'B', 'C', 'D']);
        expect(visibleItems(rows[0]).length).toBe(PER_LINE);
    });
});
