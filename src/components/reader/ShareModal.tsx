/**
 * "Share this book" — port of #shareModal in reader.html with the behaviour of
 * reader-share.js (useShare). Same ids and classes, so styles.css applies.
 */
import { useState } from 'react';
import { useShare } from '../../hooks/useShare';
import { useEscape } from '../../hooks/useEscape';
import { PASSWORD_NOTE, SHARE_TABS, coverageText, genLabel, missingFor, type ShareAudioMode } from '../../lib/share';

function CopyButton({ text }: { text: string }) {
    const [label, setLabel] = useState('Copy link');
    return (
        <button
            type="button"
            className="share-copy"
            onClick={() => {
                void navigator.clipboard?.writeText(text);
                setLabel('Copied');
                setTimeout(() => setLabel('Copy link'), 1500);
            }}
        >
            {label}
        </button>
    );
}

export default function ShareModal({ bookId, bookTitle, onClose }: { bookId: string; bookTitle: string | null | undefined; onClose: () => void }) {
    const s = useShare(bookId, bookTitle);
    const close = () => {
        void s.canClose().then((ok) => ok && onClose());
    };
    useEscape(close);
    const dis = s.busy;
    const needsVoice = s.mode === 'single' || s.mode === 'quote';
    const { missing } = missingFor(s.mode, s.preview);
    const showGenRow = s.mode !== 'none' && !s.noVoices && missing > 0;

    return (
        <div id="shareModal" className="modal" onClick={(e) => e.target === e.currentTarget && close()}>
            <div className="modal-content share-modal">
                <h2 className="share-title">Share this book</h2>
                <p id="shareSummary" className="share-summary">
                    {s.summary}
                </p>

                <div className="share-tabs">
                    {SHARE_TABS.map((t) => (
                        <button key={t.id} type="button" className={`share-tab${s.tab === t.id ? ' active' : ''}`} data-tab={t.id} disabled={dis} onClick={() => s.setTab(t.id)}>
                            {t.label}
                        </button>
                    ))}
                </div>

                {/* Options shared by every target */}
                <div className="share-common">
                    <label className="share-field">
                        Audio to include
                        <select id="shareAudioMode" className="speed-select" value={s.mode} disabled={dis} onChange={(e) => s.setMode(e.target.value as ShareAudioMode)}>
                            <option value="none">None — text only</option>
                            <option value="single">Single voice</option>
                            <option value="quote">Single voice + quote voice</option>
                            <option value="multivoice">Multivoice (character voices)</option>
                        </select>
                    </label>
                    <p className="share-audio-avail" id="shareAudioAvail">
                        {coverageText(s.mode, s.preview, s.noVoices)}
                    </p>

                    <div className={`share-voice-row${needsVoice ? '' : ' hidden'}`} id="shareVoiceRow">
                        <label className="share-field">
                            <span id="shareNarratorLabel">{s.mode === 'multivoice' ? 'Fallback voice (for un-assigned speakers)' : 'Narrator voice'}</span>
                            <select id="shareNarratorVoice" className="speed-select" value={s.narratorVoice} disabled={dis} onChange={(e) => s.setNarratorVoice(e.target.value)}>
                                {s.voices.map((v) => (
                                    <option key={v.id} value={v.id}>
                                        {v.label}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className={`share-field${s.mode === 'quote' ? '' : ' hidden'}`} id="shareQuoteVoiceField">
                            Quote voice
                            <select id="shareQuoteVoice" className="speed-select" value={s.quoteVoice} disabled={dis} onChange={(e) => s.setQuoteVoice(e.target.value)}>
                                {s.voices.map((v) => (
                                    <option key={v.id} value={v.id}>
                                        {v.label}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>

                    <label
                        className={`share-check${showGenRow ? '' : ' hidden'}`}
                        id="shareGenRow"
                        title="Render narration for any sections that don't have it yet, in the chosen style, before sharing"
                    >
                        <input type="checkbox" id="shareGenMissing" checked={s.genMissing} disabled={dis} onChange={(e) => s.setGenMissing(e.target.checked)} />
                        <span id="shareGenLabel">{genLabel(missing)}</span>
                    </label>
                    <div className={`share-genprogress${s.genProgress ? '' : ' hidden'}`} id="shareGenProgress">
                        <div className="share-genbar">
                            <div id="shareGenBar" style={{ width: `${s.genProgress?.pct ?? 0}%` }} />
                        </div>
                        <span id="shareGenText">{s.genProgress?.text ?? ''}</span>
                    </div>

                    <label className="share-field">
                        Password (optional)
                        <input
                            type="text"
                            id="sharePassword"
                            placeholder="Leave blank for no password"
                            autoComplete="off"
                            value={s.password}
                            disabled={dis}
                            onChange={(e) => s.setPassword(e.target.value)}
                        />
                    </label>
                    <p className="share-note" id="sharePwNote">
                        {s.password ? PASSWORD_NOTE : ''}
                    </p>
                </div>

                {/* Zip */}
                <div className={`share-panel${s.tab === 'zip' ? '' : ' hidden'}`} data-panel="zip">
                    <p className="share-desc">
                        Downloads a self-contained folder. Open <code>index.html</code> in any browser — no install, works offline.
                    </p>
                    <button id="shareZipBtn" className="btn" type="button" disabled={dis} onClick={() => void s.downloadZip()}>
                        Download .zip
                    </button>
                </div>

                {/* GitHub */}
                <div className={`share-panel${s.tab === 'github' ? '' : ' hidden'}`} data-panel="github">
                    <p className="share-desc">Publishes to a GitHub repo with Pages turned on, giving a public link anyone can open — no account needed to read.</p>
                    <label className="share-field">
                        Personal access token
                        <input
                            type="password"
                            id="ghToken"
                            placeholder="ghp_… (repo scope)"
                            autoComplete="off"
                            value={s.gh.token}
                            disabled={dis}
                            onChange={(e) => s.setGh({ ...s.gh, token: e.target.value })}
                        />
                    </label>
                    <label className="share-field">
                        Repository name
                        <input type="text" id="ghRepo" placeholder="my-book" autoComplete="off" value={s.gh.repo} disabled={dis} onChange={(e) => s.setGh({ ...s.gh, repo: e.target.value })} />
                    </label>
                    <label className="share-check">
                        <input type="checkbox" id="ghPrivate" checked={s.gh.privateRepo} disabled={dis} onChange={(e) => s.setGh({ ...s.gh, privateRepo: e.target.checked })} /> Private repo (link
                        still works for anyone with it… only if Pages is public)
                    </label>
                    <p className="share-note">
                        The token is used once to publish and never stored. It needs the <code>repo</code> scope (classic) so it can create the repository and enable Pages.
                    </p>
                    <button id="shareGithubBtn" className="btn" type="button" disabled={dis} onClick={() => void s.publishGithub()}>
                        Publish to GitHub
                    </button>
                </div>

                {/* VPS */}
                <div className={`share-panel${s.tab === 'vps' ? '' : ' hidden'}`} data-panel="vps">
                    <p className="share-desc">Copies the book to your own server over SSH (rsync). Point any web server at the destination folder.</p>
                    <div className="share-grid">
                        <label className="share-field">
                            Host
                            <input type="text" id="vpsHost" placeholder="example.com" autoComplete="off" value={s.vps.host} disabled={dis} onChange={(e) => s.setVps({ ...s.vps, host: e.target.value })} />
                        </label>
                        <label className="share-field">
                            SSH user
                            <input type="text" id="vpsUser" placeholder="deploy" autoComplete="off" value={s.vps.user} disabled={dis} onChange={(e) => s.setVps({ ...s.vps, user: e.target.value })} />
                        </label>
                        <label className="share-field">
                            Port
                            <input type="number" id="vpsPort" min={1} value={s.vps.port} disabled={dis} onChange={(e) => s.setVps({ ...s.vps, port: e.target.value })} />
                        </label>
                        <label className="share-field">
                            Destination path
                            <input
                                type="text"
                                id="vpsPath"
                                placeholder="/var/www/books/my-book"
                                autoComplete="off"
                                value={s.vps.remotePath}
                                disabled={dis}
                                onChange={(e) => s.setVps({ ...s.vps, remotePath: e.target.value })}
                            />
                        </label>
                        <label className="share-field share-field-wide">
                            Public URL (optional, for the result link)
                            <input
                                type="text"
                                id="vpsUrl"
                                placeholder="https://example.com/books/my-book/"
                                autoComplete="off"
                                value={s.vps.baseUrl}
                                disabled={dis}
                                onChange={(e) => s.setVps({ ...s.vps, baseUrl: e.target.value })}
                            />
                        </label>
                    </div>
                    <p className="share-note">Uses this machine's SSH key — the server must accept it without a password prompt. Nothing is stored.</p>
                    <button id="shareVpsBtn" className="btn" type="button" disabled={dis} onClick={() => void s.publishVps()}>
                        Publish to server
                    </button>
                </div>

                <p id="shareStatus" className={`share-status${s.status.working ? ' working' : ''}`}>
                    {s.status.text}
                </p>
                <div id="shareResult" className={`share-result${s.result ? '' : ' hidden'}`}>
                    {s.result?.url && (
                        <>
                            <a href={s.result.url} target="_blank" rel="noopener noreferrer">
                                {s.result.url}
                            </a>
                            <CopyButton text={s.result.url} />
                        </>
                    )}
                    {s.result?.repoUrl && (
                        <div className="share-sub">
                            Repo:{' '}
                            <a href={s.result.repoUrl} target="_blank" rel="noopener noreferrer">
                                {s.result.repoUrl}
                            </a>
                        </div>
                    )}
                    {s.result?.plain}
                </div>

                <div className="modal-actions">
                    <button id="shareClose" className="btn btn-secondary" type="button" onClick={close}>
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}
