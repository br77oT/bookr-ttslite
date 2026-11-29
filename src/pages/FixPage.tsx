import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FixApi, type FixAffected } from '../lib/apiPages';
import { setPageTitle } from '../lib/config';
import { usePageClass } from '../hooks/usePageClass';
import TopNav from '../components/common/TopNav';
import { confirmDialog } from '../lib/dialog';

/** Repairs (/fix): code listings that were imported without sentence wrappers. */
export default function FixPage() {
    usePageClass('fix');
    const [params] = useSearchParams();
    // /fix?book=<id> — the reader's "Code never read?" link, so the book in
    // hand can be repaired on its own without hunting for it in the list.
    const onlyBook = params.get('book');

    const [affected, setAffected] = useState<FixAffected[]>([]);
    const [scanned, setScanned] = useState(false);
    const [onlyBookClear, setOnlyBookClear] = useState(false); // scanned, and this book turned out to be fine
    const [status, setStatus] = useState('Scanning…');
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState<Record<string, string>>({}); // row id -> button label after a run
    const [failedLog, setFailedLog] = useState<string | null>(null);

    useEffect(() => setPageTitle('Repairs'), []);

    const scan = useCallback(async () => {
        setBusy(true);
        setStatus('Scanning…');
        try {
            const data = await FixApi.scan();
            const list = data.affected || [];
            setAffected(list);
            setScanned(true);
            setOnlyBookClear(!!onlyBook && !list.some((b) => b.id === onlyBook));
            setStatus(list.length ? `${list.length} of ${data.scanned} books affected` : `${data.scanned} books scanned, all clear`);
        } catch (err) {
            setStatus((err as Error).message);
        } finally {
            setBusy(false);
        }
    }, [onlyBook]);

    useEffect(() => {
        scan();
    }, [scan]);

    // One book. The row stays in place, marked done, so it is clear what ran.
    async function fixOne(id: string) {
        setBusy(true);
        setStatus('Repairing…');
        setDone((d) => ({ ...d, [id]: 'Working…' }));
        try {
            const data = await FixApi.fixOne(id);
            const fixed = (data.fixed || [])[0];
            const failed = (data.failed || [])[0];
            if (failed) throw new Error(failed.error);
            setDone((d) => ({ ...d, [id]: fixed ? 'Fixed' : 'Nothing to do' }));
            setStatus(
                fixed ? `${fixed.title}: ${fixed.before} → ${fixed.after} sentences in ${fixed.chaptersChanged} chapters` : 'That book was already repaired',
            );
            setAffected((a) => a.filter((b) => b.id !== id));
        } catch (err) {
            setStatus((err as Error).message);
            setDone((d) => {
                const n = { ...d };
                delete n[id];
                return n;
            });
        } finally {
            setBusy(false);
        }
    }

    async function fixAll() {
        if (!affected.length) return;
        if (
            !await confirmDialog(
                `Re-process ${affected.length} book(s)? Bookmarks, notes and saved positions in those books will point a little way off afterwards.`,
            )
        )
            return;
        setBusy(true);
        setStatus(`Repairing ${affected.length} book(s)… this can take a minute`);
        setFailedLog(null);
        try {
            const data = await FixApi.fixAll();
            const fixed = data.fixed || [];
            const failed = data.failed || [];
            setStatus(`Fixed ${fixed.length}, skipped ${(data.skipped || []).length}` + (failed.length ? `, failed ${failed.length}` : ''));
            await scan();
            if (failed.length) setFailedLog('Failed: ' + failed.map((f) => `${f.title} — ${f.error}`).join('; '));
        } catch (err) {
            setStatus((err as Error).message);
            setBusy(false);
        }
    }

    // What the table shows: the whole affected list, or just ?book= when the
    // reader sent us here for one book. Rows just fixed stay, marked done.
    const shown = onlyBook ? affected.filter((b) => b.id === onlyBook) : affected;
    const doneRows = Object.keys(done).filter((id) => done[id] !== 'Working…' && !affected.some((b) => b.id === id));
    const rows: (FixAffected | null)[] = [...shown];
    const fixAllDisabled = busy || !affected.length;

    let result: React.ReactNode;
    if (scanned && onlyBook && !shown.length && !doneRows.length) {
        result = (
            <p className="empty">
                {onlyBookClear
                    ? "This book's code listings already have readable sentences — its silence is something else."
                    : 'This book does not need the repair.'}
                {affected.length ? (
                    <>
                        {' '}
                        <Link to="/fix">{affected.length} other book(s) need it</Link>.
                    </>
                ) : null}
            </p>
        );
    } else if (scanned && !rows.length && !doneRows.length) {
        result = <p className="empty">No book needs this repair — every code listing in the library already has readable sentences.</p>;
    } else if (scanned) {
        result = (
            <>
                <h2>{onlyBook ? 'This book' : 'Affected books'}</h2>
                {onlyBook && affected.length > 1 && (
                    <p className="log">
                        <Link to="/fix">{affected.length - 1} other book(s) need this too</Link>.
                    </p>
                )}
                <table>
                    <thead>
                        <tr>
                            <th className="idx">#</th>
                            <th>Book</th>
                            <th className="num">Silent listings</th>
                            <th className="num">Chapters</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((b, i) =>
                            b ? (
                                <tr key={b.id} data-id={b.id} className={done[b.id] && done[b.id] !== 'Working…' ? 'done' : undefined}>
                                    <td className="idx">{i + 1}</td>
                                    <td>
                                        <div className="book-title">{b.title}</div>
                                        <div className="book-author">{b.author}</div>
                                    </td>
                                    <td className="num">{b.preUnwrapped}</td>
                                    <td className="num">{b.chapters}</td>
                                    <td>
                                        <button className="row-fix" data-id={b.id} disabled={busy} onClick={() => fixOne(b.id)}>
                                            {done[b.id] || 'Fix this book'}
                                        </button>
                                    </td>
                                </tr>
                            ) : null,
                        )}
                        {doneRows.map((id) => (
                            <tr key={id} className="done">
                                <td className="idx"></td>
                                <td>
                                    <div className="book-title">{done[id]}</div>
                                </td>
                                <td className="num"></td>
                                <td className="num"></td>
                                <td>
                                    <button className="row-fix" disabled>
                                        {done[id]}
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {failedLog && <p className="log">{failedLog}</p>}
            </>
        );
    }

    return (
        <>
            <TopNav />
            <div className="wrap">
                <div className="top">
                    <h1>Repairs</h1>
                    <Link to="/library">← Library</Link>
                    <a href="/status">Library status</a>
                </div>

                <h2>Code listings that are never read aloud</h2>
                <div className="panel">
                    <p>
                        The player only ever walks sentence elements — the <code>[data-sentence]</code> spans the importer leaves in a chapter.{' '}
                        <code>pre</code> joined the sentence processor&rsquo;s list of text containers long after the first books were imported,
                        so a book stored before that has code listings with no sentences inside them.
                    </p>
                    <p>
                        Those lines are invisible to the player: they are never spoken, and the <strong>Skip code</strong> and{' '}
                        <strong>Plain code</strong> toggles have nothing to act on — turning Skip code off does not bring them back. Re-running
                        the sentence processor over the stored chapters puts the wrappers in, one sentence per line of the listing.
                    </p>
                    <p>
                        Books converted from PDF by pdf2htmlEX have no <code>pre</code> blocks at all — their code is found in the browser by the
                        font detector — so they never appear here.
                    </p>
                    <div className="warn">
                        Re-processing renumbers a book&rsquo;s sentences (that is the point: there are more of them afterwards). Bookmarks, notes
                        and the saved reading position for that book are keyed by sentence number, so they will point a little way off after a
                        repair. Nothing else about the book changes.
                    </div>
                    <div className="actions">
                        <button id="scanBtn" disabled={busy} onClick={scan}>
                            Re-scan
                        </button>
                        <button id="fixAllBtn" className="primary" disabled={fixAllDisabled} onClick={fixAll}>
                            Fix every affected book
                        </button>
                        <span id="status" className="status">
                            {status}
                        </span>
                    </div>
                    <p className="log">
                        Running this twice is safe: a book whose listings already carry sentences is skipped, so a second run changes nothing. The
                        same repair from the command line is <code>node scripts/reprocess-book-sentences.js library/&lt;bookDir&gt; --write</code>{' '}
                        (leave off <code>--write</code> for a dry run).
                    </p>
                </div>

                <div id="result">{result}</div>
            </div>
        </>
    );
}
