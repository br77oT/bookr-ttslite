// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({
    API: {
        savePreferences: vi.fn(() => Promise.resolve({})),
        getPreferences: vi.fn(() => Promise.resolve({})),
    },
}));

async function load() {
    vi.resetModules();
    return import('./prefs');
}

describe('book-grid preferences', () => {
    beforeEach(() => {
        document.cookie = 'bkr_uid=3';
        localStorage.clear();
        document.documentElement.className = '';
    });

    it('stores on/off through the per-user store and mirrors the class on <html>', async () => {
        const { FillCovers, LiteBooks } = await load();
        expect(FillCovers.get()).toBe(true); // default on
        expect(LiteBooks.get()).toBe(false);
        LiteBooks.set(true);
        expect(localStorage.getItem('u3:books-lite')).toBe('1');
        expect(document.documentElement.classList.contains('lite-books')).toBe(true);
        LiteBooks.toggle();
        expect(document.documentElement.classList.contains('lite-books')).toBe(false);
    });

    it('a choice puts <cls>-<value> on <html> and honours the legacy boolean key', async () => {
        localStorage.setItem('u3:shelf-spine-covers', '1');
        const { SpineArt } = await load();
        expect(SpineArt.get()).toBe('cover');
        SpineArt.set('tile');
        expect(document.documentElement.classList.contains('spine-art-tile')).toBe(true);
        expect(document.documentElement.classList.contains('spine-art-cover')).toBe(false);
    });

    it('Strips and Columns are exclusive: Columns wins when both are stored', async () => {
        localStorage.setItem('u3:shelf-flyout-strips', '1');
        localStorage.setItem('u3:shelf-flyout-columns', '1');
        const { ShelfStrips, ShelfColumns, initPrefs } = await load();
        initPrefs();
        expect(ShelfColumns.get()).toBe(true);
        expect(ShelfStrips.get()).toBe(false);
        expect(document.documentElement.classList.contains('shelf-columns')).toBe(true);
        expect(document.documentElement.classList.contains('shelf-strips')).toBe(false);
    });

    it('turning one of the pair on turns the other off', async () => {
        const { ShelfStrips, ShelfColumns } = await load();
        ShelfColumns.set(true);
        ShelfStrips.set(true);
        expect(ShelfColumns.get()).toBe(false);
        expect(ShelfStrips.get()).toBe(true);
        ShelfColumns.set(true);
        expect(ShelfStrips.get()).toBe(false);
    });

    it('syncDown only fills in when the device has no value', async () => {
        const { API } = await import('./api');
        (API.getPreferences as ReturnType<typeof vi.fn>).mockResolvedValue({ liteBooks: true, hoverPreview: false });
        const { LiteBooks, HoverPreview } = await load();
        LiteBooks.set(false); // device has chosen
        HoverPreview.syncDown();
        LiteBooks.syncDown();
        await new Promise((r) => setTimeout(r, 0));
        expect(HoverPreview.get()).toBe(false); // inherited
        expect(LiteBooks.get()).toBe(false); // device kept its own
    });
});
