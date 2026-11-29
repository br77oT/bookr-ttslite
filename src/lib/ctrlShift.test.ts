// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installCtrlShiftGuard } from './ctrlShift';

function press(type: 'keydown' | 'keyup', init: KeyboardEventInit) {
    const seen = vi.fn();
    document.addEventListener(type, seen);
    const e = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
    document.body.dispatchEvent(e);
    document.removeEventListener(type, seen);
    return { seen: seen.mock.calls.length > 0, prevented: e.defaultPrevented };
}

describe('installCtrlShiftGuard', () => {
    beforeAll(() => installCtrlShiftGuard());
    afterEach(() => vi.restoreAllMocks());

    it('swallows the chord whichever key completes it', () => {
        for (const key of ['Shift', 'Control']) {
            expect(press('keydown', { key, ctrlKey: true, shiftKey: true })).toEqual({ seen: false, prevented: true });
        }
    });

    it('leaves either modifier alone', () => {
        expect(press('keydown', { key: 'Control', ctrlKey: true })).toEqual({ seen: true, prevented: false });
        expect(press('keydown', { key: 'Shift', shiftKey: true })).toEqual({ seen: true, prevented: false });
    });

    it('leaves Ctrl+Shift+<key> shortcuts alone', () => {
        expect(press('keydown', { key: 'O', ctrlKey: true, shiftKey: true })).toEqual({ seen: true, prevented: false });
    });

    it('lets keyups through so held state clears', () => {
        expect(press('keyup', { key: 'Shift', ctrlKey: true })).toEqual({ seen: true, prevented: false });
    });
});
