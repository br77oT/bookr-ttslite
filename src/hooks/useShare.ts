/**
 * State behind the Share modal (port of public/js/reader-share.js). Builds a
 * standalone copy of the current book and hands it off as a .zip download, a
 * push to GitHub Pages, or an rsync to the user's own server. Credentials are
 * entered here and sent per request; nothing is kept client-side.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../lib/api';
import { bestMode, missingFor, repoSlug, summaryText, type ShareAudioMode, type ShareTab } from '../lib/share';
import type { ExportPreview } from '../lib/types';
import { confirmDialog } from '../lib/dialog';

export interface ShareResult {
    url?: string;
    repoUrl?: string;
    plain?: string;
}

const GEN_POLL_MS = 1500;

export function useShare(bookId: string, bookTitle: string | null | undefined) {
    const [tab, setTabState] = useState<ShareTab>('zip');
    const [summary, setSummary] = useState('Checking what this book contains…');
    const [preview, setPreview] = useState<ExportPreview | null>(null);
    const [voices, setVoices] = useState<{ id: string; label: string }[]>([]);
    const [noVoices, setNoVoices] = useState(false);
    const [mode, setMode] = useState<ShareAudioMode>('none');
    const [narratorVoice, setNarratorVoice] = useState('');
    const [quoteVoice, setQuoteVoice] = useState('');
    const [genMissing, setGenMissing] = useState(true);
    const [genProgress, setGenProgress] = useState<{ pct: number; text: string } | null>(null);
    const [password, setPassword] = useState('');
    const [status, setStatusState] = useState<{ text: string; working: boolean }>({ text: '', working: false });
    const [result, setResult] = useState<ShareResult | null>(null);
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const [gh, setGh] = useState({ token: '', repo: '', privateRepo: false });
    const [vps, setVps] = useState({ host: '', user: '', port: '22', remotePath: '', baseUrl: '' });
    const alive = useRef(true);

    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
        };
    }, []);

    const setStatus = useCallback((text: string, working = false) => setStatusState({ text, working }), []);

    // Open: voices once, then the preview; default the mode to the best coverage.
    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const { voices: list } = await API.getAudioVoices();
                if (cancelled) return;
                setVoices(list);
                setNoVoices(list.length === 0);
                if (list[0]) setNarratorVoice(list[0].id);
                // Default the quote voice to something other than the narrator
                if (list[1]) setQuoteVoice(list[1].id);
                else if (list[0]) setQuoteVoice(list[0].id);
            } catch {
                if (!cancelled) setNoVoices(true);
            }
            try {
                const d = await API.getExportPreview(bookId);
                if (cancelled) return;
                setPreview(d);
                setSummary(summaryText(d));
                setMode(bestMode(d.coverage));
                setGh((g) => (g.repo ? g : { ...g, repo: repoSlug(bookTitle) }));
            } catch {
                if (!cancelled) setSummary('');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [bookId, bookTitle]);

    const setTab = useCallback(
        (t: ShareTab) => {
            setTabState(t);
            setStatus('');
            setResult(null);
        },
        [setStatus],
    );

    const options = useCallback(
        () => ({
            includeAudio: mode !== 'none',
            // single and quote both live in the single slot, so the exporter
            // should NOT prefer the multivoice file for them
            multivoice: mode === 'multivoice',
            password,
        }),
        [mode, password],
    );

    // Before a deploy: if the chosen mode has missing audio and the user asked
    // to fill it, render it and wait, showing progress.
    const ensureAudio = useCallback(async () => {
        if (mode === 'none') return;
        const { missing } = missingFor(mode, preview);
        if (noVoices || missing === 0 || !genMissing) return; // nothing missing / opted out

        setGenProgress({ pct: 0, text: 'Starting audio generation…' });
        await API.generateAudio(bookId, narratorVoice || null, {
            mode,
            quoteVoiceId: mode === 'quote' ? quoteVoice : null,
            onlyMissing: true,
        });

        for (;;) {
            await new Promise((r) => setTimeout(r, GEN_POLL_MS));
            if (!alive.current) return;
            const st = await API.getAudioStatus(bookId);
            if (st.status === 'generating') {
                const done = st.completedChapters || 0;
                const total = st.totalChapters || 0;
                const pct = total ? Math.round((done / total) * 100) : 0;
                setGenProgress({ pct, text: `Rendering audio — ${done} of ${total} sections (${pct}%)` });
            } else if (st.status === 'completed') {
                const errs = ((st as { errors?: unknown[] }).errors || []).length;
                setGenProgress({ pct: 100, text: `Audio done${errs ? `, ${errs} section(s) failed` : ''}.` });
                // Refresh coverage so the summary is accurate afterward
                try {
                    const d = await API.getExportPreview(bookId);
                    setPreview(d);
                    setSummary(summaryText(d));
                } catch {
                    /* keep the old preview */
                }
                return;
            } else {
                return; // not_started / unknown — assume nothing to do
            }
        }
    }, [bookId, genMissing, mode, narratorVoice, noVoices, preview, quoteVoice]);

    const lock = (on: boolean) => {
        busyRef.current = on;
        setBusy(on);
    };

    const downloadZip = useCallback(async () => {
        lock(true);
        setResult(null);
        try {
            await ensureAudio();
            setStatus('Building the zip…', true);
            const { blob, filename } = await API.exportZip(bookId, options());
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            setStatus(`Downloaded ${filename} (${(blob.size / 1048576).toFixed(1)} MB).`);
        } catch (err) {
            setStatus(`Could not build the zip: ${(err as Error).message}`);
        } finally {
            lock(false);
        }
    }, [bookId, ensureAudio, options, setStatus]);

    const publishGithub = useCallback(async () => {
        const token = gh.token.trim();
        const repo = gh.repo.trim();
        if (!token) return setStatus('Enter a GitHub token first.');
        if (!repo) return setStatus('Enter a repository name.');
        lock(true);
        setResult(null);
        try {
            await ensureAudio();
            setStatus('Publishing to GitHub — creating the repo, pushing files, enabling Pages…', true);
            const d = (await API.exportGithub(bookId, { ...options(), token, repo, privateRepo: gh.privateRepo })) as {
                pagesUrl?: string;
                repoUrl?: string;
            };
            setStatus('Published. GitHub Pages can take a minute to go live.');
            setResult({ url: d.pagesUrl, repoUrl: d.repoUrl });
        } catch (err) {
            setStatus(`GitHub publish failed: ${(err as Error).message}`);
        } finally {
            lock(false);
        }
    }, [bookId, ensureAudio, gh, options, setStatus]);

    const publishVps = useCallback(async () => {
        const host = vps.host.trim();
        const remotePath = vps.remotePath.trim();
        if (!host) return setStatus('Enter the server host.');
        if (!remotePath) return setStatus('Enter the destination path.');
        lock(true);
        setResult(null);
        try {
            await ensureAudio();
            setStatus('Copying to your server over SSH…', true);
            const d = (await API.exportVps(bookId, {
                ...options(),
                host,
                user: vps.user.trim(),
                port: Number(vps.port) || 22,
                remotePath,
                baseUrl: vps.baseUrl.trim(),
            })) as { target?: string; url?: string };
            setStatus(`Copied to ${d.target}.`);
            setResult(d.url ? { url: d.url } : { plain: 'Done. Point a web server at that path to serve it.' });
        } catch (err) {
            setStatus(`Server publish failed: ${(err as Error).message}`);
        } finally {
            lock(false);
        }
    }, [bookId, ensureAudio, options, setStatus, vps]);

    /** True when the modal may close (asks first while a publish is running). */
    const canClose = useCallback(async () => !busyRef.current || (await confirmDialog('A publish is still running. Close anyway?')), []);

    return {
        tab,
        setTab,
        summary,
        preview,
        voices,
        noVoices,
        mode,
        setMode,
        narratorVoice,
        setNarratorVoice,
        quoteVoice,
        setQuoteVoice,
        genMissing,
        setGenMissing,
        genProgress,
        password,
        setPassword,
        status,
        result,
        busy,
        gh,
        setGh,
        vps,
        setVps,
        downloadZip,
        publishGithub,
        publishVps,
        canClose,
    };
}

export type ShareController = ReturnType<typeof useShare>;
