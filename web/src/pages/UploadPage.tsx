import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { API, UploadError } from '../lib/api';
import { APP_NAME, setPageTitle } from '../lib/config';
import { Icon, typeIconName } from '../lib/icons';
import { store } from '../lib/storage';
import type { BookSummary, ImportJob } from '../lib/types';
import ThemeToggle from '../components/common/ThemeToggle';
import TopNav from '../components/common/TopNav';
import ImportJobsPanel, { importJobStateText } from '../components/common/ImportJobsPanel';

const ACCEPT = '.pdf,.epub,.mobi,.azw3,.txt,.rtf,.html,.htm,.md,.markdown';
const VALID_EXTENSIONS = ACCEPT.split(',');
const extOf = (name: string) => '.' + (name.split('.').pop() || '').toLowerCase();

type ItemStatus = 'pending' | 'uploading' | 'queued' | 'processing' | 'audio' | 'done' | 'error' | 'cancelled';

interface QueueItem {
    key: string;
    file: File;
    status: ItemStatus;
    message?: string;
    /** The import job once the upload has been accepted (202), or the duplicate's job (409). */
    jobId?: string;
    /** What the worker is doing right now, from the job view. */
    step?: string;
    /** The job's book, available before conversion ends for fast-open imports. */
    bookSlug?: string;
    bookTitle?: string;
    /** Place in line while queued; the pill shows "Queued (#N)" past the first. */
    queuePosition?: number | null;
    /** Audio generation progress, 0-100, while status is 'audio'. */
    progress?: number;
}

const STATUS_LABEL: Record<ItemStatus, string> = {
    pending: 'Waiting',
    uploading: 'Uploading…',
    queued: 'Queued',
    processing: 'Converting…',
    audio: 'Generating audio…',
    done: 'Done',
    error: 'Failed',
    cancelled: 'Cancelled',
};

function fmtSize(bytes: number) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
    return bytes + ' B';
}

const slugOf = (b: { slug?: string; id: string }) => b.slug || encodeURIComponent(b.id);

// Status pill text: while converting, show the worker's actual step
// ("Extracting sentences — chapter 3/12") instead of a bare "Converting…",
// and the queue position while waiting for a worker.
function statusDisplay(item: QueueItem): string {
    if (item.status === 'queued' && item.queuePosition && item.queuePosition > 1) return `Queued (#${item.queuePosition})`;
    if (item.status === 'processing' && item.step) return item.step;
    return STATUS_LABEL[item.status];
}

// Wait for audio generation to complete, reporting percent done. Gives up
// after 30 minutes; a 'not_started' answer means audio is not available.
async function waitForAudioCompletion(bookId: string, onProgress: (pct: number) => void) {
    const maxWait = 30 * 60 * 1000;
    const startTime = Date.now();
    while (Date.now() - startTime < maxWait) {
        try {
            const status = await API.getAudioStatus(bookId);
            if (status.status === 'completed') {
                onProgress(100);
                return;
            }
            if (status.status === 'generating' && status.totalChapters) {
                onProgress(Math.round(((status.completedChapters || 0) / status.totalChapters) * 100));
            }
            if (status.status === 'not_started') return;
        } catch (err) {
            console.error('Status check error:', err);
        }
        await new Promise((r) => setTimeout(r, 2000));
    }
}

export default function UploadPage() {
    const [queue, setQueue] = useState<QueueItem[]>([]);
    const [dragover, setDragover] = useState(false);
    const [running, setRunning] = useState(false);
    const [converter, setConverter] = useState(() => store.get('upload-pdf-converter') || 'pdftohtml');
    const [genAudio, setGenAudio] = useState(() => store.getBool('upload-generate-audio'));
    const [isPrivate, setPrivate] = useState(() => store.getBool('upload-private'));
    // Same key as the original page, so the choice carries over.
    const [autoOpen, setAutoOpen] = useState(() => store.get('upload-auto-open-reader') !== 'false');
    const [completed, setCompleted] = useState<BookSummary[]>([]);
    const fileInput = useRef<HTMLInputElement>(null);
    const navigate = useNavigate();

    useEffect(() => setPageTitle('Upload'), []);

    // The account's default import converter is the same preference the reader
    // and drag-to-import use, so read it once and let this page override it.
    useEffect(() => {
        void API.getPreferences().then((prefs) => {
            const pref = (prefs as { importConverter?: string }).importConverter;
            if (pref && !store.get('upload-pdf-converter')) setConverter(pref);
        });
    }, []);

    const addFiles = useCallback((files: FileList | File[]) => {
        setQueue((prev) => {
            // Duplicate detection by name+size, as in the vanilla queue.
            const seen = new Set(prev.map((i) => `${i.file.name}:${i.file.size}`));
            const next = [...prev];
            for (const file of Array.from(files)) {
                if (!VALID_EXTENSIONS.includes(extOf(file.name))) continue;
                const key = `${file.name}:${file.size}`;
                if (seen.has(key)) continue;
                seen.add(key);
                next.push({ key: `${key}:${next.length}`, file, status: 'pending' });
            }
            return next;
        });
    }, []);

    function update(key: string, patch: Partial<QueueItem>) {
        setQueue((q) => q.map((i) => (i.key === key ? { ...i, ...patch } : i)));
    }

    // Jobs this page started, so the floating panel keeps showing them.
    const watched = queue.map((i) => i.jobId).filter((id): id is string => !!id);

    async function uploadAll() {
        if (running) return;
        setRunning(true);
        store.set('upload-pdf-converter', converter);
        store.set('upload-generate-audio', genAudio);
        store.set('upload-private', isPrivate);
        store.set('upload-auto-open-reader', autoOpen);
        setCompleted([]);

        const pending = queue.filter((i) => i.status === 'pending' || i.status === 'error' || i.status === 'cancelled');
        const succeeded: QueueItem[] = [];
        const completedBooks: BookSummary[] = [];
        // Fast open: with a single file (and no audio pass to wait for), jump
        // into the reader the moment the book is readable — the conversion
        // tail keeps running and the reader shows a "further processing" chip
        // until it's done.
        const fastOpen = autoOpen && !genAudio && pending.length === 1;
        let opened = false;

        for (const item of pending) {
            update(item.key, { status: 'uploading', message: '', step: undefined, bookSlug: undefined, queuePosition: null, progress: undefined });
            try {
                // /api/upload answers 202 with a job id; conversion runs in a
                // worker process and is polled below. A 409 means this file is
                // already being imported — follow that job rather than failing.
                let jobId: string;
                try {
                    const ack = await API.upload(item.file, { pdfConverter: converter, private: isPrivate });
                    jobId = ack.jobId;
                } catch (err) {
                    if (err instanceof UploadError && err.status === 409 && err.jobId) {
                        jobId = err.jobId;
                        update(item.key, { message: 'Already importing — following that job' });
                    } else {
                        throw err;
                    }
                }
                update(item.key, { status: 'queued', jobId });

                const onProgress = (job: ImportJob) => {
                    update(item.key, {
                        status: job.status === 'queued' ? 'queued' : job.status === 'running' ? 'processing' : item.status,
                        step: job.status === 'done' ? undefined : importJobStateText(job),
                        queuePosition: job.status === 'queued' ? job.queuePosition : null,
                        bookSlug: job.book ? slugOf(job.book) : undefined,
                        bookTitle: job.book?.title,
                    });
                    if (fastOpen && job.book && !opened) {
                        opened = true;
                        navigate(`/reader/${slugOf(job.book)}`);
                    }
                };
                const result = await API.waitForImport(jobId, onProgress);
                const slug = slugOf(result.book);

                if (genAudio) {
                    update(item.key, { status: 'audio', step: undefined, progress: 0 });
                    try {
                        await API.generateAudio(result.book.id, null);
                        // Poll for completion, drawing the per-item bar
                        await waitForAudioCompletion(result.book.id, (pct) => update(item.key, { progress: pct }));
                    } catch (audioErr) {
                        console.error('Audio generation error:', audioErr);
                        // Continue anyway
                    }
                }

                const done: QueueItem = {
                    ...item,
                    status: 'done',
                    jobId,
                    bookSlug: slug,
                    bookTitle: result.book.title,
                    message: '',
                    step: undefined,
                };
                update(item.key, done);
                succeeded.push(done);
                completedBooks.push(result.book);
            } catch (err) {
                const msg = (err as Error).message;
                update(item.key, { status: msg === 'Import cancelled' ? 'cancelled' : 'error', message: msg, step: undefined });
            }
        }

        setRunning(false);
        if (opened) return;
        if (autoOpen && succeeded.length === 1 && succeeded[0].bookSlug) {
            navigate(`/reader/${succeeded[0].bookSlug}`);
            return;
        }
        // Show results and clear the completed items from the queue
        if (completedBooks.length) {
            setCompleted(completedBooks);
            setQueue((q) => q.filter((i) => i.status !== 'done'));
        }
    }

    async function cancel(item: QueueItem) {
        if (!item.jobId) return;
        try {
            await API.cancelImport(item.jobId);
        } catch (err) {
            update(item.key, { message: (err as Error).message });
        }
    }

    const pendingCount = queue.filter((i) => i.status === 'pending' || i.status === 'error' || i.status === 'cancelled').length;
    const busy = (s: ItemStatus) => s === 'uploading' || s === 'queued' || s === 'processing' || s === 'audio';

    return (
        <div className="container">
            <TopNav />
            <header className="header" style={{ position: 'relative' }}>
                <Link to="/" className="back-link">
                    ← <span className="app-name">{APP_NAME}</span>
                </Link>
                <h1>Upload documents</h1>
                <p className="tagline">Drop as many files as you like — they convert one after another, in the background.</p>
                <ThemeToggle className="theme-toggle-inline" />
            </header>

            <section className="upload-section">
                <div
                    className={`dropzone${dragover ? ' dragover' : ''}`}
                    onClick={() => fileInput.current?.click()}
                    onDragOver={(e) => {
                        e.preventDefault();
                        setDragover(true);
                    }}
                    onDragLeave={() => setDragover(false)}
                    onDrop={(e) => {
                        e.preventDefault();
                        setDragover(false);
                        if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
                    }}
                >
                    <div className="dropzone-icon">+</div>
                    <p className="dropzone-text">Drop files here or click to choose</p>
                    <p className="dropzone-hint">PDF, EPUB, MOBI, AZW3, TXT, RTF, HTML, Markdown</p>
                    <input
                        ref={fileInput}
                        type="file"
                        accept={ACCEPT}
                        multiple
                        hidden
                        onChange={(e) => {
                            if (e.target.files?.length) addFiles(e.target.files);
                            e.target.value = '';
                        }}
                    />
                </div>

                <div className="upload-options">
                    <label className="settings-radio">
                        <input type="checkbox" checked={genAudio} onChange={(e) => setGenAudio(e.target.checked)} />
                        <span>
                            <strong>Generate MP3 audio</strong> — pre-render narration so the book plays offline
                        </span>
                    </label>
                    <label className="settings-radio">
                        <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} />
                        <span>
                            <strong>Private</strong> — only my account can see it
                        </span>
                    </label>
                    <label className="settings-radio">
                        <input type="checkbox" checked={autoOpen} onChange={(e) => setAutoOpen(e.target.checked)} />
                        <span>
                            <strong>Open in the reader</strong> when a single file finishes
                        </span>
                    </label>
                    <label className="speed-label" style={{ marginTop: 8 }}>
                        PDF converter:
                        <select className="speed-select" value={converter} onChange={(e) => setConverter(e.target.value)}>
                            <option value="pdftohtml">Reflow (pdftohtml) — selectable text</option>
                            <option value="pdf2htmlex">Fixed layout (pdf2htmlEX) — exact page image</option>
                        </select>
                    </label>
                </div>
            </section>

            <section className="recent-section">
                <div className="section-header">
                    <h2>Queue ({queue.length})</h2>
                    <div>
                        <button className="link-btn" onClick={() => setQueue([])} disabled={running || !queue.length}>
                            Clear
                        </button>
                        <button className="btn" style={{ marginLeft: '1rem' }} onClick={uploadAll} disabled={running || !pendingCount}>
                            {running ? 'Importing…' : `Upload ${pendingCount || ''}`.trim()}
                        </button>
                    </div>
                </div>

                {queue.length === 0 && <p className="empty-message">Nothing queued yet.</p>}

                <div className="upload-queue">
                    {queue.map((item) => (
                        <div key={item.key} className={`upload-queue-item status-${item.status}`}>
                            <span className="upload-queue-icon">
                                <Icon name={typeIconName(extOf(item.file.name).slice(1))} size={18} />
                            </span>
                            <div className="upload-queue-main">
                                <span className="upload-queue-name">{item.file.name}</span>
                                <span className="upload-queue-size">{fmtSize(item.file.size)}</span>
                            </div>
                            <div className="upload-queue-status">
                                {item.status === 'done' && item.bookSlug ? (
                                    <Link to={`/reader/${item.bookSlug}`}>Open “{item.bookTitle}” →</Link>
                                ) : (
                                    <span>{statusDisplay(item)}</span>
                                )}
                                {item.step && item.status === 'queued' && <span className="upload-queue-step">{item.step}</span>}
                                {item.status === 'processing' && item.bookSlug && (
                                    <Link className="upload-queue-step" to={`/reader/${item.bookSlug}`}>
                                        Open now →
                                    </Link>
                                )}
                                {item.message && <span className="upload-queue-error"> {item.message}</span>}
                            </div>
                            {busy(item.status) && (
                                <div className="progress-bar">
                                    {item.status === 'audio' && item.progress != null ? (
                                        <div className="progress-fill sized" style={{ width: `${item.progress}%` }} />
                                    ) : (
                                        <div className="progress-fill" />
                                    )}
                                </div>
                            )}
                            {item.jobId && (item.status === 'queued' || item.status === 'processing') ? (
                                <button className="link-btn upload-queue-cancel" title="Cancel this import" onClick={() => void cancel(item)}>
                                    Cancel
                                </button>
                            ) : (
                                <button
                                    className="book-delete"
                                    title="Remove from queue"
                                    disabled={running && busy(item.status)}
                                    onClick={() => setQueue((q) => q.filter((i) => i.key !== item.key))}
                                >
                                    ×
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            </section>

            {completed.length > 0 && (
                <div className="results-panel" id="resultsPanel">
                    <h3>
                        <Icon name="check" size={20} /> Import Complete
                    </h3>
                    <div id="resultsList">
                        {completed.map((b) => (
                            <div key={b.id} className="result-item">
                                <div className="result-title">{b.title}</div>
                                <div className="result-details">
                                    {b.author ? `by ${b.author} · ` : ''}
                                    {(b.type || '').toUpperCase()}
                                </div>
                            </div>
                        ))}
                    </div>
                    <div style={{ marginTop: '1rem' }}>
                        <Link to="/library" className="btn-success">
                            Go to Library
                        </Link>
                    </div>
                </div>
            )}

            <ImportJobsPanel watch={watched} />
        </div>
    );
}
