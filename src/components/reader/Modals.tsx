import { useEffect, useRef, useState } from 'react';
import { API } from '../../lib/api';
import { VoiceOptions, type VoiceGroups } from '../../hooks/useVoices';
import type { Book, BookSummary } from '../../lib/types';
import { useEscape } from '../../hooks/useEscape';


/** Pre-render the whole book to MP3 so it plays offline with no TTS server. */
export function GenerateAudioModal({
    bookId,
    voices,
    defaultVoice,
    onClose,
    onCompleted,
}: {
    bookId: string;
    voices: VoiceGroups;
    defaultVoice: string | null;
    onClose: () => void;
    onCompleted: () => void;
}) {
    useEscape(onClose);
    const [voice, setVoice] = useState(defaultVoice ?? '');
    const [status, setStatus] = useState('');
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [label, setLabel] = useState('Generate');
    const polling = useRef(false);

    async function poll() {
        if (polling.current) return;
        polling.current = true;
        try {
            for (;;) {
                await new Promise((r) => setTimeout(r, 2000));
                const s = await API.getAudioStatus(bookId);
                if (s.status === 'generating') {
                    setProgress({ done: s.completedChapters || 0, total: s.totalChapters || 0 });
                } else if (s.status === 'completed') {
                    setProgress({ done: s.completedChapters || 0, total: s.totalChapters || 0 });
                    setStatus(`Done — ${s.completedChapters}/${s.totalChapters} chapters generated.`);
                    setBusy(false);
                    setLabel('Regenerate');
                    onCompleted();
                    break;
                } else {
                    setStatus('Generation stopped or unavailable.');
                    setBusy(false);
                    break;
                }
            }
        } catch (err) {
            setStatus(`Error checking progress: ${(err as Error).message}`);
            setBusy(false);
        } finally {
            polling.current = false;
        }
    }

    useEffect(() => {
        void (async () => {
            try {
                const s = await API.getAudioStatus(bookId);
                if (s.status === 'completed') {
                    setStatus(`Audio exists for ${s.completedChapters}/${s.totalChapters} chapters. Regenerating replaces it.`);
                    setLabel('Regenerate');
                } else if (s.status === 'generating') {
                    setStatus('Generation already in progress…');
                    setBusy(true);
                    setProgress({ done: s.completedChapters || 0, total: s.totalChapters || 0 });
                    void poll();
                } else {
                    setStatus('No offline audio yet for this book.');
                }
            } catch {
                setStatus('');
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bookId]);

    const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

    return (
        <div className="modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal-content generate-audio-modal">
                <h2 className="generate-audio-title">Generate offline MP3</h2>
                <p className="generate-audio-status">{status}</p>
                <label className="generate-audio-voice">
                    Voice
                    <select className="speed-select" value={voice} onChange={(e) => setVoice(e.target.value)}>
                        <option value="">(default)</option>
                        <VoiceOptions byEngine={voices.byEngine} />
                    </select>
                </label>
                <p className="generate-audio-note">
                    Pre-renders the whole book to MP3 so it plays offline (no live TTS). This can take a while for long books.
                </p>
                {progress && (
                    <div className="generate-audio-progress">
                        <div className="generate-audio-progress-track">
                            <div className="generate-audio-progress-bar" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="generate-audio-progress-text">
                            {progress.done} / {progress.total} chapters ({pct}%)
                        </span>
                    </div>
                )}
                <div className="modal-actions">
                    <button
                        className="btn"
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                            setBusy(true);
                            setStatus('Requesting generation…');
                            setProgress({ done: 0, total: 0 });
                            try {
                                await API.generateAudio(bookId, voice || null);
                                setStatus('Generating…');
                                void poll();
                            } catch (err) {
                                setStatus(`Failed to start: ${(err as Error).message}`);
                                setBusy(false);
                            }
                        }}
                    >
                        {busy ? 'Starting…' : label}
                    </button>
                    <button className="btn btn-secondary" type="button" onClick={onClose}>
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
    return (
        <div className="modal" id="shortcutsModal" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal-content shortcuts-modal">
                <h2 className="shortcuts-title">Keyboard shortcuts</h2>
                <div className="shortcuts-grid">
                    <h3>Playback</h3>
                    <dl>
                        <dt><kbd>Space</kbd></dt><dd>Play / pause</dd>
                        <dt><kbd>+</kbd> <span className="kbd-or">or</span> <kbd>=</kbd></dt><dd>Playback speed up one step</dd>
                        <dt><kbd>−</kbd></dt><dd>Playback speed down one step</dd>
                        <dt><kbd>M</kbd></dt><dd>Mute / unmute all audio</dd>
                        <dt><kbd>B</kbd></dt><dd>Bookmark the current sentence and the one before it, without stopping</dd>
                        <dt><kbd>R</kbd></dt><dd>Back 5 sentences (with nothing selected)</dd>
                    </dl>

                    <h3>Saving what you select</h3>
                    <dl>
                        <dt><kbd>b</kbd><kbd>b</kbd></dt><dd>Bookmark the selected text</dd>
                        <dt><kbd>r</kbd><kbd>r</kbd></dt><dd>Add the selected text to <strong>Things to Remember</strong></dd>
                        <dt><kbd>x</kbd><kbd>x</kbd></dt><dd>Never read this line aloud — the selected sentence, or the one playback has reached (see <strong>Do not read</strong> on the right rail)</dd>
                        <dt><span className="kbd-word">Right-click</span></dt><dd>Bookmark, remember, note, copy, find a picture or web-search the selection</dd>
                        <dt><span className="kbd-word">Double-click</span></dt><dd>Move the play position to that sentence and draw a rule above it — the book’s one “last clicked” spot, kept until the next double-click</dd>
                        <dt><span className="kbd-word">Long-press</span></dt><dd>The same menu on a touchscreen</dd>
                    </dl>

                    <h3>Navigation</h3>
                    <dl>
                        <dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Jump back / forward 5 sentences (skipped code and silenced lines count as one step)</dd>
                        <dt><kbd>Ctrl</kbd>+<kbd>←</kbd> <kbd>→</kbd></dt><dd>The same 5-sentence jump, for when a modifier is easier to reach</dd>
                        <dt><kbd>Shift</kbd>+<kbd>←</kbd> <kbd>→</kbd></dt><dd>Move one sentence</dd>
                        <dt><kbd>PgDn</kbd> <span className="kbd-or">or</span> <kbd>↓</kbd></dt><dd>At the bottom of a section, go to the next one</dd>
                        <dt><kbd>PgUp</kbd> <span className="kbd-or">or</span> <kbd>↑</kbd></dt><dd>At the top of a section, go to the previous one</dd>
                        <dt><kbd>PgDn</kbd> <kbd>PgUp</kbd></dt><dd>In the PDF <strong>Single page</strong> view: at the foot or head of a page, turn to the next or previous page</dd>
                        <dt><kbd>Ctrl</kbd>+<kbd>PgDn</kbd> <kbd>PgUp</kbd></dt><dd>Jump down / up one screen, with no scroll animation</dd>
                        <dt><kbd>Alt</kbd>+<kbd>PgDn</kbd> <kbd>PgUp</kbd></dt><dd>In a PDF: turn to the next / previous page and start reading it</dd>
                        <dt><kbd>Ctrl</kbd>+<span className="kbd-word">click</span> <span className="kbd-word">next / prev sentence</span></dt><dd>On the transport buttons: a bounded jump that stays in this section — a page in a book that has pages, otherwise 20 sentences; keeps playing if it was playing</dd>
                        <dt><kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<span className="kbd-word">click</span> <span className="kbd-word">next / prev sentence</span></dt><dd>The next / previous section, and reads on if it was reading</dd>
                    </dl>

                    <h3>Letter keys</h3>
                    <dl>
                        <dt><kbd>f</kbd></dt><dd>Follow the reading (auto-scroll) on or off</dd>
                        <dt><kbd>h</kbd></dt><dd>The shelf — pinned books and recent reads</dd>
                        <dt><kbd>u</kbd></dt><dd>Show or hide the play options above the transport bar</dd>
                        <dt><kbd>a</kbd><kbd>a</kbd></dt><dd>Back 5 sentences</dd>
                        <dt><kbd>d</kbd><kbd>d</kbd></dt><dd>On 5 sentences</dd>
                        <dt><kbd>c</kbd><kbd>c</kbd></dt><dd>The settings panel</dd>
                        <dt><kbd>e</kbd><kbd>e</kbd></dt><dd>Files — the folders indexed on disk</dd>
                        <dt><kbd>g</kbd><kbd>g</kbd></dt><dd>Beside — code listings and figures held in a column beside the text</dd>
                        <dt><kbd>l</kbd><kbd>l</kbd></dt><dd>Books — files on disk, your recent reads and this week’s most-read, side by side</dd>
                        <dt><kbd>n</kbd><kbd>n</kbd></dt><dd>The notes panel</dd>
                        <dt><kbd>s</kbd><kbd>s</kbd></dt><dd>Search this book, cursor in the box (same as <kbd>Ctrl</kbd>+<kbd>F</kbd>)</dd>
                        <dt><kbd>t</kbd><kbd>t</kbd></dt><dd>The table of contents</dd>
                        <dt><span className="kbd-word">Off switch</span></dt><dd>Play options ▸ Scrolling ▸ <strong>Letter keys</strong>. None of them fire while you are typing in a box, or while photoreading.</dd>
                    </dl>

                    <h3>Slide show</h3>
                    <dl>
                        <dt><kbd>Alt</kbd>+<kbd>→</kbd></dt><dd>Next section</dd>
                        <dt><kbd>Alt</kbd>+<kbd>←</kbd></dt><dd>Previous section</dd>
                        <dt><kbd>1</kbd></dt><dd><strong>Continue</strong>: the next sentence of a section still revealing, otherwise the next section</dd>
                        <dt><kbd>2</kbd></dt><dd>Go back 5 sentences and read on from there</dd>
                        <dt><kbd>3</kbd></dt><dd>Go back 10 sentences and read on from there</dd>
                        <dt><kbd>7</kbd></dt><dd>Back to the top of the section in front of you</dd>
                    </dl>

                    <h3>Panels &amp; view</h3>
                    <dl>
                        <dt><kbd>Ctrl</kbd>+<kbd>F</kbd></dt><dd>Open book search</dd>
                        <dt><kbd>Ctrl</kbd>+<kbd>K</kbd></dt><dd>Search every setting, and change it from there</dd>
                        <dt><kbd>Ctrl</kbd>+<kbd>O</kbd></dt><dd>Open the shelf and search it and the whole library</dd>
                        <dt><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd></dt><dd>Open the Files flyout and search the indexed folders on disk</dd>
                        <dt><kbd>Esc</kbd></dt><dd>Close search, notes, a flyout, this list or reading mode</dd>
                        <dt><kbd>Esc</kbd> <kbd>Esc</kbd></dt><dd>Clear the screen (and bring it back)</dd>
                        <dt><kbd>?</kbd></dt><dd>Open this shortcuts list</dd>
                    </dl>

                    <h3>Mouse</h3>
                    <dl>
                        <dt><kbd>Ctrl</kbd>+<span className="kbd-word">scroll</span></dt><dd>Zoom the text</dd>
                        <dt><span className="kbd-word">Scroll past the edge</span></dt>
                        <dd>Move to the next / previous section (when “Auto-scroll sections” is on)</dd>
                        <dt><kbd>Ctrl</kbd>+<span className="kbd-word">click</span></dt><dd>Bookmark the sentence — a flag at its start, or in the margin (Settings → Bookmarks in the margin); again to remove it</dd>
                        <dt><kbd>Shift</kbd>+<span className="kbd-word">drag</span></dt><dd>Paint a run of sentences into one bookmark</dd>
                        <dt><span className="kbd-word">Click the flag</span></dt><dd>On a bookmarked sentence (or the bar beside a remembered one): write a note about it, in the margin when that is open, otherwise in the note dialog</dd>
                        <dt><span className="kbd-word">Double-click a page marker</span></dt><dd>Open that page in the source PDF</dd>
                        <dt><span className="kbd-word">Click the cover</span></dt><dd>Look the book up on DuckDuckGo</dd>
                    </dl>
                </div>
                <p className="shortcuts-note">
                    Press the two letters of <kbd>b</kbd><kbd>b</kbd>, <kbd>r</kbd><kbd>r</kbd> and <kbd>x</kbd><kbd>x</kbd> quickly, one after the other, while text is
                    selected. With nothing selected, a single <kbd>B</kbd> bookmarks wherever playback has reached and <kbd>x</kbd><kbd>x</kbd> silences the sentence it
                    has reached. Arrow-key navigation follows the “Arrow keys” toggle in the playback options. Shortcuts are ignored while you are typing in a text
                    field.
                </p>
                <div className="modal-actions">
                    <button id="shortcutsCloseBtn" className="btn btn-secondary" type="button" onClick={onClose}>
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}

/** Fatal load errors offer only "Go Home"; a dead TTS server can be booted from here. */
export function ErrorModal({
    message,
    kind,
    onClose,
    onStarted,
}: {
    message: string;
    kind: 'fatal' | 'tts';
    onClose: () => void;
    onStarted: () => Promise<boolean>;
}) {
    useEscape(onClose);
    const [text, setText] = useState(message);
    const [label, setLabel] = useState('Start TTS Server');
    const [busy, setBusy] = useState(false);

    return (
        <div className="modal">
            <div className="modal-content">
                <p>{text}</p>
                <div className="modal-actions">
                    {kind === 'tts' && (
                        <button
                            className="btn"
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                                setBusy(true);
                                setLabel('Starting…');
                                try {
                                    await API.startTtsServer();
                                    setLabel('Waiting for server…');
                                    const ready = await onStarted();
                                    if (!ready) throw new Error('TTS server did not become available in time');
                                    onClose();
                                } catch (err) {
                                    setText((err as Error).message + ' You may need to start it manually.');
                                    setLabel('Retry');
                                } finally {
                                    setBusy(false);
                                }
                            }}
                        >
                            {label}
                        </button>
                    )}
                    {kind === 'tts' && (
                        <button className="btn btn-secondary" type="button" onClick={onClose}>
                            Close
                        </button>
                    )}
                    {kind === 'fatal' && (
                        <a href="/" className="btn">
                            Go Home
                        </a>
                    )}
                </div>
            </div>
        </div>
    );
}

/**
 * A per-book shell snippet with a ▶ button — e.g. to open the book's Jupyter
 * notebook when you start reading. Gated to localhost because it runs arbitrary
 * shell on the machine hosting the library backend.
 */
export function CompanionModal({ book, onClose, onSaved }: { book: BookSummary | Book; onClose: () => void; onSaved: (has: boolean) => void }) {
    useEscape(onClose);
    const [script, setScript] = useState('');
    const [autorun, setAutorun] = useState(false);
    const [status, setStatus] = useState('Loading…');
    const [isErr, setIsErr] = useState(false);

    useEffect(() => {
        void API.getCompanion(book.id)
            .then((c) => {
                setScript(c.script || '');
                setAutorun(!!c.autorun);
                setStatus('');
            })
            .catch((err) => {
                setStatus((err as Error).message);
                setIsErr(true);
            });
    }, [book.id]);

    function flash(msg: string, err = false) {
        setStatus(msg);
        setIsErr(err);
        setTimeout(() => setStatus((s) => (s === msg ? '' : s)), 3000);
    }

    async function save() {
        try {
            const r = await API.setCompanion(book.id, script, autorun);
            onSaved(!!(r.script && r.script.trim()));
            flash('Saved');
            return true;
        } catch (err) {
            flash((err as Error).message, true);
            return false;
        }
    }

    return (
        <div className="companion-modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
            <div className="companion-modal-box">
                <div className="companion-modal-head">
                    <span className="companion-modal-title">▶ Companion — {book.title || book.id}</span>
                    <button className="companion-close" type="button" title="Close" onClick={onClose}>
                        ×
                    </button>
                </div>
                <p className="companion-modal-sub">
                    A local shell script for this book — e.g. <code>jupyter notebook guide.ipynb</code> or{' '}
                    <code>xdg-open https://companion.site</code>. Runs on your machine only.
                </p>
                <textarea
                    className="companion-script"
                    spellCheck={false}
                    placeholder={"#!/usr/bin/env bash\n# runs from this book's library folder\nxdg-open https://example.com/companion"}
                    value={script}
                    onChange={(e) => setScript(e.target.value)}
                    autoFocus
                />
                <label className="companion-autorun">
                    <input type="checkbox" checked={autorun} onChange={(e) => setAutorun(e.target.checked)} />
                    Run automatically when I open this book
                </label>
                <div className="companion-modal-actions">
                    <span className={`companion-status${isErr ? ' err' : ''}`}>{status}</span>
                    <button className="companion-btn-secondary" type="button" onClick={save}>
                        Save
                    </button>
                    <button
                        className="companion-btn-primary"
                        type="button"
                        onClick={async () => {
                            if (!(await save())) return; // run what's on screen
                            if (!script.trim()) return flash('Nothing to run', true);
                            try {
                                await API.runCompanion(book.id);
                                flash('Running…');
                            } catch (err) {
                                flash((err as Error).message, true);
                            }
                        }}
                    >
                        ▶ Run now
                    </button>
                </div>
            </div>
        </div>
    );
}

export function BookInfoModal({ book, chapterCount, sentenceCount, onClose }: { book: Book; chapterCount: number; sentenceCount: number; onClose: () => void }) {
    useEscape(onClose);
    const rows: [string, string][] = [
        ['Title', book.title],
        ...((book.author ? [['Author', book.author]] : []) as [string, string][]),
        ['Type', book.type?.toUpperCase() || 'Unknown'],
        ['Chapters', String(book.chapterCount ?? chapterCount)],
        ['Sentences', String(book.sentenceCount ?? sentenceCount)],
        ['Audio', book.hasAudio ? `Yes (${book.audioChapters?.length || 0} chapters)` : 'No'],
        ['Added', book.dateAdded ? new Date(book.dateAdded).toLocaleDateString() : 'Unknown'],
        ['ID', book.id],
    ];
    return (
        <div className="modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal-content">
                <h2 style={{ marginTop: 0 }}>{book.title}</h2>
                <dl className="book-info-list">
                    {rows.map(([k, v]) => (
                        <div key={k}>
                            <dt>{k}</dt>
                            <dd>{v}</dd>
                        </div>
                    ))}
                </dl>
                <div className="modal-actions">
                    <button className="btn btn-secondary" type="button" onClick={onClose}>
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}

/** Sentence-anchored note composer, opened from the sentence context menu. */
export function NoteModal({
    text,
    minor: minorAtStart = false,
    onSave,
    onClose,
}: {
    text: string;
    /** Start with "Minor note" ticked — opened from "Add minor note". */
    minor?: boolean;
    onSave: (note: string, minor: boolean) => void;
    onClose: () => void;
}) {
    useEscape(onClose);
    const [value, setValue] = useState('');
    const [minor, setMinor] = useState(minorAtStart);
    const ref = useRef<HTMLTextAreaElement>(null);
    useEffect(() => ref.current?.focus(), []);
    const save = () => {
        if (!value.trim()) return ref.current?.focus();
        onSave(value.trim(), minor);
    };

    return (
        <div className="note-modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="note-modal-content">
                <div className="note-modal-header">
                    <h3>{minor ? 'Add minor note' : 'Add Note'}</h3>
                    <button className="note-modal-close" onClick={onClose}>
                        ×
                    </button>
                </div>
                <div className="note-modal-body">
                    <div className="note-preview">
                        {text.substring(0, 300)}
                        {text.length > 300 ? '…' : ''}
                    </div>
                    <textarea
                        ref={ref}
                        className="note-textarea"
                        placeholder="Write your note here..."
                        value={value}
                        onChange={(e) => setValue(e.target.value)}
                        onKeyDown={(e) => {
                            // Ctrl/Cmd+Enter saves; a plain Enter is a new line
                            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                e.preventDefault();
                                save();
                            }
                        }}
                    />
                </div>
                <div className="note-modal-footer">
                    <label className="note-minor-toggle" title="Running commentary to keep up with the material — kept in the Minor notes panel, out of the way of the notes that matter">
                        <input type="checkbox" checked={minor} onChange={(e) => setMinor(e.target.checked)} />
                        <span>Minor note</span>
                    </label>
                    <button className="note-btn note-btn-cancel" onClick={onClose}>
                        Cancel
                    </button>
                    <button className="note-btn note-btn-save" title="Save (Ctrl+Enter)" onClick={save}>
                        Save Note
                    </button>
                </div>
            </div>
        </div>
    );
}
