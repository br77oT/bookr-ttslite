import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { etaColumns, etaHourWidth, pageSpan, pagesLeft, type PageSpan } from '../../lib/progressLabel';

/** Zero-padded number whose padding zeros render light grey, so real digits stand out. */
function Padded({ n, width }: { n: number; width: number }) {
    const s = String(n);
    const zeros = Math.max(0, width - s.length);
    return (
        <>
            {zeros > 0 && <span className="pad0">{'0'.repeat(zeros)}</span>}
            {s}
        </>
    );
}

interface Props {
    chapterCurrent: number;
    chapterTotal: number;
    bookCurrent: number;
    bookTotal: number;
    totalWords: number;
    /** The physical page of the sentence being read (PDF books), else null: real pages beat the estimate. */
    livePage?: number | null;
    totalBookPages?: number;
    /** The current chapter's page range, for the chapter row's "position within its pages". */
    chapterPages?: { startPage?: number; endPage?: number } | null;
    /** serverSpeed × playbackSpeed — drives every time estimate. */
    effectiveSpeed: number;
    /** Sentences left in this chapter that won't be spoken (code, skipped) — out of the time estimates. */
    unspoken?: number;
    /** rAF-interpolated fills while audio plays; null when paused. */
    smooth: { chapter: number; book: number } | null;
    onSeekChapter: (index: number) => void;
    onSeekBook: (index: number) => void;
}

export default function ProgressBars({
    chapterCurrent,
    chapterTotal,
    bookCurrent,
    bookTotal,
    totalWords,
    livePage = null,
    totalBookPages = 0,
    chapterPages = null,
    effectiveSpeed,
    unspoken = 0,
    smooth,
    onSeekChapter,
    onSeekBook,
}: Props) {
    const chapterLabelRef = useRef<HTMLSpanElement>(null);
    const bookLabelRef = useRef<HTMLSpanElement>(null);
    const [tooltip, setTooltip] = useState<{ row: 'chapter' | 'book'; x: number; text: string } | null>(null);

    const avgSecondsPerSentence = 5 / (effectiveSpeed || 1);
    const chapterPercent = chapterTotal > 0 ? (chapterCurrent / chapterTotal) * 100 : 0;
    const bookPercent = bookTotal > 0 ? (bookCurrent / bookTotal) * 100 : chapterPercent;

    // Zero-pad both rows to the same digit widths so the chapter and book
    // labels line up column for column.
    const countWidth = String(Math.max(chapterTotal, bookTotal || 0, 1)).length;
    // The ETA is a countdown in fixed timer columns ("-00:45", "-1:06"); hours
    // are at least two digits, wider only when a row needs it.
    const bookRemaining = bookTotal > 0 ? bookTotal - bookCurrent : chapterTotal - chapterCurrent;
    const hourWidth = etaHourWidth(chapterTotal - chapterCurrent - unspoken, bookRemaining - unspoken, avgSecondsPerSentence);
    // Pages: a PDF carries real page numbers (the book row against the whole
    // book, the chapter row against that section's own span); anything else
    // falls back to the words-per-page estimate.
    const totalSentences = bookTotal || chapterTotal;
    const chapterSpan = pageSpan({ scope: 'chapter', livePage, totalBookPages, chapter: chapterPages, cur: chapterCurrent, tot: chapterTotal, totalWords, totalSentences });
    const bookSpan = pageSpan({
        scope: 'book',
        livePage,
        totalBookPages,
        chapter: chapterPages,
        cur: bookTotal > 0 ? bookCurrent : chapterCurrent,
        tot: bookTotal > 0 ? bookTotal : chapterTotal,
        totalWords,
        totalSentences,
    });
    const pageWidth = String(Math.max(chapterSpan?.total || 0, bookSpan?.total || 0, 1)).length;

    /**
     * Line the two rows up column for column. Both the free-form time estimate
     * ("7m" against "34h 37m") and the label boxes themselves are measured
     * rather than guessed at an em/ch value, so this holds at any font size,
     * zoom level or duration.
     */
    useLayoutEffect(() => {
        const labels = [chapterLabelRef.current, bookLabelRef.current].filter(Boolean) as HTMLElement[];
        if (labels.length !== 2) return;
        const etas = labels.map((l) => l.querySelector<HTMLElement>('.eta')).filter(Boolean) as HTMLElement[];
        if (etas.length === 2) {
            etas.forEach((s) => (s.style.minWidth = '0px'));
            const widest = Math.max(...etas.map((s) => s.offsetWidth));
            etas.forEach((s) => (s.style.minWidth = widest + 'px'));
        }
        labels.forEach((l) => (l.style.minWidth = '0px'));
        const widestLabel = Math.max(...labels.map((l) => l.scrollWidth));
        labels.forEach((l) => (l.style.minWidth = widestLabel + 'px'));
    });

    useEffect(() => {
        if (!tooltip) return;
        const clear = () => setTooltip(null);
        window.addEventListener('blur', clear);
        return () => window.removeEventListener('blur', clear);
    }, [tooltip]);

    // A field with nothing to show still renders its separator, hidden rather
    // than removed, so the row keeps its columns and the rows stay aligned.
    // "028/380 · 352 left": how far in, then how many pages are still to go.
    // Under an hour the whole ETA hours field is padding and goes dim; the
    // final two-digit field is always fully lit.
    function Label({ cur, tot, span }: { cur: number; tot: number; span: PageSpan | null }) {
        const pct = tot > 0 ? (cur / tot) * 100 : 0;
        const eta = etaColumns(tot - cur - unspoken, avgSecondsPerSentence, hourWidth);
        return (
            <>
                <Padded n={cur} width={countWidth} /> / <Padded n={tot} width={countWidth} /> (
                <Padded n={Math.round(pct)} width={3} />
                %)
                <span className={`sep${eta ? '' : ' blank'}`}> · </span>
                <span className="eta">
                    {eta && (
                        <>
                            {eta.sign}
                            {eta.dim && <span className="pad0">{eta.dim}</span>}
                            {eta.lit}
                        </>
                    )}
                </span>
                <span className={`sep${span ? '' : ' blank'}`}> · </span>
                <span className="pages-left">
                    {span && (
                        <>
                            <Padded n={span.at} width={pageWidth} />/<Padded n={span.total} width={pageWidth} />
                        </>
                    )}
                </span>
                <span className={`sep${span ? '' : ' blank'}`}> · </span>
                <span className="pages-rest">
                    {span && (
                        <>
                            <Padded n={pagesLeft(span)} width={pageWidth} /> left
                        </>
                    )}
                </span>
            </>
        );
    }

    function trackHandlers(row: 'chapter' | 'book', total: number, onSeek: (i: number) => void) {
        return {
            onMouseMove: (e: React.MouseEvent<HTMLDivElement>) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const percent = Math.round((x / rect.width) * 100);
                setTooltip({ row, x, text: `${percent}% (${Math.round((percent / 100) * total)} / ${total})` });
            },
            onMouseLeave: () => setTooltip(null),
            onClick: (e: React.MouseEvent<HTMLDivElement>) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onSeek(Math.floor(((e.clientX - rect.left) / rect.width) * total));
            },
        };
    }

    return (
        <div className="progress-bars">
            <div className="progress-row">
                <span className="progress-label-left">Chapter</span>
                <div className="progress-track" {...trackHandlers('chapter', chapterTotal, onSeekChapter)}>
                    <div className="progress-fill" style={{ width: `${smooth ? smooth.chapter : chapterPercent}%` }} />
                    <div className="progress-tooltip" style={tooltip?.row === 'chapter' ? { left: tooltip.x } : undefined}>
                        {tooltip?.row === 'chapter' ? tooltip.text : ''}
                    </div>
                </div>
                <span ref={chapterLabelRef} className="progress-label-right">
                    <Label cur={chapterCurrent} tot={chapterTotal} span={chapterSpan} />
                </span>
            </div>
            <div className="progress-row">
                <span className="progress-label-left">Book</span>
                <div
                    className="progress-track"
                    {...trackHandlers('book', bookTotal || chapterTotal, bookTotal > 0 ? onSeekBook : onSeekChapter)}
                >
                    <div className="progress-fill book-progress" style={{ width: `${smooth ? smooth.book : bookPercent}%` }} />
                    <div className="progress-tooltip" style={tooltip?.row === 'book' ? { left: tooltip.x } : undefined}>
                        {tooltip?.row === 'book' ? tooltip.text : ''}
                    </div>
                </div>
                <span ref={bookLabelRef} className="progress-label-right">
                    {bookTotal > 0 ? <Label cur={bookCurrent} tot={bookTotal} span={bookSpan} /> : <Label cur={chapterCurrent} tot={chapterTotal} span={bookSpan} />}
                </span>
            </div>
        </div>
    );
}
