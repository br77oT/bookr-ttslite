import { describe, expect, it } from 'vitest';
import { badgeCenter, coverFit, faviconSourceFor, FAVICON_BADGE, FAVICON_SIZE } from './favicon';

describe('coverFit', () => {
    it('scales a tall cover to fill the width and crops it centred', () => {
        const f = coverFit(64, 100, 150);
        expect(f.scale).toBeCloseTo(0.64);
        expect(f.w).toBeCloseTo(64);
        expect(f.h).toBeCloseTo(96);
        expect(f.x).toBeCloseTo(0);
        expect(f.y).toBeCloseTo(-16);
    });

    it('scales a wide cover to fill the height', () => {
        const f = coverFit(64, 200, 100);
        expect(f.h).toBeCloseTo(64);
        expect(f.w).toBeCloseTo(128);
        expect(f.x).toBeCloseTo(-32);
        expect(f.y).toBeCloseTo(0);
    });

    it('leaves a square cover untouched', () => {
        expect(coverFit(64, 64, 64)).toEqual({ scale: 1, w: 64, h: 64, x: 0, y: 0 });
    });
});

describe('badgeCenter', () => {
    it('tucks the badge into the bottom-right corner', () => {
        const { cx, cy } = badgeCenter(FAVICON_SIZE, FAVICON_BADGE);
        expect(cx).toBe(FAVICON_SIZE - FAVICON_BADGE / 2);
        expect(cy).toBe(cx);
        expect(cx + FAVICON_BADGE / 2).toBe(FAVICON_SIZE); // flush with the edge
    });
});

describe('faviconSourceFor', () => {
    it('asks for the 360 thumb of a library cover', () => {
        expect(faviconSourceFor('/library/abc/cover.jpg')).toBe('/library/abc/cover-360.jpg');
    });
    it('leaves any other cover URL as it is', () => {
        expect(faviconSourceFor('/api/fs/cover/x.png')).toBe('/api/fs/cover/x.png');
    });
});
