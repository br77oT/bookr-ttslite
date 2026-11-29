import { useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../../lib/api';
import { escapeHtml, reEscape } from '../../lib/decorations';
import type { Chapter } from '../../lib/types';
import PanelClose from './PanelClose';

interface IndexEntry {
    chapterIndex: number;
    chapterTitle: string;
    sentenceIndex: number;
    text: string;
    textLower: string;
}

const MAX_RESULTS = 100;

/**
 * Full-text search across the whole book, entirely client-side: every chapter's
 * sentences are fetched once into an in-memory index, then matched locally.
 * The backend has no search endpoint, and a book is small enough that this is
 * instant after the first build.
 */
export default function SearchSidebar({
    open,
    bookId,
    chapters,
    onNavigate,
}: {
    open: boolean;
    bookId: string;
    chapters: Chapter[];
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
}) {
    const [query, setQuery] = useState('');
    const [debounced, setDebounced] = useState('');
    const [index, setIndex] = useState<IndexEntry[] | null>(null);
    const [activeKey, setActiveKey] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    // A ref, not state: flipping a state flag here would re-run the effect
    // below, and its cleanup would cancel the very build that just started.
    const building = useRef(false);

    useEffect(() => {
        setIndex(null);
    }, [bookId, chapters]);

    useEffect(() => {
        if (open) inputRef.current?.focus();
    }, [open]);

    // Build lazily — only once the panel is actually opened.
    useEffect(() => {
        if (!open || index || building.current || !chapters.length) return;
        building.current = true;
        let cancelled = false;
        void (async () => {
            const built: IndexEntry[] = [];
            for (let i = 0; i < chapters.length; i++) {
                if (cancelled) return;
                try {
                    const data = await API.getChapterSentences(bookId, i);
                    for (const sentence of data.sentences || []) {
                        const text = sentence.text || sentence.textForSpeech || '';
                        if (!text.trim()) continue;
                        built.push({
                            chapterIndex: i,
                            chapterTitle: chapters[i].title || `Chapter ${i + 1}`,
                            sentenceIndex: sentence.index,
                            text,
                            textLower: text.toLowerCase(),
                        });
                    }
                } catch (err) {
                    console.warn(`Failed to load sentences for chapter ${i}:`, err);
                }
            }
            building.current = false;
            if (!cancelled) setIndex(built);
        })();
        return () => {
            cancelled = true;
            building.current = false;
        };
    }, [open, index, bookId, chapters]);

    useEffect(() => {
        const t = setTimeout(() => setDebounced(query.trim()), 300);
        return () => clearTimeout(t);
    }, [query]);

    const results = useMemo(() => {
        if (!debounced || !index) return [];
        const words = debounced
            .toLowerCase()
            .split(/\s+/)
            .filter(Boolean);
        const out: IndexEntry[] = [];
        for (const entry of index) {
            if (words.every((w) => entry.textLower.includes(w))) out.push(entry);
            if (out.length >= MAX_RESULTS) break;
        }
        return out;
    }, [debounced, index]);

    /** Highlight the matched words, then truncate around the first match. */
    function highlight(text: string) {
        let result = escapeHtml(text);
        for (const word of debounced.toLowerCase().split(/\s+/).filter(Boolean)) {
            result = result.replace(new RegExp(`(${reEscape(word)})`, 'gi'), '<mark>$1</mark>');
        }
        if (result.length > 200) {
            const markIndex = result.indexOf('<mark>');
            if (markIndex > 50) result = '...' + result.substring(markIndex - 30);
            if (result.length > 200) result = result.substring(0, 200) + '...';
        }
        return result;
    }

    return (
        <aside className={`search-sidebar${open ? '' : ' hidden'}`}>
            <div className="search-header">
                <PanelClose />
                <input
                    ref={inputRef}
                    type="text"
                    className="search-input"
                    placeholder="Search book..."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') setQuery('');
                    }}
                />
                <span className="search-count">
                    {debounced ? `(${results.length}${results.length >= MAX_RESULTS ? '+' : ''})` : ''}
                </span>
            </div>
            <div className="search-results">
                {!index && chapters.length > 0 && <div className="search-loading">Building search index…</div>}
                {results.map((r) => {
                    const key = `${r.chapterIndex}:${r.sentenceIndex}`;
                    return (
                        <div
                            key={key}
                            className={`search-result-item${activeKey === key ? ' active' : ''}`}
                            onClick={() => {
                                setActiveKey(key);
                                onNavigate(r.chapterIndex, r.sentenceIndex);
                            }}
                        >
                            <div className="search-result-chapter">{r.chapterTitle}</div>
                            <div className="search-result-text" dangerouslySetInnerHTML={{ __html: highlight(r.text) }} />
                        </div>
                    );
                })}
            </div>
            {debounced && index && results.length === 0 && <p className="toc-empty">No results for &ldquo;{debounced}&rdquo;</p>}
        </aside>
    );
}
