// @vitest-environment jsdom
// Smoke test: the Files page mounts against a stubbed library backend,
// shows the folder it was given and the indexed roots, and wires ?embed=1
// to the <html> class the flyout CSS keys on.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BrowsePage from './BrowsePage';

const listing = {
    root: '/books',
    path: '/books/sub',
    parent: '/books',
    dirs: [{ name: 'deeper', path: '/books/sub/deeper' }],
    files: [
        { name: 'one.epub', path: '/books/sub/one.epub', ext: 'epub', size: 2048, created: '2026-01-01T00:00:00Z', tags: ['x'], imported: null, coverUrl: null },
        { name: 'two.pdf', path: '/books/sub/two.pdf', ext: 'pdf', size: 10, tags: [], imported: { id: 'b2', title: 'Two', coverUrl: null }, coverUrl: null },
    ],
    vocab: ['x', 'y'],
};
const roots = { roots: [{ path: '/books', name: 'books', dirs: 3, files: 12, builtAt: '2026-01-01T00:00:00Z', watched: true }] };

function stubFetch() {
    return vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
        if (url.includes('/api/fs/list')) return json(listing);
        if (url.includes('/api/fs/indexes')) return json(roots);
        if (url.includes('/api/library')) return json([]);
        if (url.includes('/api/collections')) return json([]);
        if (url.includes('/api/dropbox/status')) return json({ configured: false, connected: false });
        if (url.includes('/api/jobs')) return json({ jobs: [] });
        return json({}, 404);
    });
}

const flush = () => act(async () => {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
});

describe('BrowsePage', () => {
    let root: Root;
    let host: HTMLDivElement;
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        vi.stubGlobal('fetch', stubFetch());
        vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        host.remove();
        vi.unstubAllGlobals();
        localStorage.clear();
    });

    it('renders the folder, its entries and the indexed roots', async () => {
        await act(async () => {
            root.render(
                <MemoryRouter initialEntries={['/browse?path=%2Fbooks%2Fsub']}>
                    <BrowsePage />
                </MemoryRouter>,
            );
        });
        await flush();
        expect(document.body.classList.contains('page-browse')).toBe(true);
        expect(document.documentElement.classList.contains('embed')).toBe(false);
        const names = Array.from(host.querySelectorAll('.entry-name')).map((el) => el.textContent);
        expect(names).toEqual(['..', 'deeper', 'one.epub', 'two.pdf']);
        expect(host.querySelector('.entry-badge.badge-imported')?.textContent).toBe('In library');
        expect(host.querySelector('.entry-badge.badge-new')?.textContent).toBe('Click to import');
        expect(host.querySelector('.index-item-name')?.textContent).toContain('books');
        expect(host.querySelector('.crumb-current')?.textContent).toBe('sub');
        expect(Array.from(host.querySelectorAll('#tagFilter option')).map((o) => (o as HTMLOptionElement).value)).toEqual(['', ' untagged', 'x']);
        expect(host.querySelector('.topnav')).not.toBeNull();
    });

    it('embed mode strips the chrome and flags <html>', async () => {
        await act(async () => {
            root.render(
                <MemoryRouter initialEntries={['/browse?embed=1']}>
                    <BrowsePage />
                </MemoryRouter>,
            );
        });
        await flush();
        expect(document.documentElement.classList.contains('embed')).toBe(true);
        expect(host.querySelector('.topnav')).toBeNull();
        expect(host.querySelectorAll('.entry-name').length).toBe(4);
    });
});
