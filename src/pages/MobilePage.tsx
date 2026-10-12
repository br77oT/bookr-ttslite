import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MobileApi, type MobileVersion } from '../lib/apiPages';
import { lib } from '../lib/config';
import { usePageClass } from '../hooks/usePageClass';

const fmtSize = (b: number) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');
const fmtDate = (iso: string) => {
    try {
        return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    } catch {
        return iso;
    }
};

/** Android APK download page (/mobile). */
export default function MobilePage() {
    usePageClass('mobile');
    const [v, setV] = useState<MobileVersion | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        document.title = 'Bookr for Android';
        MobileApi.version()
            .then(setV)
            .catch(() => setFailed(true));
    }, []);

    const latest = v?.latest || null;
    const sub = failed
        ? 'Could not load version info'
        : !v
          ? 'Loading version…'
          : !latest
            ? 'No build has been deployed yet'
            : `Version ${latest.version} · build ${latest.build} · ${fmtDate(latest.date)}`;
    const dlMeta = failed ? 'try again' : !v ? 'checking…' : !latest ? 'nothing to download' : `${fmtSize(latest.size)} · ${latest.file}`;
    // Notes shown are the deployed build's, so the page never describes an APK you cannot get
    const notes = latest && latest.notes && latest.notes.length ? latest.notes : v?.notes || [];
    const notesHead = v ? `What's new in ${latest?.version || v.version || 'this version'}` : "What's new";
    const older = (v?.releases || []).slice(1);

    return (
        <div className="card">
            <div className="head">
                <div className="logo">
                    <svg viewBox="0 0 64 64" aria-hidden="true">
                        <g transform="translate(-4 -1)">
                            <path fill="currentColor" d="M25.5 23.2 C19.5 20 13 20.3 9 22.7 L9 40.3 C13 38 19.5 38.3 25.5 41.8 Z" />
                            <path fill="currentColor" d="M27.5 23.2 C33.5 20 40 20.3 44 22.7 L44 40.3 C40 38 33.5 38.3 27.5 41.8 Z" />
                            <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M48.7 26.3 A8 8 0 0 1 48.7 37.7" />
                            <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M51.5 23.5 A12 12 0 0 1 51.5 40.5" />
                        </g>
                    </svg>
                </div>
                <div>
                    <h1>Bookr for Android</h1>
                    <p className="sub" id="sub">
                        {sub}
                    </p>
                </div>
            </div>

            <a className={`dl${latest ? '' : ' off'}`} id="dl" href={lib('/mobile/bookr-latest.apk')}>
                {latest ? `Download Bookr ${latest.version}` : 'Download'}
                <small id="dlMeta">{dlMeta}</small>
            </a>
            {v?.pendingDeploy && (
                <div className="warn" id="pending">
                    Version {v.version} is set in version.json but has not been deployed yet. The download is still {latest?.version}.
                </div>
            )}

            <h2 id="notesHead">{notesHead}</h2>
            <ul className="notes" id="notes">
                {v && (notes.length ? notes.map((n, i) => <li key={i}>{n}</li>) : <li>No notes.</li>)}
            </ul>

            <h2>Install</h2>
            <ol className="steps">
                <li>Tap Download. When the browser warns that the file could be harmful, keep it.</li>
                <li>Open the downloaded file. If Android asks, allow this browser to install unknown apps, then come back and open the file again.</li>
                <li>Already have Bookr? Installing over it keeps your library and reading positions.</li>
            </ol>

            {older.length > 0 && (
                <div id="historyWrap">
                    <h2>Previous builds</h2>
                    <table>
                        <tbody id="history">
                            {older.map((r, i) => (
                                <tr key={r.file}>
                                    <td className="n">{i + 1}</td>
                                    <td>
                                        <a href={lib(`/mobile/apk/${encodeURIComponent(r.file)}`)}>
                                            {r.version} build {r.build}
                                        </a>
                                        {r.notes && r.notes.length > 0 && (
                                            <div className="notes-sm">
                                                {r.notes[0]}
                                                {r.notes.length > 1 ? ' …' : ''}
                                            </div>
                                        )}
                                    </td>
                                    <td className="r">
                                        {fmtDate(r.date)}
                                        <br />
                                        {fmtSize(r.size)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            <div className="browser">
                <Link to="/library">Or read in your browser &rarr;</Link>
                <p>
                    No install: the same reader, served from this laptop. Needs to be on the same network, and it can&rsquo;t read aloud while
                    the screen is off.
                </p>
            </div>

            <p className="addr">
                On the phone, open <b id="addr">{typeof location !== 'undefined' ? location.origin + '/mobile' : ''}</b>
            </p>
        </div>
    );
}
