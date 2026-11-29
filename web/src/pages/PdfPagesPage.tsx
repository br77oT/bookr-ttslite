import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PdfPagesApi, type PdfPage, type PdfPagesBook, type PdfPagesReport } from '../lib/apiPages';
import { setPageTitle } from '../lib/config';
import { store } from '../lib/storage';
import { usePageClass } from '../hooks/usePageClass';
import TopNav from '../components/common/TopNav';

type Filter = 'figures' | 'raster' | 'dropped' | 'all';

// Only a handful of pages in a long book are interesting, so the default
// view is "pages with a figure" rather than all several hundred.
const FILTERS: [Filter, string][] = [
    ['figures', 'Pages with a figure'],
    ['raster', 'Rasterised'],
    ['dropped', 'Figure dropped'],
    ['all', 'Every page'],
];

const VERDICT_TEXT: Record<string, string> = {
    'no-figure': 'No embedded figure big enough to worry about — nothing to lose by staying vector.',
    'figure-drawn': 'pdf2htmlEX drew the figure: its background carries about as much ink as the figure should account for.',
    'figure-dropped': 'pdf2htmlEX left the figure out — its background is close to blank where the figure belongs.',
    unmeasured: 'This page was rasterised before the original background was kept, so there is nothing left to measure.',
};

const pct = (v: number | null | undefined) => (v == null ? '—' : (v * 100).toFixed(1) + '%');

function matches(p: PdfPage, filter: Filter) {
    if (filter === 'all') return true;
    if (filter === 'raster') return p.mode === 'raster';
    if (filter === 'dropped') return p.verdict === 'figure-dropped';
    return p.imageArea > 0 || p.mode === 'raster';
}

/** /pdf-pages: the evidence behind each PDF page's vector-or-raster call, with an override. */
export default function PdfPagesPage() {
    usePageClass('pdf-pages');
    const [books, setBooks] = useState<PdfPagesBook[] | null>(null);
    const [bookId, setBookId] = useState('');
    const [report, setReport] = useState<PdfPagesReport | null>(null);
    const [status, setStatus] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<Filter>('figures');
    const [busyPages, setBusyPages] = useState<Set<number>>(new Set());
    const [bust, setBust] = useState<Record<number, number>>({}); // page -> cache-buster after an override

    useEffect(() => setPageTitle('PDF page rendering'), []);

    const loadReport = useCallback(async (id: string) => {
        if (!id) return;
        store.set('pdfPagesBook', id);
        setStatus('Measuring pages…');
        setError(null);
        setReport(null);
        try {
            const data = await PdfPagesApi.report(id);
            setReport(data);
            setBust({});
            setStatus('');
        } catch (err) {
            setStatus('');
            setError((err as Error).message);
        }
    }, []);

    useEffect(() => {
        PdfPagesApi.books()
            .then((data) => {
                setBooks(data.books);
                if (!data.books.length) return;
                const remembered = store.get('pdfPagesBook');
                const id = remembered && data.books.some((b) => b.id === remembered) ? remembered : data.books[0].id;
                setBookId(id);
                loadReport(id);
            })
            .catch((err) => setError((err as Error).message));
    }, [loadReport]);

    async function setMode(p: PdfPage, mode: 'raster' | 'vector') {
        if (!report) return;
        setBusyPages((s) => new Set(s).add(p.page));
        try {
            const data = await PdfPagesApi.setMode(report.id, p.page, mode);
            // The server re-measures the page after the change; fall back to
            // patching the row by hand if that measurement did not come back.
            const patched: PdfPage = data.updated
                ? { ...p, ...data.updated }
                : { ...p, mode, hasOriginal: mode === 'raster' ? true : p.hasOriginal, canRestore: mode === 'raster' ? true : p.canRestore };
            setReport({ ...report, pages: report.pages.map((x) => (x.page === p.page ? patched : x)) });
            // The thumbnails for this page were just invalidated server-side.
            setBust((b) => ({ ...b, [p.page]: Date.now() }));
            setError(null);
        } catch (err) {
            setError((err as Error).message);
        } finally {
            setBusyPages((s) => {
                const n = new Set(s);
                n.delete(p.page);
                return n;
            });
        }
    }

    const pages = report?.pages || [];
    const raster = pages.filter((p) => p.mode === 'raster');
    const withFigures = pages.filter((p) => p.imageArea > 0);
    const shown = pages.filter((p) => matches(p, filter));

    return (
        <>
            <TopNav />
            <div className="wrap">
                <div className="top">
                    <h1>PDF page rendering</h1>
                    <Link to="/library">← Library</Link>
                    <Link to="/fix">Repairs</Link>
                </div>

                <div className="panel">
                    <p>
                        A PDF import is converted by pdf2htmlEX into real text plus one background image per page. The text stays vector, so it is
                        sharp at any zoom. The background holds everything that is not text — rules, diagrams, photographs.
                    </p>
                    <p>
                        The bundled pdf2htmlEX build is from 2021 and silently fails to draw some embedded images, mostly JPEG 2000 and JBIG2. On
                        those pages the figure comes out as an empty white box. The repair is to throw pdf2htmlEX&rsquo;s background away and
                        re-render the whole page from the PDF with poppler — which draws the figure correctly, but bakes the page&rsquo;s text into
                        the raster. The reader then has to hide that page&rsquo;s HTML text so it does not ghost over the baked-in type, and the page
                        is only as sharp as the raster: it goes soft when zoomed past its own resolution.
                    </p>
                    <p>
                        So the import re-renders only the pages that lost a figure, at <b id="dpiNote">{report?.dpi ?? 300}</b> DPI, and leaves the
                        rest as vector text. Which pages those are is decided by a heuristic: <code>pdfimages</code> says how much of the page an
                        embedded image should cover, and the ink in pdf2htmlEX&rsquo;s background says how much it actually drew. A background
                        carrying less than 35% of the ink the figure should account for counts as dropped.
                    </p>
                    <p>
                        That heuristic gets it wrong in both directions. A figure that is genuinely pale — a line chart on white, a faint screenshot
                        — reads as missing and the page is rasterised for nothing. A page that lost one figure out of two still has ink from the
                        other and is left alone. This screen shows the evidence for every page so either call can be overridden.
                    </p>
                    <div className="warn">
                        Overriding rewrites the stored chapter HTML and that page&rsquo;s background image straight away. A reader already open on
                        the book keeps the old rendering until it is reloaded.
                    </div>
                </div>

                <div className="controls">
                    <label htmlFor="bookSel" className="status">
                        Book
                    </label>
                    <select
                        id="bookSel"
                        value={bookId}
                        onChange={(e) => {
                            setBookId(e.target.value);
                            loadReport(e.target.value);
                        }}
                    >
                        {books === null ? (
                            <option>Loading…</option>
                        ) : books.length === 0 ? (
                            <option>No PDF imports with a source PDF on disk</option>
                        ) : (
                            books.map((b) => (
                                <option key={b.id} value={b.id} title={b.title}>
                                    {b.title} — {b.pageCount} pages, {b.wholeBook ? 'whole book rasterised' : `${b.rasterPages} rasterised`}
                                </option>
                            ))
                        )}
                    </select>
                    <button id="reloadBtn" onClick={() => loadReport(bookId)}>
                        Refresh
                    </button>
                    <span id="status" className="status">
                        {error ? <span className="err">{error}</span> : status}
                    </span>
                </div>

                {report && (
                    <>
                        <div id="summary" className="summary">
                            <span>
                                Pages <b>{pages.length}</b>
                            </span>
                            <span>
                                Rasterised <b>{raster.length}</b>
                            </span>
                            <span>
                                With an embedded figure <b>{withFigures.length}</b>
                            </span>
                            <span>
                                Re-render DPI <b>{report.dpi}</b>
                            </span>
                            {report.wholeBook && <span className="badge raster">Whole book is in page-image mode</span>}
                        </div>
                        <div id="filters" className="filters">
                            {FILTERS.map(([key, label]) => (
                                <button key={key} className={filter === key ? 'on' : ''} onClick={() => setFilter(key)}>
                                    {label}
                                </button>
                            ))}
                        </div>
                    </>
                )}
                <div id="list" className="pagelist">
                    {report && shown.length === 0 && <div className="empty">No pages match this filter.</div>}
                    {report &&
                        shown.map((p) => {
                            const base = (layer: 'bg' | 'true') =>
                                PdfPagesApi.thumb(report.id, p.page, layer) + (bust[p.page] ? `&t=${bust[p.page]}` : '');
                            const busy = busyPages.has(p.page);
                            return (
                                <div className="prow" data-page={p.page} key={p.page}>
                                    <div className="pnum">{p.page}</div>
                                    <div className="shot">
                                        <img loading="lazy" src={base('bg')} alt="" />
                                        <span>{p.hasOriginal || p.mode === 'vector' ? 'pdf2htmlEX background' : 'current background'}</span>
                                    </div>
                                    <div className="shot">
                                        <img loading="lazy" src={base('true')} alt="" />
                                        <span>poppler render of the page</span>
                                    </div>
                                    <div className="why">
                                        <span className={`badge ${p.mode === 'raster' ? 'raster' : 'vector'}`}>
                                            {p.mode === 'raster' ? `Page image at ${report.dpi} DPI` : 'Vector text'}
                                        </span>
                                        <p>{VERDICT_TEXT[p.verdict] || p.verdict}</p>
                                        <dl>
                                            <dt>Figure covers</dt>
                                            <dd>{pct(p.imageArea)}</dd>
                                            {p.ink !== null ? (
                                                <>
                                                    <dt>Background ink</dt>
                                                    <dd>{pct(p.ink)}</dd>
                                                    <dt>Ink needed</dt>
                                                    <dd>{pct(p.threshold)}</dd>
                                                </>
                                            ) : (
                                                <>
                                                    <dt>Background ink</dt>
                                                    <dd>{p.mode === 'raster' ? 'not kept — rasterised before the original was stashed' : 'not measured'}</dd>
                                                </>
                                            )}
                                        </dl>
                                    </div>
                                    <div className="choice">
                                        <button
                                            className={p.mode === 'vector' ? 'on' : ''}
                                            disabled={busy || p.mode === 'vector' || !p.canRestore}
                                            onClick={() => setMode(p, 'vector')}
                                        >
                                            Vector text
                                        </button>
                                        <button className={p.mode === 'raster' ? 'on' : ''} disabled={busy || p.mode === 'raster'} onClick={() => setMode(p, 'raster')}>
                                            Page image
                                        </button>
                                        {p.mode === 'raster' && !p.canRestore && (
                                            <div className="note">
                                                pdf2htmlEX&rsquo;s own background was not kept for this page, so it cannot go back to vector without
                                                rebuilding the book&rsquo;s backgrounds.
                                            </div>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                </div>
            </div>
        </>
    );
}
