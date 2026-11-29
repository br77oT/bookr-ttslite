import { describe, expect, it } from 'vitest';
import {
    addToCart,
    breadcrumbParts,
    fileIcon,
    folderTags,
    formatSize,
    hitLoc,
    mergeVocab,
    nextSort,
    parseCart,
    tagKey,
    UNTAGGED,
    validTagFilter,
    visibleEntries,
    withTag,
    withoutTag,
    type FsFile,
} from './browse';

const file = (name: string, extra: Partial<FsFile> = {}): FsFile => ({ name, path: '/r/' + name, ext: 'pdf', size: 1, ...extra });

describe('visibleEntries', () => {
    const current = {
        dirs: [{ name: 'b', path: '/r/b' }, { name: 'A', path: '/r/A' }],
        files: [file('zeta.pdf', { size: 5, tags: ['x'] }), file('alpha.pdf', { size: 9 }), file('mid.pdf', { size: 1, tags: ['Y'] })],
    };
    const base = { filter: '', sortBy: 'name' as const, sortDir: 1 as const, tagFilter: '', dirsOnly: false, noDirs: false };

    it('sorts dirs then files by name, case-insensitively', () => {
        const r = visibleEntries(current, null, base);
        expect(r.dirs.map((d) => d.name)).toEqual(['A', 'b']);
        expect(r.files.map((f) => f.name)).toEqual(['alpha.pdf', 'mid.pdf', 'zeta.pdf']);
    });

    it('sorts by size with direction, dirs unaffected', () => {
        const r = visibleEntries(current, null, { ...base, sortBy: 'size', sortDir: -1 });
        expect(r.files.map((f) => f.size)).toEqual([9, 5, 1]);
        expect(r.dirs.map((d) => d.name)).toEqual(['A', 'b']);
    });

    it('filters locally by name and tag while no search results exist', () => {
        const r = visibleEntries(current, null, { ...base, filter: 'y' });
        expect(r.files.map((f) => f.name)).toEqual(['mid.pdf']);
        expect(r.dirs).toEqual([]);
    });

    it('search results take over and are not re-filtered', () => {
        const search = { dirs: [], files: [file('other.pdf')] };
        const r = visibleEntries(current, search, { ...base, filter: 'zzz' });
        expect(r.files.map((f) => f.name)).toEqual(['other.pdf']);
    });

    it('applies the tag filter and the untagged sentinel', () => {
        expect(visibleEntries(current, null, { ...base, tagFilter: 'y' }).files.map((f) => f.name)).toEqual(['mid.pdf']);
        expect(visibleEntries(current, null, { ...base, tagFilter: UNTAGGED }).files.map((f) => f.name)).toEqual(['alpha.pdf']);
    });

    it('honours folders-only and hide-folders', () => {
        expect(visibleEntries(current, null, { ...base, dirsOnly: true }).files).toEqual([]);
        expect(visibleEntries(current, null, { ...base, noDirs: true }).dirs).toEqual([]);
    });
});

describe('sorting helpers', () => {
    it('nextSort reverses on repeat and resets on change', () => {
        expect(nextSort({ sortBy: 'name', sortDir: 1 }, 'name')).toEqual({ sortBy: 'name', sortDir: -1 });
        expect(nextSort({ sortBy: 'name', sortDir: -1 }, 'size')).toEqual({ sortBy: 'size', sortDir: -1 });
        expect(nextSort({ sortBy: 'size', sortDir: -1 }, 'tag')).toEqual({ sortBy: 'tag', sortDir: 1 });
    });
    it('tagKey puts untagged last', () => {
        expect(tagKey({ tags: ['b', 'A'] })).toBe('a,b');
        expect(tagKey({}) > 'zzz').toBe(true);
    });
});

describe('tags', () => {
    it('mergeVocab folds in new tags case-insensitively and sorts', () => {
        expect(mergeVocab(['beta', 'Alpha'], ['ALPHA', 'gamma'])).toEqual(['Alpha', 'beta', 'gamma']);
    });
    it('folderTags keeps the first spelling', () => {
        expect(folderTags([{ tags: ['Foo'] }, { tags: ['foo', 'bar'] }])).toEqual(['bar', 'Foo']);
    });
    it('validTagFilter drops a filter the folder lacks', () => {
        expect(validTagFilter('foo', ['Foo'])).toBe('foo');
        expect(validTagFilter('gone', ['Foo'])).toBe('');
        expect(validTagFilter(UNTAGGED, [])).toBe(UNTAGGED);
    });
    it('withTag / withoutTag are case-insensitive', () => {
        expect(withTag(['a'], ' A ')).toBeNull();
        expect(withTag(['a'], 'b')).toEqual(['a', 'b']);
        expect(withTag(['a'], '  ')).toBeNull();
        expect(withoutTag(['a', 'B'], 'b')).toEqual(['a']);
    });
});

describe('cart', () => {
    it('addToCart skips duplicates by path', () => {
        const r = addToCart([{ path: '/a', name: 'a' }], [{ path: '/a', name: 'a' }, { path: '/b', name: 'b' }]);
        expect(r.added).toBe(1);
        expect(r.cart.map((i) => i.path)).toEqual(['/a', '/b']);
    });
    it('parseCart tolerates junk', () => {
        expect(parseCart(null)).toEqual([]);
        expect(parseCart([{ path: '/a', name: 'a' }, null, 'x', {}])).toEqual([{ path: '/a', name: 'a' }]);
    });
});

describe('display helpers', () => {
    it('formatSize', () => {
        expect(formatSize(10)).toBe('10 B');
        expect(formatSize(2048)).toBe('2.0 KB');
        expect(formatSize(3 * 1024 * 1024)).toBe('3.0 MB');
    });
    it('fileIcon', () => {
        expect(fileIcon('epub')).toBe('book');
        expect(fileIcon('md')).toBe('fileText');
        expect(fileIcon('htm')).toBe('globe');
        expect(fileIcon('pdf')).toBe('file');
    });
    it('hitLoc', () => {
        expect(hitLoc({ rootName: 'Books' })).toBe('Books');
        expect(hitLoc({ rootName: 'Books', rel: 'sub/dir' })).toBe('Books/sub/dir');
    });
    it('breadcrumbParts', () => {
        expect(breadcrumbParts('/r', '/r')).toEqual([]);
        expect(breadcrumbParts('/r', '/r/a/b')).toEqual([
            { label: 'a', path: '/r/a' },
            { label: 'b', path: '/r/a/b' },
        ]);
    });
});
