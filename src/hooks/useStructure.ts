/**
 * Structure panel data (port of reader-structure.js): where the book's parts
 * actually are, worked out at import from the book's own text
 * (utils/book-structure.js, served from /api/books/:id/structure). Fetched on
 * first open, not at book load — most sessions never open the panel, and the
 * record is the whole chapter list.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../lib/api';
import type { BookStructure } from '../lib/types';

interface Args {
    bookId: string;
    open: boolean;
    /** (at, unit) -> the reader jumps there. */
    onNavigate: (at: number, unit: 'page' | 'section') => void;
}

export function useStructure({ bookId, open, onNavigate }: Args) {
    const [data, setData] = useState<BookStructure | null>(null);
    const [loaded, setLoaded] = useState(false);
    const loading = useRef(false);

    useEffect(() => {
        setData(null);
        setLoaded(false);
        loading.current = false;
    }, [bookId]);

    useEffect(() => {
        if (!open || loaded || loading.current || !bookId) return;
        loading.current = true;
        API.getStructure(bookId)
            .then((d) => setData(d))
            .catch((err) => console.warn('Could not load book structure:', err))
            .finally(() => {
                loading.current = false;
                setLoaded(true);
            });
    }, [open, loaded, bookId]);

    const go = useCallback(
        (at: number) => {
            if (!Number.isFinite(at)) return;
            onNavigate(at, data?.unit || 'page');
        },
        [onNavigate, data],
    );

    return { data, loaded, go };
}

export type StructureController = ReturnType<typeof useStructure>;
