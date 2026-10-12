/**
 * Remote control bridge (port of reader.js 10574–10765). The phone remote
 * (the BookrRemoteControl project, its own server on :17674) drives this tab
 * through window.BookrRemote and nothing else. Every entry maps to a
 * transport control that already exists in the foot bar, so the remote can
 * do exactly what a click here can do and no more.
 *
 * notifyRemote tags each change with why it happened. The relay ranks the
 * open tabs by deliberate activity to decide which book the remote is
 * controlling, so a background tab must not look like the one being read.
 */
import { useEffect, useRef } from 'react';
import { API } from '../lib/api';
import { normalizeVolume, snapSpeed, tocTitleOf, type RemoteReason } from '../lib/remote';
import { shortTitle } from '../lib/titles';
import type { Note } from '../lib/types';
import type { SentenceElement } from '../lib/decorations';
import type { ReaderController } from './useReader';

export interface RemoteState {
    bookId: string;
    bookTitle: string;
    chapterIndex: number;
    chapterTitle: string;
    sentenceIndex: number;
    totalSentences: number;
    sentenceText: string;
    isPlaying: boolean;
    speed: number;
    volume: number;
    muted: boolean;
}

export interface RemoteTocEntry {
    index: number;
    title: string;
    level: number;
    active: boolean;
}

export interface RemoteLibraryEntry {
    id: string;
    title: string;
    author: string;
    coverUrl: string | null;
    lastOpened: string | null;
    progressPercent: number | null;
    current: boolean;
}

export interface BookrRemote {
    getState: () => RemoteState;
    togglePlay: () => void;
    play: () => void;
    pause: () => void;
    jump: (delta: number) => void;
    bookmark: () => void;
    getToc: () => RemoteTocEntry[];
    gotoToc: (index: number, title?: string) => string;
    getLibrary: () => Promise<RemoteLibraryEntry[]>;
    openBook: (id: string) => void;
    note: (text: string, sentenceIndex?: number) => string;
    setSpeed: (speed: number) => number;
    setVolume: (value: number) => number;
    setMuted: (muted: boolean) => boolean;
    toggleMute: () => boolean;
}

declare global {
    interface Window {
        BookrRemote?: BookrRemote;
    }
}

export function notifyRemote(reason: RemoteReason) {
    window.dispatchEvent(new CustomEvent('bookr:state', { detail: { reason } }));
}

// Switching books reloads this tab on the other book. The position is saved
// first; the server copy is throttled by 1.5s inside savePosition, so the
// navigation waits for it rather than dropping it.
export const REMOTE_OPEN_DELAY_MS = 1800;

interface Deps {
    bookId: string;
    reader: ReaderController;
    addNoteForSentence: (el: SentenceElement | null, text: string, extra?: { source?: string }) => Note | null;
    quickBookmark: () => void;
}

export function useRemoteBridge({ bookId, reader, addNoteForSentence, quickBookmark }: Deps) {
    // The bridge is installed once; everything it needs is read through refs
    // so the latest book, chapter and handlers are always the ones used.
    const deps = useRef({ reader, addNoteForSentence, quickBookmark });
    deps.current = { reader, addNoteForSentence, quickBookmark };
    const libraryCache = useRef(new Map<string, string>()); // entry id -> reader slug

    // Player callbacks (useReader) report sentence and play-state changes here.
    useEffect(() => {
        reader.remoteNotifyRef.current = notifyRemote;
        return () => {
            reader.remoteNotifyRef.current = null;
        };
    }, [reader.remoteNotifyRef]);

    useEffect(() => {
        if (!bookId) return;
        const player = () => {
            const p = deps.current.reader.playerRef.current;
            if (!p) throw new Error('the player is not ready yet');
            return p;
        };

        const getState = (): RemoteState => {
            const r = deps.current.reader;
            const p = r.playerRef.current;
            const sentences = p?.sentences || [];
            const index = p?.getCurrentIndex() ?? 0;
            return {
                bookId,
                bookTitle: (r.book?.title && shortTitle(r.book.title)) || document.title,
                chapterIndex: r.currentChapterIndex,
                chapterTitle: r.chapters[r.currentChapterIndex]?.title || '',
                sentenceIndex: index,
                totalSentences: p?.getTotalCount() ?? 0,
                sentenceText: sentences[index]?.text || '',
                isPlaying: !!p?.isPlaying,
                speed: p?.playbackSpeed ?? 1,
                volume: p?.masterVolume ?? 1,
                muted: !!p?.muted,
            };
        };

        // The TOC as the remote sees it: every entry the sidebar rendered, in
        // order, collapsed branches included.
        const tocButtons = () => Array.from(document.querySelectorAll<HTMLElement>('#tocList .toc-item'));
        const getToc = (): RemoteTocEntry[] =>
            tocButtons().map((btn, index) => ({
                index,
                title: tocTitleOf(btn),
                level: parseInt(btn.dataset.level ?? '', 10) || 0,
                active: btn.classList.contains('active'),
            }));

        // Jump by clicking the sidebar entry, so the remote goes through the
        // same handler (and the same undo point) as a click here. The title
        // guards against the list having been re-rendered since the phone
        // fetched it. A book that was playing keeps playing from the new entry.
        const gotoToc = (index: number, title?: string) => {
            const buttons = tocButtons();
            let btn = buttons[index];
            if (title && (!btn || tocTitleOf(btn) !== title)) btn = buttons.find((b) => tocTitleOf(b) === title) as HTMLElement;
            if (!btn) throw new Error('TOC entry not found');
            btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: !!deps.current.reader.playerRef.current?.isPlaying }));
            return tocTitleOf(btn);
        };

        // The library as the remote sees it. PDF conversion variants (a shared
        // variantGroup) collapse into one entry, as on the library page; the
        // entry opens whichever variant was read last, falling back to the
        // fixed-layout one.
        const getLibrary = async (): Promise<RemoteLibraryEntry[]> => {
            const books = await API.getLibrary();
            const time = (b: { lastOpened?: string | null }) => new Date(b.lastOpened || 0).getTime();
            const groups = new Map<string, typeof books>();
            for (const b of books) {
                const key = b.variantGroup || b.id;
                const group = groups.get(key);
                if (!group) groups.set(key, [b]);
                else group.push(b);
            }
            libraryCache.current = new Map();
            return Array.from(groups.values()).map((variants) => {
                const target = variants.slice().sort((a, b) => time(b) - time(a) || Number(b.converter === 'pdf2htmlex') - Number(a.converter === 'pdf2htmlex'))[0];
                libraryCache.current.set(target.id, target.slug || target.id);
                return {
                    id: target.id,
                    title: target.title || target.id,
                    author: target.author || '',
                    // A path on this origin; the phone cannot reach it directly,
                    // so the relay proxies it.
                    coverUrl: target.coverUrl || null,
                    lastOpened: target.lastOpened || null,
                    progressPercent: typeof target.progressPercent === 'number' ? target.progressPercent : null,
                    current: variants.some((v) => v.id === bookId),
                };
            });
        };

        const openBook = (id: string) => {
            const slug = libraryCache.current.get(id) || id;
            const r = deps.current.reader;
            r.playerRef.current?.pause();
            r.savePosition(r.currentChapterIndex, r.playerRef.current?.getCurrentIndex() ?? 0);
            setTimeout(() => {
                window.location.href = `/reader/${encodeURIComponent(slug)}`;
            }, REMOTE_OPEN_DELAY_MS);
        };

        // A note typed on the phone, saved against a sentence of this book. The
        // phone sends the sentence it was showing when the note was started, so
        // a note written while the voice runs on still lands on the right one.
        const note = (text: string, sentenceIndex?: number) => {
            const body = (text || '').trim();
            if (!body) throw new Error('the note is empty');
            const p = player();
            const index = Number.isFinite(sentenceIndex) ? (sentenceIndex as number) : p.getCurrentIndex();
            const sentence = (p.sentences || [])[index];
            const element = p.elements ? p.elements[index] : null;
            if (!sentence || !element) throw new Error('that sentence is no longer loaded');
            const saved = deps.current.addNoteForSentence(element as SentenceElement, body, { source: 'remote' });
            if (!saved) throw new Error('the note was not saved');
            notifyRemote('note');
            return saved.text;
        };

        // Speed and volume from the phone are the foot bar's own controls: the
        // same setters, and the same widgets updated afterwards (bumpSettings
        // re-renders them from the player), so the desktop always shows what
        // the phone did.
        const setSpeed = (speed: number) => {
            const value = snapSpeed(speed);
            player().setPlaybackSpeed(value);
            deps.current.reader.bumpSettings();
            notifyRemote('speed');
            return value;
        };
        const setVolume = (value: number) => {
            const v = normalizeVolume(value);
            player().setVolume('master', v);
            deps.current.reader.bumpSettings();
            notifyRemote('volume');
            return v;
        };
        const setMuted = (muted: boolean) => {
            const p = player();
            p.setMuted(!!muted);
            deps.current.reader.bumpSettings();
            notifyRemote('mute');
            return p.muted;
        };

        const bridge: BookrRemote = {
            getState,
            togglePlay: () => player().togglePlay(),
            play: () => {
                const p = player();
                if (!p.isPlaying) void p.play();
            },
            pause: () => {
                const p = player();
                if (p.isPlaying) p.pause();
            },
            // Reuses the same clamped jump the -5 / +5 buttons call, so the
            // remote cannot walk the position off the end of a chapter.
            jump: (delta) => deps.current.reader.jumpSentences(delta),
            bookmark: () => deps.current.quickBookmark(),
            getToc,
            gotoToc,
            getLibrary,
            openBook,
            note,
            setSpeed,
            setVolume,
            setMuted,
            toggleMute: () => setMuted(!player().muted),
        };
        window.BookrRemote = bridge;
        notifyRemote('hello');
        return () => {
            if (window.BookrRemote === bridge) delete window.BookrRemote;
        };
    }, [bookId]);
}
