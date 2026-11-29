import { vi } from 'vitest';

// jsdom ships no media pipeline, so HTMLMediaElement.play/pause/load throw
// "Not implemented" and flood the test output. The player's logic under test is
// the segmentation and settings maths, not playback, so stub them out.
// Setup files run for every test file, including the pure-logic ones that opt
// out of jsdom entirely — so there may be no DOM here at all.
if (typeof window !== 'undefined' && window.HTMLMediaElement) {
    Object.defineProperties(window.HTMLMediaElement.prototype, {
        play: { configurable: true, value: vi.fn(() => Promise.resolve()) },
        pause: { configurable: true, value: vi.fn() },
        load: { configurable: true, value: vi.fn() },
    });
}
