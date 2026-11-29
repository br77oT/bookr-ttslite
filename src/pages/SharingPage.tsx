import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, SharingApi, type SharePerson, type SharingData } from '../lib/apiPages';
import { APP_NAME, setPageTitle } from '../lib/config';
import { usePageClass } from '../hooks/usePageClass';
import TopNav from '../components/common/TopNav';
import CoverImg from '../components/common/CoverImg';
import { confirmDialog, promptDialog } from '../lib/dialog';

const LEVELS = [
    { value: 'connections', label: 'My connections' },
    { value: 'public', label: 'Public page' },
    { value: '', label: 'Stop sharing' },
];

function ago(iso?: string): string {
    if (!iso) return '';
    const d = (Date.now() - new Date(iso).getTime()) / 86400000;
    if (d < 1) return 'today';
    if (d < 2) return 'yesterday';
    if (d < 30) return `${Math.floor(d)} days ago`;
    return new Date(iso).toLocaleDateString();
}

function PersonRow({ p, meta, children }: { p: SharePerson; meta: string; children: React.ReactNode }) {
    return (
        <div className="sh-row" data-user={p.id}>
            <span className="who">{p.username}</span>
            <span className="meta">{meta}</span>
            <span className="acts">{children}</span>
        </div>
    );
}

/** /sharing: public page switch, connections (list, requests, invite link) and the books + collections the account shares. */
export default function SharingPage() {
    usePageClass('sharing');
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const [data, setData] = useState<SharingData | null>(null);
    const [offline, setOffline] = useState(false);
    const [flashMsg, setFlashMsg] = useState<string | null>(null);
    const [requestName, setRequestName] = useState('');
    const [blurb, setBlurb] = useState('');
    const [copied, setCopied] = useState<'page' | 'invite' | null>(null);
    const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => setPageTitle('Sharing'), []);

    const flash = useCallback((msg: string) => {
        setFlashMsg(msg);
        if (flashTimer.current) clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => setFlashMsg(null), 4000);
    }, []);

    const reload = useCallback(async () => {
        try {
            const d = await SharingApi.get();
            setData(d);
            setBlurb(d.page.blurb || '');
        } catch (err) {
            if (err instanceof ApiError && err.status === 404) {
                setOffline(true);
                return;
            }
            flash('Error: ' + (err as Error).message);
        }
    }, [flash]);

    useEffect(() => {
        reload();
    }, [reload]);

    // Landing here from an invite link
    useEffect(() => {
        const connected = params.get('connected');
        if (connected) {
            flash(`You are now connected with ${connected}.`);
            navigate('/sharing', { replace: true });
        }
    }, [params, flash, navigate]);

    // Run an action, then repaint.
    const act = (fn: () => Promise<void>) => async () => {
        try {
            await fn();
            await reload();
        } catch (err) {
            if ((err as Error).message) flash('Error: ' + (err as Error).message);
        }
    };

    async function copy(text: string, which: 'page' | 'invite') {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(which);
            setTimeout(() => setCopied(null), 1500);
        } catch {
            await promptDialog('Copy this link:', text);
        }
    }

    const d = data;
    return (
        <>
            <TopNav />
            <div className="container sh-wrap">
                <header className="header" style={{ position: 'relative' }}>
                    <Link to="/library" className="back-link">
                        ← <span className="app-name">{APP_NAME}</span>
                    </Link>
                    <h1>Sharing</h1>
                    <Link to="/help/sharing" style={{ position: 'absolute', top: '0.2rem', right: 0, fontSize: '0.85rem' }}>
                        How sharing works
                    </Link>
                </header>

                <p className="sh-hint" style={{ marginBottom: '1rem' }}>
                    Share books three ways. <b>Only me</b> is the normal rule. <b>My connections</b> puts a book in the library of every account you
                    have connected with, tags included. <b>Public page</b> lists it on your public page for anyone with the link — including the
                    phone app, which can fetch from that page without signing in. Collections have the same three settings, in the collection&rsquo;s
                    details on the library page.
                </p>

                <div id="flash" className={`sh-flash${flashMsg ? '' : ' hidden'}`}>
                    {flashMsg}
                </div>
                <div id="offline" className={`sh-flash${offline ? '' : ' hidden'}`}>
                    Sharing is managed on your home server. Open this page there.
                </div>

                <div className="sh-grid" id="grid" hidden={!d}>
                    {d && (
                        <>
                            <section className="sh-card">
                                <h2>
                                    Public page{' '}
                                    <small id="pubCount">
                                        {d.page.publicBooks} public book{d.page.publicBooks === 1 ? '' : 's'}
                                    </small>
                                </h2>
                                <label className="sh-toggle">
                                    <input
                                        type="checkbox"
                                        id="pageEnabled"
                                        checked={!!d.page.enabled}
                                        onChange={(e) => {
                                            const on = e.target.checked;
                                            act(async () => {
                                                await SharingApi.setPage({ enabled: on });
                                                flash(on ? 'Your public page is on.' : 'Your public page is off.');
                                            })();
                                        }}
                                    />{' '}
                                    <span>Page is on</span>
                                </label>
                                <div className="sh-link">
                                    <code id="pageUrl">{d.page.url}</code>
                                    <button className="sh-btn" id="copyPage" onClick={() => copy(d.page.url, 'page')}>
                                        {copied === 'page' ? 'Copied' : 'Copy'}
                                    </button>
                                    <a className="sh-btn" id="openPage" href={d.page.url} target="_blank" rel="noopener">
                                        Open
                                    </a>
                                </div>
                                <textarea
                                    className="sh-blurb"
                                    id="pageBlurb"
                                    rows={2}
                                    placeholder="A line about this shelf (optional)"
                                    value={blurb}
                                    onChange={(e) => setBlurb(e.target.value)}
                                    onBlur={() => {
                                        if (blurb !== (d.page.blurb || '')) act(() => SharingApi.setPage({ blurb }).then(() => undefined))();
                                    }}
                                />
                                <p className="sh-hint">
                                    Only books set to <b>Public page</b> appear. With the page off, the link answers “nothing here”, but public books
                                    stay reachable to people already signed in here.
                                </p>
                            </section>

                            <section className="sh-card">
                                <h2>Connect with someone</h2>
                                <form
                                    className="sh-form"
                                    id="requestForm"
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        const username = requestName.trim();
                                        if (!username) return;
                                        act(async () => {
                                            const r = await SharingApi.request(username);
                                            setRequestName('');
                                            flash(r.connected ? `Connected with ${r.user.username}.` : `Request sent to ${r.user.username}.`);
                                        })();
                                    }}
                                >
                                    <input
                                        type="text"
                                        id="requestName"
                                        placeholder="Their username or email on this server"
                                        autoComplete="off"
                                        value={requestName}
                                        onChange={(e) => setRequestName(e.target.value)}
                                    />
                                    <button className="sh-btn primary" type="submit">
                                        Send request
                                    </button>
                                </form>
                                <p className="sh-hint">
                                    Or hand them your invite link — opening it while signed in connects you both at once. Anyone with the link can use
                                    it, so rotate it if it leaks.
                                </p>
                                <div className="sh-link">
                                    <code id="inviteUrl">{d.invite.url}</code>
                                    <button className="sh-btn" id="copyInvite" onClick={() => copy(d.invite.url, 'invite')}>
                                        {copied === 'invite' ? 'Copied' : 'Copy'}
                                    </button>
                                    <button
                                        className="sh-btn"
                                        id="rotateInvite"
                                        title="Make a new link; the old one stops working"
                                        onClick={async () => {
                                            if (!await confirmDialog('Make a new invite link? The old one stops working.')) return;
                                            act(async () => {
                                                await SharingApi.rotateInvite();
                                                flash('New invite link ready.');
                                            })();
                                        }}
                                    >
                                        Rotate
                                    </button>
                                </div>
                            </section>

                            <section className="sh-card wide">
                                <h2>
                                    Connections <small id="connCount">{d.connections.length ? `${d.connections.length}` : ''}</small>
                                </h2>
                                <p className="sh-hint">These accounts see everything you share to connections, and you see theirs.</p>
                                <div id="connections">
                                    {d.connections.length ? (
                                        d.connections.map((c) => (
                                            <PersonRow
                                                key={c.id}
                                                p={c}
                                                meta={`connected ${ago(c.since)} · sees ${c.seesFromMe} of yours · shares ${c.sharesWithMe} with you`}
                                            >
                                                <button
                                                    className="sh-btn danger"
                                                    data-disconnect={c.id}
                                                    onClick={async () => {
                                                        if (
                                                            !await confirmDialog(
                                                                `Remove ${c.username} from your connections? They stop seeing what you share to connections, and you stop seeing theirs.`,
                                                            )
                                                        )
                                                            return;
                                                        act(() => SharingApi.disconnect(c.id).then(() => undefined))();
                                                    }}
                                                >
                                                    Remove
                                                </button>
                                            </PersonRow>
                                        ))
                                    ) : (
                                        <div className="sh-empty">No connections yet. Send a request or share your invite link.</div>
                                    )}
                                </div>
                                <div id="incomingWrap" className={d.incoming.length ? '' : 'hidden'}>
                                    <h2 style={{ marginTop: '0.6rem' }}>Requests to you</h2>
                                    <div id="incoming">
                                        {d.incoming.map((r) => (
                                            <PersonRow key={r.id} p={r} meta={`asked ${ago(r.at)}`}>
                                                <button
                                                    className="sh-btn primary"
                                                    data-accept={r.id}
                                                    onClick={act(() => SharingApi.accept(r.id).then(() => undefined))}
                                                >
                                                    Accept
                                                </button>
                                                <button className="sh-btn" data-decline={r.id} onClick={act(() => SharingApi.decline(r.id).then(() => undefined))}>
                                                    Decline
                                                </button>
                                            </PersonRow>
                                        ))}
                                    </div>
                                </div>
                                <div id="outgoingWrap" className={d.outgoing.length ? '' : 'hidden'}>
                                    <h2 style={{ marginTop: '0.6rem' }}>Requests you sent</h2>
                                    <div id="outgoing">
                                        {d.outgoing.map((r) => (
                                            <PersonRow key={r.id} p={r} meta={`sent ${ago(r.at)} · waiting`}>
                                                <button className="sh-btn" data-cancel={r.id} onClick={act(() => SharingApi.cancel(r.id).then(() => undefined))}>
                                                    Cancel
                                                </button>
                                            </PersonRow>
                                        ))}
                                    </div>
                                </div>
                            </section>

                            <section className="sh-card wide">
                                <h2>
                                    Books you share <small id="bookCount">{d.books.length ? `${d.books.length}` : ''}</small>
                                </h2>
                                <p className="sh-hint">
                                    Change a level here or from the share button on a library card. Select several books in the library to set them
                                    at once.
                                </p>
                                <div id="books" className="sh-books">
                                    {d.books.length ? (
                                        d.books.map((b) => (
                                            <div className="sh-book" data-book={b.id} key={b.id}>
                                                {b.coverUrl ? <CoverImg url={b.coverUrl} px={36} /> : <span className="nocover" />}
                                                <span className="t">
                                                    <Link to={`/reader/${b.slug || encodeURIComponent(b.id)}`}>{b.title}</Link>
                                                    <small>
                                                        {b.author || ''}
                                                        {b.tags && b.tags.length ? ' · ' + b.tags.join(', ') : ''}
                                                    </small>
                                                </span>
                                                <select
                                                    data-share={b.id}
                                                    title="Share level"
                                                    value={b.share || ''}
                                                    onChange={(e) => {
                                                        const level = e.target.value;
                                                        act(() => SharingApi.setBookShare(b.id, level || null).then(() => undefined))();
                                                    }}
                                                >
                                                    {LEVELS.map((l) => (
                                                        <option key={l.value} value={l.value}>
                                                            {l.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        ))
                                    ) : (
                                        <div className="sh-empty">
                                            Nothing shared yet. Use the share button on a book in the <Link to="/library">library</Link>.
                                        </div>
                                    )}
                                </div>
                                <div id="collections">
                                    {d.collections.length > 0 && (
                                        <>
                                            <h2 style={{ marginTop: '0.8rem' }}>
                                                Collections you share <small>{d.collections.length}</small>
                                            </h2>
                                            {d.collections.map((c) => (
                                                <div className="sh-row" key={c.id}>
                                                    <span className="who">{c.name}</span>
                                                    <span className="meta">
                                                        {c.bookCount} book{c.bookCount === 1 ? '' : 's'}
                                                    </span>
                                                    <span className="sh-badge">{c.visibility === 'public' ? 'public page' : 'connections'}</span>
                                                    <span className="acts">
                                                        <Link className="sh-btn" to={`/library?collection=${c.id}`}>
                                                            Open
                                                        </Link>
                                                    </span>
                                                </div>
                                            ))}
                                            <p className="sh-note">
                                                A collection shows a book only to people who may see that book. Change a collection&rsquo;s setting in
                                                its details on the library page.
                                            </p>
                                        </>
                                    )}
                                </div>
                            </section>
                        </>
                    )}
                </div>
            </div>
        </>
    );
}
