import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { TTSPlayer } from '../lib/ttsPlayer';
import { useVoices, VoiceOptions } from '../hooks/useVoices';
import { usePageClass } from '../hooks/usePageClass';
import type { Sentence } from '../lib/types';
import { looksLikeMarkdown, renderMarkdownDoc } from '../lib/markdown';

// Paste & Read: copy anything from a web page, email or document, press
// Ctrl+V, and have it read aloud with the reader's own sentence highlight.
// Port of public/paste.html. Pastes are kept in this browser only
// (localStorage 'bkr2-pastes', unprefixed as in the original so earlier
// pastes carry over) — nothing is uploaded.
//
// The pasted HTML is rendered imperatively into a ref'd div and the sentence
// spans are spliced into its text nodes in place (the same approach the
// reader takes for chapters: docs/adr/0001). React owns the chrome around it.

const LS_KEY = 'bkr2-pastes';
const MAX_SAVED = 20;
const CHIME_KEY = 'paste-heading-chime';

interface Paste {
    id: string;
    title: string;
    html: string;
    when: number;
}

interface PasteSentence extends Sentence {
    isHeading: boolean;
    /** Only the heading's first sentence carries the level, so a multi-sentence heading chimes once */
    headingLevel: number;
}

const SERVER_SPEEDS = ['0.5', '0.75', '1', '1.25', '1.5', '2'];
const PLAYBACK_SPEEDS = ['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2', '2.5', '3'];

function loadPastes(): Paste[] {
    try {
        return (JSON.parse(localStorage.getItem(LS_KEY) || 'null') as Paste[]) || [];
    } catch {
        return [];
    }
}

function savePastes(pastes: Paste[]): Paste[] {
    try {
        localStorage.setItem(LS_KEY, JSON.stringify(pastes));
        return pastes;
    } catch {
        // Quota exceeded — drop the oldest pastes and retry once
        const trimmed = pastes.slice(0, 5);
        try {
            localStorage.setItem(LS_KEY, JSON.stringify(trimmed));
        } catch {
            /* give up; the in-memory list still works for this visit */
        }
        return trimmed;
    }
}

// Remove anything executable or page-breaking from pasted markup.
function sanitize(html: string, keepStyles: boolean): string {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, iframe, object, embed, link, meta, base, form, noscript').forEach((el) => el.remove());
    if (!keepStyles) doc.querySelectorAll('style').forEach((el) => el.remove());
    doc.querySelectorAll('*').forEach((el) => {
        for (const attr of Array.from(el.attributes)) {
            const n = attr.name.toLowerCase();
            if (n.startsWith('on')) el.removeAttribute(attr.name);
            if ((n === 'href' || n === 'src') && attr.value.trim().toLowerCase().startsWith('javascript:')) el.removeAttribute(attr.name);
            if (
                !keepStyles &&
                (n === 'style' ||
                    n === 'class' ||
                    n === 'id' ||
                    n === 'bgcolor' ||
                    n === 'color' ||
                    n === 'face' ||
                    n === 'width' ||
                    n === 'height' ||
                    n === 'align')
            )
                el.removeAttribute(attr.name);
        }
        if (el.tagName === 'A') {
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener');
        }
    });
    return doc.body.innerHTML;
}

function titleFor(html: string): string {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const h = doc.querySelector('h1, h2, h3, title');
    const text = ((h && h.textContent) || doc.body.textContent || '').trim().replace(/\s+/g, ' ');
    return text.slice(0, 80) || 'Untitled paste';
}

const looksLikeHtml = (text: string) => /<[a-z][\s\S]*>/i.test(text);

/** Plain text to paragraphs: blank lines split, single newlines break. */
function textToHtml(raw: string): string {
    return (
        '<p>' +
        raw
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .split(/\n{2,}/)
            .join('</p><p>')
            .replace(/\n/g, '<br>') +
        '</p>'
    );
}

/** Raw text from the box, the clipboard or a file → HTML: markup, markdown or plain prose. */
function rawToHtml(raw: string): string {
    if (/^\s*</.test(raw) && looksLikeHtml(raw)) return raw;
    if (looksLikeMarkdown(raw)) return renderMarkdownDoc(raw);
    return looksLikeHtml(raw) ? raw : textToHtml(raw);
}

/** Clipboard HTML that is only a styled copy of the plain text (editors like VS Code) — no document structure. */
const isStructuredHtml = (html: string) => /<(h[1-6]|p|li|ul|ol|table|blockquote)\b/i.test(html);

const MD_EXT = /\.(md|markdown|mdown|mkd|txt|text)$/i;
const HTML_EXT = /\.x?html?$/i;
const isReadableFile = (f: File) => MD_EXT.test(f.name) || HTML_EXT.test(f.name) || f.type.startsWith('text/');

async function fileToHtml(f: File): Promise<string> {
    const raw = await f.text();
    if (HTML_EXT.test(f.name) || f.type === 'text/html') return raw;
    if (/\.(md|markdown|mdown|mkd)$/i.test(f.name) || f.type === 'text/markdown') return renderMarkdownDoc(raw);
    return rawToHtml(raw);
}

// ==================== Sentence wrapping ====================

const BLOCK_SEL = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td, th, dt, dd, figcaption, caption';

// Contiguous [start, end) character ranges covering the block's text
function sentenceRanges(text: string): { start: number; end: number }[] {
    const out: { start: number; end: number }[] = [];
    const re = /[^.!?…]+[.!?…]+["'”’)\]]*\s*|[^.!?…]+$|[.!?…]+\s*/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
        if (!m[0].trim()) continue;
        // Merge leading fragments that are pure punctuation into the previous range
        if (out.length && !/[^\s.!?…"'”’)\]]/.test(m[0])) {
            out[out.length - 1].end = m.index + m[0].length;
        } else {
            out.push({ start: m.index, end: m.index + m[0].length });
        }
    }
    return out.length ? out : [{ start: 0, end: text.length }];
}

// Wrap each sentence of each block in <span class="sentence" data-sentence="i">,
// preserving inline markup (links, bold, …) by splitting text nodes.
function wrapSentences(root: HTMLElement): PasteSentence[] {
    const sentences: PasteSentence[] = [];
    let blocks = Array.from(root.querySelectorAll<HTMLElement>(BLOCK_SEL)).filter((b) => !b.querySelector(BLOCK_SEL)); // leaf blocks only (li > p etc.)
    if (!blocks.length) blocks = [root];

    blocks.forEach((block) => {
        const text = block.textContent || '';
        if (!text.trim()) return;
        const ranges = sentenceRanges(text);
        const base = sentences.length;
        const isHeading = /^H[1-6]$/.test(block.tagName);
        const headingLevel = isHeading ? parseInt(block.tagName[1], 10) : 0;
        ranges.forEach((r, i) => {
            sentences.push({
                index: sentences.length,
                text: text.slice(r.start, r.end).trim(),
                isHeading,
                headingLevel: i === 0 ? headingLevel : 0,
            });
        });

        const nodes: Text[] = [];
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) nodes.push(walker.currentNode as Text);

        let offset = 0;
        let ri = 0;
        nodes.forEach((node) => {
            let cur: Text | null = node;
            let curStart = offset;
            offset += node.nodeValue?.length || 0;
            while (cur) {
                while (ri < ranges.length && ranges[ri].end <= curStart) ri++;
                if (ri >= ranges.length) break;
                const len = cur.nodeValue?.length || 0;
                const take = Math.min(ranges[ri].end - curStart, len);
                let rest: Text | null = null;
                if (take < len) rest = cur.splitText(take);
                if (cur.nodeValue?.trim()) {
                    const span = document.createElement('span');
                    span.className = 'sentence';
                    span.dataset.sentence = String(base + ri);
                    cur.parentNode?.insertBefore(span, cur);
                    span.appendChild(cur);
                }
                curStart += take;
                cur = rest;
            }
        });
    });
    return sentences;
}

// ==================== Heading chime ====================
// Soft two-note chime when reading reaches an H1/H2, so users who are
// listening away from the screen notice section changes.

let audioCtx: AudioContext | null = null;
function chime() {
    try {
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        audioCtx = audioCtx || new Ctor();
        if (audioCtx.state === 'suspended') void audioCtx.resume();
        const now = audioCtx.currentTime;
        [880, 1318.5].forEach((freq, i) => {
            const osc = audioCtx!.createOscillator();
            const gain = audioCtx!.createGain();
            const t = now + i * 0.12;
            osc.type = 'sine';
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0, t);
            gain.gain.linearRampToValueAtTime(0.15, t + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
            osc.connect(gain).connect(audioCtx!.destination);
            osc.start(t);
            osc.stop(t + 0.75);
        });
    } catch {
        /* WebAudio unavailable — skip the chime */
    }
}

const LogoMark = () => (
    <svg className="logo-mark" viewBox="0 0 64 64" aria-hidden="true">
        <g transform="translate(-4 -1)">
            <path fill="currentColor" d="M25.5 17.5 C19.5 14.3 13 14.6 9 17 L9 46 C13 43.7 19.5 44 25.5 47.5 Z" />
            <path fill="currentColor" d="M27.5 17.5 C33.5 14.3 40 14.6 44 17 L44 46 C40 43.7 33.5 44 27.5 47.5 Z" />
            <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M48.7 26.3 A8 8 0 0 1 48.7 37.7" />
            <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M51.5 23.5 A12 12 0 0 1 51.5 40.5" />
        </g>
    </svg>
);

export default function PastePage() {
    usePageClass('paste');
    // The reader's full-height layout classes (styles.css) key off body.reader-body
    useLayoutEffect(() => {
        document.body.classList.add('reader-body');
        return () => document.body.classList.remove('reader-body');
    }, []);

    const [pastes, setPastes] = useState<Paste[]>(() => loadPastes());
    const [current, setCurrent] = useState<Paste | null>(null);
    const [keepStyles, setKeepStyles] = useState(false);
    const [chimeOn, setChimeOn] = useState(() => localStorage.getItem(CHIME_KEY) === 'true');
    const [box, setBox] = useState('');
    const [playing, setPlaying] = useState(false);
    const [progress, setProgress] = useState('0 / 0');
    const [ttsMsg, setTtsMsg] = useState('');
    const [serverSpeed, setServerSpeed] = useState('1');
    const [playbackSpeed, setPlaybackSpeed] = useState('1');
    const [voice, setVoice] = useState('');
    const { byEngine } = useVoices();

    const playerRef = useRef<TTSPlayer | null>(null);
    const mainRef = useRef<HTMLElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const boxRef = useRef<HTMLTextAreaElement>(null);
    const spansRef = useRef<HTMLElement[]>([]);
    const sentencesRef = useRef<PasteSentence[]>([]);
    const lastChimedRef = useRef(-1);
    const chimeOnRef = useRef(chimeOn);
    const currentRef = useRef<Paste | null>(null);
    const msgTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    chimeOnRef.current = chimeOn;
    currentRef.current = current;

    const highlightSentence = useCallback((index: number) => {
        spansRef.current.forEach((s) => s.classList.remove('current'));
        const els = spansRef.current.filter((el) => parseInt(el.dataset.sentence || '', 10) === index);
        els.forEach((el) => el.classList.add('current'));
        const target = els[0];
        const main = mainRef.current;
        if (!target || !main) return;
        // Keep the current sentence in a comfortable middle band of the viewport
        const area = main.getBoundingClientRect();
        const rect = target.getBoundingClientRect();
        if (rect.top < area.top + area.height * 0.2 || rect.bottom > area.top + area.height * 0.75) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, []);

    const maybeChime = useCallback((index: number) => {
        if (index === lastChimedRef.current) return;
        lastChimedRef.current = index;
        if (!chimeOnRef.current) return;
        const s = sentencesRef.current[index];
        if (s && s.headingLevel >= 1 && s.headingLevel <= 2) chime();
    }, []);

    // ==================== TTS player ====================
    useEffect(() => {
        document.title = 'Paste & Read - Bkr2';
        const player = new TTSPlayer({
            onSentenceChange: (index) => {
                highlightSentence(index);
                maybeChime(index);
            },
            onPlayStateChange: setPlaying,
            onProgressUpdate: (cur, total) => setProgress(`${cur} / ${total}`),
            onError: (err) => console.error('TTS error:', err),
            onServerError: (msg) => {
                setTtsMsg(msg);
                if (msgTimer.current) clearTimeout(msgTimer.current);
                msgTimer.current = setTimeout(() => setTtsMsg(''), 6000);
            },
        });
        playerRef.current = player;
        // Reflect the player's saved settings (shared with the reader page)
        const s = player.getSettings();
        setServerSpeed(String(s.serverSpeed));
        setPlaybackSpeed(String(s.playbackSpeed));
        setVoice(s.defaultVoice || '');
        return () => {
            player.destroy();
            playerRef.current = null;
            if (msgTimer.current) clearTimeout(msgTimer.current);
        };
    }, [highlightSentence, maybeChime]);

    // ==================== Pastes ====================

    const show = useCallback(
        (paste: Paste, keep = keepStyles) => {
            const player = playerRef.current;
            const content = contentRef.current;
            if (!player || !content) return;
            player.pause();
            content.innerHTML = sanitize(paste.html, keep);
            const sentences = wrapSentences(content);
            sentencesRef.current = sentences;
            lastChimedRef.current = -1;
            spansRef.current = Array.from(content.querySelectorAll<HTMLElement>('[data-sentence]'));
            player.setBookInfo('paste-' + paste.id, 0);
            player.setSentences(sentences, spansRef.current);
            highlightSentence(player.getCurrentIndex());
            setCurrent(paste);
            if (mainRef.current) mainRef.current.scrollTop = 0;
        },
        [keepStyles, highlightSentence],
    );

    const showPanel = useCallback(() => {
        playerRef.current?.pause();
        setBox('');
        setCurrent(null);
        setTimeout(() => boxRef.current?.focus(), 0);
    }, []);

    const addPaste = useCallback((html: string, fallbackTitle?: string): Paste => {
        const derived = titleFor(html);
        const hasHeading = /<h[1-3]\b/i.test(html);
        const paste: Paste = {
            id: String(Date.now()) + Math.random().toString(36).slice(2, 6),
            title: fallbackTitle && !hasHeading ? fallbackTitle : derived,
            html,
            when: Date.now(),
        };
        setPastes((prev) => savePastes([paste, ...prev].slice(0, MAX_SAVED)));
        return paste;
    }, []);

    const ingest = useCallback(
        (html: string, fallbackTitle?: string) => {
            if (!html || !html.trim()) return;
            show(addPaste(html, fallbackTitle));
        },
        [show, addPaste],
    );

    const fileInputRef = useRef<HTMLInputElement>(null);
    const [dragOver, setDragOver] = useState(false);
    const openFile = useCallback(
        async (f: File | undefined | null) => {
            if (!f) return;
            if (!isReadableFile(f)) {
                alert(`Can't read "${f.name}" here — use a .md, .txt or .html file.`);
                return;
            }
            ingest(await fileToHtml(f), f.name.replace(/\.[^.]+$/, ''));
        },
        [ingest],
    );

    const readBox = useCallback(() => {
        const raw = boxRef.current?.value ?? box;
        if (!raw.trim()) {
            boxRef.current?.focus();
            return;
        }
        ingest(rawToHtml(raw));
    }, [box, ingest]);

    const deletePaste = (id: string) => setPastes((prev) => savePastes(prev.filter((x) => x.id !== id)));

    // Start on the most recent paste if there is one, otherwise the paste panel.
    // Runs after the player effect above, so the player exists by now.
    useEffect(() => {
        const first = loadPastes()[0];
        if (first) show(first);
        else setTimeout(() => boxRef.current?.focus(), 0);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Space toggles play/pause when not typing in a field; Ctrl+V anywhere on
    // the paste panel grabs rich HTML from the clipboard.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.code !== 'Space') return;
            const t = e.target as HTMLElement | null;
            if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.isContentEditable)) return;
            if (!currentRef.current) return;
            e.preventDefault();
            playerRef.current?.togglePlay();
        };
        const onPaste = (e: ClipboardEvent) => {
            if (currentRef.current) return; // only in paste mode
            const cd = e.clipboardData;
            if (!cd) return;
            // A copied file (e.g. a .md from the file manager) is opened directly
            const file = Array.from(cd.files || []).find(isReadableFile);
            if (file) {
                e.preventDefault();
                void openFile(file);
                return;
            }
            const plain = cd.getData('text/plain');
            const plainIsMd = !!plain && looksLikeMarkdown(plain);
            if (e.target === boxRef.current) {
                // Pasting into the box: if the clipboard has rich HTML, prefer it —
                // unless it is markdown source wrapped in an editor's styling
                const html = cd.getData('text/html');
                if (html && html.trim() && !(plainIsMd && !isStructuredHtml(html))) {
                    e.preventDefault();
                    setBox(html);
                }
                return;
            }
            const html = cd.getData('text/html');
            if (html && html.trim() && !(plainIsMd && !isStructuredHtml(html))) {
                e.preventDefault();
                ingest(html);
            } else if (plain && plain.trim()) {
                e.preventDefault();
                ingest(rawToHtml(plain));
            }
        };
        document.addEventListener('keydown', onKey);
        document.addEventListener('paste', onPaste);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('paste', onPaste);
        };
    }, [ingest, openFile]);

    const player = playerRef.current;
    const reading = !!current;

    return (
        <div className="reader-layout">
            {/* Icon rail (far left, full height): navigation to the other pages */}
            <nav className="side-rail" aria-label="Pages">
                <Link to="/" className="rail-logo" title="Bkr2 home">
                    <LogoMark />
                </Link>
                <Link to="/library" className="rail-btn" title="Library">
                    <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                    </svg>
                </Link>
                <Link to="/upload" className="rail-btn" title="Upload a document">
                    <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />
                        <path d="M16 7l-4-4-4 4" />
                        <path d="M12 3v13" />
                    </svg>
                </Link>
                <Link to="/paste" className="rail-btn" title="Paste & read" style={{ background: 'var(--rail-tile)', color: 'var(--ac-on)' }}>
                    <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                        <rect x="8" y="2" width="8" height="4" rx="1" />
                    </svg>
                </Link>
                <span className="rail-spacer"></span>
                <Link to="/help" className="rail-btn rail-help" title="How Bkr2 works">
                    ?
                </Link>
            </nav>

            <div className="reader-column">
                <header className="paste-header">
                    <span className="title">Paste &amp; Read</span>
                    <span className="spacer"></span>
                    <label id="keepStylesLabel" className={reading ? '' : 'hidden'} title="Keep the inline styles that came with the copied content">
                        <input
                            type="checkbox"
                            id="keepStylesChk"
                            checked={keepStyles}
                            onChange={(e) => {
                                setKeepStyles(e.target.checked);
                                if (currentRef.current) show(currentRef.current, e.target.checked);
                            }}
                        />{' '}
                        Keep original styling
                    </label>
                    <button id="newPasteBtn" className={reading ? '' : 'hidden'} onClick={showPanel}>
                        + New paste
                    </button>
                </header>

                <main className="paste-main" id="pasteMain" ref={mainRef}>
                    {/* Paste-in panel. Both views stay mounted, like the original, so the
                        content div below exists whenever a paste is shown. */}
                    <div
                        id="pastePanel"
                        className={`paste-panel${reading ? ' hidden' : ''}${dragOver ? ' drag-over' : ''}`}
                        onDragOver={(e) => {
                            if (!e.dataTransfer.types.includes('Files')) return;
                            e.preventDefault();
                            setDragOver(true);
                        }}
                        onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
                        }}
                        onDrop={(e) => {
                            if (!e.dataTransfer.files.length) return;
                            e.preventDefault();
                            setDragOver(false);
                            void openFile(e.dataTransfer.files[0]);
                        }}
                    >
                        <h1>Paste something to read</h1>
                        <p className="lede">
                            Copy content from a web page, email, or document, then press <b>Ctrl+V</b> anywhere on this page — formatting is kept
                            automatically. Or paste raw HTML, markdown or plain text into the box below, or drop a <b>.md</b> file here.
                        </p>
                        <textarea
                            id="pasteBox"
                            ref={boxRef}
                            placeholder="Paste HTML, markdown or text here…"
                            spellCheck={false}
                            value={box}
                            onChange={(e) => setBox(e.target.value)}
                        ></textarea>
                        <div className="actions">
                            <button id="readBtn" className="read-btn" onClick={readBox}>
                                Read it
                            </button>
                            <button className="open-file-btn" onClick={() => fileInputRef.current?.click()}>
                                Open .md file…
                            </button>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept=".md,.markdown,.mdown,.mkd,.txt,.html,.htm,text/markdown,text/plain,text/html"
                                hidden
                                onChange={(e) => {
                                    void openFile(e.target.files?.[0]);
                                    e.target.value = '';
                                }}
                            />
                            <span className="hint">Saved in this browser — nothing is uploaded.</span>
                        </div>

                        <div className="saved-list">
                            <h2>Previous pastes</h2>
                            <div id="savedList">
                                {pastes.length === 0 ? (
                                    <p className="saved-empty">Nothing saved yet.</p>
                                ) : (
                                    pastes.map((p) => (
                                        <div className="saved-item" key={p.id}>
                                            <span className="name" title="Open" onClick={() => show(p)}>
                                                {p.title}
                                            </span>
                                            <span className="when">{new Date(p.when).toLocaleDateString()}</span>
                                            <button className="del" title="Delete" onClick={() => deletePaste(p.id)}>
                                                <svg
                                                    className="ico"
                                                    width="14"
                                                    height="14"
                                                    viewBox="0 0 24 24"
                                                    fill="none"
                                                    stroke="currentColor"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                    aria-hidden="true"
                                                >
                                                    <path d="m6 6 12 12" />
                                                    <path d="m18 6-12 12" />
                                                </svg>
                                            </button>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Reading view: the pasted HTML lives in the div below, outside React's reach */}
                    <div id="pasteReader" className={`paste-reader${reading ? '' : ' hidden'}`}>
                        <div
                            id="pasteContent"
                            className="content-viewer"
                            ref={contentRef}
                            onClick={(e) => {
                                // Click a sentence to jump playback there
                                const span = (e.target as HTMLElement).closest<HTMLElement>('.sentence');
                                if (!span) return;
                                playerRef.current?.goTo(parseInt(span.dataset.sentence || '0', 10));
                            }}
                        ></div>
                    </div>
                </main>

                {/* Transport bar (TTS controls) pinned to the bottom of the page */}
                <div id="transportBar" className={`transport-bar${reading ? '' : ' hidden'}`}>
                    <div className="transport-controls">
                        <button
                            id="back5Btn"
                            className="transport-btn transport-btn-jump"
                            title="Back 5 sentences"
                            onClick={() => player && player.goTo(Math.max(0, player.getCurrentIndex() - 5))}
                        >
                            «5
                        </button>
                        <button id="prevBtn" className="transport-btn" title="Previous sentence" onClick={() => player?.prev()}>
                            <svg
                                width="18"
                                height="18"
                                viewBox="0 0 24 24"
                                fill="currentColor"
                                stroke="currentColor"
                                strokeLinejoin="round"
                            >
                                <polygon points="19 20 9 12 19 4 19 20" />
                                <line x1="5" y1="19" x2="5" y2="5" strokeLinecap="round" />
                            </svg>
                        </button>
                        <button
                            id="playBtn"
                            className={`transport-btn play-btn${playing ? ' playing' : ''}`}
                            title="Play/Pause (Space)"
                            onClick={() => player?.togglePlay()}
                        >
                            <svg
                                className="icon-play"
                                width="22"
                                height="22"
                                viewBox="0 0 24 24"
                                fill="currentColor"
                                stroke="currentColor"
                                strokeLinejoin="round"
                            >
                                <polygon points="7 4 20 12 7 20 7 4" />
                            </svg>
                            <svg className="icon-pause" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                                <rect x="5" y="4" width="4.5" height="16" rx="1.2" />
                                <rect x="14.5" y="4" width="4.5" height="16" rx="1.2" />
                            </svg>
                        </button>
                        <button id="nextBtn" className="transport-btn" title="Next sentence" onClick={() => player?.next()}>
                            <svg
                                width="18"
                                height="18"
                                viewBox="0 0 24 24"
                                fill="currentColor"
                                stroke="currentColor"
                                strokeLinejoin="round"
                            >
                                <polygon points="5 4 15 12 5 20 5 4" />
                                <line x1="19" y1="5" x2="19" y2="19" strokeLinecap="round" />
                            </svg>
                        </button>
                        <button
                            id="fwd5Btn"
                            className="transport-btn transport-btn-jump"
                            title="Forward 5 sentences"
                            onClick={() => player && player.goTo(Math.min(player.getTotalCount() - 1, player.getCurrentIndex() + 5))}
                        >
                            5»
                        </button>
                    </div>
                    <div className="transport-info">
                        <span className="chapter-line" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span id="pasteTitleLine" className="chapter-name">
                                {current?.title || ''}
                            </span>
                            <span id="ttsMsg" className="tts-msg">
                                {ttsMsg}
                            </span>
                        </span>
                        <span className="progress-line">
                            <span id="progressText" className="progress-text">
                                {progress}
                            </span>
                        </span>
                    </div>
                    <label className="speed-label" title="Play a soft chime when reading reaches a section heading (H1/H2)">
                        <input
                            type="checkbox"
                            id="chimeChk"
                            checked={chimeOn}
                            onChange={(e) => {
                                setChimeOn(e.target.checked);
                                localStorage.setItem(CHIME_KEY, String(e.target.checked));
                                if (e.target.checked) chime(); // preview so the user knows what it sounds like
                            }}
                        />{' '}
                        <svg
                            className="ico"
                            width="15"
                            height="15"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                        >
                            <path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6" />
                            <path d="M10.3 20a2 2 0 0 0 3.4 0" />
                        </svg>{' '}
                        Chime
                    </label>
                    <label className="speed-label" title="Voice used for live TTS">
                        Voice:{' '}
                        <select
                            id="voiceSelect"
                            className="speed-select"
                            value={voice}
                            onChange={(e) => {
                                setVoice(e.target.value);
                                player?.setDefaultVoice(e.target.value || null);
                            }}
                        >
                            <option value="">Default</option>
                            <VoiceOptions byEngine={byEngine} />
                        </select>
                    </label>
                    <label className="speed-label" title="TTS server generation speed">
                        Server:{' '}
                        <select
                            id="serverSpeedSelect"
                            className="speed-select"
                            value={serverSpeed}
                            onChange={(e) => {
                                setServerSpeed(e.target.value);
                                player?.setServerSpeed(parseFloat(e.target.value));
                            }}
                        >
                            {SERVER_SPEEDS.map((s) => (
                                <option key={s} value={s}>
                                    {s}x
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="speed-label" title="Local audio playback speed">
                        Playback:{' '}
                        <select
                            id="playbackSpeedSelect"
                            className="speed-select"
                            value={playbackSpeed}
                            onChange={(e) => {
                                setPlaybackSpeed(e.target.value);
                                player?.setPlaybackSpeed(parseFloat(e.target.value));
                            }}
                        >
                            {PLAYBACK_SPEEDS.map((s) => (
                                <option key={s} value={s}>
                                    {s}x
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
            </div>
        </div>
    );
}
