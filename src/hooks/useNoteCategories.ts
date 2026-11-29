import { useCallback, useEffect, useState } from 'react';
import { NOTE_CATEGORIES_EVENT, loadCategories, saveCategories, syncCategoriesDown, type NoteCategory } from '../lib/noteCategories';

/** The category list, kept in step with every other panel that edits it. */
export function useNoteCategories() {
    const [categories, setCategories] = useState<NoteCategory[]>(loadCategories);
    useEffect(() => {
        syncCategoriesDown();
        const onChange = (e: Event) => setCategories((e as CustomEvent<NoteCategory[]>).detail ?? loadCategories());
        document.addEventListener(NOTE_CATEGORIES_EVENT, onChange);
        return () => document.removeEventListener(NOTE_CATEGORIES_EVENT, onChange);
    }, []);
    const save = useCallback((next: NoteCategory[]) => {
        setCategories(next);
        saveCategories(next);
    }, []);
    return { categories, save };
}
