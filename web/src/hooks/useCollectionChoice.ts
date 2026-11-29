/**
 * The chosen collection in the reader, shared by the Collections flyout and
 * the Books flyout's Collections column. The choice lives in the address
 * (?collection=<id>): a reload or a shared link comes back to it, and every
 * book link in those flyouts carries it along. Mirrored to localStorage
 * (`reader-collection`) for the pages that read it from there.
 *
 * The collection list itself is loaded fresh on every flyout opening — a
 * collection changed on another page shows up — and shared between the two.
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { API } from '../lib/api';
import type { Collection } from '../lib/types';

function readUrl(): number | null {
    if (typeof location === 'undefined') return null;
    return parseInt(new URLSearchParams(location.search).get('collection') || '', 10) || null;
}

let collectionId: number | null = readUrl();
let collections: Collection[] | null = null;
let failed = false;
let inflight: Promise<Collection[] | null> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
};

function writeUrl(id: number | null) {
    const url = new URL(location.href);
    if (id) url.searchParams.set('collection', String(id));
    else url.searchParams.delete('collection');
    history.replaceState(history.state, '', url);
}

/** Pick a collection; picking the chosen one again clears the choice. */
export function selectCollection(id: number) {
    collectionId = id === collectionId ? null : id;
    writeUrl(collectionId);
    try {
        if (collectionId) localStorage.setItem('reader-collection', String(collectionId));
        else localStorage.removeItem('reader-collection');
    } catch {
        /* private mode */
    }
    emit();
}

/** GET /api/collections; concurrent callers share one request. */
export function loadCollections(): Promise<Collection[] | null> {
    if (!inflight) {
        inflight = API.getCollections()
            .then((list) => {
                collections = list;
                failed = false;
                return list;
            })
            .catch(() => {
                failed = true;
                return collections;
            })
            .finally(() => {
                inflight = null;
                emit();
            });
    }
    return inflight;
}

const snapshot = () => collectionId;
const listSnapshot = () => collections;
const failedSnapshot = () => failed;

export function useCollectionChoice({ load = false }: { load?: boolean } = {}) {
    const id = useSyncExternalStore(subscribe, snapshot, snapshot);
    const list = useSyncExternalStore(subscribe, listSnapshot, listSnapshot);
    const loadFailed = useSyncExternalStore(subscribe, failedSnapshot, failedSnapshot);

    // Fresh each opening (the caller mounts on open)
    useEffect(() => {
        if (load) void loadCollections();
    }, [load]);

    const chosen = list?.find((c) => c.id === id) || null;
    const select = useCallback((cid: number) => selectCollection(cid), []);
    return { collectionId: id, collections: list, loadFailed, chosen, select, reload: loadCollections };
}
