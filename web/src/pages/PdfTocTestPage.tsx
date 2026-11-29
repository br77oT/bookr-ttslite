import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DevTestApi, type TocDebugItem } from '../lib/apiPages';
import { usePageClass } from '../hooks/usePageClass';

interface TocDebug {
    title: string;
    type: string;
    toc: TocDebugItem[];
    raw: unknown;
}

/** Page number parsed from a "#page-N" href; negative numbers are roman-numbered front matter. */
function pageOf(item: TocDebugItem): { text: string; negative: boolean } {
    const m = item.href?.match(/#page-(-?\d+)/);
    if (!m) return { text: '', negative: false };
    const n = parseInt(m[1], 10);
    return n < 0 ? { text: `${m[1]} (Roman)`, negative: true } : { text: m[1], negative: false };
}

/** PDF TOC debug (pdf-toc-test.html): the parsed TOC beside the raw toc.json, for ?id=BOOK_ID. */
export default function PdfTocTestPage() {
    usePageClass('pdf-toc-test');
    const [params] = useSearchParams();
    const bookId = params.get('id');
    const [data, setData] = useState<TocDebug | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        document.title = 'PDF TOC Debug';
        if (!bookId) return;
        let alive = true;
        Promise.all([DevTestApi.book(bookId), DevTestApi.rawToc(bookId)])
            .then(([book, raw]) => {
                if (alive) setData({ title: book.title, type: book.type, toc: book.toc || [], raw });
            })
            .catch((err: Error) => alive && setError(err.message));
        return () => {
            alive = false;
        };
    }, [bookId]);

    return (
        <>
            <Link to="/test" className="back-link">
                &larr; Back to Test Page
            </Link>
            <h1>PDF TOC Debug</h1>
            <div id="content">
                {!bookId ? (
                    <div className="error">No book ID provided. Use ?id=BOOK_ID</div>
                ) : error ? (
                    <div className="error">Error: {error}</div>
                ) : !data ? (
                    <div className="loading">Loading...</div>
                ) : (
                    <>
                        <div className="book-info">
                            <h2>{data.title}</h2>
                            <p>
                                <strong>Type:</strong> {data.type} | <strong>TOC Items:</strong> {data.toc.length}
                            </p>
                        </div>
                        {data.toc.length > 0 ? (
                            <table>
                                <thead>
                                    <tr>
                                        <th>#</th>
                                        <th>Title</th>
                                        <th>Page</th>
                                        <th>Level</th>
                                        <th>Href</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.toc.map((item, index) => {
                                        const page = pageOf(item);
                                        return (
                                            <tr key={index}>
                                                <td>{index + 1}</td>
                                                <td className={`level-${item.level || 0}`}>{item.title}</td>
                                                <td className={`page-num${page.negative ? ' page-negative' : ''}`}>{page.text}</td>
                                                <td>{item.level || 0}</td>
                                                <td>
                                                    <code>{item.href || ''}</code>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        ) : (
                            <p>No TOC items found.</p>
                        )}
                        <div className="raw-toc">
                            <h3>Raw toc.json</h3>
                            <pre>{JSON.stringify(data.raw, null, 2)}</pre>
                        </div>
                    </>
                )}
            </div>
        </>
    );
}
