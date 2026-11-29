import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { API, UploadError, formatDate } from '../lib/api';
import { getTypeIcon } from '../lib/icons';
import { APP_NAME, setPageTitle } from '../lib/config';
import { FillCovers, HoverPreview, LiteBooks, usePref } from '../lib/prefs';
import { displayTitle, shortTitle } from '../lib/titles';
import type { BookSummary } from '../lib/types';
import ViewMenu, { ViewMenuItem } from '../components/common/ViewMenu';
import BookCard from '../components/common/BookCard';
import ThemeToggle from '../components/common/ThemeToggle';
import TopNav from '../components/common/TopNav';
import ImportJobsPanel, { importJobStateText } from '../components/common/ImportJobsPanel';
import { confirmDialog } from '../lib/dialog';
import { appToast } from '../lib/toast';

// Show the 20 most recent; a filter searches further back.
const RECENT_SHOWN = 20;
const RECENT_FETCH = 200;

const ACCEPT = '.pdf,.epub,.mobi,.azw3,.txt,.rtf,.html,.htm,.md,.markdown';

export default function HomePage() {
    const [recent, setRecent] = useState<BookSummary[]>([]);
    const [query, setQuery] = useState('');
    const [trash, setTrash] = useState<BookSummary[]>([]);
    const [trashOpen, setTrashOpen] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [dragover, setDragover] = useState(false);
    const [error, setError] = useState('');
    const [progress, setProgress] = useState('');
    const [jobIds, setJobIds] = useState<string[]>([]);
    const fileInput = useRef<HTMLInputElement>(null);
    const navigate = useNavigate();
    const liteOn = usePref(LiteBooks);

    const loadRecent = useCallback(async () => {
        try {
            setRecent(await API.getRecentBooks(RECENT_FETCH));
        } catch (err) {
            console.error('Failed to load recent books:', err);
        }
    }, []);

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return recent.slice(0, RECENT_SHOWN);
        return recent.filter((b) =>
            [displayTitle(b.title), b.author, b.publisher, b.publishDate, b.originalFilename, ...(b.tags ?? [])]
                .some((f) => f && f.toLowerCase().includes(q)),
        );
    }, [recent, query]);

    const loadTrash = useCallback(async () => {
        try {
            setTrash(await API.getTrash());
        } catch (err) {
            console.error('Failed to load trash:', err);
        }
    }, []);

    useEffect(() => {
        setPageTitle();
        void loadRecent();
        void loadTrash();
    }, [loadRecent, loadTrash]);

    async function uploadFile(file: File) {
        setUploading(true);
        setError('');
        setProgress('Uploading…');
        try {
            // 202 + job id; a 409 means the same file is already importing, so
            // follow that job instead of reporting a failure.
            let jobId: string;
            try {
                jobId = (await API.upload(file)).jobId;
            } catch (err) {
                if (err instanceof UploadError && err.status === 409 && err.jobId) jobId = err.jobId;
                else throw err;
            }
            setJobIds([jobId]);
            const result = await API.waitForImport(jobId, (job) => setProgress(importJobStateText(job)));
            navigate(`/reader/${result.book.slug || encodeURIComponent(result.book.id)}`);
        } catch (err) {
            setError((err as Error).message);
            setUploading(false);
        }
        if (fileInput.current) fileInput.current.value = '';
    }

    return (
        <div className="container">
            <TopNav />
            <header className="header">
                <h1 className="app-name">{APP_NAME}</h1>
                <p className="tagline">Upload and read your documents with text-to-speech</p>
                {/* web-only: inside the Android app itself there is no /mobile to visit */}
                <p className="app-link web-only">
                    <Link to="/mobile">Read on your phone — get Bookr for Android →</Link>
                </p>
                <ThemeToggle className="theme-toggle-inline" />
            </header>

            <section className="upload-section">
                <div
                    className={`dropzone${dragover ? ' dragover' : ''}${uploading ? ' uploading' : ''}`}
                    onClick={() => fileInput.current?.click()}
                    onDragOver={(e) => {
                        e.preventDefault();
                        setDragover(true);
                    }}
                    onDragLeave={() => setDragover(false)}
                    onDrop={(e) => {
                        e.preventDefault();
                        setDragover(false);
                        const f = e.dataTransfer.files[0];
                        if (f) void uploadFile(f);
                    }}
                >
                    <div className="dropzone-icon">+</div>
                    <p className="dropzone-text">Drop a file here or click to upload</p>
                    <p className="dropzone-hint">PDF, EPUB, MOBI, TXT, RTF, HTML, Markdown</p>
                    <input
                        ref={fileInput}
                        type="file"
                        accept={ACCEPT}
                        hidden
                        onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void uploadFile(f);
                        }}
                    />
                </div>
                {uploading && (
                    <div className="upload-progress">
                        <div className="progress-bar">
                            <div className="progress-fill" />
                        </div>
                        <p className="progress-text">{progress || 'Converting…'}</p>
                    </div>
                )}
                {error && <div className="upload-error">{error}</div>}
            </section>

            <section className="recent-section" id="recent">
                <div className="section-header">
                    <h2>Recent Books</h2>
                    <input
                        type="search"
                        id="recentFilterInput"
                        className="book-filter-input"
                        placeholder="Filter recent books…"
                        autoComplete="off"
                        aria-label="Filter recent books by title, author, tag or year"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape') setQuery('');
                        }}
                    />
                    <div>
                        <button className={`link-btn${liteOn ? ' active' : ''}`} id="liteBtn" title="Lite view: no card borders or gaps" onClick={() => LiteBooks.toggle()}>
                            Lite view
                        </button>
                        <ViewMenu>
                            <ViewMenuItem pref={FillCovers} id="fillBtn" label="Fill covers" hint="Crop each cover to fill its tile" />
                            <ViewMenuItem pref={HoverPreview} id="previewBtn" label="Hover preview" hint="Rest on a book to see it large" />
                        </ViewMenu>
                        {/* The Files page is still served by the library backend, so a full navigation. */}
                        <a href="/browse" className="link" style={{ marginLeft: '1rem' }}>
                            Browse Files
                        </a>
                        <Link to="/arrange" className="link" style={{ marginLeft: '1rem' }}>
                            Arrange
                        </Link>
                        <Link to="/library" className="link" style={{ marginLeft: '1rem' }}>
                            View Library →
                        </Link>
                    </div>
                </div>
                <div className="books-grid">
                    {shown.map((b) => (
                        <BookCard
                            key={b.id}
                            book={b}
                            showRecency
                            onDelete={() => {
                                void loadRecent();
                                void loadTrash();
                            }}
                        />
                    ))}
                </div>
                {recent.length > 0 && shown.length === 0 && <p className="empty-message">No recent books match “{query.trim()}”.</p>}
                {recent.length === 0 && <p className="empty-message">No books yet. Upload your first document!</p>}
            </section>

            {trash.length > 0 && (
                <section className="trash-section">
                    <div className="section-header">
                        <h2>
                            <button className="trash-toggle" onClick={() => setTrashOpen((v) => !v)}>
                                <span className="toggle-icon">{trashOpen ? '▼' : '▶'}</span> Trash{' '}
                                <span className="trash-count">({trash.length})</span>
                            </button>
                        </h2>
                        <button
                            className="btn-danger"
                            onClick={async () => {
                                if (!await confirmDialog('Permanently delete all items in trash? This cannot be undone.')) return;
                                try {
                                    await API.emptyTrash();
                                    void loadTrash();
                                } catch (err) {
                                    appToast('Error: ' + (err as Error).message);
                                }
                            }}
                        >
                            Empty Trash
                        </button>
                    </div>
                    {trashOpen && (
                        <div className="trash-content">
                            <div className="books-grid">
                                {trash.map((book) => (
                                    <div key={book.id} className="book-card trashed">
                                        <div className="book-card-link">
                                            <div className={`book-cover ${book.type}`}>{getTypeIcon(book.type)}</div>
                                            <div className="book-info">
                                                <div className="book-name" title={displayTitle(book.title)}>
                                                    {shortTitle(book.title)}
                                                </div>
                                                <div className="book-meta">Deleted {formatDate(book.trashedAt)}</div>
                                            </div>
                                        </div>
                                        <span className="book-type">{book.type}</span>
                                        <div className="trash-actions">
                                            <button
                                                className="btn-restore"
                                                title="Restore"
                                                onClick={async () => {
                                                    try {
                                                        await API.restoreBook(book.id);
                                                        void loadRecent();
                                                        void loadTrash();
                                                    } catch (err) {
                                                        appToast('Error: ' + (err as Error).message);
                                                    }
                                                }}
                                            >
                                                Restore
                                            </button>
                                            <button
                                                className="btn-delete-permanent"
                                                title="Delete permanently"
                                                onClick={async () => {
                                                    if (!await confirmDialog(`Permanently delete "${book.title}"? This cannot be undone.`))
                                                        return;
                                                    try {
                                                        await API.permanentlyDelete(book.id);
                                                        void loadTrash();
                                                    } catch (err) {
                                                        appToast('Error: ' + (err as Error).message);
                                                    }
                                                }}
                                            >
                                                Delete
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </section>
            )}

            <ImportJobsPanel watch={jobIds} />
        </div>
    );
}
