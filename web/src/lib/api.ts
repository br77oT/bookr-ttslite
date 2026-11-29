// Typed client for the library backend (pojo) and the TTS backend.
// A direct port of public/js/api.js, extended to cover the endpoints the
// reader modules used to call with bare fetch().

import { lib, tts } from './config';
import type { LearnAiResponse } from './learn';
import { streamSse, type SseHandlers } from './sse';
import type {
    ActivityBook,
    AiStatus,
    ArrangeGroup,
    ArrangeLayout,
    ArrangeSummary,
    AskTurn,
    BookInfo,
    BookRatings,
    BookStructure,
    CapitalizedTerms,
    Collection,
    CollectionRefs,
    CollectionTask,
    SharedCollection,
    ExportDeployResult,
    ExportOptions,
    ExportPreview,
    GenerateAudioOptions,
    ImageSearchResult,
    ImportJob,
    ImportResult,
    LastClick,
    LearnChapter,
    LibraryStatus,
    NoReadMark,
    NoReadPayload,
    NoReadRule,
    PhotoreadSession,
    RecentChaptersBook,
    ReimportResult,
    RemoteControlStatus,
    Report,
    ReportKind,
    ReportUnits,
    ShareLevel,
    SharingInfo,
    Summary,
    UploadAck,
    WebSearchResult,
} from './types';
import type {
    AudioStatus,
    AuthUser,
    Book,
    BookImage,
    BookSummary,
    Bookmark,
    ChapterAudio,
    ChapterPayload,
    ListenPayload,
    MultivoiceCharacter,
    MultivoiceSettings,
    Note,
    NotesRecord,
    ProperNounsPayload,
    Sentence,
    SpeakersPayload,
    ToreadItem,
    Variant,
    Voice,
} from './types';

async function json<T>(res: Response, fallbackError: string): Promise<T> {
    const data = await res.json().catch(() => ({}) as Record<string, unknown>);
    if (!res.ok) throw new Error((data as { error?: string }).error || fallbackError);
    return data as T;
}

async function get<T>(path: string, fallbackError: string): Promise<T> {
    const res = await fetch(lib(path));
    return json<T>(res, fallbackError);
}

async function send<T>(path: string, method: string, body?: unknown, fallbackError = 'Request failed'): Promise<T> {
    const res = await fetch(lib(path), {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return json<T>(res, fallbackError);
}

const enc = encodeURIComponent;

/** A failed /api/upload. status 409 means a duplicate; `jobId` is then the import already running. */
export class UploadError extends Error {
    status: number;
    jobId?: string;
    constructor(message: string, status: number, jobId?: string) {
        super(message);
        this.name = 'UploadError';
        this.status = status;
        this.jobId = jobId;
    }
}

export const API = {
    // --- library ------------------------------------------------------------
    getLibrary: () => get<BookSummary[]>('/api/library', 'Failed to load library'),
    getRecentBooks: (limit = 5) =>
        get<BookSummary[]>(`/api/library/recent?limit=${limit}`, 'Failed to load recent books'),
    getBook: (id: string) => get<Book>(`/api/books/${enc(id)}`, 'Book not found'),
    getBookContent: (id: string) => get<{ content: string }>(`/api/books/${enc(id)}/content`, 'Content not found'),
    getChapter: (id: string, index: number) =>
        get<ChapterPayload>(`/api/books/${enc(id)}/chapters/${index}`, 'Chapter not found'),
    getChapterSentences: (id: string, index: number) =>
        get<{ sentences: Sentence[] }>(`/api/books/${enc(id)}/chapters/${index}/sentences`, 'Sentences not found'),
    deleteBook: (id: string) => send<{ ok?: boolean }>(`/api/books/${enc(id)}`, 'DELETE', undefined, 'Failed to delete'),

    // --- import jobs --------------------------------------------------------
    // /api/upload answers 202 with a job id — conversion happens in a worker
    // process and can run for minutes on a large scan — so this posts the
    // file and returns the ack; callers poll with waitForImport. A duplicate
    // (the same file already importing) is a 409 carrying that job's id, thrown
    // as an UploadError so the caller can follow the existing job instead.
    async upload(file: File, options: { pdfConverter?: string; private?: boolean } = {}): Promise<UploadAck> {
        const formData = new FormData();
        formData.append('file', file);
        if (options.private) formData.append('private', 'true');
        const qs = new URLSearchParams();
        if (options.pdfConverter) qs.set('pdfConverter', options.pdfConverter);
        const url = `/api/upload${qs.toString() ? `?${qs}` : ''}`;
        const res = await fetch(lib(url), { method: 'POST', body: formData });
        const data = (await res.json().catch(() => ({}))) as Partial<UploadAck> & { error?: string };
        if (!res.ok) throw new UploadError(data.error || 'Upload failed', res.status, data.jobId);
        return data as UploadAck;
    },
    getImportJob: (jobId: string) => get<ImportJob>(`/api/jobs/${enc(jobId)}`, 'Failed to read import job'),
    getImportJobs: () => get<{ concurrency: number; timeoutMs: number; jobs: ImportJob[] }>('/api/jobs', 'Failed to list imports'),
    /** 409 if the job already finished. */
    cancelImport: (jobId: string) => send<{ success: boolean }>(`/api/jobs/${enc(jobId)}`, 'DELETE', undefined, 'Failed to cancel import'),
    /**
     * Poll an import job to completion. Resolves {book, toc} like the old
     * synchronous upload did; rejects with the worker's error on failure.
     * onProgress(job) is called on each poll.
     */
    async waitForImport(jobId: string, onProgress?: (job: ImportJob) => void, { intervalMs = 1500 } = {}): Promise<ImportResult> {
        for (;;) {
            const job = await API.getImportJob(jobId);
            onProgress?.(job);
            if (job.status === 'done' && job.book) return { success: true, book: job.book, toc: job.toc ?? null };
            if (job.status === 'done') throw new Error('Import finished without a book');
            if (job.status === 'failed') throw new Error(job.error || 'Import failed');
            if (job.status === 'timeout') throw new Error(job.error || 'Import timed out');
            if (job.status === 'cancelled') throw new Error('Import cancelled');
            await new Promise((r) => setTimeout(r, intervalMs));
        }
    },

    // --- account ------------------------------------------------------------
    getAuthUser: async (): Promise<AuthUser | null> => {
        try {
            const res = await fetch(lib('/api/auth/me'));
            if (!res.ok) return null;
            return (await res.json()).user ?? null;
        } catch {
            return null;
        }
    },
    logout: () => fetch(lib('/api/auth/logout'), { method: 'POST' }).catch(() => undefined),

    getPreferences: async (): Promise<Record<string, unknown>> => {
        const res = await fetch(lib('/api/me/preferences'));
        if (!res.ok) return {};
        return res.json();
    },
    savePreferences: (patch: Record<string, unknown>) =>
        send<Record<string, unknown>>('/api/me/preferences', 'PUT', patch, 'Failed to save preferences'),

    getServerPosition: async (bookId: string) => {
        try {
            const res = await fetch(lib(`/api/me/position/${enc(bookId)}`));
            return res.ok ? ((await res.json()) as { chapterIndex?: number; sentenceIndex?: number }) : null;
        } catch {
            return null;
        }
    },
    savePosition: (bookId: string, body: { chapterIndex: number; sentenceIndex: number; percent: number }) =>
        fetch(lib(`/api/me/position/${enc(bookId)}`), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        }).catch(() => undefined),

    // --- notes: bookmarks, notes, things to remember, trash ------------------
    // One record per book, {bookmarks, notes, remember, trash}; the server keeps
    // the stored remember/trash when a PUT omits those keys.
    getServerBookmarks: async (bookId: string) => {
        const res = await fetch(lib(`/api/me/bookmarks/${enc(bookId)}`));
        if (!res.ok) return null;
        return (await res.json()) as Partial<NotesRecord> | null;
    },
    saveBookmarks: (bookId: string, body: { bookmarks: Bookmark[]; notes: Note[] } & Partial<NotesRecord>) =>
        fetch(lib(`/api/me/bookmarks/${enc(bookId)}`), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        }).catch(() => undefined),
    // A picture note's image follows the note through the trash. Fire and
    // forget: a failed call leaves the file where it was rather than losing it.
    trashNoteImage: (file: string) =>
        fetch(lib(`/api/me/note-images/${enc(file)}`), { method: 'DELETE' }).catch(() => undefined),
    purgeNoteImage: (file: string) =>
        fetch(lib(`/api/me/note-images/${enc(file)}?purge=1`), { method: 'DELETE' }).catch(() => undefined),
    restoreNoteImage: (file: string) =>
        fetch(lib(`/api/me/note-images/${enc(file)}/restore`), { method: 'POST' }).catch(() => undefined),

    // --- account: last click, chapters overview, activity, no-read, photoread, arrange
    /** Where the reader last double-clicked in a book (one spot per book). */
    getLastClick: async (bookId: string): Promise<LastClick | null> => {
        try {
            const res = await fetch(lib(`/api/me/lastclick/${enc(bookId)}`));
            return res.ok ? await res.json() : null;
        } catch {
            return null;
        }
    },
    saveLastClick: (bookId: string, body: { chapterIndex: number; sentenceIndex: number }) =>
        send<{ success: boolean }>(`/api/me/lastclick/${enc(bookId)}`, 'PUT', body, 'Failed to save last click'),
    /** The level-1 chapters of the books opened most recently (the Chapters flyout). */
    getRecentChapters: (limit = 12) => get<{ books: RecentChaptersBook[] }>(`/api/me/chapters?limit=${limit}`, 'Failed to load chapters'),
    /** The books opened or listened to most since `since` (ISO) / `sinceHour` (YYYY-MM-DDTHH, local). */
    getTopActivity: (since: string, sinceHour: string) =>
        get<{ since: string; sinceHour: string; books: ActivityBook[] }>(
            `/api/me/activity/top?since=${enc(since)}&sinceHour=${enc(sinceHour)}`,
            'Failed to load activity',
        ),
    /** Do-not-read marks and rules. `marks` is null when nothing is stored yet (triggers the local migration). */
    getNoRead: (bookId: string) => get<NoReadPayload>(`/api/me/noread/${enc(bookId)}`, 'Failed to load do-not-read marks'),
    saveNoRead: (bookId: string, body: { marks: NoReadMark[]; rules: NoReadRule[] }) =>
        send<{ success: boolean }>(`/api/me/noread/${enc(bookId)}`, 'PUT', body, 'Failed to save do-not-read marks'),
    getPhotoreadSessions: (bookId: string) =>
        get<{ sessions: PhotoreadSession[] }>(`/api/me/photoread/${enc(bookId)}`, 'Failed to load sessions'),
    createPhotoreadSession: (bookId: string, body: Partial<PhotoreadSession>) =>
        send<PhotoreadSession>(`/api/me/photoread/${enc(bookId)}`, 'POST', body, 'Failed to create session'),
    updatePhotoreadSession: (bookId: string, sessionId: string, body: Partial<PhotoreadSession>) =>
        send<PhotoreadSession>(`/api/me/photoread/${enc(bookId)}/${enc(sessionId)}`, 'PUT', body, 'Failed to save session'),
    deletePhotoreadSession: (bookId: string, sessionId: string) =>
        send<{ success: boolean }>(`/api/me/photoread/${enc(bookId)}/${enc(sessionId)}`, 'DELETE', undefined, 'Failed to delete session'),
    /** Save a picture for a note from an https URL (with an optional fallback URL). */
    saveNoteImage: (url: string, fallback?: string) =>
        send<{ success: boolean; image: string; source: string; bytes: number }>('/api/me/note-images', 'POST', { url, fallback }, 'Could not save that image'),
    /** Save a picture pasted or dropped as a file (a data: URL) for the notes board. */
    saveNoteImageData: (data: string) =>
        send<{ success: boolean; image: string; bytes: number }>('/api/me/note-images', 'POST', { data }, 'Could not save that image'),
    // --- the notes board (Arrange notes): one per book, null until first saved
    getNotesBoard: async (bookId: string): Promise<unknown | null> => {
        const res = await fetch(lib(`/api/me/notes-board/${enc(bookId)}`));
        if (!res.ok) return null;
        return res.json();
    },
    saveNotesBoard: (bookId: string, body: { items: unknown[]; links: unknown[]; strokes: unknown[] }) =>
        send<{ success: boolean; updatedAt: string }>(`/api/me/notes-board/${enc(bookId)}`, 'PUT', body, 'Failed to save the notes board'),
    getArrangeLayouts: () => get<{ layouts: ArrangeSummary[] }>('/api/me/arrange', 'Failed to load layouts'),
    getArrangeLayout: (name: string) => get<ArrangeLayout>(`/api/me/arrange/${enc(name)}`, 'No such layout'),
    saveArrangeLayout: (name: string, body: { groups: ArrangeGroup[] }) =>
        send<ArrangeLayout>(`/api/me/arrange/${enc(name)}`, 'PUT', body, 'Failed to save layout'),
    renameArrangeLayout: (name: string, to: string) =>
        send<ArrangeLayout>(`/api/me/arrange/${enc(name)}/rename`, 'POST', { name: to }, 'Failed to rename layout'),
    deleteArrangeLayout: (name: string) => send<{ success: boolean }>(`/api/me/arrange/${enc(name)}`, 'DELETE', undefined, 'Failed to delete layout'),

    // --- listening stats ----------------------------------------------------
    getListen: (bookId: string) => get<ListenPayload>(`/api/me/listen/${enc(bookId)}`, 'Failed to load listen stats'),
    getListenSince: (bookId: string, since: string) =>
        get<{ totalSeconds?: number }>(`/api/me/listen/${enc(bookId)}/recent?since=${enc(since)}`, 'Failed'),
    postListen(bookId: string, seconds: number, hour: string, useBeacon = false) {
        const url = lib(`/api/me/listen/${enc(bookId)}`);
        const payload = JSON.stringify({ seconds, hour });
        if (useBeacon && navigator.sendBeacon) {
            navigator.sendBeacon(url, new Blob([payload], { type: 'application/json' }));
            return;
        }
        fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true,
        }).catch(() => undefined);
    },

    // --- per-book metadata --------------------------------------------------
    setBookPin: (id: string, pinned: boolean) =>
        send<{ pinnedAt: string | null }>(`/api/books/${enc(id)}/pin`, 'PUT', { pinned }, 'Failed to save pin'),
    setBookBoard: (id: string, onBoard: boolean) =>
        send<{ boardAt: string | null }>(`/api/books/${enc(id)}/board`, 'PUT', { onBoard }, 'Failed to save pin board'),
    setBookBoardNote: (id: string, note: string) =>
        send<{ boardNote: string }>(`/api/books/${enc(id)}/board-note`, 'PUT', { note }, 'Failed to save note'),
    setBookTags: (id: string, tags: string[]) =>
        send<{ tags: string[] }>(`/api/books/${enc(id)}/tags`, 'PUT', { tags }, 'Failed to save tags'),
    saveDiscover: (id: string, patch: Record<string, string>) =>
        send<Record<string, string>>(`/api/books/${enc(id)}/discover`, 'PUT', patch, 'Failed to save'),
    aiEnrichDiscover: (id: string) =>
        send<{ refused?: boolean; suggestions?: Record<string, string> }>(
            `/api/books/${enc(id)}/discover/ai-enrich`,
            'POST',
            undefined,
            'AI lookup failed',
        ),

    // --- sharing ------------------------------------------------------------
    /** How I share a book: 'connections', 'public' or null (only me). */
    setBookShare: (id: string, level: ShareLevel) =>
        send<{ share: ShareLevel }>(`/api/books/${enc(id)}/share`, 'PUT', { level }, 'Failed to save sharing'),
    bulkShare: (bookIds: string[], level: ShareLevel) =>
        send<{ changed?: number }>('/api/library/share/bulk', 'POST', { bookIds, level }, 'Failed to save sharing'),
    getSharedCollections: async (): Promise<SharedCollection[]> => {
        const res = await fetch(lib('/api/collections/shared'));
        if (!res.ok) return [];
        return res.json();
    },
    getSharing: () => get<SharingInfo>('/api/sharing', 'Failed to load sharing'),
    setSharingPage: (patch: { enabled?: boolean; blurb?: string }) =>
        send<{ success: boolean; page: SharingInfo['page'] }>('/api/sharing/page', 'PUT', patch, 'Failed to update your public page'),

    /** On / off the bottom shelf (the "reading now" task bar). `id` may be an id or a slug. */
    setBookBottomShelf: (id: string, on: boolean) =>
        send<{ bookId: string; bottomShelfAt: string | null; title?: string | null; changed: boolean }>(
            `/api/books/${enc(id)}/bottom-shelf`,
            'PUT',
            { on },
            'Failed to save bottom shelf',
        ),

    // --- book panel (reader-bookinfo.js) ------------------------------------
    /** Everything known about the book, plus this reader's tags, rating and note. */
    getBookInfo: (id: string) => get<BookInfo>(`/api/books/${enc(id)}/info`, 'Failed to load book info'),
    /** Shared descriptive fields. Partial: only the keys present are written. */
    saveBookInfo: (id: string, patch: Partial<Pick<BookInfo, 'title' | 'tagline' | 'author' | 'description' | 'publisher' | 'publishDate'>>) =>
        send<{ success: boolean } & Partial<BookInfo>>(`/api/books/${enc(id)}/info`, 'PUT', patch, 'Failed to save'),
    /** Goodreads and Amazon ratings, cached on the book; refresh looks again. */
    getBookRatings: (id: string, refresh = false) =>
        get<BookRatings>(`/api/books/${enc(id)}/ratings${refresh ? '?refresh=1' : ''}`, 'Ratings lookup failed'),
    /** This reader's rating (0–5) and note about the whole book. */
    saveBookReview: (id: string, patch: { rating?: number; note?: string }) =>
        send<{ rating: number; note: string; reviewedAt: string | null }>(`/api/books/${enc(id)}/review`, 'PUT', patch, 'Failed to save'),
    async uploadCover(id: string, file: File) {
        const fd = new FormData();
        fd.append('cover', file);
        const res = await fetch(lib(`/api/books/${enc(id)}/cover`), { method: 'POST', body: fd });
        return json<{ coverUrl: string }>(res, 'Failed to upload cover');
    },
    coverFromUrl: (id: string, url: string) =>
        send<{ coverUrl: string }>(`/api/books/${enc(id)}/cover/from-url`, 'POST', { url }, 'Failed to fetch cover'),

    // --- collections: per-user groups of books / files with tasks ----------
    getCollections: () => send<Collection[]>('/api/collections', 'GET'),
    createCollection: (fields: Partial<Collection>) => send<Collection>('/api/collections', 'POST', fields),
    updateCollection: (id: string, patch: Partial<Collection>) => send<Collection>(`/api/collections/${enc(id)}`, 'PUT', patch),
    deleteCollection: (id: string) => send<{ success: boolean }>(`/api/collections/${enc(id)}`, 'DELETE'),
    /** { bookIds, paths } — returns { added, collection } */
    addToCollection: (id: string, refs: CollectionRefs) =>
        send<{ added: number; collection: Collection }>(`/api/collections/${enc(id)}/items`, 'POST', refs),
    removeFromCollection: (id: string, refs: CollectionRefs) =>
        send<{ removed?: number; collection: Collection }>(`/api/collections/${enc(id)}/items/remove`, 'POST', refs),
    setCollectionNote: (id: string, bookId: string, note: string) =>
        send<Collection>(`/api/collections/${enc(id)}/items/note`, 'PUT', { bookId, note }),
    addCollectionTask: (id: string, task: Partial<CollectionTask>) =>
        send<Collection>(`/api/collections/${enc(id)}/tasks`, 'POST', task),
    updateCollectionTask: (id: string, tid: string, patch: Partial<CollectionTask>) =>
        send<Collection>(`/api/collections/${enc(id)}/tasks/${enc(tid)}`, 'PUT', patch),
    deleteCollectionTask: (id: string, tid: string) =>
        send<Collection>(`/api/collections/${enc(id)}/tasks/${enc(tid)}`, 'DELETE'),
    /** Import a file item of a collection as a book; the server swaps the file for the book. */
    importFile: (path: string) => send<{ book: BookSummary }>('/api/fs/import', 'POST', { path }, 'Import failed'),

    // --- tags ---------------------------------------------------------------
    getTags: async () => {
        const data = await get<{ tags?: string[] }>('/api/tags', 'Failed to load tags');
        return data.tags || [];
    },
    createTag: (tag: string) => send<{ tag: string; tags: string[] }>('/api/tags', 'POST', { tag }, 'Failed to create tag'),
    deleteTag: (tag: string) => send<{ tags: string[] }>('/api/tags/delete', 'POST', { tag }, 'Failed to delete tag'),
    bulkTags: (bookIds: string[], { add = [] as string[], remove = [] as string[] } = {}) =>
        send<{ tags: Record<string, string[]>; changed?: number }>(
            '/api/library/tags/bulk',
            'POST',
            { bookIds, add, remove },
            'Failed to update tags',
        ),

    // --- trash --------------------------------------------------------------
    getTrash: () => get<BookSummary[]>('/api/trash', 'Failed to load trash'),
    restoreBook: (id: string) => send(`/api/trash/${enc(id)}/restore`, 'POST', undefined, 'Failed to restore'),
    permanentlyDelete: (id: string) => send(`/api/trash/${enc(id)}`, 'DELETE', undefined, 'Failed to permanently delete'),
    emptyTrash: () => send('/api/trash', 'DELETE', undefined, 'Failed to empty trash'),

    // --- variants -----------------------------------------------------------
    getVariants: (id: string) => get<Variant[]>(`/api/books/${enc(id)}/variants`, 'Failed to load variants'),
    reflowBook: (id: string) =>
        send<{ book: BookSummary }>(`/api/books/${enc(id)}/reflow`, 'POST', undefined, 'Failed to reflow'),

    // --- companion (localhost only) ----------------------------------------
    getCompanion: (id: string) =>
        get<{ script?: string; autorun?: boolean }>(`/api/books/${enc(id)}/companion`, 'Failed to load companion'),
    setCompanion: (id: string, script: string, autorun: boolean) =>
        send<{ script?: string }>(`/api/books/${enc(id)}/companion`, 'PUT', { script, autorun }, 'Failed to save companion'),
    runCompanion: (id: string) => send(`/api/books/${enc(id)}/companion/run`, 'POST', undefined, 'Failed to run companion'),
    openFolder: (id: string) => fetch(lib(`/api/books/${enc(id)}/open-folder`), { method: 'POST' }).catch(() => undefined),

    // --- reader data --------------------------------------------------------
    getImages: async (id: string): Promise<BookImage[]> => {
        const res = await fetch(lib(`/api/books/${enc(id)}/images`));
        if (!res.ok) return [];
        return (await res.json()).images || [];
    },
    getProperNouns: async (id: string): Promise<ProperNounsPayload | null> => {
        try {
            const res = await fetch(lib(`/api/books/${enc(id)}/proper-nouns`));
            return res.ok ? await res.json() : null;
        } catch {
            return null;
        }
    },
    getSpeakers: async (id: string, chapterIndex: number): Promise<SpeakersPayload | null> => {
        try {
            const res = await fetch(lib(`/api/books/${enc(id)}/chapters/${chapterIndex}/speakers`));
            return res.ok ? await res.json() : null;
        } catch {
            return null;
        }
    },
    getCharacterAvatars: async (id: string): Promise<Record<string, string>> => {
        try {
            const res = await fetch(lib(`/api/books/${enc(id)}/character-avatars`));
            return res.ok ? (await res.json()).avatars || {} : {};
        } catch {
            return {};
        }
    },
    getVoiceOverrides: async (id: string): Promise<Record<string, string>> => {
        try {
            const res = await fetch(lib(`/api/books/${enc(id)}/voice-overrides`));
            return res.ok ? (await res.json()).overrides || {} : {};
        } catch {
            return {};
        }
    },
    saveVoiceOverrides: (id: string, overrides: Record<string, string>) =>
        fetch(lib(`/api/books/${enc(id)}/voice-overrides`), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ overrides }),
        }).catch(() => undefined),

    getChapterAudio: async (id: string, chapterIndex: number, multivoice = false): Promise<ChapterAudio | null> => {
        const qs = multivoice ? '?multivoice=true' : '';
        const res = await fetch(lib(`/api/books/${enc(id)}/chapters/${chapterIndex}/audio${qs}`));
        if (!res.ok) return null;
        return res.json();
    },
    getAudioStatus: (id: string) => get<AudioStatus>(`/api/books/${enc(id)}/audio-status`, 'Failed to read audio status'),
    generateAudio: (id: string, voiceId: string | null, opts: GenerateAudioOptions = {}) =>
        send<{ message: string; bookId?: string; mode?: string; status?: AudioStatus }>(
            `/api/books/${enc(id)}/generate-audio`,
            'POST',
            { voiceId, ...opts },
            'Failed to start generation',
        ),
    /** Voices the offline generator can use without the TTS server (Piper). */
    getAudioVoices: () => get<{ voices: { id: string; label: string }[] }>('/api/audio-voices', 'Failed to load audio voices'),

    // --- characters & avatars -----------------------------------------------
    getCharacters: async (id: string, refresh = false): Promise<MultivoiceCharacter[]> => {
        const res = await fetch(lib(`/api/books/${enc(id)}/characters${refresh ? '?refresh=1' : ''}`));
        if (!res.ok) return [];
        const data = await res.json();
        return data.characters || data || [];
    },
    async uploadAvatar(id: string, name: string, file: File) {
        const fd = new FormData();
        fd.append('name', name);
        fd.append('avatar', file);
        const res = await fetch(lib(`/api/books/${enc(id)}/characters/avatar`), { method: 'POST', body: fd });
        return json<{ avatar: string }>(res, 'Avatar upload failed');
    },
    avatarFromUrl: (id: string, name: string, url: string) =>
        send<{ avatar: string }>(`/api/books/${enc(id)}/characters/avatar/from-url`, 'POST', { name, url }, 'Could not fetch that image'),
    deleteAvatar: (id: string, name: string) =>
        send(`/api/books/${enc(id)}/characters/avatar?name=${enc(name)}`, 'DELETE', undefined, 'Could not remove avatar'),
    generateAvatar: (id: string, name: string, gender?: string, ageBand?: string, style?: string) =>
        send<{ avatar: string }>(
            `/api/books/${enc(id)}/characters/avatar/generate`,
            'POST',
            { name, gender, ageBand, style },
            'Could not generate avatar',
        ),

    // --- multivoice ---------------------------------------------------------
    getMultivoice: async (id: string, refresh = false): Promise<MultivoiceSettings | null> => {
        const res = await fetch(lib(`/api/books/${enc(id)}/multivoice${refresh ? '?refresh=1' : ''}`));
        if (!res.ok) return null;
        return res.json();
    },
    saveMultivoice: (id: string, body: Partial<MultivoiceSettings>) =>
        send<MultivoiceSettings>(`/api/books/${enc(id)}/multivoice`, 'PUT', body, 'Failed to save multivoice settings'),

    // --- AI: summaries, reports, ask, learn (SSE for the generating calls) ---
    getSummaries: (id: string) => get<{ summaries: Record<string, Summary> }>(`/api/books/${enc(id)}/summaries`, 'Failed to load summaries'),
    deleteSummary: (id: string, index: number) =>
        send<{ success: boolean; removed: boolean }>(`/api/books/${enc(id)}/summaries/${index}`, 'DELETE', undefined, 'Failed to delete summary'),
    /** Streams: status {phase, position?, chars?}, delta {text}, done {summary, cached}, error {error, code}. */
    generateSummary: (id: string, index: number, opts: { style?: string; force?: boolean }, handlers: SseHandlers, signal?: AbortSignal) =>
        streamSse(`/api/books/${enc(id)}/summaries/${index}${opts.force ? '?force=1' : ''}`, { style: opts.style || 'full' }, handlers, signal),
    getReports: (id: string) => get<{ reports: Record<string, Record<string, Report>> }>(`/api/books/${enc(id)}/reports`, 'Failed to load reports'),
    /** What a report would cost, without paying for it. */
    getReportUnits: (id: string, index: number, kind: ReportKind, groupSize?: number) =>
        get<ReportUnits>(
            `/api/books/${enc(id)}/reports/${index}/${enc(kind)}/units${groupSize ? `?groupSize=${groupSize}` : ''}`,
            'Failed to size the report',
        ),
    deleteReport: (id: string, index: number, kind: ReportKind) =>
        send<{ success: boolean; removed: boolean }>(`/api/books/${enc(id)}/reports/${index}/${enc(kind)}`, 'DELETE', undefined, 'Failed to delete report'),
    generateReport: (
        id: string,
        index: number,
        kind: ReportKind,
        opts: { groupSize?: number; force?: boolean },
        handlers: SseHandlers,
        signal?: AbortSignal,
    ) =>
        streamSse(
            `/api/books/${enc(id)}/reports/${index}/${enc(kind)}${opts.force ? '?force=1' : ''}`,
            { groupSize: opts.groupSize },
            handlers,
            signal,
        ),
    /** The question box: streams status / delta / done / error like the summariser. */
    ask: (id: string, body: { question: string; chapterIndex: number; excerpt?: string; history?: AskTurn[] }, handlers: SseHandlers, signal?: AbortSignal) =>
        streamSse(`/api/books/${enc(id)}/ask`, body, handlers, signal),
    getLearn: (id: string) => get<{ chapters: Record<string, LearnChapter> }>(`/api/books/${enc(id)}/learn`, 'Failed to load learn data'),
    generateLearn: (id: string, index: number, body?: Record<string, unknown>) =>
        send<LearnChapter>(`/api/books/${enc(id)}/learn/${index}`, 'POST', body ?? {}, 'Failed to generate'),
    /** The Learn flyout's AI pass: blocks numbered by position, answered by number. `force` re-asks a cached section. */
    postLearn: (id: string, index: number, blocks: { i: number; label: string; snippet: string }[], force = false) =>
        send<LearnAiResponse>(`/api/books/${enc(id)}/learn/${index}${force ? '?force=1' : ''}`, 'POST', { blocks }, 'AI pass failed'),
    getAiStatus: () => get<AiStatus>('/api/ai/status', 'Failed to read AI status'),
    /** Slow by nature — the starter is given up to 20s. 501 when there is no starter. */
    startAi: () => send<AiStatus>('/api/ai/start', 'POST', undefined, 'Could not start the AI server'),

    // --- book admin: structure, terms, processing, reimport, export -----------
    getStructure: async (id: string): Promise<BookStructure | null> => {
        const res = await fetch(lib(`/api/books/${enc(id)}/structure`));
        return res.ok ? res.json() : null;
    },
    getCapitalizedTerms: (id: string) => get<CapitalizedTerms>(`/api/books/${enc(id)}/capitalized-terms`, 'Failed to load terms'),
    scanCapitalizedTerms: (id: string) =>
        send<CapitalizedTerms>(`/api/books/${enc(id)}/capitalized-terms/scan`, 'POST', undefined, 'Scan failed'),
    getProcessingStatus: (id: string) =>
        get<{ processing: boolean; pageImageMode: boolean; pageImagePages: number }>(`/api/books/${enc(id)}/processing-status`, 'Failed'),
    /** Re-run sentence processing on a book (localhost only). 409 while a repair runs. */
    reimportBook: (id: string, position?: { chapterIndex: number; sentenceIndex: number }) =>
        send<ReimportResult>(`/api/books/${enc(id)}/reimport`, 'POST', position ? { position } : undefined, 'Re-import failed'),
    getExportPreview: (id: string) => get<ExportPreview>(`/api/books/${enc(id)}/export/preview`, 'Failed to preview export'),
    /** The export as a zip. Chapter and audio counts come back in X-Export-* headers. */
    async exportZip(id: string, body: ExportOptions = {}): Promise<{ blob: Blob; filename: string; chapters: number; withAudio: number }> {
        const res = await fetch(lib(`/api/books/${enc(id)}/export/zip`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error((data as { error?: string }).error || 'Export failed');
        }
        const cd = res.headers.get('Content-Disposition') || '';
        const m = cd.match(/filename="([^"]+)"/);
        return {
            blob: await res.blob(),
            filename: m ? m[1] : 'book.zip',
            chapters: Number(res.headers.get('X-Export-Chapters')) || 0,
            withAudio: Number(res.headers.get('X-Export-Audio')) || 0,
        };
    },
    exportGithub: (id: string, body: ExportOptions & { token: string; repo?: string; privateRepo?: boolean }) =>
        send<ExportDeployResult>(`/api/books/${enc(id)}/export/github`, 'POST', body, 'GitHub publish failed'),
    exportVps: (id: string, body: ExportOptions & { host: string; user: string; remotePath: string; port?: number; baseUrl?: string }) =>
        send<ExportDeployResult>(`/api/books/${enc(id)}/export/vps`, 'POST', body, 'VPS publish failed'),

    // --- search & proxies ----------------------------------------------------
    /** DuckDuckGo image search via the Library backend; up to 40 `images`. */
    imageSearch: (q: string) => get<{ query: string; images: ImageSearchResult[]; count: number }>(`/api/imagesearch?q=${enc(q)}`, 'Image search failed'),
    /** Same-origin URL for an https image, for pages that cannot hotlink. */
    imageProxyUrl: (url: string) => lib(`/api/imageproxy?url=${enc(url)}`),
    webSearch: (q: string) => get<{ results: WebSearchResult[] }>(`/api/websearch?q=${enc(q)}`, 'Search failed'),

    // --- store, remote control, library status ------------------------------
    /** The thumbs-down in the reader's foot bar. */
    sendStoreReport: (body: { book_id: string; message: string; book_title?: string; chapter_index?: number; chapter_title?: string; excerpt?: string }) =>
        send<{ ok: boolean; id: string | number }>('/api/store/report', 'POST', body, 'Could not send the report'),
    /** Phone-remote relay (localhost only). */
    getRemoteControlStatus: () => get<RemoteControlStatus>('/api/remote-control/status', 'Failed to read remote status'),
    restartRemoteControl: () => send<RemoteControlStatus>('/api/remote-control/restart', 'POST', undefined, 'Failed to restart the relay'),
    getLibraryStatus: () => get<LibraryStatus>('/api/library/status', 'Failed to load library status'),

    // --- TTS server ---------------------------------------------------------
    startTtsServer: () => send('/api/tts-server/start', 'POST', undefined, 'Failed to start TTS server'),
    /** Which Kokoro container runs: the video card's ('gpu') or the CPU one. Localhost only. */
    getKokoroCompute: () => get<{ mode: 'gpu' | 'cpu'; running: { gpu: boolean; cpu: boolean } }>('/api/tts-server/compute', 'Could not read the Kokoro mode'),
    setKokoroCompute: (mode: 'gpu' | 'cpu') =>
        send<{ success: boolean; mode: 'gpu' | 'cpu' }>('/api/tts-server/compute', 'POST', { mode }, `Could not switch Kokoro to ${mode.toUpperCase()}`),
    /** Restart (or start) the TTS server or the Kokoro container — the transport bar's lamps. */
    restartSpeechService: (service: 'tts' | 'kokoro') =>
        send<{ success: boolean }>('/api/tts-server/restart', 'POST', { service }, `Failed to restart ${service === 'tts' ? 'the TTS server' : 'Kokoro'}`),

    getVoices: async (): Promise<Voice[]> => {
        const res = await fetch(tts('/api/voices'));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const voices = await res.json();
        return Array.isArray(voices) ? voices : [];
    },
    getTtsConfig: async (): Promise<{ defaultVoice?: string } | null> => {
        try {
            const res = await fetch(tts('/api/config'));
            return res.ok ? await res.json() : null;
        } catch {
            return null;
        }
    },
    // --- to-read chapters (account-wide) -----------------------------------
    getToread: () => get<{ items: ToreadItem[] }>('/api/me/toread', 'Failed to load the to-read chapters'),
    addToread: (body: { bookId: string; href: string; title: string; chapterIndex: number | null }) =>
        send<{ changed?: boolean; item: ToreadItem }>('/api/me/toread', 'POST', body, 'Failed to add to-read chapter'),
    removeToread: (id: string) =>
        send<{ ok?: boolean }>(`/api/me/toread/${enc(id)}`, 'DELETE', undefined, 'Failed to remove to-read chapter'),

};

// --- small shared formatters -------------------------------------------------

export function formatDate(dateStr?: string | null): string {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatWordCount(count?: number): string {
    if (!count) return '';
    if (count >= 1000) return (count / 1000).toFixed(count >= 10000 ? 0 : 1) + 'k';
    return String(count);
}

// Cover placeholder for a book with no cover image: a flat line icon by file
// type (api.js getTypeEmoji returns icon markup now; here it is an element).
export { getTypeIcon as getTypeEmoji } from './icons';

/** 'today' / 'yesterday' / '3d ago' / 'Jul 2, 2026' — for flyout tiles. */
export function relTime(iso?: string | null): string | null {
    if (!iso) return null;
    const d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    const days = Math.floor((Date.now() - d.getTime()) / 86400000);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 30) return days + 'd ago';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Same basis as the transport-bar estimates: 5s per sentence at 1x. */
export function formatApproxTime(seconds: number): string {
    if (seconds >= 3600) {
        const hours = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        return `${hours}h ${mins}m`;
    }
    if (seconds >= 60) return `${Math.floor(seconds / 60)}m`;
    return `${seconds}s`;
}
