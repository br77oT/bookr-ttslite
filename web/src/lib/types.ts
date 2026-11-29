// Shapes returned by the library backend (pojo) and the TTS backend.
// Written from the live responses; everything optional is genuinely optional
// depending on book type and how the book was imported.

export interface AudioSummary {
    status: 'none' | 'partial' | 'full';
    total?: number;
    needed?: number;
    withAudio?: number;
    multivoice?: boolean;
}

export interface BookSummary {
    id: string;
    slug?: string;
    title: string;
    author?: string | null;
    type: string;
    converter?: string | null;
    originalFilename?: string | null;
    dateAdded?: string;
    lastOpened?: string | null;
    totalSentences?: number;
    totalWords?: number;
    pageCount?: number;
    tags?: string[];
    coverUrl?: string | null;
    audio?: AudioSummary;
    progressPercent?: number | null;
    pinnedAt?: string | null;
    boardAt?: string | null;
    boardNote?: string | null;
    hasCompanion?: boolean;
    isPrivate?: boolean;
    variantGroup?: string | null;
    pageImageMode?: boolean;
    trashedAt?: string | null;
    /** On the bottom shelf (the "reading now" row) since. */
    bottomShelfAt?: string | null;
    /** My rating, 1-5; absent when unrated. */
    rating?: number;
    /** Outgoing share level set by the owner. */
    share?: ShareLevel;
    /** Who shared this book with me (an incoming share). */
    sharedBy?: SharingUser | null;
    /** The sharer's tags on an incoming share. */
    sharedTags?: string[];
    /** False for a book someone else owns: no share / delete controls. */
    canEdit?: boolean;
    tagline?: string | null;
    description?: string | null;
    publisher?: string | null;
    publishDate?: string | null;
    chapterCount?: number;
    /** Generated spine look for the shelf view (utils/spine.js), stored on the record. */
    spine?: BookSpine | null;
}

/** How a book's spine is drawn on the shelf: built once on the server so it never shifts. */
export interface BookSpine {
    color?: string;
    ink?: string;
    band?: string;
    width?: number;
    heightPct?: number;
    tilt?: number;
    gap?: number;
    font?: string;
    scale?: number;
    weight?: number;
    caps?: boolean;
    twoLine?: boolean;
    outline?: boolean;
    outlineColor?: string;
    /** Escaped server-built lettering markup (.spine-title / .spine-author). */
    html?: string;
}

export interface Chapter {
    index: number;
    title?: string;
    href?: string;
    file?: string;
    sentenceCount?: number;
    wordCount?: number;
    startSentence?: number;
    startPage?: number;
    endPage?: number;
}

export interface TocItem {
    title: string;
    href?: string;
    level?: number;
    children?: TocItem[];
}

export interface Book extends BookSummary {
    /** A fast-opened import whose tail (figures, page screenshots) is still running. */
    processing?: boolean;
    /** Pages rasterised individually (pdf2htmlEX imports). */
    pageImagePages?: unknown[];
    toc?: TocItem[];
    chapters?: Chapter[];
    hasAudio?: boolean;
    audioChapters?: number[];
    hasMultivoiceAudio?: boolean;
    chapterCount?: number;
    sentenceCount?: number;
    publisher?: string | null;
    authorWebsite?: string | null;
    authorEmail?: string | null;
    publisherEmail?: string | null;
    ownerId?: string | number | null;
    /** Free-text publication date as captured at import ("2008", "March 2019"). */
    publishDate?: string | null;
}

export interface Sentence {
    index: number;
    text: string;
    textForSpeech?: string;
    speaker?: string;
    /** Set client-side by the reader's monospace-font scan. */
    isCode?: boolean;
    /**
     * Set client-side by the "do not read" list: a hand mark or a "begins
     * with" rule. The player skips these while skipNoRead is on.
     */
    noRead?: boolean;
    /** Why it was silenced — the matching rule or 'manual'. */
    noReadWhy?: string;
    /**
     * Set client-side when the sentence sits inside an h1–h6: which heading
     * element (an ordinal within the chapter), its level and its whole text.
     * What a 'section' do-not-read rule matches and measures its run by.
     */
    heading?: SentenceHeading;
}
export interface SentenceHeading {
    id: number;
    level: number;
    text: string;
}

export interface ChapterPayload {
    index: number;
    content: string;
    sentences?: Sentence[];
}

export interface Mp3Timestamp {
    index: number;
    start: number;
    end: number;
    duration?: number;
    speaker?: string;
    voice?: string;
}

export interface Mp3Timestamps {
    sentences?: Mp3Timestamp[];
    sentenceCount?: number;
    totalDuration: number;
    voiceId?: string;
    generatedAt?: string;
}

export interface ChapterAudio {
    available?: boolean;
    mp3Url?: string;
    timestamps?: Mp3Timestamps;
    hasMultivoice?: boolean;
    isMultivoice?: boolean;
}

export interface Voice {
    id: string;
    name?: string;
    gender?: string;
    engine?: string;
}

export interface SpeakerInfo {
    index: number;
    speaker: string;
    isDialogue?: boolean;
    confidence?: string;
    voiceId?: string | null;
}

export interface SpeakersPayload {
    speakers: SpeakerInfo[];
    distinct: { speaker: string; count: number; voiceId?: string | null }[];
    hasAssignments: boolean;
}

export interface ProperNoun {
    name: string;
    displayName?: string;
    category: string;
    count: number;
    sentences?: number[];
}

export interface ProperNounsPayload {
    summary?: { totalNouns?: number };
    nouns?: ProperNoun[];
    chapterNouns?: Record<number, { nouns: ProperNoun[] }>;
}

export interface BookImage {
    src: string;
    alt?: string;
    chapterIndex: number;
    chapterTitle: string;
    sentenceIndex: number;
}

export interface AudioStatus {
    status: 'not_started' | 'generating' | 'completed' | 'unavailable';
    completedChapters?: number;
    totalChapters?: number;
}

export interface Bookmark {
    id: string;
    chapterIndex: number;
    chapterTitle?: string;
    sentenceIndex: number;
    sentenceEndIndex?: number;
    text: string;
    createdAt: string;
    /** 'photoread' etc. for a bookmark mirrored from elsewhere; the session it came from. */
    source?: string;
    sessionId?: string;
}

export interface Note extends Omit<Bookmark, 'sentenceIndex' | 'sentenceEndIndex'> {
    note: string;
    /** When `text` is a phrase picked out of a sentence: the whole sentence(s) it came from. */
    context?: string;
    /** Null only for an AI turn asked before playback started; it then navigates to the top of its section. */
    sentenceIndex: number | null;
    sentenceEndIndex?: number | null;
    /** 'picture' for a note whose point is an image rather than words. */
    media?: 'picture';
    /** Path of the saved copy of a picture note's image (/api/me/note-images/…), null until chosen. */
    image?: string | null;
    imageSource?: string;
    imageTitle?: string;
    /** 'ai' for a turn of an Ask conversation; 'photoread' etc. for other provenance. */
    source?: string;
    /** Which side of an AI exchange this turn is. */
    role?: 'user' | 'assistant';
    /** Emoji reactions, in the order they were added; one of each at most. See REACTIONS. */
    reactions?: string[];
    /** Id of the category it is filed under (see noteCategories); one at most. */
    category?: string;
    /**
     * A minor note: running commentary written to keep up with the material,
     * not a thought worth keeping. Listed in its own panel, out of the way of
     * the notes that matter.
     */
    minor?: boolean;
    /** #rrggbb of its own, overriding its category's colour. */
    color?: string;
    updatedAt?: string;
    sessionId?: string;
}

/**
 * A "thing to remember": the exact selection (destined to become a flashcard)
 * plus the sentence it came from as `context`. Several may share a sentence.
 */
export interface RememberItem {
    id: string;
    chapterIndex: number;
    chapterTitle?: string;
    sentenceIndex: number;
    sentenceEndIndex?: number;
    text: string;
    context?: string;
    createdAt: string;
}

export type TrashKind = 'bookmark' | 'note' | 'remember';

/** A deleted bookmark, note or remember item, waiting in the Deleted panel. */
export interface TrashItem {
    id: string;
    kind: TrashKind;
    entry: Bookmark | Note | RememberItem;
    deletedAt: string;
}

/** The one stored record per book: localStorage `reader-notes-<bookId>` and /api/me/bookmarks/:bookId. */
export interface NotesRecord {
    bookmarks: Bookmark[];
    notes: Note[];
    remember: RememberItem[];
    trash: TrashItem[];
}

export interface AuthUser {
    id: string | number;
    username: string;
    local?: boolean;
    isAdmin?: boolean;
}

export interface MultivoiceSettings {
    enabled?: boolean;
    voiceAssignments?: Record<string, { voiceId?: string | null; gender?: string; ageBand?: string }>;
    characters?: MultivoiceCharacter[];
}

export interface MultivoiceCharacter {
    name: string;
    quoteCount?: number;
    chapterCount?: number;
    gender?: string;
    ageBand?: string;
    voiceId?: string | null;
    /** Uploaded avatar URL, merged into GET /characters by the Library backend. */
    avatar?: string | null;
}

export interface ListenPayload {
    totalSeconds?: number;
    byHour?: { hour: string; seconds: number }[];
    opens?: { opens?: number };
}

export interface Variant {
    converter: string;
    id: string;
    slug?: string;
    current?: boolean;
}

/** A chapter marked to come back to, from any book (`/api/me/toread`). */
export interface ToreadItem {
    id: string;
    bookId: string;
    /** The entry's TOC href, or `chapter:<n>` for a chapters-as-TOC book. */
    href: string;
    title: string;
    chapterIndex: number | null;
    addedAt: string;
    bookTitle?: string;
    bookAuthor?: string;
    coverUrl?: string | null;
    /** The book is no longer in the library. */
    missing?: boolean;
}

// ---- import jobs ------------------------------------------------------------

export type ImportJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'timeout' | 'cancelled';

/** importQueue.publicView(job): what /api/jobs and /api/jobs/:id return. */
export interface ImportJob {
    id: string;
    label: string;
    status: ImportJobStatus;
    /** The worker's current step while running. */
    step?: string | null;
    /** The book is readable while further processing continues. */
    partial?: boolean;
    error?: string | null;
    book?: BookSummary | null;
    toc?: TocItem[] | null;
    queuedAt?: number;
    startedAt?: number | null;
    finishedAt?: number | null;
    queuePosition?: number | null;
    elapsedMs?: number | null;
    /** Tail of the worker's output — what explains a failure. */
    log?: string[];
}

/** The 202 from /api/upload. */
export interface UploadAck {
    success: boolean;
    jobId: string;
    status: ImportJobStatus;
    poll: string;
}

export interface ImportResult {
    success: true;
    book: BookSummary;
    toc: TocItem[] | null;
}

// ---- sharing, book panel, collections ---------------------------------------

export type ShareLevel = 'connections' | 'public' | null;

export interface SharingUser {
    id: string | number;
    username: string;
    since?: string;
    at?: string;
    sharesWithMe?: number;
    seesFromMe?: number;
}

export interface SharingInfo {
    me: SharingUser;
    page: { enabled: boolean; blurb?: string; url: string; publicBooks: number };
    invite: { code: string; url: string };
    connections: SharingUser[];
    incoming: SharingUser[];
    outgoing: SharingUser[];
    books: (BookSummary & { share?: ShareLevel })[];
    collections: Collection[];
}

/** GET /api/books/:id/info */
export interface BookInfo extends BookSummary {
    titleBefore?: string | null;
    tagline?: string | null;
    description?: string | null;
    publishDate?: string | null;
    publisher?: string | null;
    isbn?: string | null;
    fixedLayout?: boolean;
    sourcePath?: string | null;
    fileSize?: number;
    fileModified?: string | null;
    folderSize?: number;
    chapterCount?: number;
    hasAudio?: boolean;
    canEdit?: boolean;
    rating?: number;
    note?: string;
    reviewedAt?: string | null;
    ratings?: BookRatings;
}

export interface RatingSource {
    rating?: number | null;
    count?: number | null;
    url?: string | null;
}

export interface BookRatings {
    goodreads?: RatingSource | null;
    amazon?: RatingSource | null;
    fetchedAt?: string;
}

/** A file item in a collection (a document not yet imported, by absolute path). */
export interface CollectionFile {
    path: string;
    name: string;
    exists?: boolean;
    /** Set once the file has been imported as a book. */
    imported?: { id: string; slug?: string; title?: string; coverUrl?: string | null } | null;
}

export interface CollectionTask {
    id: number;
    title: string;
    dueDate?: string | null;
    done?: boolean;
    createdAt?: string;
    doneAt?: string | null;
}

export type CollectionVisibility = 'private' | 'connections' | 'public';

/** utils/collections.js serialize(): one of my collections. */
export interface Collection {
    id: number;
    name: string;
    description?: string;
    /** 0 none, 1 low, 2 medium, 3 high */
    priority: number;
    dueDate?: string | null;
    hidden?: boolean;
    visibility?: CollectionVisibility;
    createdAt?: string;
    updatedAt?: string;
    bookIds: string[];
    files: CollectionFile[];
    /** bookId -> note */
    notes?: Record<string, string>;
    /** bookId -> ISO added time */
    added?: Record<string, string>;
    tasks: CollectionTask[];
}

/** GET /api/collections/shared: a connection's collection, with the books I may see. */
export interface SharedCollection {
    id: number;
    name: string;
    description?: string;
    priority: number;
    dueDate?: string | null;
    visibility?: CollectionVisibility;
    updatedAt?: string;
    owner?: { id?: string; username?: string } | null;
    books: { id: string; slug?: string; title: string; author?: string | null; coverUrl?: string | null; note?: string; addedAt?: string }[];
    hiddenCount?: number;
}

export interface CollectionRefs {
    bookIds?: string[];
    paths?: string[];
}

// ---- account extras ---------------------------------------------------------

export interface LastClick {
    chapterIndex: number;
    sentenceIndex: number;
    at: string;
}

export interface RecentChapterEntry {
    index?: number;
    title: string;
    href?: string;
    startSentence?: number;
    sentenceCount?: number;
    percent?: number;
    current?: boolean;
    /** 1-based place among the book's level-1 chapters (`/api/me/chapters`). */
    ordinal?: number;
    chapterIndex?: number;
    sentenceIndex?: number;
    /** A physical page to land on instead of a sentence (page-image books). */
    page?: number | null;
    state?: 'done' | 'current' | 'ahead' | string;
}

export interface RecentChaptersBook extends BookSummary {
    bookPercent?: number;
    /** 1-based ordinal of the chapter the reader is in; 0 before the first. */
    currentOrdinal?: number;
    chapterCount?: number;
    chapters?: RecentChapterEntry[];
    entries?: RecentChapterEntry[];
}

/** One row of `/api/me/activity/top`: opens and listening per book since a date. */
export interface ActivityBook {
    bookId: string;
    opens: number;
    seconds: number;
    lastOpened?: string | null;
    listenHours?: number;
}

/** One silenced sentence, or a run of them — the sentence-level bookmark (reader-noread.js). */
export interface NoReadMark {
    id: string;
    chapterIndex: number;
    chapterTitle?: string;
    /** data-sentence id of the first silenced sentence (not the player's array position). */
    sentenceIndex: number;
    /** Last sentence of the run; equals sentenceIndex for a single line. */
    sentenceEndIndex?: number;
    text?: string;
    createdAt?: string;
}

/** 'section' silences a heading that matches and every line under it, up to the next heading of the same or a shallower level. */
export type NoReadRuleMode = 'starts' | 'contains' | 'exact' | 'section';

/** "Skip any line that begins with / contains / is exactly …". */
export interface NoReadRule {
    id: string;
    text: string;
    mode: NoReadRuleMode;
    caseSensitive?: boolean;
    /** This book only, or the whole library (the server files these separately). */
    scope: 'book' | 'all';
    enabled?: boolean;
    createdAt?: string;
}

export interface NoReadPayload {
    marks: NoReadMark[] | null;
    rules: NoReadRule[];
    updatedAt: string | null;
}

export interface PhotoreadSession {
    id: string;
    bookId: string;
    title: string;
    step: string;
    createdAt: string;
    updatedAt?: string;
    [k: string]: unknown;
}

export interface ArrangeGroup {
    id: string;
    title: string;
    desc?: string;
    tint?: '' | 'panel2' | 'ac' | 'ok' | 'warn' | 'bad';
    alpha?: number;
    x: number;
    y: number;
    w: number;
    h: number;
    items: ({ bookId: string; note?: string } | { path: string; name: string; note?: string })[];
}

export interface ArrangeSummary {
    name: string;
    groups?: number;
    items?: number;
    updatedAt?: string;
}

export interface ArrangeLayout {
    name: string;
    groups: ArrangeGroup[];
    updatedAt?: string;
}

// ---- AI -----------------------------------------------------------------------

export interface Summary {
    text: string;
    style?: string;
    chars?: number;
    generatedAt?: string;
    /** ISO time the summary was made (what the Summary sidebar's meta line shows). */
    createdAt?: string;
    /** Only the start of a long section was read. */
    truncated?: boolean;
    chapterTitle?: string;
    sourceHash?: string;
    [k: string]: unknown;
}

export type ReportKind = 'outline' | 'paragraphs' | 'quotes' | string;

export interface ReportUnit {
    n: number;
    label: string;
    startSentence?: number;
    endSentence?: number;
}

export interface ReportUnits {
    kind: ReportKind;
    mode?: string;
    note?: string;
    groupSize?: number;
    chars: number;
    units: number;
    batches: number;
    preview: ReportUnit[];
}

/** One entry of a chapter report, anchored to the `data-sentence` it was made from. */
export interface ReportItem {
    title?: string;
    summary?: string;
    /** The unit it came from ("¶ 12–14", a heading); shown when it differs from the title. */
    label?: string;
    /** Outline nesting, 1-based. */
    level?: number;
    /** data-sentence of the first sentence; absent when the server could not anchor it. */
    startSentence?: number | null;
    endSentence?: number | null;
}

export interface Report {
    kind: ReportKind;
    items?: ReportItem[];
    generatedAt?: string;
    createdAt?: string;
    groupSize?: number;
    note?: string;
    partial?: boolean;
    [k: string]: unknown;
}

export interface AskTurn {
    role: 'user' | 'assistant';
    text: string;
}

export interface LearnChapter {
    [k: string]: unknown;
}

export interface AiStatus {
    up: boolean;
    url?: string;
    dir?: string;
    canStart: boolean;
    error?: string | null;
}

// ---- book admin ---------------------------------------------------------------

/** One chapter as detected in the book's own text (utils/book-structure.js). */
export interface StructureChapter {
    /** Page number (unit 'page') or 0-based spine section (unit 'section'). */
    at: number;
    title: string;
    level?: number;
    printedPage?: number | null;
    /** How the position was arrived at; contains "verified" when the heading was found on that page. */
    source?: string;
}

/** GET /api/books/:id/structure — where the book's parts actually are. */
export interface BookStructure {
    unit: 'page' | 'section';
    tocAt?: number[];
    contentStart: number;
    contentStartSource?: string;
    pageOffset?: number | null;
    /** Set when the conversion produced fewer pages than the PDF has. */
    readerPages?: number | null;
    total?: number;
    chapters?: StructureChapter[];
}

export interface CapitalizedTerm {
    term: string;
    count: number;
}

/** GET /api/books/:id/capitalized-terms — scanned server-side, cached per book. */
export interface CapitalizedTerms {
    scanned: boolean;
    words?: CapitalizedTerm[];
    acronyms?: CapitalizedTerm[];
    twoWord?: CapitalizedTerm[];
    threeWord?: CapitalizedTerm[];
}

export interface ReimportResult {
    success?: boolean;
    before?: number;
    after?: number;
    [k: string]: unknown;
}

export interface ExportPreview {
    chapters: number;
    withAudio: number;
    audioBytes?: number;
    coverage?: { single: number; quote: number; multivoice: number };
    [k: string]: unknown;
}

export interface ExportOptions {
    audioMode?: 'single' | 'quote' | 'multivoice';
    includeAudio?: boolean;
    [k: string]: unknown;
}

export interface ExportDeployResult {
    url?: string;
    repo?: string;
    chapters?: number;
    withAudio?: number;
    [k: string]: unknown;
}

export interface GenerateAudioOptions {
    mode?: 'single' | 'quote' | 'multivoice';
    quoteVoiceId?: string | null;
    onlyMissing?: boolean;
}

// ---- search, remote, status ---------------------------------------------------

export interface ImageSearchResult {
    image: string;
    thumbnail: string;
    title?: string;
    /** The page the image was found on. */
    source?: string;
    width?: number;
    height?: number;
}

export interface WebSearchResult {
    title: string;
    url: string;
    snippet?: string;
}

export interface RemoteControlStatus {
    up: boolean;
    port?: number;
    health?: { readers?: number } | null;
    installed?: boolean;
    dir?: string;
    detail?: string;
    error?: string;
}

export interface LibraryStatusItem {
    id: string;
    title?: string;
    author?: string;
    type?: string;
    indexed: boolean;
    [k: string]: unknown;
}

export interface LibraryStatus {
    items?: LibraryStatusItem[];
    orphans?: number;
    [k: string]: unknown;
}
