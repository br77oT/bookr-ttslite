import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { usePageClass } from '../hooks/usePageClass';

const ico = (paths: React.ReactNode, size = 17) => (
    <svg
        className="ico"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        {paths}
    </svg>
);

const USERS = (
    <>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
        <circle cx="17" cy="9" r="2.8" />
        <path d="M15.5 14.5a5 5 0 0 1 6 5" />
    </>
);
const GLOBE = (
    <>
        <circle cx="12" cy="12" r="9" />
        <path d="M3.2 9.5h17.6" />
        <path d="M3.2 14.5h17.6" />
        <path d="M12 3c-5 6-5 12 0 18 5-6 5-12 0-18z" />
    </>
);
const CHECKBOX = (
    <>
        <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
        <path d="m7.5 12 3 3 6-6.5" />
    </>
);
const GEAR = (
    <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
);
const TAG = (
    <>
        <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V4h9l8.6 8.6a2 2 0 0 1 0 2.8z" />
        <circle cx="7.5" cy="8.5" r="1.5" />
    </>
);
const FOLDER = <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />;

/** /help/sharing — static explainer of the three share levels, connections and the public page. */
export default function HelpSharingPage() {
    usePageClass('help');
    useEffect(() => {
        document.title = 'How sharing works';
    }, []);

    return (
        <>
            <header className="help-topbar">
                <span className="mark">B</span>
                <span className="title">How sharing works</span>
                <Link className="chip" to="/sharing">
                    Sharing
                </Link>
                <Link className="chip" to="/library">
                    Library
                </Link>
                <Link className="chip" to="/help">
                    Reader help
                </Link>
            </header>

            <main className="help-wrap">
                <h1>Your books, your circle, your public shelf</h1>
                <p className="help-lede">
                    Everything you import is yours alone unless you say otherwise. Sharing lets you open a book to the people you have connected
                    with, or put it on a public page anyone can visit. Your tags and collections come along for the ride.
                </p>

                <div className="help-card">
                    <h2>The three levels</h2>
                    <p>Every book has one sharing level, and you set it per book. Nothing is shared until you change it.</p>
                    <div className="levels">
                        <div className="level">
                            <span className="name">Only me</span>
                            <span className="who">the default</span>
                            <p>
                                A book you marked <i>Private</i> on import stays yours. A book in the shared library stays visible to the accounts on
                                this server, as it always was.
                            </p>
                        </div>
                        <div className="level">
                            <span className="name">{ico(USERS, 15)} My connections</span>
                            <span className="who">people you have accepted</span>
                            <p>
                                The book appears in the library of every connection, labelled <i>from you</i>, with your tags on it. They can read
                                and listen; they cannot change or delete it.
                            </p>
                        </div>
                        <div className="level pub">
                            <span className="name">{ico(GLOBE, 15)} Public page</span>
                            <span className="who">anyone with the link</span>
                            <p>
                                Listed on your public page once that page is switched on. Visitors need no account to see the cover, download the
                                original file, or fetch the book into the phone app. Connections see it too.
                            </p>
                        </div>
                    </div>
                    <h3>Where to set it</h3>
                    <ul>
                        <li>
                            <span className="ico-slot">{ico(USERS)}</span>
                            <span>
                                <b>The share button on a library card</b>{' '}
                                <span className="what">
                                    — hover a book, pick a level. The card shows a small <i>connections</i> or <i>public</i> badge afterwards.
                                </span>
                            </span>
                        </li>
                        <li>
                            <span className="ico-slot">{ico(CHECKBOX)}</span>
                            <span>
                                <b>Select books → Share…</b> <span className="what">— set several at once from the bulk bar.</span>
                            </span>
                        </li>
                        <li>
                            <span className="ico-slot">{ico(GEAR)}</span>
                            <span>
                                <b>The Sharing page</b>{' '}
                                <span className="what">— lists everything you currently share, with a level picker on each.</span>
                            </span>
                        </li>
                    </ul>
                    <div className="callout">
                        Only the owner of a private book can share it. A book from the shared library can be put on your public page by anyone who
                        can see it, since everyone here has it already.
                    </div>
                </div>

                <div className="help-card">
                    <h2>Connections</h2>
                    <p>
                        A connection is two accounts on this server that have agreed to see each other&rsquo;s shared books. It always works both
                        ways: whatever you share to connections, they see, and whatever they share to connections, you see.
                    </p>
                    <h3>Two ways to connect</h3>
                    <ol>
                        <li>
                            <b>Send a request.</b> On the Sharing page, type the other person&rsquo;s username or email. They see it under{' '}
                            <i>Requests to you</i> and click Accept. If you both request each other, you are connected on the spot.
                        </li>
                        <li>
                            <b>Hand out your invite link.</b> Copy the link from the Sharing page and send it any way you like. Whoever opens it
                            while signed in becomes your connection immediately. Not signed in yet? The link walks them through signing in or
                            registering first, then finishes the connection.
                        </li>
                    </ol>
                    <div className="callout">
                        The invite link is the consent. Anyone holding it can connect to you, so give it only to people you mean to, and press{' '}
                        <b>Rotate</b> if it gets out. The old link stops working at once.
                    </div>
                    <h3>Who can see my stuff?</h3>
                    <p>
                        The <b>Connections</b> list on the Sharing page is the answer. Each row shows when you connected, how many of your books
                        that person can see, and how many of theirs you can see. <b>Remove</b> cuts the connection both ways instantly. Nothing is
                        copied to their account, so removing a connection removes their access.
                    </p>
                </div>

                <div className="help-card">
                    <h2>Tags and collections travel with a share</h2>
                    <ul>
                        <li>
                            <span className="ico-slot">{ico(TAG)}</span>
                            <span>
                                <b>Tags</b>{' '}
                                <span className="what">
                                    — a book shared with you arrives wearing the sharer&rsquo;s tags, so it filters and sorts the way they organised
                                    it. The moment you edit its tags, your own list takes over; theirs stay visible in the card&rsquo;s tooltip.
                                </span>
                            </span>
                        </li>
                        <li>
                            <span className="ico-slot">{ico(FOLDER)}</span>
                            <span>
                                <b>Collections</b>{' '}
                                <span className="what">
                                    — each collection has the same three levels, set in its details panel next to <i>Hidden</i>. Shared collections
                                    appear for your connections under <i>Shared with me</i> in the collections dock, and public ones on your public
                                    page.
                                </span>
                            </span>
                        </li>
                    </ul>
                    <div className="callout">
                        A collection never leaks a book. It shows a member only to people who may already see that book, and counts the rest as{' '}
                        <i>not shared with you</i>. To share a whole collection, share its books too.
                    </div>
                </div>

                <div className="help-card">
                    <h2>Your public page</h2>
                    <p>
                        Every account has a page at <code>/u/&lt;your username&gt;</code>. It is off until you switch it on from the Sharing page,
                        where you can also add a line of text about the shelf.
                    </p>
                    <ul>
                        <li>
                            <span>
                                <b>What visitors see</b>{' '}
                                <span className="what">
                                    — covers, titles, authors, your tags, and the books grouped into any public collections. A filter box and tag
                                    chips appear once there are a few books.
                                </span>
                            </span>
                        </li>
                        <li>
                            <span>
                                <b>What visitors can do</b>{' '}
                                <span className="what">
                                    — <i>Read</i> opens the reader, which asks them to sign in (connections and other accounts here can read straight
                                    away). <i>Download</i> gives the original EPUB or PDF. <i>For Bookr</i> gives the processed book as a zip for the
                                    phone app.
                                </span>
                            </span>
                        </li>
                        <li>
                            <span>
                                <b>What stays private</b>{' '}
                                <span className="what">
                                    — everything else. Visitors cannot reach your library, your other books, or any account pages. Books set to{' '}
                                    <i>My connections</i> or <i>Only me</i> are never listed.
                                </span>
                            </span>
                        </li>
                        <li>
                            <span>
                                <b>Switching it off</b>{' '}
                                <span className="what">
                                    — the link answers “no public page here”. Books still set to <i>Public page</i> stay reachable to people already
                                    signed in on this server until you change their level.
                                </span>
                            </span>
                        </li>
                    </ul>
                </div>

                <div className="help-card">
                    <h2>On the phone</h2>
                    <p>
                        The Bookr phone app signs in to your home server with the same account you use here. Its <b>Fetch from server</b> list is
                        your library as this server sees it, so books your connections share with you are there too, ready to download for offline
                        reading.
                    </p>
                    <p>
                        A public page also has a plain feed at <code>/api/public/&lt;username&gt;</code> with a <i>For Bookr</i> link for each
                        book. That is how a friend&rsquo;s public shelf can be pulled into the app without an account on their server.
                    </p>
                </div>

                <div className="help-card">
                    <h2>What a shared book lets people do</h2>
                    <ul>
                        <li>
                            <span>
                                <b>Read and listen</b> <span className="what">— full reader, audio, search, images, everything you get.</span>
                            </span>
                        </li>
                        <li>
                            <span>
                                <b>Keep their own place</b>{' '}
                                <span className="what">
                                    — reading position, bookmarks, notes, pins, and tags are stored per account, so what they do never touches
                                    yours.
                                </span>
                            </span>
                        </li>
                        <li>
                            <span>
                                <b>Not change the book</b>{' '}
                                <span className="what">
                                    — they cannot delete it, regenerate audio, reflow a PDF, edit voices or characters, or share it onward. Only the
                                    owner can.
                                </span>
                            </span>
                        </li>
                        <li>
                            <span>
                                <b>Lose access when you say so</b>{' '}
                                <span className="what">
                                    — set the book back to <i>Only me</i>, or remove the connection, and it disappears from their library
                                    immediately.
                                </span>
                            </span>
                        </li>
                    </ul>
                </div>

                <p>
                    <Link className="pill-link" to="/sharing">
                        Open the Sharing page →
                    </Link>
                    <Link className="pill-link" to="/help">
                        Back to reader help
                    </Link>
                </p>
            </main>
        </>
    );
}
