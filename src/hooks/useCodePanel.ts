/**
 * useCodePanel — state for the Code sidebar (port of reader-code.js).
 *
 * The current chapter is read straight out of the DOM: the detector has
 * already tagged each line `.sentence.code-sentence`, so the panel only groups
 * contiguous tagged lines back into snippets. "Scan whole book" fetches the
 * remaining chapters and scores them with the same detector, so a snippet
 * found by the scan is one the reader would dim if you navigated to it.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { API } from '../lib/api';
import { CODE_TAGGED_EVENT, snippetsFromDom, snippetsFromHtml, type CodeSnippet } from '../lib/codeDetect';
import type { Chapter } from '../lib/types';

export interface CodeGroup {
    chapterIndex: number;
    snippets: CodeSnippet[];
}

export function useCodePanel(
    bookId: string,
    chapters: Chapter[],
    currentChapter: number,
    viewerRef: RefObject<HTMLElement | null>,
    open: boolean,
) {
    const [chapterSnippets, setChapterSnippets] = useState<CodeSnippet[]>([]);
    const [scanned, setScanned] = useState<Map<number, CodeSnippet[]> | null>(null);
    const [scanning, setScanning] = useState(false);
    const [status, setStatus] = useState('');
    const scannedRef = useRef(scanned);
    scannedRef.current = scanned;

    const readChapter = useCallback(() => {
        setChapterSnippets(snippetsFromDom(viewerRef.current, currentChapter));
    }, [viewerRef, currentChapter]);

    // Open, or chapter changed: read the rendered chapter.
    useEffect(() => {
        if (open) readChapter();
    }, [open, readChapter]);

    // The detector re-runs when embedded fonts settle, which can change the
    // verdicts after the panel has already drawn.
    useEffect(() => {
        const onTagged = () => {
            if (open && !scannedRef.current) readChapter();
        };
        document.addEventListener(CODE_TAGGED_EVENT, onTagged);
        return () => document.removeEventListener(CODE_TAGGED_EVENT, onTagged);
    }, [open, readChapter]);

    const scanBook = useCallback(async () => {
        if (scanning || !chapters.length) return;
        setScanning(true);
        const found = new Map<number, CodeSnippet[]>();
        for (let i = 0; i < chapters.length; i++) {
            setStatus(`Scanning ${i + 1} / ${chapters.length}…`);
            try {
                let list: CodeSnippet[];
                if (i === currentChapter) {
                    // The rendered chapter uses the DOM so the listing matches
                    // what is on screen, including the font-based verdicts.
                    list = snippetsFromDom(viewerRef.current, i);
                } else {
                    const data = await API.getChapter(bookId, i);
                    list = snippetsFromHtml(data.content || '', i);
                }
                if (list.length) found.set(i, list);
            } catch (err) {
                console.warn('Code scan failed for chapter', i, err);
            }
            // Yield so the panel stays responsive on a long book.
            if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0));
        }
        setScanning(false);
        setScanned(found);
        const total = [...found.values()].reduce((n, a) => n + a.length, 0);
        setStatus(`${total} snippet${total === 1 ? '' : 's'} in ${found.size} chapter${found.size === 1 ? '' : 's'}`);
    }, [bookId, chapters.length, currentChapter, scanning, viewerRef]);

    const groups: CodeGroup[] = scanned
        ? [...scanned.entries()].sort((a, b) => a[0] - b[0]).map(([chapterIndex, snippets]) => ({ chapterIndex, snippets }))
        : [{ chapterIndex: currentChapter, snippets: chapterSnippets }];

    return { groups, scanned: !!scanned, scanning, status, scanBook };
}
