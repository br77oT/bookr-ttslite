import { useEffect, useState } from 'react';
import { API } from '../../lib/api';
import { Icon, type IconName } from '../../lib/icons';
import type { Book } from '../../lib/types';

/**
 * Three rail panels of outbound links built from the book's title + author.
 * Nothing is fetched or embedded — every entry opens in a new tab.
 *
 * Drop an Associates tag in here once and every Amazon link picks it up as
 * ?tag=. Leave it '' for plain links; the marketplace host can be swapped too.
 */
const AMAZON_AFFILIATE_TAG = '';
const AMAZON_HOST = 'www.amazon.com';

const amazonSearch = (query: string, index = 'stripbooks') => {
    const p = new URLSearchParams({ k: query, i: index });
    if (AMAZON_AFFILIATE_TAG) p.set('tag', AMAZON_AFFILIATE_TAG);
    return `https://${AMAZON_HOST}/s?${p}`;
};
const goodreadsSearch = (query: string) => `https://www.goodreads.com/search?q=${encodeURIComponent(query)}`;
const googleSearch = (query: string, tbm?: string) => {
    const p = new URLSearchParams({ q: query });
    if (tbm) p.set('tbm', tbm); // 'nws' = news/articles
    return `https://www.google.com/search?${p}`;
};
const youtubeSearch = (query: string) => `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;

/** Normalise a hand-typed website into a real href. */
const externalHref = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

function DiscoverLink({ icon, label, href, sub }: { icon: IconName; label: string; href: string; sub?: string }) {
    const external = !href.startsWith('mailto:');
    return (
        <a className="discover-link" href={href} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}>
            <span className="discover-link-icon">
                <Icon name={icon} />
            </span>
            <span className="discover-link-text">
                <span className="discover-link-label">{label}</span>
                {sub && <span className="discover-link-sub">{sub}</span>}
            </span>
            <span className="discover-link-arrow">↗</span>
        </a>
    );
}

const GroupLabel = ({ children }: { children: React.ReactNode }) => <div className="discover-group-label">{children}</div>;

export type DiscoverKey = 'author' | 'similar' | 'reviews';

const TITLES: Record<DiscoverKey, string> = {
    author: 'About the author',
    similar: 'Similar books',
    reviews: 'Reviews & more',
};

export default function DiscoverFlyout({
    which,
    book,
    style,
    onBookUpdate,
}: {
    which: DiscoverKey;
    book: Book | null;
    style: React.CSSProperties;
    onBookUpdate: (patch: Partial<Book>) => void;
}) {
    const title = (book?.title || '').trim();
    const author = (book?.author || '').trim();
    const both = [title, author].filter(Boolean).join(' ');

    return (
        <div className="discover-flyout" aria-label={TITLES[which]} style={style}>
            <div className="library-flyout-head">
                <span className="board-flyout-title">{TITLES[which]}</span>
            </div>
            <div className="discover-flyout-list">
                {!book && <div className="discover-empty">Loading book…</div>}

                {book && which === 'author' && !author && <div className="discover-empty">No author is recorded for this book.</div>}
                {book && which === 'author' && author && (
                    <>
                        <GroupLabel>{author}</GroupLabel>
                        <DiscoverLink icon="books" label={`Books by ${author}`} href={amazonSearch(author)} sub="Amazon" />
                        <DiscoverLink icon="store" label={`${author} on Amazon`} href={amazonSearch(author, 'digital-text')} sub="Author page / Kindle store" />
                        <DiscoverLink icon="star" label={`${author} on Goodreads`} href={goodreadsSearch(author)} sub="Goodreads" />
                        {book.authorWebsite ? (
                            <DiscoverLink icon="globe" label="Personal website" href={externalHref(book.authorWebsite)} sub={book.authorWebsite.replace(/^https?:\/\//, '')} />
                        ) : (
                            <DiscoverLink icon="globe" label="Find personal website" href={googleSearch(`${author} author official website`)} sub="Google" />
                        )}
                        {book.authorEmail && <DiscoverLink icon="mail" label={`Email ${author}`} href={`mailto:${book.authorEmail}`} sub={book.authorEmail} />}
                        {book.publisherEmail && (
                            <DiscoverLink
                                icon="building"
                                label={`Email ${(book.publisher || 'publisher').trim()}`}
                                href={`mailto:${book.publisherEmail}`}
                                sub={book.publisherEmail}
                            />
                        )}
                        <ContactEditor book={book} onBookUpdate={onBookUpdate} />
                    </>
                )}

                {book && which === 'similar' && !title && <div className="discover-empty">No title is recorded for this book.</div>}
                {book && which === 'similar' && title && (
                    <>
                        <GroupLabel>Find this book</GroupLabel>
                        <DiscoverLink icon="cart" label="This book on Amazon" href={amazonSearch(both)} sub="Amazon" />
                        <DiscoverLink icon="search" label="This book on Google" href={googleSearch(both)} sub="Google" />
                        <GroupLabel>Books like it</GroupLabel>
                        <DiscoverLink icon="star" label="Readers also enjoyed…" href={goodreadsSearch(title)} sub="Goodreads — see the “similar books” panel" />
                        <DiscoverLink icon="cart" label="Similar on Amazon" href={amazonSearch(`books like ${title}`)} sub="Amazon" />
                        <DiscoverLink icon="search" label="Similar books search" href={googleSearch(`books similar to ${both}`)} sub="Google" />
                    </>
                )}

                {book && which === 'reviews' && !title && <div className="discover-empty">No title is recorded for this book.</div>}
                {book && which === 'reviews' && title && (
                    <>
                        <GroupLabel>Reviews</GroupLabel>
                        <DiscoverLink icon="star" label="Amazon reviews" href={amazonSearch(both)} sub="Amazon" />
                        <DiscoverLink icon="star" label="Goodreads reviews & ratings" href={goodreadsSearch(title)} sub="Goodreads" />
                        <DiscoverLink icon="newspaper" label="Reviews & articles" href={googleSearch(`${both} book review`, 'nws')} sub="Google articles" />
                        <GroupLabel>Learn more</GroupLabel>
                        <DiscoverLink icon="play" label="Video reviews & summaries" href={youtubeSearch(`${both} book review`)} sub="YouTube" />
                        <DiscoverLink icon="search" label="About this story" href={googleSearch(`${both} book`)} sub="Google" />
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * Website + the two emails live on the shared book record, so once anyone fills
 * them in everyone sees them. The AI lookup returns suggestions only — it fills
 * blanks, never clobbers what was typed, and the user still has to Save.
 */
function ContactEditor({ book, onBookUpdate }: { book: Book; onBookUpdate: (patch: Partial<Book>) => void }) {
    const [website, setWebsite] = useState(book.authorWebsite || '');
    const [authorEmail, setAuthorEmail] = useState(book.authorEmail || '');
    const [publisherEmail, setPublisherEmail] = useState(book.publisherEmail || '');
    const [status, setStatus] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        setWebsite(book.authorWebsite || '');
        setAuthorEmail(book.authorEmail || '');
        setPublisherEmail(book.publisherEmail || '');
    }, [book.authorWebsite, book.authorEmail, book.publisherEmail]);

    async function aiFill() {
        setBusy(true);
        setStatus('Searching the web…');
        try {
            const s = (await API.aiEnrichDiscover(book.id)) as {
                refused?: boolean;
                error?: string;
                summary?: string;
                authorWebsite?: string;
                authorEmail?: string;
                publisherEmail?: string;
            };
            if (s.refused) {
                setStatus(s.error || 'The lookup was declined.');
                return;
            }
            if (s.authorWebsite && !website) setWebsite(s.authorWebsite);
            if (s.authorEmail && !authorEmail) setAuthorEmail(s.authorEmail);
            if (s.publisherEmail && !publisherEmail) setPublisherEmail(s.publisherEmail);
            setStatus(s.summary ? `${s.summary} — review, then Save.` : 'Filled suggestions — review, then Save.');
        } catch (err) {
            setStatus((err as Error).message || 'AI lookup failed.');
        } finally {
            setBusy(false);
        }
    }

    async function save() {
        setStatus('Saving…');
        try {
            const saved = await API.saveDiscover(book.id, { authorWebsite: website, authorEmail, publisherEmail });
            onBookUpdate(saved as Partial<Book>);
            setStatus('Saved');
        } catch (err) {
            setStatus((err as Error).message || 'Save failed');
        }
    }

    return (
        <div className="discover-editor">
            <div className="discover-editor-head">
                Add contact details
                <button type="button" className="discover-ai-btn" title="Look these up with AI (web search)" disabled={busy} onClick={aiFill}>
                    <Icon name="sparkle" /> Auto-fill with AI
                </button>
            </div>
            <label>
                Personal website
                <input type="url" placeholder="author.com" value={website} onChange={(e) => setWebsite(e.target.value)} />
            </label>
            <label>
                Author email
                <input type="email" placeholder="name@example.com" value={authorEmail} onChange={(e) => setAuthorEmail(e.target.value)} />
            </label>
            <label>
                Publisher email
                <input type="email" placeholder="rights@publisher.com" value={publisherEmail} onChange={(e) => setPublisherEmail(e.target.value)} />
            </label>
            <div className="discover-editor-actions">
                <span className="discover-editor-status">{status}</span>
                <button type="button" className="discover-editor-save" onClick={save}>
                    Save
                </button>
            </div>
        </div>
    );
}
