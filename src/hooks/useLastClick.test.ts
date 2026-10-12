import { describe, expect, it } from 'vitest';
import { lastClickLineGeometry } from './useLastClick';

describe('lastClickLineGeometry', () => {
    const pc = { top: 100, left: 50, right: 650, width: 600 };

    it('converts screen coordinates to the page own, unscaled space', () => {
        // Page drawn at half size: offsetWidth 1200 shown as 600 wide
        const first = { top: 160, left: 80, right: 400, width: 320 };
        const g = lastClickLineGeometry(pc, 1200, first, 500);
        expect(g.top).toBe((160 - 100) / 0.5 - 1);
        expect(g.left).toBe((80 - 50) / 0.5);
        expect(g.width).toBe((500 - 80) / 0.5);
    });

    it('is a plain offset at 1:1', () => {
        const first = { top: 130, left: 70, right: 300, width: 230 };
        expect(lastClickLineGeometry(pc, 600, first, 614)).toEqual({ top: 29, left: 20, width: 544 });
    });

    it('never draws a rule shorter than 40px', () => {
        const first = { top: 130, left: 600, right: 610, width: 10 };
        expect(lastClickLineGeometry(pc, 600, first, 605).width).toBe(40);
    });

    it('treats a page with no layout width as unscaled', () => {
        const first = { top: 110, left: 60, right: 100, width: 40 };
        expect(lastClickLineGeometry(pc, 0, first, 200).left).toBe(10);
    });
});
