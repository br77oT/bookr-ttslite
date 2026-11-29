import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TTSPlayer } from '../../lib/ttsPlayer';
import { API } from '../../lib/api';
import type { useSleepTimer } from '../../hooks/useSleepTimer';
import { formatClock } from '../../lib/time';
import { padColumns, splitLeadingZeros } from '../../lib/progressLabel';
import BookCover from './BookCover';
import ServiceLamps from './ServiceLamps';
import { MiniPlayButton, ProgressBarsToggle, TransportInfoToggle } from './ChromeToggles';
import type { ReaderController } from '../../hooks/useReader';
import { clickJumpKind } from '../../hooks/usePdfView';
import type { Variant } from '../../lib/types';
import { appToast } from '../../lib/toast';

/** HH:MM:SS with every leading zero dimmed up to the first significant digit. */
function ClockFace({ seconds }: { seconds: number }) {
    const s = Math.max(0, Math.round(seconds));
    const p2 = (n: number) => String(n).padStart(2, '0');
    const str = `${p2(Math.floor(s / 3600))}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}`;
    let firstSig = str.length - 1;
    for (let i = 0; i < str.length; i++) {
        if (str[i] >= '1' && str[i] <= '9') {
            firstSig = i;
            break;
        }
    }
    return (
        <span className="listen-clock-face">
            {firstSig > 0 && <span className="pad0">{str.slice(0, firstSig)}</span>}
            {str.slice(firstSig)}
        </span>
    );
}

/** Zero-padded count whose padding zeros render dim (pad0), so "005 / 473" still reads as "5 / 473". */
function Padded({ n, width }: { n: number; width: number }) {
    const { dim, lit } = padColumns(n, width);
    return (
        <>
            {dim && <span className="pad0">{dim}</span>}
            {lit}
        </>
    );
}

/** HH:MM with the leading zero run dimmed, like the listen clock's unlit segments: "00:19" reads as "19". */
function DimClock({ seconds }: { seconds: number }) {
    const { dim, rest } = splitLeadingZeros(formatClock(seconds));
    return (
        <>
            {dim && <span className="pad0">{dim}</span>}
            {rest}
        </>
    );
}

/** The timer pill's choices, in minutes. The options row's select has the long tail. */
const TIMER_MINUTES = [5, 10, 15, 30, 60];

/**
 * Right-click menu on Play: the play-mode switches worth reaching without
 * opening Play options. Fixed at the click point; closes on outside click,
 * Escape, or a pick.
 */
function PlayMenu({ x, y, player, onClose }: { x: number; y: number; player: TTSPlayer; onClose: () => void }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        el.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 8))}px`;
        el.style.top = `${Math.max(4, Math.min(y - r.height, window.innerHeight - r.height - 8))}px`;
    }, [x, y]);
    useEffect(() => {
        const onDown = (e: MouseEvent) => {
            if (!ref.current?.contains(e.target as Node)) onClose();
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [onClose]);
    const on = player.headingsOnly;
    return (
        <div ref={ref} className="timer-menu play-menu" role="menu" style={{ position: 'fixed', left: x, top: y, bottom: 'auto' }} onContextMenu={(e) => e.preventDefault()}>
            <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                className={`timer-menu-item${on ? ' active' : ''}`}
                title="Read just the section titles, skipping the text under them (also in Play options)"
                onClick={() => {
                    player.setHeadingsOnly(!on);
                    onClose();
                }}
            >
                {on ? '✓ ' : ''}Section titles only
            </button>
        </div>
    );
}

/**
 * Countdown pill beside the listen clocks: the same sleep timer as Play
 * options ▸ Sleep, one click away. Idle it reads "Timer"; running it shows
 * the time left and the choices menu offers "Off". When it ends the voice
 * fades out (or, reading silently, a chime sounds) and the tap-to-continue
 * prompt appears (ReaderPage).
 */
function TimerPill({ sleep }: { sleep: ReturnType<typeof useSleepTimer> }) {
    const [open, setOpen] = useState(false);
    const wrap = useRef<HTMLDivElement>(null);
    const running = sleep.minutes > 0;

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            if (!wrap.current?.contains(e.target as Node)) setOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    const label = (m: number) => (m >= 60 ? `${m / 60} hour${m > 60 ? 's' : ''}` : `${m} min`);
    return (
        <div ref={wrap} className="timer-pill-wrap">
            <button
                className={`listen-clock timer-pill${running ? ' active' : ''}`}
                title={running ? `Timer — ${label(sleep.minutes)}, ${sleep.remaining} left. Click to change or switch it off` : 'Timer — fade out and pause after 5, 15, 30 or 60 minutes'}
                aria-label="Timer"
                aria-expanded={open}
                onClick={(e) => {
                    e.stopPropagation();
                    setOpen((v) => !v);
                }}
            >
                <svg className="listen-clock-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M10 2h4" />
                    <path d="M12 14l3-3" />
                    <circle cx="12" cy="14" r="8" />
                </svg>
                <span className="listen-clock-face">{running ? sleep.remaining : 'Timer'}</span>
            </button>
            {open && (
                <div className="timer-menu" role="menu" onClick={(e) => e.stopPropagation()}>
                    {TIMER_MINUTES.map((m) => (
                        <button
                            key={m}
                            type="button"
                            role="menuitemradio"
                            aria-checked={sleep.minutes === m}
                            className={`timer-menu-item${sleep.minutes === m ? ' active' : ''}`}
                            onClick={() => {
                                sleep.start(m);
                                setOpen(false);
                            }}
                        >
                            {label(m)}
                        </button>
                    ))}
                    {running && (
                        <button
                            type="button"
                            role="menuitem"
                            className="timer-menu-item timer-menu-off"
                            onClick={() => {
                                sleep.stop();
                                setOpen(false);
                            }}
                        >
                            Off
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

// The two PDF conversion variants, in display order. The reflow variant is the
// only one that can be generated on demand; a missing fixed variant shows inert.
const PDF_VARIANTS = [
    { converter: 'pdf2htmlex', label: 'Fixed', generatable: false },
    { converter: 'pdftohtml', label: 'Reflow', generatable: true },
];

function FormatSwitch({ reader }: { reader: ReaderController }) {
    const { book } = reader;
    const [variants, setVariants] = useState<Record<string, Variant>>({});
    const [reflowing, setReflowing] = useState(false);

    useEffect(() => {
        if (!book || book.type !== 'pdf') return;
        void API.getVariants(book.id)
            .catch(() => [] as Variant[])
            .then((list) => {
                const bySlug: Record<string, Variant> = {};
                list.forEach((v) => {
                    if (v.converter) bySlug[v.converter] = v;
                });
                // Guarantee this book's own converter is represented.
                if (book.converter && !bySlug[book.converter]) {
                    bySlug[book.converter] = { converter: book.converter, id: book.id, slug: book.slug, current: true };
                }
                setVariants(bySlug);
            });
    }, [book]);

    // Only PDFs have variants to switch between (the type badge lives at the end of the progress line)
    if (!book || book.type !== 'pdf') return null;

    async function generateReflow() {
        setReflowing(true);
        try {
            const res = await API.reflowBook(book!.id);
            location.href = `/reader/${encodeURIComponent(res.book.slug || res.book.id)}`;
        } catch (err) {
            setReflowing(false);
            appToast('Reflow failed: ' + ((err as Error).message || 'unknown error'));
        }
    }

    return (
        <div
            className="format-switch"
            aria-label="File format"
            title="Right-click for the reflowed / fixed-layout version"
            onContextMenu={(e) => {
                e.preventDefault();
                if (book.converter === 'pdftohtml') return; // already reflowed
                const reflow = variants['pdftohtml'];
                if (reflow) location.href = `/reader/${encodeURIComponent(reflow.slug || reflow.id)}`;
                else void generateReflow();
            }}
        >
            <div className="format-variants" style={{ display: 'inline-flex', gap: 6 }}>
                {book.type === 'pdf' &&
                    PDF_VARIANTS.map((def) => {
                        const existing = variants[def.converter];
                        const isCurrent = book.converter === def.converter;
                        const title =
                            def.converter === 'pdftohtml'
                                ? 'Reflowed text — selectable, flowing (pdftohtml)'
                                : 'Fixed layout — exact page image (pdf2htmlEX)';
                        if (isCurrent) {
                            return (
                                <button key={def.converter} type="button" className="format-variant-btn active" aria-current="true" title={title}>
                                    {def.label}
                                </button>
                            );
                        }
                        if (existing) {
                            return (
                                <button
                                    key={def.converter}
                                    type="button"
                                    className="format-variant-btn"
                                    title={title}
                                    onClick={() => (location.href = `/reader/${encodeURIComponent(existing.slug || existing.id)}`)}
                                >
                                    {def.label}
                                </button>
                            );
                        }
                        if (def.generatable) {
                            return (
                                <button
                                    key={def.converter}
                                    type="button"
                                    className="format-variant-btn missing"
                                    title={title}
                                    disabled={reflowing}
                                    onClick={generateReflow}
                                >
                                    {reflowing ? 'Reflowing…' : `＋ ${def.label}`}
                                </button>
                            );
                        }
                        return (
                            <button key={def.converter} type="button" className="format-variant-btn missing" disabled title={`${title} — not available for this book`}>
                                {def.label}
                            </button>
                        );
                    })}
            </div>
        </div>
    );
}

interface Props {
    reader: ReaderController;
    onQuickBookmark: () => void;
    bookmarkFlash: boolean;
    optionsOpen: boolean;
    onToggleOptions: () => void;
    listen: { totalSeconds: number; daySeconds: number; hidden: boolean };
    /** The sleep timer (hooks/useSleepTimer), shown as a countdown pill beside the listen clocks. */
    sleep: ReturnType<typeof useSleepTimer>;
    onOpenStats: () => void;
    effectiveSpeed: number;
    /** Scrolled at least a viewport into the section — show "Jump to top". */
    jumpTopVisible: boolean;
}

export default function TransportBar({
    reader,
    onQuickBookmark,
    bookmarkFlash,
    optionsOpen,
    onToggleOptions,
    listen,
    sleep,
    onOpenStats,
    effectiveSpeed,
    jumpTopVisible,
}: Props) {
    const { player, chapters, currentChapterIndex, current, total, totalBookSentences, isPlaying, book } = reader;
    // The cover lines up 10px past the TOC's right edge while the TOC is open
    // (it moves with the TOC as it is resized); closed, it sits where it falls.
    useEffect(() => {
        const toc = document.getElementById('tocSidebar');
        let raf = 0;
        const place = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => {
                const cover = document.getElementById('transportCover');
                if (!cover) return;
                const tocBox = toc && !toc.classList.contains('collapsed') && toc.offsetWidth > 0 ? toc.getBoundingClientRect() : null;
                const current = parseFloat(cover.style.marginLeft) || 0;
                if (!tocBox) {
                    cover.style.marginLeft = '';
                    return;
                }
                // The bar spreads its free space between items, so a margin here
                // also moves the cover's neighbours: correct a few times until it lands.
                // It may pull left (negative margin) into the bar's gap, but never
                // closer than 8px to the last visible item before it.
                let prev = cover.previousElementSibling as HTMLElement | null;
                while (prev && prev.getBoundingClientRect().width === 0) prev = prev.previousElementSibling as HTMLElement | null;
                let m = current;
                for (let i = 0; i < 4; i++) {
                    const left = cover.getBoundingClientRect().left;
                    const floor = prev ? m - (left - prev.getBoundingClientRect().right - 8) : 0;
                    const next = Math.max(floor, m + (tocBox.right + 10 - left));
                    if (Math.abs(next - m) < 0.5) break;
                    m = next;
                    cover.style.marginLeft = `${m}px`;
                }
            });
        };
        const ro = new ResizeObserver(place);
        if (toc) ro.observe(toc);
        const bar = document.querySelector('.reader-bottom');
        if (bar) ro.observe(bar);
        // Opening/closing slides the TOC (a 0.3s margin animation, same size), so
        // follow it frame by frame for the length of the slide, then once more at its end.
        let follow = 0;
        const track = () => {
            const until = performance.now() + 400;
            cancelAnimationFrame(follow);
            const step = () => {
                place();
                if (performance.now() < until) follow = requestAnimationFrame(step);
            };
            step();
        };
        const mo = toc ? new MutationObserver(track) : null;
        mo?.observe(toc!, { attributes: true, attributeFilter: ['class'] });
        toc?.addEventListener('transitionend', place);
        window.addEventListener('resize', place);
        place();
        return () => {
            cancelAnimationFrame(follow);
            toc?.removeEventListener('transitionend', place);
            cancelAnimationFrame(raf);
            ro.disconnect();
            mo?.disconnect();
            window.removeEventListener('resize', place);
        };
    }, [book]);

    const [playMenu, setPlayMenu] = useState<{ x: number; y: number } | null>(null);
    const closePlayMenu = useCallback(() => setPlayMenu(null), []);

    // Muted shows as a badge beside the play controls; clicking it unmutes.
    const [muted, setMuted] = useState(() => !!player?.muted);
    useEffect(() => {
        setMuted(!!player?.muted);
        const on = (e: Event) => setMuted(!!(e as CustomEvent<boolean>).detail);
        window.addEventListener('tts-muted-change', on);
        return () => window.removeEventListener('tts-muted-change', on);
    }, [player]);

    const chapter = chapters[currentChapterIndex];
    const chapterCurrent = total > 0 ? current + 1 : 0;
    const chapterStart = chapter?.startSentence || 0;
    const bookCurrent = total > 0 ? chapterStart + current + 1 : chapterStart;
    const avgSecondsPerSentence = 5 / (effectiveSpeed || 1);

    const chapterRemaining = total - chapterCurrent;
    const bookRemaining = (totalBookSentences || total) - bookCurrent;
    // Time counts only what will be spoken: code and skipped lines are left out.
    const unspoken = total > 0 ? reader.unspokenAfter(current) : 0;
    const chapterToSpeak = chapterRemaining - unspoken;
    const bookToSpeak = bookRemaining - unspoken;

    const page = reader.currentPageForIndex(current);
    const hasAudio = !!book?.hasAudio;

    // Chapter and book progress double as thin rings around the play button
    // (.play-btn::before / ::after read --chapter-ring / --book-ring, 0–100):
    // chapter inner, book outer, drawn from the same fractional position as
    // the bars — the rAF-smoothed one while playing, the static one otherwise.
    const chapterPct = total > 0 ? (chapterCurrent / total) * 100 : 0;
    const bookPct = totalBookSentences > 0 ? Math.min(100, (bookCurrent / totalBookSentences) * 100) : chapterPct;
    const rings = {
        '--chapter-ring': reader.smoothProgress ? reader.smoothProgress.chapter : chapterPct,
        '--book-ring': reader.smoothProgress ? reader.smoothProgress.book : bookPct,
    } as React.CSSProperties;

    const indicatorLabel = reader.mp3Active && reader.useMultivoiceAudio && reader.hasMultivoiceForChapter ? '🎭 Voices' : '🔊 MP3';
    const multivoiceHint = reader.hasMultivoiceForChapter
        ? ` · click for ${reader.useMultivoiceAudio ? 'single voice' : 'multi-voice'}`
        : '';

    return (
        <div className="transport-bar">
            {playMenu && player && <PlayMenu x={playMenu.x} y={playMenu.y} player={player} onClose={closePlayMenu} />}
            <div className="transport-controls">
                <button id="back5Btn" className="transport-btn transport-btn-jump" title="Back 5 sentences" onClick={() => reader.jumpSentences(-5)}>
                    <svg className="jump-icon" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeLinejoin="round" aria-hidden="true">
                        <polygon points="11.5 18 3 12 11.5 6 11.5 18" />
                        <polygon points="21 18 12.5 12 21 6 21 18" />
                    </svg>
                    <span className="jump-n">5</span>
                </button>
                <button
                    id="prevBtn"
                    className="transport-btn"
                    title="Previous sentence (Ctrl+click: previous page or 20 sentences · Ctrl+Alt+click: previous section)"
                    onClick={(e) => {
                        // Modified clicks keep whatever play state was on:
                        // Ctrl/⌘+Alt is the neighbouring section outright,
                        // Ctrl/⌘ a bounded jump that stays inside the section.
                        const kind = clickJumpKind(e);
                        if (kind === 'section') reader.sectionJump(-1);
                        else if (kind === 'bounded') reader.boundedJump(-1);
                        else reader.prevSentence();
                    }}
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeLinejoin="round">
                        <polygon points="19 20 9 12 19 4 19 20" />
                        <line x1="5" y1="19" x2="5" y2="5" strokeLinecap="round" />
                    </svg>
                </button>
                <button id="playBtn" className={`transport-btn play-btn${isPlaying ? ' playing' : ''}`} style={rings}
                    title={player?.headingsOnly ? 'Play/Pause — section titles only (right-click to change)' : 'Play/Pause (right-click: section titles only)'}
                    onClick={() => player?.togglePlay()}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        if (player) setPlayMenu({ x: e.clientX, y: e.clientY });
                    }}
                >
                    {/* Chapter (inner) and book (outer) progress as SVG strokes — anti-aliased,
                        unlike the old gradient-mask rings. pathLength=100 makes the dash a percentage. */}
                    <svg className="play-rings" viewBox="0 0 68 68" aria-hidden="true">
                        <circle className="ring-track" cx="34" cy="34" r="29.5" />
                        <circle className="ring-chapter" cx="34" cy="34" r="29.5" pathLength={100} />
                        <circle className="ring-track" cx="34" cy="34" r="32.5" />
                        <circle className="ring-book" cx="34" cy="34" r="32.5" pathLength={100} />
                    </svg>
                    <svg className="icon-play" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeLinejoin="round">
                        <polygon points="7 4 20 12 7 20 7 4" />
                    </svg>
                    <svg className="icon-pause" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="5" y="4" width="4.5" height="16" rx="1.2" />
                        <rect x="14.5" y="4" width="4.5" height="16" rx="1.2" />
                    </svg>
                    {/* Muted: a badge on the play button; clicking the badge unmutes (not play/pause) */}
                    {muted && (
                        <span
                            className="play-muted-badge"
                            role="button"
                            title="Audio is muted — click to unmute (M)"
                            aria-label="Muted — click to unmute"
                            onClick={(e) => {
                                e.stopPropagation();
                                player?.setMuted(false);
                            }}
                        >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M11 5 6 9H2v6h4l5 4z" />
                                <line x1="22" y1="9" x2="16" y2="15" />
                                <line x1="16" y1="9" x2="22" y2="15" />
                            </svg>
                        </span>
                    )}
                </button>
                <button
                    id="nextBtn"
                    className="transport-btn"
                    title="Next sentence (Ctrl+click: next page or 20 sentences · Ctrl+Alt+click: next section)"
                    onClick={(e) => {
                        const kind = clickJumpKind(e);
                        if (kind === 'section') reader.sectionJump(1);
                        else if (kind === 'bounded') reader.boundedJump(1);
                        else reader.nextSentence();
                    }}
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeLinejoin="round">
                        <polygon points="5 4 15 12 5 20 5 4" />
                        <line x1="19" y1="5" x2="19" y2="19" strokeLinecap="round" />
                    </svg>
                </button>
                <button id="fwd5Btn" className="transport-btn transport-btn-jump" title="Forward 5 sentences" onClick={() => reader.jumpSentences(5)}>
                    <span className="jump-n">5</span>
                    <svg className="jump-icon" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeLinejoin="round" aria-hidden="true">
                        <polygon points="3 18 11.5 12 3 6 3 18" />
                        <polygon points="12.5 18 21 12 12.5 6 12.5 18" />
                    </svg>
                </button>
                {/* The minor buttons share one compact group, as in reader.html,
                    so the info column beside them keeps its width. */}
                <span className="transport-minor">
                <button
                    id="quickBookmarkBtn"
                    className={`transport-btn quick-bookmark-btn${bookmarkFlash ? ' saved' : ''}`}
                    title="Bookmark this moment — saves what you just heard and the sentence before it, without stopping playback (B)"
                    onClick={(e) => {
                        onQuickBookmark();
                        // Drop focus so a following Space goes to play/pause
                        // rather than re-triggering this button.
                        e.currentTarget.blur();
                    }}
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none">
                        <path d="M6 3h12v18l-6-4.2L6 21z" />
                    </svg>
                </button>
                <button
                    id="followScrollBtn"
                    className={`transport-btn follow-scroll-btn${reader.followScroll ? ' active' : ''}`}
                    title={
                        reader.followScroll
                            ? 'Following along — scrolling to keep the read sentence in view. Click to stop.'
                            : 'Follow along is off — scroll freely while it plays. Click to follow the read sentence.'
                    }
                    onClick={() => reader.setFollowScroll(!reader.followScroll)}
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="2" y1="12" x2="5" y2="12" />
                        <line x1="19" y1="12" x2="22" y2="12" />
                        <line x1="12" y1="2" x2="12" y2="5" />
                        <line x1="12" y1="19" x2="12" y2="22" />
                        <circle cx="12" cy="12" r="7" />
                        <circle cx="12" cy="12" r="3" />
                    </svg>
                </button>
                <button
                    id="jumpTopBtn"
                    className={`transport-btn jump-top-btn${jumpTopVisible ? '' : ' hidden'}`}
                    title="Jump to top of section"
                    onClick={() =>
                        reader.contentAreaRef.current?.scrollTo({
                            top: 0,
                            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                        })
                    }
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="12" y1="19" x2="12" y2="7" />
                        <polyline points="5 12 12 5 19 12" />
                        <line x1="5" y1="3" x2="19" y2="3" />
                    </svg>
                </button>
                <MiniPlayButton reader={reader} />
                </span>
            </div>

            <FormatSwitch reader={reader} />
            {/* The cover where a media player puts its album art */}
            <BookCover id="transportCover" className="transport-cover" book={book} />

            <div className="transport-info">
                <span className="chapter-line" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span id="chapterName" className="chapter-name">{chapter?.title || (chapters.length ? `Chapter ${currentChapterIndex + 1}` : '')}</span>
                    <span id="pageProgress" className="page-progress" title="Current page / total pages">
                        {reader.totalBookPages > 0 ? (page ? `Page ${page} / ${reader.totalBookPages}` : `/ ${reader.totalBookPages} pages`) : ''}
                    </span>
                    {hasAudio && (
                        <span
                            style={{
                                display: 'inline',
                                fontSize: '0.85em',
                                cursor: 'pointer',
                                opacity: reader.mp3Active ? 1 : 0.5,
                                color: reader.mp3Active ? (reader.useMultivoiceAudio ? '#a4c' : '#4a9') : '#888',
                            }}
                            title={
                                reader.mp3Active
                                    ? `${reader.useMultivoiceAudio ? 'Multi-voice' : 'MP3'} audio active${multivoiceHint} · double-click for live TTS`
                                    : `MP3 available${reader.hasMultivoiceForChapter ? ' (multi-voice available)' : ''} - double-click to enable`
                            }
                            onClick={() => {
                                // Single click swaps single↔multivoice, but only
                                // when both exist and MP3 is what's playing.
                                if (!reader.mp3Active || !reader.hasMultivoiceForChapter) return;
                                reader.toggleMultivoiceAudio();
                            }}
                            onDoubleClick={(e) => {
                                e.preventDefault();
                                reader.setUseMp3Audio(!reader.mp3Active);
                            }}
                        >
                            {indicatorLabel}
                        </span>
                    )}
                </span>
                <span className="progress-line">
                    <span id="progressText" className="progress-text">
                        <Padded n={chapterCurrent} width={String(total || 1).length} /> / {total}
                    </span>
                    <span id="timeRemaining" className="time-remaining">
                        {chapterToSpeak > 0 ? (
                            <>
                                <DimClock seconds={Math.round(chapterToSpeak * avgSecondsPerSentence)} /> ch
                            </>
                        ) : (
                            ''
                        )}
                    </span>
                    <span className="time-separator" style={{ display: bookToSpeak > 0 && totalBookSentences > 0 ? '' : 'none' }}>
                        ·
                    </span>
                    <span id="bookTimeRemaining" className="book-time-remaining">
                        {bookToSpeak > 0 && totalBookSentences > 0 ? (
                            <>
                                <DimClock seconds={Math.round(bookToSpeak * avgSecondsPerSentence)} /> book
                            </>
                        ) : (
                            ''
                        )}
                    </span>
                    {/* The file type rides at the far end of the progress line */}
                    {book?.type && <span className="format-badge transport-type">{book.type.toUpperCase()}</span>}
                </span>
            </div>

            {/* Listen time as a "vacuum clock" — click for the hourly chart. */}
            <div className={`listen-clock-wrap${listen.hidden ? ' hidden' : ''}`}>
                <button
                    className="listen-clock"
                    title="Time you've spent listening to this book — click for the hourly breakdown"
                    aria-label="Listening time"
                    onClick={(e) => {
                        e.stopPropagation();
                        onOpenStats();
                    }}
                >
                    <svg className="listen-clock-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" />
                        <polyline points="12 7 12 12 15.5 14" />
                    </svg>
                    <ClockFace seconds={listen.totalSeconds} />
                </button>
                <button
                    className="listen-clock listen-clock-24"
                    title="Time you've listened in the last 24 hours, across every book — click for the hourly breakdown"
                    aria-label="Listening time in the last 24 hours"
                    onClick={(e) => {
                        e.stopPropagation();
                        onOpenStats();
                    }}
                >
                    <span className="listen-clock-tag">24h</span>
                    <ClockFace seconds={listen.daySeconds} />
                </button>
                {/* Is speech available: TTS server and Kokoro lamps, click to restart */}
                <ServiceLamps />
                {/* Countdown: the sleep timer, one click away */}
                <TimerPill sleep={sleep} />
                {/* Same preference as Settings ▸ Appearance ▸ Show progress bars */}
                <ProgressBarsToggle />
                <button
                    id="optionsRowsToggle"
                    className={`options-rows-toggle${optionsOpen ? '' : ' collapsed'}`}
                    title="Show / hide playback options"
                    onClick={onToggleOptions}
                >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="6 9 12 15 18 9" />
                    </svg>
                </button>
                {/* Third chevron: hides the chapter title and time-remaining column */}
                <TransportInfoToggle />
            </div>
        </div>
    );
}
