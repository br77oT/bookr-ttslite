import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DevTestApi, type ConversionBook, type ConversionChapter } from '../lib/apiPages';
import { lib } from '../lib/config';
import { Icon } from '../lib/icons';
import { usePageClass } from '../hooks/usePageClass';

/** Chapter cell: PDF page screenshot, converted HTML in a frame, and the file on disk. */
function ChapterCell({ chapter }: { chapter: ConversionChapter | null }) {
    if (!chapter) return <em>(none)</em>;
    const pageLabel = chapter.pageNum ? ` (Page ${chapter.pageNum})` : '';
    const chapterPagesLabel = chapter.chapterPages ? ` (Pages ${chapter.chapterPages})` : '';
    return (
        <div className="chapter-cell">
            <div className="chapter-title">{chapter.title}</div>
            {chapter.screenshotUrl && (
                <>
                    <div className="screenshot-label">PDF Page{pageLabel}:</div>
                    <img src={lib(chapter.screenshotUrl)} className="chapter-screenshot" alt="Page screenshot" loading="lazy" />
                </>
            )}
            <div className="iframe-label">Converted HTML{chapterPagesLabel}:</div>
            <iframe className="chapter-iframe" src={lib(chapter.iframeSrc)} title={chapter.title} loading="lazy" />
            <a href={lib(chapter.iframeSrc)} className="file-link" download>
                Download HTML
            </a>
            <div className="file-path">{chapter.filePath}</div>
        </div>
    );
}

/**
 * Conversion verification (test.html): one row per book with TOC and chapter
 * samples. With a few hundred books that is ~800 chapter frames and ~1,000
 * images, so they load lazily as rows scroll into view (the original loaded
 * them all at once and took the tab down with it).
 */
export default function ConversionTestPage() {
    usePageClass('conversion-test');
    const [books, setBooks] = useState<ConversionBook[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        document.title = 'Conversion Test - TTS Lite';
        DevTestApi.conversionReport()
            .then(setBooks)
            .catch((err: Error) => setError(err.message));
    }, []);

    return (
        <>
            <Link to="/" className="back-link">
                &larr; Back to Home
            </Link>
            <h1>Conversion Verification</h1>
            <div id="content">
                {error ? (
                    <div className="error">Error: {error}</div>
                ) : !books ? (
                    <div className="loading">Loading...</div>
                ) : books.length === 0 ? (
                    <p>
                        No books in library. <Link to="/">Upload some books</Link> first.
                    </p>
                ) : (
                    <table>
                        <thead>
                            <tr>
                                <th>Book Name</th>
                                <th>Type</th>
                                <th>Metadata</th>
                                <th>TOC Count</th>
                                <th>1st TOC</th>
                                <th>3rd TOC</th>
                                <th>Last TOC</th>
                                <th>Top 10 TOC Items</th>
                            </tr>
                        </thead>
                        <tbody>
                            {books.map((book) => (
                                <tr key={book.id}>
                                    <td>
                                        {book.coverUrl ? (
                                            <img src={lib(book.coverUrl)} className="book-cover" alt="Cover" loading="lazy" />
                                        ) : (
                                            <div className="book-cover-placeholder">{book.type.toUpperCase()}</div>
                                        )}
                                        <div className="book-title">{book.title}</div>
                                        <div className="book-links">
                                            <Link to={`/reader/${book.slug || encodeURIComponent(book.id)}`} className="book-link">
                                                Open Reader
                                            </Link>
                                            <a href={lib(book.originalFileUrl)} className="file-link" download>
                                                Download Original
                                            </a>
                                        </div>
                                        <div className="file-path">{book.originalFilePath}</div>
                                    </td>
                                    <td>
                                        <span className={`type-badge type-${book.type}`}>{book.type}</span>
                                        {book.converter && (
                                            <div className={`converter-badge converter-${book.converter}`}>{book.converter}</div>
                                        )}
                                    </td>
                                    <td className="metadata-cell">
                                        <div>
                                            <strong>Title:</strong> {book.title}
                                        </div>
                                        {book.author && (
                                            <div>
                                                <strong>Author:</strong> {book.author}
                                            </div>
                                        )}
                                        {book.isbn && (
                                            <div>
                                                <strong>ISBN:</strong> {book.isbn}
                                            </div>
                                        )}
                                        {book.publishDate && (
                                            <div>
                                                <strong>Published:</strong> {book.publishDate}
                                            </div>
                                        )}
                                        {book.publisher && (
                                            <div>
                                                <strong>Publisher:</strong> {book.publisher}
                                            </div>
                                        )}
                                        {book.fileCreated && (
                                            <div>
                                                <strong>File Created:</strong> {book.fileCreated}
                                            </div>
                                        )}
                                        {book.fileModified && (
                                            <div>
                                                <strong>File Modified:</strong> {book.fileModified}
                                            </div>
                                        )}
                                        <div className="goodreads-links">
                                            <a
                                                href={`https://www.goodreads.com/search?q=${encodeURIComponent(book.title)}`}
                                                target="_blank"
                                                rel="noopener"
                                                className="gr-btn"
                                                title="Search Goodreads by title"
                                            >
                                                <Icon name="books" size={14} /> Search Title
                                            </a>
                                            {book.isbn && (
                                                <a
                                                    href={`https://www.goodreads.com/search?q=${encodeURIComponent(book.isbn)}`}
                                                    target="_blank"
                                                    rel="noopener"
                                                    className="gr-btn"
                                                    title="Search Goodreads by ISBN"
                                                >
                                                    <Icon name="bookOpen" size={14} /> Search ISBN
                                                </a>
                                            )}
                                        </div>
                                    </td>
                                    <td className="toc-count">
                                        <div>{book.tocCount}</div>
                                        {book.type === 'pdf' && (
                                            <Link to={`/pdf-toc-test?id=${encodeURIComponent(book.id)}`} className="toc-debug-link">
                                                Debug TOC
                                            </Link>
                                        )}
                                        {book.tocScreenshotUrl && (
                                            <img src={lib(book.tocScreenshotUrl)} className="toc-screenshot" alt="TOC page" loading="lazy" />
                                        )}
                                    </td>
                                    <td>
                                        <ChapterCell chapter={book.firstChapter} />
                                    </td>
                                    <td>
                                        <ChapterCell chapter={book.thirdChapter} />
                                    </td>
                                    <td>
                                        <ChapterCell chapter={book.lastChapter} />
                                    </td>
                                    <td>
                                        {book.top10Toc.length > 0 ? (
                                            <ol className="toc-list">
                                                {book.top10Toc.map((t, i) => (
                                                    <li key={i}>{t}</li>
                                                ))}
                                            </ol>
                                        ) : (
                                            <em>(none)</em>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </>
    );
}
