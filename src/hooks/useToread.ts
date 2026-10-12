/**
 * To-read chapters: entries marked from the table of contents (right-click ▸
 * "Add to to-read chapters") to come back to later, across every book. The
 * list lives on the account (/api/me/toread) so it follows the reader between
 * browsers.
 *
 * The list is module state shared by every hook instance — the TOC stripe
 * and context menu, and the rail flyout — so an add in one shows in the other
 * without a refetch. `items` is null until the first fetch has answered.
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { API } from '../lib/api';
import type { ToreadItem } from '../lib/types';

let items: ToreadItem[] | null = null;
let inflight: Promise<ToreadItem[]> | null = null;
const listeners = new Set<() => void>();

function emit() {
    listeners.forEach((fn) => fn());
}
function setItems(next: ToreadItem[]) {
    items = next;
    emit();
}
function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
}
const snapshot = () => items;

/** The entry on the list for this book + href, if any. */
export function toreadFind(bookId: string, href: string, list: ToreadItem[] | null = items): ToreadItem | null {
    return (list || []).find((i) => i.bookId === bookId && i.href === href) || null;
}

/** GET the list; concurrent callers share one request. */
export function refreshToread(): Promise<ToreadItem[]> {
    if (!inflight) {
        inflight = API.getToread()
            .then((data) => {
                setItems(data.items || []);
                return items as ToreadItem[];
            })
            .finally(() => {
                inflight = null;
            });
    }
    return inflight;
}

export interface ToreadAdd {
    bookId: string;
    href: string;
    title: string;
    chapterIndex: number | null;
}

/** POST; resolves with whether the entry was new. */
export async function addToreadItem(entry: ToreadAdd): Promise<{ changed: boolean; item: ToreadItem }> {
    const data = await API.addToread(entry);
    const list = items ? [...items] : [];
    if (data.changed || !toreadFind(entry.bookId, entry.href, list)) list.unshift(data.item);
    setItems(list);
    return { changed: !!data.changed, item: data.item };
}

/** DELETE by id or item. */
export async function removeToreadItem(target: ToreadItem | string): Promise<void> {
    const id = typeof target === 'string' ? target : target.id;
    await API.removeToread(id);
    setItems((items || []).filter((i) => i.id !== id));
}

/**
 * The to-read list, shared across every consumer.
 *
 * `has(bookId, key)` takes the entry's TOC href (a string) or its chapter
 * index (a number); hrefs are the entry's identity, the chapter index is the
 * fallback when only that is known.
 */
export function useToread({ autoLoad = true }: { autoLoad?: boolean } = {}) {
    const list = useSyncExternalStore(subscribe, snapshot, snapshot);

    useEffect(() => {
        if (!autoLoad || items !== null) return;
        refreshToread().catch((err) => console.warn('Could not load the to-read chapters:', err));
    }, [autoLoad]);

    const find = useCallback((bookId: string, href: string) => toreadFind(bookId, href, list), [list]);
    const has = useCallback(
        (bookId: string, key: string | number) =>
            (list || []).some(
                (i) =>
                    i.bookId === bookId &&
                    (typeof key === 'number' ? i.chapterIndex === key || i.href === `chapter:${key}` : i.href === key),
            ),
        [list],
    );

    return {
        /** null until first fetched */
        items: list,
        loaded: list !== null,
        refresh: refreshToread,
        add: addToreadItem,
        remove: removeToreadItem,
        find,
        has,
    };
}
