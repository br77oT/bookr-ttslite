import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { API } from '../lib/api';
import { PublicApi, publicFeedPath, type PublicShelf } from '../lib/apiPages';
import { lib } from '../lib/config';
import { coverAt } from '../lib/covers';
import type { AuthUser } from '../lib/types';
import { usePageClass } from '../hooks/usePageClass';

const fmtSize = (n: number) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : n + ' B');
const fmtWords = (n: number) => (n >= 1000 ? Math.round(n / 1000) + 'k words' : n + ' words');

/**
 * A fluid-grid cover: the drawn width is only known once the tile is laid
 * out, so the image asks for that width (never downgrading on a resize).
 */
function FitCover({ url }: { url: string }) {
    const ref = useRef<HTMLImageElement>(null);
    const [src, setSrc] = useState<string | null>(null);
    const askedAt = useRef(0);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const fit = () => {
            const w = Math.round(el.getBoundingClientRect().width);
            if (!w || w <= askedAt.current) return;
            askedAt.current = w;
            setSrc(coverAt(url, w) || url);
        };
        fit();
        let t: ReturnType<typeof setTimeout> | null = null;
        const onResize = () => {
            if (t) clearTimeout(t);
            t = setTimeout(fit, 200);
        };
        window.addEventListener('resize', onResize);
        return () => {
            window.removeEventListener('resize', onResize);
            if (t) clearTimeout(t);
        };
    }, [url]);
    return (
        <img
            ref={ref}
            data-cover={url}
            src={src ?? undefined}
            alt=""
            loading="lazy"
            onError={() => {
                if (src !== url) setSrc(url);
            }}
        />
    );
}

/** /u/:username — someone's public shelf; no sign-in needed. */
export default function PublicShelfPage() {
    usePageClass('public-shelf');
    const { username = '' } = useParams();
    const [params] = useSearchParams();
    // ?book=<slug|id> — a link to one book on the shelf. The shelf still
    // shows everything; that book is just scrolled to and ringed.
    const wanted = params.get('book') || '';
    const feed = publicFeedPath(username);

    const [data, setData] = useState<PublicShelf | null>(null);
    const [gone, setGone] = useState(false);
    const [me, setMe] = useState<AuthUser | null>(null);
    const [q, setQ] = useState('');
    const [tag, setTag] = useState<string | null>(null);
    const focused = useRef(false);

    useEffect(() => {
        document.title = 'Shared books';
        PublicApi.shelf(username)
            .then((d) => {
                setData(d);
                document.title = `${d.user.username}'s shared books`;
                // Already signed in? Then "Read" just works; say so instead of offering sign-in.
                API.getAuthUser().then(setMe);
            })
            .catch(() => setGone(true));
    }, [username]);

    const books = data?.books || [];
    const isWanted = (b: { slug?: string; id: string }) =>
        !!wanted && (b.slug === wanted || b.id === wanted || encodeURIComponent(b.id) === wanted);

    const shown = useMemo(() => {
        const ql = q.trim().toLowerCase();
        return books.filter((b) => (!tag || b.tags.includes(tag)) && (!ql || `${b.title} ${b.author} ${b.tags.join(' ')}`.toLowerCase().includes(ql)));
    }, [books, q, tag]);

    const tagCounts = useMemo(() => {
        const counts = new Map<string, number>();
        books.forEach((b) => b.tags.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1)));
        return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 30);
    }, [books]);

    // Scroll to the linked book once, on the first render that has it
    useEffect(() => {
        if (!wanted || focused.current) return;
        const el = document.querySelector('.ps-book.focus');
        if (el) {
            focused.current = true;
            el.scrollIntoView({ block: 'center' });
        }
    });

    const title = data ? `${data.user.username}'s shared books` : 'Shared books';
    return (
        <div className="ps-wrap">
            <div className="ps-head">
                <h1 id="title">{title}</h1>
                {me ? (
                    <Link className="brand" id="signin" to="/library">
                        Signed in as {me.username} · Library
                    </Link>
                ) : (
                    <a className="brand" href="/login" id="signin">
                        Sign in
                    </a>
                )}
            </div>
            <p className="ps-blurb" id="blurb">
                {data?.blurb || ''}
            </p>
            {data && books.length >= 4 && (
                <div className="ps-tools" id="tools">
                    <input
                        type="search"
                        id="filter"
                        placeholder="Filter by title, author or tag…"
                        autoComplete="off"
                        value={q}
                        onChange={(e) => setQ(e.target.value)}
                    />
                    <div id="tags" style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                        {tagCounts.map(([t, n]) => (
                            <button
                                key={t}
                                className={`ps-tag${t === tag ? ' on' : ''}`}
                                data-tag={t}
                                onClick={() => setTag(tag === t ? null : t)}
                            >
                                {t} <small>{n}</small>
                            </button>
                        ))}
                    </div>
                </div>
            )}
            <div id="grid" className="ps-grid">
                {shown.map((b) => (
                    <div className={`ps-book${isWanted(b) ? ' focus' : ''}`} data-id={b.id} key={b.id}>
                        <div className="ps-cover">{b.coverUrl ? <FitCover url={lib(b.coverUrl)} /> : <span>{b.type}</span>}</div>
                        <div className="ps-info">
                            <div className="ps-title">{b.title}</div>
                            {b.author && <div className="ps-author">{b.author}</div>}
                            <div className="ps-meta">
                                {[b.totalWords ? fmtWords(b.totalWords) : '', b.originalSize ? fmtSize(b.originalSize) : '']
                                    .filter(Boolean)
                                    .join(' · ')}
                            </div>
                            {b.tags.length > 0 && (
                                <div className="ps-tags">
                                    {b.tags.map((t) => (
                                        <span key={t}>{t}</span>
                                    ))}
                                </div>
                            )}
                            <div className="ps-acts">
                                <a className="primary" href={b.readerUrl} title="Opens in the reader (sign-in needed)">
                                    Read
                                </a>
                                {b.downloadUrl && (
                                    <a href={lib(b.downloadUrl)} title={`The original ${(b.originalFilename || '').split('.').pop()?.toUpperCase()} file`}>
                                        Download
                                    </a>
                                )}
                                <a href={lib(b.syncZipUrl)} title="Processed book for the Bookr phone app">
                                    For Bookr
                                </a>
                            </div>
                        </div>
                    </div>
                ))}
            </div>
            <div id="collections">
                {data && data.collections && data.collections.length > 0 && (
                    <>
                        <h2 className="ps-h">Collections</h2>
                        {data.collections.map((c, i) => (
                            <div className="ps-coll" key={c.id || i}>
                                <h3>{c.name}</h3>
                                {c.description && <p>{c.description}</p>}
                                <ul>
                                    {c.books.map((b) => (
                                        <li key={b.id}>
                                            <a href={`/reader/${b.slug || encodeURIComponent(b.id)}`} title={b.note || b.title}>
                                                {b.coverUrl && <img src={lib(`${feed}/cover/${encodeURIComponent(b.id)}`)} alt="" />}
                                                {b.title}
                                            </a>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </>
                )}
            </div>
            {data && books.length === 0 && (
                <p id="empty" className="ps-empty">
                    Nothing is shared here right now.
                </p>
            )}
            {gone && (
                <p id="gone" className="ps-gone">
                    There is no public page at this address.
                </p>
            )}
            {data && (
                <p className="ps-foot" id="foot">
                    Phone app: add this shelf with its feed address <code id="feed">{location.origin + feed}</code>. Each book&rsquo;s{' '}
                    <b>For Bookr</b> link is the processed book as a zip.
                </p>
            )}
        </div>
    );
}
