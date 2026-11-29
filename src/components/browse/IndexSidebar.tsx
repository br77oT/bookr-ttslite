// The "Indexed folders" column: the roots search reads from, each with its
// file count, watched flag, a per-row re-index and a remove; then the add /
// Dropbox / peer / re-index-all buttons. Port of the sidebar half of browse.html.

import { useState } from 'react';
import { BrowseApi } from '../../lib/apiPages';
import { isDropboxRoot, type FsIndexRoot } from '../../lib/browse';
import { BrowseIcon, Spinner } from './icons';
import { promptDialog } from '../../lib/dialog';

interface Props {
    roots: FsIndexRoot[];
    currentPath: string | null;
    currentRoot: string | null;
    /** The page re-reads the roots after any change (and re-runs an open search). */
    onRootsChanged: (roots?: FsIndexRoot[]) => Promise<void> | void;
    onOpenDir: (path: string) => void;
    onError: (msg: string | null) => void;
}

export default function IndexSidebar({ roots, currentPath, currentRoot, onRootsChanged, onOpenDir, onError }: Props) {
    const [reindexing, setReindexing] = useState<Set<string>>(() => new Set());
    const [busy, setBusy] = useState<'add' | 'all' | 'dropbox' | 'peer' | null>(null);

    const addDisabled = !!(currentRoot && (isDropboxRoot(currentRoot) || roots.some((r) => r.path === currentPath))) || !currentPath || busy === 'add';

    async function reindexOne(p: string) {
        if (reindexing.has(p)) return;
        setReindexing((s) => new Set(s).add(p));
        onError(null);
        try {
            const data = await BrowseApi.reindex(p);
            await onRootsChanged(data.roots);
        } catch (err) {
            onError(`Indexing failed: ${(err as Error).message}`);
            await onRootsChanged();
        } finally {
            setReindexing((s) => {
                const n = new Set(s);
                n.delete(p);
                return n;
            });
        }
    }

    async function removeIndex(p: string) {
        try {
            await BrowseApi.removeIndex(p);
            await onRootsChanged();
        } catch (err) {
            onError(`Could not remove index: ${(err as Error).message}`);
        }
    }

    async function addCurrent() {
        if (!currentPath) return;
        setBusy('add');
        onError(null);
        try {
            await BrowseApi.addIndex(currentPath);
            await onRootsChanged();
        } catch (err) {
            onError(`Indexing failed: ${(err as Error).message}`);
        } finally {
            setBusy(null);
        }
    }

    async function reindexAll() {
        setBusy('all');
        onError(null);
        try {
            const data = await BrowseApi.reindex();
            await onRootsChanged(data.roots);
        } catch (err) {
            onError(`Indexing failed: ${(err as Error).message}`);
            await onRootsChanged();
        } finally {
            setBusy(null);
        }
    }

    // Dropbox: connect once (a code pasted back from the auth page), then
    // index cloud folders by path.
    async function addDropbox() {
        onError(null);
        try {
            let status = await BrowseApi.dropboxStatus();
            if (!status.configured) throw new Error('No Dropbox app key configured on the server');
            if (!status.connected) {
                window.open(status.authUrl, '_blank');
                const code = await promptDialog('A Dropbox page just opened. Approve access, then paste the code shown there:');
                if (!code || !code.trim()) return;
                status = await BrowseApi.dropboxAuth(code.trim());
            }
            const p = await promptDialog('Dropbox folder to index (e.g. /Book2):');
            if (!p || !p.trim()) return;
            const dbxPath = p.trim().startsWith('/') ? p.trim() : '/' + p.trim();
            setBusy('dropbox');
            await BrowseApi.addIndex('dropbox:' + dbxPath);
            await onRootsChanged();
        } catch (err) {
            onError(`Dropbox: ${(err as Error).message}`);
        } finally {
            setBusy(null);
        }
    }

    // Peer bookr instances: index another instance's library by URL + key.
    async function addPeer() {
        onError(null);
        try {
            let url = await promptDialog('URL of the other bookr instance (e.g. http://192.168.1.50:4005):');
            if (!url || !url.trim()) return;
            url = url.trim().replace(/\/+$/, '');
            if (!/^https?:\/\//.test(url)) url = 'http://' + url;
            const key = await promptDialog("That instance's peer key (on that instance: sidebar → \"Show my peer key\"):");
            if (!key || !key.trim()) return;
            setBusy('peer');
            await BrowseApi.addIndex('remote:' + url, key.trim());
            await onRootsChanged();
        } catch (err) {
            onError(`Peer: ${(err as Error).message}`);
        } finally {
            setBusy(null);
        }
    }

    async function showPeerKey() {
        try {
            const data = await BrowseApi.peerKey();
            await promptDialog("This instance's peer key — paste it into the other bookr instance:", data.key);
        } catch (err) {
            onError(`Peer key: ${(err as Error).message}`);
        }
    }

    return (
        <aside className="side">
            <div className="side-title">Indexed folders</div>
            <div className="index-list" id="indexList">
                {!roots.length && (
                    <div className="index-empty">
                        No folders indexed yet. Open a folder and click "Index current folder" — search looks only inside indexed folders.
                    </div>
                )}
                {roots.map((r, i) => {
                    const isBusy = reindexing.has(r.path);
                    const title =
                        `${r.path}\n${r.dirs.toLocaleString()} folders` +
                        (r.builtAt ? `, indexed ${new Date(r.builtAt).toLocaleString()}` : ', not built yet') +
                        (r.truncated ? ' (partial — tree too big)' : '') +
                        (r.dropbox ? '\nDropbox folder — browsed from its index; files are imported on demand' : '') +
                        (r.remote ? '\nAnother bookr instance — search it and import its books' : '');
                    return (
                        <div key={r.path} className={`index-item${currentPath === r.path ? ' current' : ''}`}>
                            <button
                                type="button"
                                className="index-item-name"
                                title={title}
                                disabled={!!r.remote}
                                style={r.remote ? { cursor: 'default' } : undefined}
                                onClick={() => !r.remote && onOpenDir(r.path)}
                            >
                                <span className="index-item-num">{i + 1}.</span>
                                {r.dropbox ? (
                                    <>
                                        <BrowseIcon name="cloud" />{' '}
                                    </>
                                ) : r.remote ? (
                                    <>
                                        <BrowseIcon name="server" />{' '}
                                    </>
                                ) : null}
                                {r.name}
                            </button>
                            <span className="index-item-count">{r.builtAt ? r.files.toLocaleString() : '…'}</span>
                            <span
                                className={`index-item-watch${r.watched ? '' : ' off'}`}
                                role="img"
                                aria-label={r.watched ? 'Watched' : 'Not watched'}
                                title={
                                    r.watched
                                        ? 'Watched — re-indexes itself a few seconds after a file is added, moved or removed'
                                        : r.dropbox || r.remote
                                          ? 'Not watched — Dropbox and peer roots have no folder to watch; re-index by hand after adding files'
                                          : 'Not watched — re-index by hand after adding files'
                                }
                            />
                            <button
                                type="button"
                                className={`index-item-refresh${isBusy ? ' busy' : ''}`}
                                disabled={isBusy}
                                title={
                                    isBusy
                                        ? `Re-indexing "${r.name}"…`
                                        : r.watched
                                          ? `Re-index "${r.name}" now (it also re-indexes itself when files change)`
                                          : `Re-index just "${r.name}" — rebuild its index after adding or moving files`
                                }
                                onClick={() => void reindexOne(r.path)}
                            >
                                <BrowseIcon name="refresh" />
                            </button>
                            <button
                                type="button"
                                className="index-item-remove"
                                title={`Stop indexing "${r.name}" (the folder itself is untouched)`}
                                onClick={() => void removeIndex(r.path)}
                            >
                                ×
                            </button>
                        </div>
                    );
                })}
            </div>
            <button
                type="button"
                id="addIndexBtn"
                title="Add the folder you're viewing to the indexed list and build its index"
                disabled={addDisabled}
                onClick={() => void addCurrent()}
            >
                {busy === 'add' ? (
                    <>
                        <Spinner />
                        Indexing…
                    </>
                ) : (
                    <>
                        <BrowseIcon name="folder" />
                        <span>Index current folder</span>
                    </>
                )}
            </button>
            <button
                type="button"
                id="dropboxBtn"
                title="Index a folder from your Dropbox (cloud, not synced locally)"
                disabled={busy === 'dropbox'}
                onClick={() => void addDropbox()}
            >
                {busy === 'dropbox' ? (
                    <>
                        <Spinner />
                        Indexing…
                    </>
                ) : (
                    <>
                        <BrowseIcon name="cloud" />
                        <span>Add Dropbox folder</span>
                    </>
                )}
            </button>
            <button
                type="button"
                id="peerBtn"
                title="Index another bookr instance's library by its URL — search it and import its books"
                disabled={busy === 'peer'}
                onClick={() => void addPeer()}
            >
                {busy === 'peer' ? (
                    <>
                        <Spinner />
                        Connecting…
                    </>
                ) : (
                    <>
                        <BrowseIcon name="server" />
                        <span>Add bookr instance</span>
                    </>
                )}
            </button>
            <button
                type="button"
                id="reindexAllBtn"
                title="Rebuild every index — do this after adding or moving files"
                disabled={!roots.length || busy === 'all'}
                onClick={() => void reindexAll()}
            >
                {busy === 'all' ? (
                    <>
                        <Spinner />
                        Indexing…
                    </>
                ) : (
                    <>
                        <BrowseIcon name="refresh" />
                        <span>Re-index all</span>
                    </>
                )}
            </button>
            <button
                type="button"
                className="link-btn"
                id="peerKeyBtn"
                title="Show this instance's peer key — paste it into another bookr instance to let it index this library"
                style={{ width: '100%', textAlign: 'left' }}
                onClick={() => void showPeerKey()}
            >
                Show my peer key
            </button>
        </aside>
    );
}
