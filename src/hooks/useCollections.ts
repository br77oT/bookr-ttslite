// The collections store: one module-level copy of my collections (and the
// ones shared with me) that the dock, drawer, side panel, pills and the
// collection page all read through `useCollections()`. Port of the stateful
// half of public/js/collections.js.
//
// The grid filter is the `?collection=` search param (as in the original,
// which mirrored it with replaceState), so a link into a collection works
// and the dock's active row follows the URL. Dock / panel / hidden state is
// remembered under `<store>-coll-*` keys, the store being
// <body data-coll-store> — 'library' on the library page, 'page' on a
// collection's own page.
//
// Every change dispatches `collections:changed` on document, as before, for
// code outside React; a file imported from the drawer dispatches
// `collections:book-imported` with the new book so the library reloads.

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router-dom';
import { API } from '../lib/api';
import { collKey, deleteConfirm, sortCollections, visibleCollections } from '../lib/collections';
import { store } from '../lib/storage';
import type { BookSummary, Collection, CollectionTask, SharedCollection } from '../lib/types';
import { confirmDialog } from '../lib/dialog';
import { appToast } from '../lib/toast';

export interface CollState {
    /** Every collection, hidden ones included, in dock order. */
    all: Collection[];
    shared: SharedCollection[];
    loaded: boolean;
    showHidden: boolean;
    dockOpen: boolean;
    panelOpen: boolean;
    /** The collection open in the detail drawer. */
    detailId: number | null;
    /** The full create form is showing in the dock. */
    createOpen: boolean;
    /** Books dropped on "New collection", added once it exists. */
    pending: string[];
}

let state: CollState = {
    all: [],
    shared: [],
    loaded: false,
    showHidden: false,
    dockOpen: true,
    panelOpen: false,
    detailId: null,
    createOpen: false,
    pending: [],
};

const listeners = new Set<() => void>();

function set(patch: Partial<CollState>) {
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
}

const getSnapshot = () => state;

function announce() {
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('collections:changed'));
}

// Per-page remembered state. Read again whenever the page (store prefix) changes.
let prefsFor: string | null = null;
function readPrefs() {
    const key = collKey('');
    if (prefsFor === key) return;
    prefsFor = key;
    set({
        showHidden: store.get(collKey('hidden')) === 'true',
        dockOpen: store.get(collKey('dock')) !== 'false',
        panelOpen: store.get(collKey('panel')) === 'true',
    });
}

export function byId(id: number | null | undefined): Collection | null {
    return (id && state.all.find((c) => c.id === id)) || null;
}

function replace(updated: Collection) {
    const all = state.all.slice();
    const i = all.findIndex((c) => c.id === updated.id);
    if (i >= 0) all[i] = updated;
    else all.push(updated);
    set({ all: sortCollections(all) });
}

function changed() {
    announce();
}

const fail = (err: unknown) => appToast('Error: ' + (err as Error).message);

// ---- toast (the dock's own small pill, styled by collections.css) ----------

let toastEl: HTMLDivElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function collToast(msg: string) {
    if (typeof document === 'undefined') return;
    if (!toastEl) {
        toastEl = document.createElement('div');
        toastEl.className = 'coll-toast';
        document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl?.classList.remove('show'), 2200);
}

// ---- loading ---------------------------------------------------------------

let loading: Promise<void> | null = null;

async function load() {
    let all: Collection[] = [];
    let shared: SharedCollection[] = [];
    try {
        all = sortCollections(await API.getCollections());
    } catch (err) {
        console.error('Failed to load collections:', err);
    }
    try {
        shared = await API.getSharedCollections();
    } catch {
        shared = [];
    }
    set({ all, shared, loaded: true });
    announce();
}

/** Fetch once per app; later calls return the same promise. */
export function ensureLoaded(): Promise<void> {
    if (!loading) loading = load();
    return loading;
}

/** Refetch after the server changed something behind our back. */
export function reload(): Promise<void> {
    loading = load();
    return loading;
}

// ---- actions ---------------------------------------------------------------

export const collActions = {
    async addBooks(id: number, ids: string[] = [], paths: string[] = []) {
        const c = byId(id);
        if (!c) return null;
        ids = ids.filter(Boolean);
        paths = paths.filter(Boolean);
        if (!ids.length && !paths.length) return null;
        try {
            const r = await API.addToCollection(String(id), { bookIds: ids, paths });
            replace(r.collection);
            changed();
            collToast(r.added ? `Added ${r.added} to “${c.name}”` : `Already in “${c.name}”`);
            return r;
        } catch (err) {
            fail(err);
            return null;
        }
    },

    async removeBooks(id: number, ids: string[] = [], paths: string[] = []) {
        try {
            const r = await API.removeFromCollection(String(id), { bookIds: ids, paths });
            replace(r.collection);
            changed();
            return r;
        } catch (err) {
            fail(err);
            return null;
        }
    },

    async create(fields: Partial<Collection>) {
        try {
            const c = await API.createCollection(fields);
            replace(c);
            changed();
            return c;
        } catch (err) {
            fail(err);
            return null;
        }
    },

    async update(id: number, patch: Partial<Collection>) {
        try {
            replace(await API.updateCollection(String(id), patch));
            changed();
        } catch (err) {
            fail(err);
        }
    },

    /** Asks first. Resolves true when the collection is gone. */
    async destroy(id: number) {
        const c = byId(id);
        if (!c) return false;
        if (!await confirmDialog(deleteConfirm(c))) return false;
        try {
            await API.deleteCollection(String(id));
            set({ all: state.all.filter((x) => x.id !== id), detailId: state.detailId === id ? null : state.detailId });
            changed();
            return true;
        } catch (err) {
            fail(err);
            return false;
        }
    },

    async setNote(id: number, bookId: string, note: string) {
        try {
            replace(await API.setCollectionNote(String(id), bookId, note));
            changed();
        } catch (err) {
            fail(err);
        }
    },

    async addTask(id: number, task: { title: string; dueDate: string | null }) {
        try {
            replace(await API.addCollectionTask(String(id), task));
            changed();
            return true;
        } catch (err) {
            fail(err);
            return false;
        }
    },

    async updateTask(id: number, tid: number, patch: Partial<CollectionTask>) {
        try {
            replace(await API.updateCollectionTask(String(id), String(tid), patch));
            changed();
        } catch (err) {
            fail(err);
        }
    },

    async deleteTask(id: number, tid: number) {
        try {
            replace(await API.deleteCollectionTask(String(id), String(tid)));
            changed();
        } catch (err) {
            fail(err);
        }
    },

    /** Import a file item as a book. The server swaps the item for the book; the library needs the new book too. */
    async importFile(path: string) {
        try {
            const data = await API.importFile(path);
            document.dispatchEvent(new CustomEvent<BookSummary>('collections:book-imported', { detail: data.book }));
            await reload();
            return true;
        } catch (err) {
            fail(err);
            return false;
        }
    },

    // -- dock / create form --

    /** Show the full create form; books dropped on "new" wait in `pending`. */
    openCreate(ids?: string[]) {
        collActions.setDockOpen(true);
        const pending = ids && ids.length ? [...new Set([...state.pending, ...ids])] : state.pending;
        set({ createOpen: true, pending });
    },
    closeCreate() {
        set({ createOpen: false, pending: [] });
    },
    /** The quick box and the full form both end here. */
    async submitCreate(fields: Partial<Collection>) {
        const ids = state.pending.slice();
        const c = await collActions.create(fields);
        if (!c) return null;
        collActions.closeCreate();
        if (ids.length) await collActions.addBooks(c.id, ids);
        else collToast(`Created “${c.name}” — drag books onto it`);
        return c;
    },
    setDockOpen(open: boolean) {
        store.set(collKey('dock'), String(open));
        set({ dockOpen: open });
    },
    setShowHidden(on: boolean) {
        store.set(collKey('hidden'), String(on));
        set({ showHidden: on });
    },
    setPanelOpen(open: boolean) {
        store.set(collKey('panel'), String(open));
        set({ panelOpen: open });
    },

    // -- drawer --

    openDetail(id: number) {
        if (!byId(id)) return;
        set({ detailId: id });
    },
    closeDetail() {
        set({ detailId: null });
    },
};

// ---- the hook ---------------------------------------------------------------

export interface CollectionsApi extends CollState {
    /** The collection the grid is filtered to (from `?collection=`), or null. */
    current: number | null;
    currentCollection: Collection | null;
    /** Book ids in the current collection, or null when there is no filter. */
    memberIds: Set<string> | null;
    /** File paths in the current collection (browse page), or null. */
    memberPaths: Set<string> | null;
    /** Hidden excluded unless shown (the current one always included). */
    list: Collection[];
    setCurrent: (id: number | null) => void;
    byId: (id: number | null | undefined) => Collection | null;
    actions: typeof collActions;
    reload: () => Promise<void>;
}

export function useCollections(): CollectionsApi {
    const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    const [searchParams, setSearchParams] = useSearchParams();

    useEffect(() => {
        readPrefs();
        void ensureLoaded();
    }, []);

    const fromUrl = parseInt(searchParams.get('collection') || '', 10);
    const currentCollection = useMemo(() => (fromUrl ? s.all.find((c) => c.id === fromUrl) || null : null), [s.all, fromUrl]);
    const current = currentCollection ? currentCollection.id : null;

    const setCurrent = useCallback(
        (id: number | null) => {
            const p = new URLSearchParams(searchParams);
            if (id && byId(id)) p.set('collection', String(id));
            else p.delete('collection');
            setSearchParams(p, { replace: true });
        },
        [searchParams, setSearchParams],
    );

    const memberIds = useMemo(() => (currentCollection ? new Set(currentCollection.bookIds) : null), [currentCollection]);
    const memberPaths = useMemo(
        () => (currentCollection ? new Set((currentCollection.files || []).map((f) => f.path)) : null),
        [currentCollection],
    );
    const list = useMemo(() => visibleCollections(s.all, s.showHidden, current), [s.all, s.showHidden, current]);

    return {
        ...s,
        current,
        currentCollection,
        memberIds,
        memberPaths,
        list,
        setCurrent,
        byId,
        actions: collActions,
        reload,
    };
}
