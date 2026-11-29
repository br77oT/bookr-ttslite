// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CATEGORIES, NOTE_COLORS, categoryOf, newCategory, normalizeCategories, noteColor, rememberCategoryId } from './noteCategories';

describe('noteCategories', () => {
    it('nothing stored means the defaults, as copies', () => {
        const list = normalizeCategories(null);
        expect(list.map((c) => c.name)).toEqual(['Thing to remember', 'Question', 'Research item', 'Good quote', 'Pivotal idea', 'Eureka']);
        list[0].name = 'x';
        expect(DEFAULT_CATEGORIES[0].name).toBe('Thing to remember');
    });

    it('an emptied list stays empty rather than coming back as the defaults', () => {
        expect(normalizeCategories([])).toEqual([]);
    });

    it('drops malformed and duplicate entries, and mends a bad colour', () => {
        const list = normalizeCategories([{ id: 'a', name: 'A', color: '#112233' }, { id: 'a', name: 'dup', color: '#000000' }, { name: 'no id' }, null, { id: 'b', name: 'B', color: 'red' }]);
        expect(list).toEqual([
            { id: 'a', name: 'A', color: '#112233' },
            { id: 'b', name: 'B', color: NOTE_COLORS[NOTE_COLORS.length - 1] },
        ]);
    });

    it('a new category takes the first swatch not in use', () => {
        const c = newCategory([{ id: 'a', name: 'A', color: NOTE_COLORS[0].toUpperCase() }], 'N', 36);
        expect(c).toEqual({ id: 'c10', name: 'N', color: NOTE_COLORS[1] });
    });

    it('"Remember this" finds its category, by id or by name, or puts the default back', () => {
        expect(rememberCategoryId(DEFAULT_CATEGORIES).id).toBe('remember');
        const renamed = [{ id: 'c1', name: 'To remember', color: '#000000' }];
        expect(rememberCategoryId(renamed)).toEqual({ id: 'c1', list: renamed });
        const back = rememberCategoryId([{ id: 'q', name: 'Question', color: '#000000' }]);
        expect(back.id).toBe('remember');
        expect(back.list.map((c) => c.id)).toEqual(['q', 'remember']);
    });

    it("a note's own colour wins, then its category's, then none", () => {
        const list = [{ id: 'q', name: 'Question', color: '#f76b15' }];
        expect(noteColor({ category: 'q', color: '#123456' }, list)).toBe('#123456');
        expect(noteColor({ category: 'q' }, list)).toBe('#f76b15');
        expect(noteColor({ category: 'gone' }, list)).toBeNull();
        expect(noteColor({}, list)).toBeNull();
        expect(categoryOf({ category: 'gone' }, list)).toBeNull();
    });
});

describe('syncing the list with the account', () => {
    const setup = async (prefs: Record<string, unknown>) => {
        vi.resetModules();
        localStorage.clear();
        const save = vi.fn(() => Promise.resolve({}));
        vi.doMock('./api', () => ({ API: { getPreferences: () => Promise.resolve(prefs), savePreferences: save } }));
        const mod = await import('./noteCategories');
        return { mod, save };
    };
    const flush = () => new Promise((r) => setTimeout(r, 0));

    afterEach(() => {
        vi.useRealTimers();
        vi.doUnmock('./api');
    });

    it("adopts the account's list", async () => {
        const { mod } = await setup({ noteCategories: [{ id: 'x', name: 'X', color: '#123456' }] });
        mod.syncCategoriesDown();
        await flush();
        expect(mod.loadCategories()).toEqual([{ id: 'x', name: 'X', color: '#123456' }]);
    });

    it('an edit made before the answer arrives wins, and goes up', async () => {
        const { mod, save } = await setup({ noteCategories: [{ id: 'x', name: 'X', color: '#123456' }] });
        vi.useFakeTimers();
        mod.syncCategoriesDown();
        mod.saveCategories([{ id: 'y', name: 'Y', color: '#654321' }]);
        await vi.runAllTimersAsync();
        expect(mod.loadCategories()).toEqual([{ id: 'y', name: 'Y', color: '#654321' }]);
        expect(save).toHaveBeenLastCalledWith({ noteCategories: [{ id: 'y', name: 'Y', color: '#654321' }] });
    });

    it("an account with no list is given this browser's, but not the bare defaults", async () => {
        const { mod, save } = await setup({});
        vi.useFakeTimers();
        mod.syncCategoriesDown();
        await vi.runAllTimersAsync();
        expect(save).not.toHaveBeenCalled();

        const again = await setup({});
        localStorage.setItem('note-categories', JSON.stringify([{ id: 'z', name: 'Z', color: '#000000' }]));
        again.mod.syncCategoriesDown();
        await vi.runAllTimersAsync();
        expect(again.save).toHaveBeenCalledWith({ noteCategories: [{ id: 'z', name: 'Z', color: '#000000' }] });
    });
});
