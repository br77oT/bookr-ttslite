import { describe, expect, it } from 'vitest';
import { REMOTE_SPEEDS, normalizeVolume, snapSpeed } from './remote';

describe('snapSpeed', () => {
    it('keeps listed steps and snaps others to the nearest', () => {
        for (const s of REMOTE_SPEEDS) expect(snapSpeed(s)).toBe(s);
        expect(snapSpeed(1.1)).toBe(1);
        expect(snapSpeed(1.2)).toBe(1.25);
        expect(snapSpeed(2.3)).toBe(2.5);
        expect(snapSpeed(9)).toBe(4);
        expect(snapSpeed('1.5')).toBe(1.5);
    });
    it('rejects bad input', () => {
        expect(() => snapSpeed(0)).toThrow('bad speed');
        expect(() => snapSpeed('x')).toThrow('bad speed');
        expect(() => snapSpeed(-1)).toThrow();
    });
});

describe('normalizeVolume', () => {
    it('accepts 0–1 and 0–100, clamped', () => {
        expect(normalizeVolume(0.5)).toBe(0.5);
        expect(normalizeVolume(50)).toBe(0.5);
        expect(normalizeVolume(150)).toBe(1);
        expect(normalizeVolume(-3)).toBe(0);
        expect(normalizeVolume(1)).toBe(1);
    });
    it('rejects NaN', () => {
        expect(() => normalizeVolume('loud')).toThrow('bad volume');
    });
});
