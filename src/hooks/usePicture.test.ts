import { describe, expect, it } from 'vitest';
import { isDirectImageUrl, pictureQueryFor } from './usePicture';

describe('pictureQueryFor', () => {
    it('puts the book title in front of a short subject', () => {
        expect(pictureQueryFor('Kristin Ortega', 'Altered Carbon')).toBe('Altered Carbon Kristin Ortega');
    });

    it('leaves a whole sentence (more than six words) alone', () => {
        const sentence = 'She walked into the bar and ordered a drink';
        expect(pictureQueryFor(sentence, 'Altered Carbon')).toBe(sentence);
    });

    it('does not repeat a title the subject already contains', () => {
        expect(pictureQueryFor('the Altered Carbon cover', 'Altered Carbon')).toBe('the Altered Carbon cover');
        expect(pictureQueryFor('altered carbon', 'Altered Carbon')).toBe('altered carbon');
    });

    it('copes with no title, no subject, and caps at 200 characters', () => {
        expect(pictureQueryFor('Kovacs', '')).toBe('Kovacs');
        expect(pictureQueryFor('   ', 'Altered Carbon')).toBe('');
        expect(pictureQueryFor('x'.repeat(300), 'T')).toHaveLength(200);
    });
});

describe('isDirectImageUrl', () => {
    it('accepts only a bare https address', () => {
        expect(isDirectImageUrl('https://example.org/a.jpg')).toBe(true);
        expect(isDirectImageUrl('http://example.org/a.jpg')).toBe(false);
        expect(isDirectImageUrl('https://example.org/a.jpg and more')).toBe(false);
        expect(isDirectImageUrl('Kovacs')).toBe(false);
    });
});
