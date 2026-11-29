import { describe, expect, it } from 'vitest';
import { displayTitle, recaseAllCaps, shortTitle } from './titles';

describe('displayTitle', () => {
    it('drops parenthesised and bracketed groups, including nested ones', () => {
        expect(displayTitle('Dune (Dune #1) [Z-Library]')).toBe('Dune');
        expect(displayTitle('Title (outer (inner)) end')).toBe('Title end');
    });

    it('falls back to the raw title when everything was bracketed', () => {
        expect(displayTitle('(only this)')).toBe('(only this)');
    });

    it('re-cases shouted titles while keeping acronyms and numerals', () => {
        expect(displayTitle('THE ART OF WAR II')).toBe('The Art of War II');
        expect(displayTitle('LEARNING SQL FOR 3D')).toBe('Learning SQL for 3D');
    });

    it('only re-cases the shouted segment of a title with a subtitle', () => {
        expect(displayTitle('SHOUTED TITLE: quiet subtitle')).toBe('Shouted Title: quiet subtitle');
    });

    it('trims trailing separators left by a removed group', () => {
        expect(displayTitle('Dune: (a novel)')).toBe('Dune');
    });

    it('handles empty input', () => {
        expect(displayTitle(null)).toBe('');
        expect(displayTitle(undefined)).toBe('');
    });
});

describe('recaseAllCaps', () => {
    it('leaves mixed-case and short segments alone', () => {
        expect(recaseAllCaps('Mixed Case')).toBe('Mixed Case');
        expect(recaseAllCaps('ABC')).toBe('ABC');
    });

    it("capitalises after apostrophes in O'Brien style names", () => {
        expect(recaseAllCaps("O'BRIEN AND SONS")).toBe("O'Brien and Sons");
    });
});

describe('shortTitle', () => {
    it('keeps the part before the first subtitle separator', () => {
        expect(shortTitle('Dune: The Sequel')).toBe('Dune');
        expect(shortTitle('Dune; The Sequel')).toBe('Dune');
        expect(shortTitle('Dune — The Sequel')).toBe('Dune');
    });

    it('does not split on " - " (a quirk kept from the original regex, which wants a second space)', () => {
        expect(shortTitle('Dune - The Sequel')).toBe('Dune - The Sequel');
    });

    it('does not split very short heads', () => {
        expect(shortTitle('A: B C')).toBe('A: B C');
    });

    it('returns the display title when there is no subtitle', () => {
        expect(shortTitle('Plain Title (ed.)')).toBe('Plain Title');
    });
});
