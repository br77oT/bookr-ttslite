import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { APP_NAME, setPageTitle } from '../lib/config';
import { Icon } from '../lib/icons';
import ThemeToggle from '../components/common/ThemeToggle';

export default function HelpPage() {
    useEffect(() => setPageTitle('Help'), []);

    return (
        <div className="container">
            <header className="header help-topbar" style={{ position: 'relative' }}>
                <Link to="/" className="back-link">
                    ← <span className="app-name">{APP_NAME}</span>
                </Link>
                <h1>How {APP_NAME} works</h1>
                <p className="tagline">Read it, or have it read to you.</p>
                <ThemeToggle className="theme-toggle-inline" />
            </header>

            <section className="recent-section">
                <h2>The three pages</h2>
                <dl className="help-list">
                    <dt>
                        <Link to="/library">
                            <Icon name="books" /> Library
                        </Link>
                    </dt>
                    <dd>
                        Every imported book, with covers, audio badges, tags and reading progress. Filter by type or tag, pin a book to the top,
                        drag a pile of books into the tag cart and tag them all at once.
                    </dd>
                    <dt>
                        <Link to="/upload">
                            <Icon name="upload" /> Upload
                        </Link>
                    </dt>
                    <dd>
                        Drop in PDF, EPUB, MOBI, AZW3, TXT, RTF, HTML or Markdown. PDFs can convert two ways: <strong>Reflow</strong> gives
                        selectable, flowing text; <strong>Fixed layout</strong> keeps the exact page image.
                    </dd>
                    <dt>
                        <Icon name="bookOpen" /> Reader
                    </dt>
                    <dd>Where you spend your time — read, listen, annotate.</dd>
                </dl>
            </section>

            <section className="recent-section">
                <h2>Listening</h2>
                <ul className="help-bullets">
                    <li>
                        <strong>Two speeds.</strong> <em>Server</em> speed changes how the voice is rendered; <em>Playback</em> speed is instant and
                        local. <em>Smooth</em> splits high speeds into a capped render plus a pitch-preserving stretch, so words don&rsquo;t run
                        together.
                    </li>
                    <li>
                        <strong>Three volumes.</strong> Master scales everything; Narrator and Characters split the main voice from character
                        voices. A pre-rendered MP3 is a single mixed track, so only Master applies to it.
                    </li>
                    <li>
                        <strong>MP3 vs live.</strong> When a book has pre-generated audio the reader plays it and seeks by timestamps. Single-click
                        the <Icon name="volume" /> badge to swap single ↔ multivoice; double-click to fall back to live TTS.
                    </li>
                    <li>
                        <strong>Skips.</strong> Attributions, code snippets, parentheticals and citation-style parens can each be left unspoken;
                        URLs can be shortened or replaced with &ldquo;web link&rdquo;.
                    </li>
                    <li>
                        <strong>Sleep timer</strong> fades out and pauses, then asks whether you&rsquo;re still listening.
                    </li>
                </ul>
            </section>

            <section className="recent-section">
                <h2>Reading</h2>
                <ul className="help-bullets">
                    <li>
                        The table of contents on the left tracks your position — the current section is highlighted, first-level entries show an
                        estimated duration, and the <Icon name="pin" /> button snaps the list back to where you are. The <strong>1 / 2 / All</strong>{' '}
                        buttons limit how deep the TOC goes.
                    </li>
                    <li>
                        Turn on <strong>Auto-scroll sections</strong> in the bottom bar and scrolling past the end of a section flows straight into the
                        next one (<kbd>PageDown</kbd> at the bottom edge works too).
                    </li>
                    <li>
                        The <Icon name="music" /> button pre-renders the whole book to MP3 so it can play offline with no TTS server.
                    </li>
                </ul>
            </section>

            <section className="recent-section">
                <h2>Header tools</h2>
                <dl className="help-list">
                    <dt>
                        <Icon name="user" /> People &amp; places
                    </dt>
                    <dd>Proper nouns extracted from the book.</dd>
                    <dt>
                        <Icon name="image" /> Images
                    </dt>
                    <dd>Every figure, click to jump to it.</dd>
                    <dt>
                        <Icon name="search" /> Search
                    </dt>
                    <dd>
                        Full-text search inside the book (<kbd>Ctrl</kbd>+<kbd>F</kbd>).
                    </dd>
                    <dt>
                        <Icon name="bookmark" /> Bookmarks
                    </dt>
                    <dd>
                        Right-click or long-press any sentence to add one, or hit the bookmarks button in the player (or <kbd>B</kbd>) to grab the
                        current sentence and the one before it without stopping.
                    </dd>
                    <dt>
                        <Icon name="note" /> Notes
                    </dt>
                    <dd>Sentence-anchored notes, from the same right-click menu.</dd>
                    <dt>
                        <Icon name="users" /> Names beside the text
                    </dt>
                    <dd>
                        Settings → “Names beside the text” draws each sentence&rsquo;s proper nouns in the margin, level with the sentence and in
                        light grey behind the notes, so a page can be skimmed for who and what is in it. Sentence-opening capitals (“The”, “It”,
                        “That”) are left out unless the same word turns up mid-sentence somewhere in the chapter.
                    </dd>
                    <dt>
                        <Icon name="image" /> Find a picture
                    </dt>
                    <dd>
                        Highlight a name the book never shows you, right-click it and pick “Find a picture”: a picture note is written against that
                        sentence and the panel on the right searches the web for images of the name. Click one and it is saved into the note, which
                        then carries the picture in the Notes panel, in the margin and on the bookmarks page.
                    </dd>
                    <dt>
                        <Icon name="users" /> Pick a name in the margin
                    </dt>
                    <dd>
                        Hold <kbd>Ctrl</kbd> with the pointer over the margin column: the note cards step aside and each sentence&rsquo;s names can be
                        clicked. A clicked name offers “Find a picture…” and “Write a note…”. Works with “Names beside the text” off too.
                    </dd>
                    <dt>
                        <Icon name="trash" /> Deleted
                    </dt>
                    <dd>
                        A bookmark, note or thing to remember you remove is not gone: it waits in the Deleted panel, where it can be restored or
                        thrown away for good. A picture note&rsquo;s image waits with it and is only unlinked when you empty the trash.
                    </dd>
                    <dt>
                        <svg className="ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="9" />
                            <line x1="6.5" y1="17.5" x2="17.5" y2="6.5" />
                        </svg>{' '}
                        Do not read
                    </dt>
                    <dd>
                        Lines the voice passes over. Silence one sentence from the right-click menu or with <kbd>x</kbd>
                        <kbd>x</kbd>, or add a rule — “begins with”, “contains”, “is exactly” — to silence a book&rsquo;s repeated preamble
                        everywhere it appears. A rule can apply to this book or to every book, and the panel on the right rail lists the lot.
                    </dd>
                    <dt>
                        <Icon name="fileText" /> Section notes
                    </dt>
                    <dd>One free-form note per section, autosaved as you type.</dd>
                    <dt>
                        <Icon name="globe" /> Web search
                    </dt>
                    <dd>Search DuckDuckGo in a side panel without leaving the book.</dd>
                    <dt>
                        <Icon name="speech" /> Speakers
                    </dt>
                    <dd>Who&rsquo;s talking, sentence by sentence, in dialogue-heavy books.</dd>
                    <dt>
                        <Icon name="bug" /> Debug
                    </dt>
                    <dd>Sentence boundaries, code detection, and the “keep book&rsquo;s embedded styles” switch.</dd>
                </dl>
            </section>

            <section className="recent-section">
                <h2>Keyboard</h2>
                <dl className="help-list">
                    <dt>
                        <kbd>Space</kbd>
                    </dt>
                    <dd>Play / pause (when not typing)</dd>
                    <dt>
                        <kbd>←</kbd> <kbd>→</kbd>
                    </dt>
                    <dd>Jump 5 sentences (hold <kbd>Shift</kbd> for one)</dd>
                    <dt>
                        <kbd>+</kbd> <kbd>−</kbd>
                    </dt>
                    <dd>Playback speed</dd>
                    <dt>
                        <kbd>M</kbd>
                    </dt>
                    <dd>Mute</dd>
                    <dt>
                        <kbd>B</kbd>
                    </dt>
                    <dd>Bookmark this moment without stopping</dd>
                    <dt>
                        <kbd>Ctrl</kbd>+<kbd>F</kbd>
                    </dt>
                    <dd>Search the book</dd>
                    <dt>
                        <kbd>PageDown</kbd> / <kbd>PageUp</kbd>
                    </dt>
                    <dd>At a section&rsquo;s edge, move to the next / previous section</dd>
                    <dt>
                        <kbd>Ctrl</kbd>+<kbd>PageDown</kbd> / <kbd>PageUp</kbd>
                    </dt>
                    <dd>Jump down / up one screen, no scroll animation</dd>
                    <dt>
                        <kbd>Alt</kbd>+<kbd>PageDown</kbd> / <kbd>PageUp</kbd>
                    </dt>
                    <dd>In a PDF, turn to the next / previous page and start reading it</dd>
                    <dt>
                        <kbd>Ctrl</kbd> + scroll
                    </dt>
                    <dd>Zoom the page</dd>
                    <dt>
                        <kbd>Alt</kbd>+click a sentence
                    </dt>
                    <dd>Start reading from that sentence</dd>
                    <dt>Right-click a sentence</dt>
                    <dd>Play from here, bookmark, note, find a picture, or copy</dd>
                    <dt>
                        <kbd>Ctrl</kbd>+click a sentence
                    </dt>
                    <dd>
                        Bookmark it (a flag at its start, or in the margin with <em>Bookmarks in the margin</em> on in Settings); again to remove
                    </dd>
                    <dt>
                        <kbd>Shift</kbd>+drag over sentences
                    </dt>
                    <dd>
                        Paint a highlight across them; releasing makes one bookmark for the whole run (dragging again from the same first sentence
                        redraws it)
                    </dd>
                    <dt>Click a flag or margin bar</dt>
                    <dd>
                        On a bookmarked or remembered sentence: write a note about it, in the margin when that is open, otherwise in the note dialog
                    </dd>
                    <dt>Double-click a page marker</dt>
                    <dd>Open that page in the source PDF</dd>
                    <dt>
                        <kbd>?</kbd>
                    </dt>
                    <dd>The full shortcut list</dd>
                </dl>
            </section>

            <section className="recent-section">
                <h2>Sharing</h2>
                <p>
                    Books are yours alone until you share them: to the people you have connected with, or on a public page anyone can visit. Tags
                    and collections come along. <Link to="/help/sharing">How sharing works →</Link>
                </p>
            </section>

            <section className="recent-section">
                <h2>Where things are stored</h2>
                <p>
                    Books, audio and extracted data live on the library backend. Reading position, bookmarks and notes are written to this browser
                    immediately and mirrored to your account, so they follow you to another device. Display toggles (underlines, zoom, night mode)
                    are per-browser.
                </p>
            </section>
        </div>
    );
}
