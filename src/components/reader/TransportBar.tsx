import { useEffect, useState } from 'react';
import { API } from '../../lib/api';
import { formatClock } from '../../lib/time';
import { padColumns, splitLeadingZeros } from '../../lib/progressLabel';
import BookCover from './BookCover';
import { MiniPlayButton, ProgressBarsToggle, TransportInfoToggle } from './ChromeToggles';
import type { ReaderController } from '../../hooks/useReader';
import { clickJumpKind } from '../../hooks/usePdfView';
import type { Variant } from '../../lib/types';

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

    if (!book) return null;

    async function generateReflow() {
        setReflowing(true);
        try {
            const res = await API.reflowBook(book!.id);
            location.href = `/reader/${encodeURIComponent(res.book.slug || res.book.id)}`;
        } catch (err) {
            setReflowing(false);
            alert('Reflow failed: ' + ((err as Error).message || 'unknown error'));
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
            <span className="format-badge">{(book.type || '').toUpperCase()}</span>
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
    onOpenStats,
    effectiveSpeed,
    jumpTopVisible,
}: Props) {
    const { player, chapters, currentChapterIndex, current, total, totalBookSentences, isPlaying, book } = reader;

    const chapter = chapters[currentChapterIndex];
    const chapterCurrent = total > 0 ? current + 1 : 0;
    const chapterStart = chapter?.startSentence || 0;
    const bookCurrent = total > 0 ? chapterStart + current + 1 : chapterStart;
    const avgSecondsPerSentence = 5 / (effectiveSpeed || 1);

    const chapterRemaining = total - chapterCurrent;
    const bookRemaining = (totalBookSentences || total) - bookCurrent;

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
            <div className="transport-controls">
                <button id="back5Btn" className="transport-btn transport-btn-jump" title="Back 5 sentences" onClick={() => reader.jumpSentences(-5)}>
                    «5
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
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                        <polygon points="19 20 9 12 19 4 19 20" />
                        <line x1="5" y1="19" x2="5" y2="5" strokeWidth="2.4" strokeLinecap="round" />
                    </svg>
                </button>
                <button id="playBtn" className={`transport-btn play-btn${isPlaying ? ' playing' : ''}`} style={rings} title="Play/Pause" onClick={() => player?.togglePlay()}>
                    <svg className="icon-play" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                        <polygon points="7 4 20 12 7 20 7 4" />
                    </svg>
                    <svg className="icon-pause" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="5" y="4" width="4.5" height="16" rx="1.2" />
                        <rect x="14.5" y="4" width="4.5" height="16" rx="1.2" />
                    </svg>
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
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                        <polygon points="5 4 15 12 5 20 5 4" />
                        <line x1="19" y1="5" x2="19" y2="19" strokeWidth="2.4" strokeLinecap="round" />
                    </svg>
                </button>
                <button id="fwd5Btn" className="transport-btn transport-btn-jump" title="Forward 5 sentences" onClick={() => reader.jumpSentences(5)}>
                    5»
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
                <MiniPlayButton reader={reader} />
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
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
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
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="12" y1="19" x2="12" y2="7" />
                        <polyline points="5 12 12 5 19 12" />
                        <line x1="5" y1="3" x2="19" y2="3" />
                    </svg>
                </button>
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
                        {chapterRemaining > 0 ? (
                            <>
                                <DimClock seconds={Math.round(chapterRemaining * avgSecondsPerSentence)} /> in ch
                            </>
                        ) : (
                            ''
                        )}
                    </span>
                    <span className="time-separator" style={{ display: bookRemaining > 0 && totalBookSentences > 0 ? '' : 'none' }}>
                        ·
                    </span>
                    <span id="bookTimeRemaining" className="book-time-remaining">
                        {bookRemaining > 0 && totalBookSentences > 0 ? (
                            <>
                                <DimClock seconds={Math.round(bookRemaining * avgSecondsPerSentence)} /> in book
                            </>
                        ) : (
                            ''
                        )}
                    </span>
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
                    <svg className="listen-clock-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
                {/* Same preference as Settings ▸ Appearance ▸ Show progress bars */}
                <ProgressBarsToggle />
                <button
                    id="optionsRowsToggle"
                    className={`options-rows-toggle${optionsOpen ? '' : ' collapsed'}`}
                    title="Show / hide playback options"
                    onClick={onToggleOptions}
                >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="6 9 12 15 18 9" />
                    </svg>
                </button>
                {/* Third chevron: hides the chapter title and time-remaining column */}
                <TransportInfoToggle />
            </div>
        </div>
    );
}
