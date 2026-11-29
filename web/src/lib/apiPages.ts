// Typed wrappers for the endpoints the library pages (arrange, bookmarks,
// sharing, public shelf, audition, repairs, PDF pages, mobile, import-wait,
// settings, import jobs) talk to. Kept apart from api.ts, which covers the
// reader and the bookshelf.

import { lib, tts } from './config';
import type { Bookmark, BookSummary, ImportJob, Note, RememberItem, Sentence } from './types';

export class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

async function parse<T>(res: Response, fallback: string): Promise<T> {
    const data = await res.json().catch(() => ({}) as Record<string, unknown>);
    if (!res.ok) throw new ApiError((data as { error?: string }).error || `${fallback} (${res.status})`, res.status);
    return data as T;
}

function request<T>(url: string, method = 'GET', body?: unknown, fallback = 'Request failed'): Promise<T> {
    return fetch(url, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    }).then((res) => parse<T>(res, fallback));
}

const enc = encodeURIComponent;
const libReq = <T>(path: string, method?: string, body?: unknown, fallback?: string) =>
    request<T>(lib(path), method, body, fallback);
const ttsReq = <T>(path: string, method?: string, body?: unknown, fallback?: string) =>
    request<T>(tts(path), method, body, fallback);

// --- arrange -----------------------------------------------------------------

export interface ArrangeItem {
    bookId?: string;
    path?: string;
    name?: string;
    /** A wishlist entry — a book not in the library yet. */
    wishId?: string;
    note: string;
}

export interface ArrangeGroup {
    id: string;
    title: string;
    desc: string;
    tint: string;
    alpha?: number;
    x: number;
    y: number;
    w: number;
    h: number;
    items: ArrangeItem[];
}

export interface ArrangeLayout {
    groups: ArrangeGroup[];
}

export interface ArrangeSummary {
    name: string;
    groups?: number;
    updatedAt?: string;
}

export const ArrangeApi = {
    list: () => libReq<{ layouts: ArrangeSummary[] }>('/api/me/arrange', 'GET', undefined, 'Could not list layouts'),
    get: async (name: string): Promise<ArrangeLayout | null> => {
        const res = await fetch(lib(`/api/me/arrange/${enc(name)}`));
        if (res.status === 404) return null;
        return parse<ArrangeLayout>(res, 'Could not load layout');
    },
    put: (name: string, layout: ArrangeLayout) =>
        libReq<ArrangeLayout & { name: string }>(`/api/me/arrange/${enc(name)}`, 'PUT', layout, 'Could not save layout'),
    rename: (name: string, newName: string) =>
        libReq<{ name: string }>(`/api/me/arrange/${enc(name)}/rename`, 'POST', { name: newName }, 'Could not rename'),
    delete: async (name: string) => {
        const res = await fetch(lib(`/api/me/arrange/${enc(name)}`), { method: 'DELETE' });
        if (!res.ok && res.status !== 404) throw new ApiError(`HTTP ${res.status}`, res.status);
    },
};

/** A book wanted but not owned yet: on the Arrange shelf, placeable on a board. */
export interface Wish {
    id: string;
    title: string;
    author: string;
    addedAt: string;
}

export const WishesApi = {
    get: () => libReq<{ wishes: Wish[] }>('/api/me/wishes', 'GET', undefined, 'Could not load the wishlist'),
    put: (wishes: Wish[]) => libReq<{ wishes: Wish[] }>('/api/me/wishes', 'PUT', { wishes }, 'Could not save the wishlist'),
};

// --- indexed files & imports -------------------------------------------------

export interface IndexedFile {
    path: string;
    name: string;
    title?: string;
    rel?: string;
    rootName?: string;
    coverUrl?: string | null;
    created?: string | null;
    modified?: string | null;
    tags?: string[];
    imported?: boolean;
}

export type { ImportJob } from './types';

export const FilesApi = {
    all: () => libReq<{ files: IndexedFile[]; truncated?: boolean }>('/api/fs/all', 'GET', undefined, 'Could not list files'),
    /** Starts (or joins) the import of a browse-page file. */
    importPath: async (path: string): Promise<{ book?: BookSummary; jobId?: string }> => {
        const res = await fetch(lib('/api/fs/import'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path, async: true }),
        });
        const data = (await res.json().catch(() => ({}))) as { book?: BookSummary; jobId?: string; error?: string };
        // 409: an earlier click already started this import — follow that job.
        if (data.jobId) return { jobId: data.jobId };
        if (!res.ok) throw new ApiError(data.error || `HTTP ${res.status}`, res.status);
        return { book: data.book };
    },
};

export const JobsApi = {
    list: () => libReq<{ jobs: ImportJob[] }>('/api/jobs', 'GET', undefined, 'Could not list jobs'),
    get: (id: string) => libReq<ImportJob>(`/api/jobs/${enc(id)}`, 'GET', undefined, 'Lost track of the import job'),
    cancel: (id: string) => fetch(lib(`/api/jobs/${enc(id)}`), { method: 'DELETE' }).catch(() => undefined),
};

// --- bookmarks across books --------------------------------------------------

export interface BookmarksBook {
    id: string;
    slug?: string;
    title: string;
    author?: string | null;
    type?: string;
    coverUrl?: string | null;
    readable?: boolean;
}

export interface BookmarksRow {
    book: BookmarksBook;
    bookmarks: Bookmark[];
    notes: Note[];
    remember: RememberItem[];
    updatedAt?: string;
}

export const BookmarksApi = {
    all: async (): Promise<BookmarksRow[]> => {
        const res = await fetch(lib('/api/me/bookmarks'));
        return parse<BookmarksRow[]>(res, 'Could not load bookmarks');
    },
    /** The per-book record is saved whole; the server keeps `trash` when omitted. */
    put: (bookId: string, body: { bookmarks: Bookmark[]; notes: Note[]; remember: RememberItem[] }) =>
        libReq(`/api/me/bookmarks/${enc(bookId)}`, 'PUT', body, 'Could not save'),
};

// --- sharing -----------------------------------------------------------------

export interface SharePerson {
    id: string;
    username: string;
    since?: string;
    at?: string;
    seesFromMe?: number;
    sharesWithMe?: number;
}

export interface SharedBook {
    id: string;
    slug?: string;
    title: string;
    author?: string | null;
    tags?: string[];
    coverUrl?: string | null;
    share?: 'connections' | 'public' | '' | null;
}

export interface SharedCollection {
    id: string;
    name: string;
    bookCount: number;
    visibility: 'public' | 'connections' | string;
}

export interface SharingData {
    me?: { id: string; username: string };
    page: { enabled?: boolean; blurb?: string; url: string; publicBooks: number };
    invite: { code: string; url: string };
    connections: SharePerson[];
    incoming: SharePerson[];
    outgoing: SharePerson[];
    books: SharedBook[];
    collections: SharedCollection[];
}

export const SharingApi = {
    get: () => libReq<SharingData>('/api/sharing', 'GET', undefined, 'Could not load sharing'),
    setPage: (patch: { enabled?: boolean; blurb?: string }) => libReq('/api/sharing/page', 'PUT', patch),
    request: (username: string) =>
        libReq<{ connected?: boolean; user: { username: string } }>('/api/sharing/requests', 'POST', { username }),
    accept: (userId: string) => libReq(`/api/sharing/requests/${enc(userId)}/accept`, 'POST'),
    decline: (userId: string) => libReq(`/api/sharing/requests/${enc(userId)}/decline`, 'POST'),
    cancel: (userId: string) => libReq(`/api/sharing/requests/${enc(userId)}`, 'DELETE'),
    disconnect: (userId: string) => libReq(`/api/sharing/connections/${enc(userId)}`, 'DELETE'),
    rotateInvite: () => libReq('/api/sharing/invite/rotate', 'POST'),
    setBookShare: (bookId: string, level: string | null) =>
        libReq(`/api/books/${enc(bookId)}/share`, 'PUT', { level }, 'Could not change the share level'),
};

// --- public shelf (no sign-in) ----------------------------------------------

export interface PublicBook {
    id: string;
    slug?: string;
    title: string;
    author: string;
    type: string;
    totalWords?: number | null;
    dateAdded?: string;
    tags: string[];
    coverUrl: string | null;
    originalFilename?: string | null;
    originalSize?: number;
    downloadUrl?: string | null;
    syncZipUrl: string;
    readerUrl: string;
}

export interface PublicCollection {
    id?: string;
    name: string;
    description?: string;
    books: { id: string; slug?: string; title: string; note?: string; coverUrl?: string | null }[];
}

export interface PublicShelf {
    user: { username: string };
    blurb?: string;
    books: PublicBook[];
    collections?: PublicCollection[];
}

export const publicFeedPath = (username: string) => `/api/public/${enc(username)}`;

export const PublicApi = {
    shelf: async (username: string): Promise<PublicShelf> => {
        const res = await fetch(lib(publicFeedPath(username)));
        if (!res.ok) throw new ApiError('gone', res.status);
        return res.json();
    },
};

// --- network PIN -------------------------------------------------------------

export interface PinInfo {
    canManage: boolean;
    set: boolean;
    isDefault?: boolean;
    updatedAt?: string | null;
}

export const PinApi = {
    get: () => libReq<PinInfo>('/api/auth/local/pin', 'GET', undefined, 'Could not read the PIN'),
    /** An empty string removes the PIN. */
    set: (pin: string) => libReq('/api/auth/local/pin', 'POST', { pin }, 'Could not save the PIN'),
};

// --- repairs ---------------------------------------------------------------

export interface FixAffected {
    id: string;
    title: string;
    author?: string;
    preUnwrapped: number;
    chapters: number;
}

export interface FixResult {
    fixed: { id?: string; title: string; before: number; after: number; chaptersChanged: number }[];
    skipped: unknown[];
    failed: { id?: string; title: string; error: string }[];
}

export const FixApi = {
    scan: () => libReq<{ scanned: number; affected: FixAffected[] }>('/api/fix/code-sentences', 'GET', undefined, 'Scan failed'),
    fixAll: () => libReq<FixResult>('/api/fix/code-sentences', 'POST', undefined, 'Repair failed'),
    fixOne: (id: string) => libReq<FixResult>(`/api/fix/code-sentences/${enc(id)}`, 'POST', undefined, 'Repair failed'),
};

// --- PDF page rendering ----------------------------------------------------

export interface PdfPagesBook {
    id: string;
    title: string;
    pageCount: number;
    rasterPages: number;
    wholeBook: boolean;
}

export interface PdfPage {
    page: number;
    mode: 'raster' | 'vector';
    verdict: string;
    imageArea: number;
    ink: number | null;
    threshold: number | null;
    hasOriginal: boolean;
    canRestore: boolean;
}

export interface PdfPagesReport {
    id: string;
    dpi: number;
    wholeBook: boolean;
    pages: PdfPage[];
}

export const PdfPagesApi = {
    books: () => libReq<{ books: PdfPagesBook[] }>('/api/pdf-pages/books', 'GET', undefined, 'Could not list books'),
    report: (id: string) => libReq<PdfPagesReport>(`/api/pdf-pages/${enc(id)}`, 'GET', undefined, 'Could not measure pages'),
    thumb: (id: string, page: number, layer: 'bg' | 'true') => lib(`/api/pdf-pages/${enc(id)}/thumb/${page}?layer=${layer}`),
    setMode: (id: string, page: number, mode: 'raster' | 'vector') =>
        libReq<{ updated?: Partial<PdfPage> }>(`/api/pdf-pages/${enc(id)}/${page}`, 'POST', { mode }, 'Could not change the page'),
};

// --- Android build ---------------------------------------------------------

export interface MobileRelease {
    version: string;
    build: number | string;
    date: string;
    size: number;
    file: string;
    notes?: string[];
}

export interface MobileVersion {
    version?: string;
    pendingDeploy?: boolean;
    notes?: string[];
    latest?: MobileRelease | null;
    releases?: MobileRelease[];
}

export const MobileApi = {
    version: () => libReq<MobileVersion>('/api/mobile/version', 'GET', undefined, 'Could not load version info'),
};

// --- TTS backend: audition -------------------------------------------------

export interface AuditionVoice {
    id: string;
    name?: string;
    engine: string;
    gender?: string;
    language?: string;
    region?: string;
    quality?: string;
    speaker?: string;
    hidden?: boolean;
}

export interface VoiceNote {
    ts: number;
    text: string;
}

export interface VoiceMeta {
    description?: string;
    notes?: VoiceNote[];
    rating?: 'good' | 'ok' | 'bad' | null;
    gainDb?: number;
    hidden?: boolean;
}

export interface TtsEffect {
    id: string;
    name: string;
    description?: string;
}

export interface TtsRenderParams {
    speed: string;
    effect: string;
    smooth: boolean;
}

export const AuditionApi = {
    voices: () => ttsReq<AuditionVoice[]>('/api/voices?includeHidden=1', 'GET', undefined, 'Could not list voices'),
    meta: () => ttsReq<Record<string, VoiceMeta>>('/api/voice-meta', 'GET', undefined, 'Could not load voice notes'),
    config: () => ttsReq<{ defaultVoice?: string; effects?: TtsEffect[] }>('/api/config'),
    cacheStats: () => ttsReq<{ count: number; totalSizeMB: number }>('/api/cache/stats'),
    saveMeta: (id: string, patch: Partial<VoiceMeta>) => ttsReq<VoiceMeta>(`/api/voice-meta/${enc(id)}`, 'PUT', patch),
    addNote: (id: string, text: string) => ttsReq<VoiceNote>(`/api/voice-meta/${enc(id)}/notes`, 'POST', { text }),
    deleteNote: (id: string, ts: number | string) => ttsReq(`/api/voice-meta/${enc(id)}/notes/${ts}`, 'DELETE'),
    /** The render URL for one clip; the response carries X-Cache and X-Gain-Db headers. */
    renderUrl: (voiceId: string, text: string, p: TtsRenderParams) => {
        const q = new URLSearchParams({ text, voice: voiceId, format: 'mp3', useCache: 'true', speed: p.speed, effects: p.effect });
        if (p.smooth) q.set('smoothSpeed', '1');
        return tts(`/api/tts?${q}`);
    },
};

// --- sign in (login.html) ----------------------------------------------------

export interface AuthUser {
    id: number | string;
    username: string;
    email?: string | null;
    isAdmin?: boolean;
    demo?: boolean;
}

export interface LocalSignInInfo {
    available: boolean;
    pinRequired: boolean;
    user: AuthUser;
}

export const AuthApi = {
    /** Is the one-click Local account on offer from this network, and does it want a PIN? */
    local: () => libReq<LocalSignInInfo>('/api/auth/local'),
    /** Take the Local shortcut (pin may be empty when none is set). */
    localSignIn: (pin: string) => libReq<{ user: AuthUser }>('/api/auth/local', 'POST', { pin }, 'Something went wrong'),
    login: (username: string, email: string, password: string) =>
        libReq<{ user: AuthUser }>('/api/auth/login', 'POST', { username, email, password }, 'Something went wrong'),
    register: (username: string, email: string, password: string) =>
        libReq<{ user: AuthUser }>('/api/auth/register', 'POST', { username, email, password }, 'Something went wrong'),
    logout: () => libReq<{ ok?: boolean }>('/api/auth/logout', 'POST'),
    me: () => libReq<{ user: AuthUser }>('/api/auth/me'),
};

// --- library status (status.html) --------------------------------------------

export interface StatusAudio {
    status: 'full' | 'partial' | 'none' | string;
    total: number;
    withAudio: number;
    needed?: number;
    multivoice?: boolean;
}

export interface StatusBook {
    id: string;
    title: string;
    author: string;
    type: string | null;
    inLibrary: boolean;
    trashed: boolean;
    pageCount: number;
    totalBytes: number;
    audioBytes: number;
    originalBytes: number;
    audio?: StatusAudio;
}

export interface LibraryStatus {
    totalBytes: number;
    books: StatusBook[];
}

export const StatusApi = {
    load: () => libReq<LibraryStatus>('/api/library/status', 'GET', undefined, 'Could not load the library status'),
    removeOrphans: () =>
        libReq<{ removed: string[]; freedBytes: number }>('/api/library/orphans', 'DELETE', undefined, 'Could not remove orphans'),
    openFolder: (id: string) => libReq(`/api/books/${enc(id)}/open-folder`, 'POST'),
};

// --- browse (the Files page) -----------------------------------------------

import type { FsIndexRoot, FsListing, FsSearch } from './browse';
import type { BookSummary as FsBook } from './types';

export interface DropboxStatus {
    configured: boolean;
    connected: boolean;
    authUrl?: string;
}

/** The import endpoint answers 202 + job id, 200 + book (already imported) or 409 + the job already running. */
export interface FsImportResult {
    success?: boolean;
    alreadyImported?: boolean;
    book?: FsBook;
    jobId?: string;
    error?: string;
}

export const BrowseApi = {
    list: (path?: string | null) => libReq<FsListing>('/api/fs/list' + (path ? `?path=${enc(path)}` : ''), 'GET', undefined, 'Could not read folder'),
    search: (q: string) => libReq<FsSearch>(`/api/fs/search?q=${enc(q)}`, 'GET', undefined, 'Search failed'),
    indexes: () => libReq<{ roots: FsIndexRoot[] }>('/api/fs/indexes'),
    addIndex: (path: string, peerKey?: string) =>
        libReq<{ roots: FsIndexRoot[] }>('/api/fs/indexes', 'POST', peerKey ? { path, peerKey } : { path }, 'Indexing failed'),
    removeIndex: (path: string) => libReq<{ success: boolean }>(`/api/fs/indexes?path=${enc(path)}`, 'DELETE', undefined, 'Could not remove index'),
    /** No path rebuilds every index. */
    reindex: (path?: string) => libReq<{ roots: FsIndexRoot[] }>('/api/fs/reindex', 'POST', path ? { path } : undefined, 'Indexing failed'),
    openFolder: (path: string) => libReq<{ success: boolean }>('/api/fs/open-folder', 'POST', { path }, 'Could not open folder'),
    scanCovers: (path: string) =>
        libReq<{ scanned: number; failed: number; skipped: number; truncated?: boolean; covers: Record<string, string> }>(
            '/api/fs/scan-covers',
            'POST',
            { path },
            'Cover scan failed',
        ),
    downloadOne: (path: string) => libReq<{ success: boolean; dest: string }>('/api/fs/download', 'POST', { path }, 'Download failed'),
    downloadMany: (paths: string[]) =>
        libReq<{ success: boolean; dir: string; copied: string[]; errors: { path: string; error: string }[] }>(
            '/api/fs/download',
            'POST',
            { paths },
            'Download failed',
        ),
    trash: (path: string) => libReq<{ success: boolean; trashDir: string }>('/api/fs/trash', 'POST', { path }, 'Could not delete'),
    setTags: (path: string, tags: string[]) => libReq<{ success: boolean; tags: string[]; imported: boolean }>('/api/fs/tags', 'PUT', { path, tags }, 'Could not save tags'),
    bulkTags: (paths: string[], mode: 'add' | 'remove', tags: string[]) =>
        libReq<{ success: boolean; changed: number; tags: Record<string, string[]> }>('/api/fs/tags/bulk', 'POST', { paths, [mode]: tags }, 'Bulk tag failed'),
    /** Raw: the caller reads the status (202 job / 200 book / 409 running). */
    import: async (path: string): Promise<{ status: number; data: FsImportResult }> => {
        const res = await fetch(lib('/api/fs/import'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path, async: true }),
        });
        const data = (await res.json().catch(() => ({}))) as FsImportResult;
        return { status: res.status, data };
    },
    peerKey: () => libReq<{ key: string }>('/api/peer/key', 'GET', undefined, 'Could not read peer key'),
    dropboxStatus: () => libReq<DropboxStatus>('/api/dropbox/status'),
    dropboxAuth: (code: string) => libReq<DropboxStatus>('/api/dropbox/auth', 'POST', { code }, 'Dropbox sign-in failed'),
};

// --- developer / test pages (test.html, pdf-toc-test.html, tests/sentenceProcessing) ---

export interface ConversionChapter {
    title: string;
    iframeSrc: string;
    filePath: string;
    screenshotUrl: string | null;
    pageNum: number | null;
    chapterPages: string | null;
}

export interface ConversionBook {
    id: string;
    slug?: string;
    title: string;
    type: string;
    converter?: string | null;
    coverUrl: string | null;
    originalFileUrl: string;
    originalFilePath: string;
    author?: string | null;
    isbn?: string | null;
    publishDate?: string | null;
    publisher?: string | null;
    fileCreated?: string | null;
    fileModified?: string | null;
    tocCount: number;
    tocScreenshotUrl: string | null;
    firstChapter: ConversionChapter | null;
    thirdChapter: ConversionChapter | null;
    lastChapter: ConversionChapter | null;
    top10Toc: string[];
}

export interface TocDebugItem {
    title: string;
    href?: string;
    level?: number;
}

export interface SentenceTestResult {
    html: string;
    sentences: Sentence[];
    count: number;
    saved: boolean;
    error?: string;
}

export const DevTestApi = {
    /** Every book with its TOC and first/third/last chapter samples (/api/test). */
    conversionReport: () => libReq<ConversionBook[]>('/api/test', 'GET', undefined, 'Failed to load test data'),
    book: (id: string) =>
        libReq<{ title: string; type: string; toc?: TocDebugItem[] }>(`/api/books/${enc(id)}`, 'GET', undefined, 'Book not found'),
    /** The raw toc.json beside the book; [] when there is none. */
    rawToc: (id: string) =>
        fetch(lib(`/library/${enc(id)}/toc.json`)).then((r) => (r.ok ? (r.json() as Promise<unknown>) : [])),
    sentenceFiles: () => libReq<string[]>('/api/test/sentence-processing/files'),
    sentenceProcess: (file: string, markAttributions: boolean) =>
        libReq<SentenceTestResult>('/api/test/sentence-processing/process', 'POST', { file, markAttributions }),
};
