import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { API } from '../lib/api';
import { AuditionApi, type AuditionVoice, type TtsEffect, type TtsRenderParams, type VoiceMeta } from '../lib/apiPages';
import { store } from '../lib/storage';
import { usePageClass } from '../hooks/usePageClass';

/**
 * Voice audition (/audition). Lists every voice the TTS backend knows about
 * (including ones already nuked), plays fixed demo sentences or custom text
 * through each, and keeps per-voice notes on the TTS backend: a description,
 * dated comments, a good/ok/bad rating, a gain offset in dB baked into every
 * render of that voice, and a hidden ("nuked") flag that removes the voice
 * from /api/voices and so from every picker in the reader.
 */

const DEMOS = [
    { key: 'narrative', label: 'Narrative', text: 'The rain had stopped by the time she reached the station, and the platform smelled of wet iron and coffee.' },
    { key: 'dialogue', label: 'Dialogue', text: '"You\'re late," he said, not looking up. "I know," she replied. "The bridge was closed again, so I walked."' },
    { key: 'technical', label: 'Technical', text: 'To install the package, run npm install with the save-dev flag, then restart the development server on port 4005.' },
    { key: 'numbers', label: 'Numbers', text: 'In 1987, Dr. Okonkwo measured 3.5 millimetres of drift across the 12-kilometre span, roughly 0.3 percent of the total.' },
];

const SETUP_KEY = 'audition-setup';
interface Setup {
    engine: string;
    gender: string;
    rating: string;
    englishOnly: boolean;
    showNuked: boolean;
    effect: string;
    speed: string;
    smooth: boolean;
    customText: string;
    volume: number;
}
const DEFAULT_SETUP: Setup = {
    engine: '',
    gender: '',
    rating: '',
    englishOnly: true,
    showNuked: false,
    effect: 'none',
    speed: '1',
    smooth: false,
    customText: '',
    volume: 1,
};

const PLAY_ICON = (
    <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M6 4l14 8-14 8z" />
    </svg>
);

const fmtGain = (g: number) => `${g > 0 ? '+' : ''}${g.toFixed(1)} dB`;

interface Playing {
    voiceId: string;
    sample: string;
    loading: boolean;
}

interface VoiceCardProps {
    v: AuditionVoice;
    m: VoiceMeta;
    isDefault: boolean;
    playing: Playing | null;
    status: string;
    customText: string;
    onPlay: (voiceId: string, sample: string, text: string) => void;
    onStop: () => void;
    onMeta: (id: string, patch: Partial<VoiceMeta>) => Promise<void>;
    onNukeRestore: (id: string, hidden: boolean) => void;
    onAddNote: (id: string, text: string) => Promise<void>;
    onDelNote: (id: string, ts: number) => Promise<void>;
    onStatus: (id: string, text: string) => void;
    focusCustom: () => void;
}

function VoiceCard({ v, m, isDefault, playing, status, customText, onPlay, onStop, onMeta, onNukeRestore, onAddNote, onDelNote, onStatus, focusCustom }: VoiceCardProps) {
    const gainSaved = Number.isFinite(m.gainDb) ? (m.gainDb as number) : 0;
    const [gain, setGain] = useState(gainSaved);
    const [desc, setDesc] = useState(m.description || '');
    const [noteText, setNoteText] = useState('');
    useEffect(() => setGain(gainSaved), [gainSaved]);
    useEffect(() => setDesc(m.description || ''), [m.description]);

    const play = (sample: string) => {
        if (playing && playing.voiceId === v.id && playing.sample === sample && !playing.loading) return onStop();
        const text = sample === 'custom' ? customText.trim() : DEMOS.find((d) => d.key === sample)!.text;
        if (!text) {
            focusCustom();
            onStatus(v.id, 'type some custom text first');
            return;
        }
        onPlay(v.id, sample, text);
    };
    const playCls = (sample: string) =>
        'play' + (playing && playing.voiceId === v.id && playing.sample === sample ? (playing.loading ? ' loading' : ' playing') : '');

    async function submitNote() {
        const text = noteText.trim();
        if (!text) return;
        await onAddNote(v.id, text);
        setNoteText('');
    }

    return (
        <article className={`card voice${m.rating ? ' rated-' + m.rating : ''}${v.hidden ? ' nuked' : ''}`} data-id={v.id}>
            <div className="v-head">
                <span className="v-name">{v.name || v.id}</span>
                <span className="v-meta">
                    <span className={`badge engine-${v.engine}`}>{v.engine}</span>
                    {v.gender && v.gender !== 'unknown' && <span className="badge">{v.gender}</span>}
                    {v.language && (
                        <span className="badge">
                            {v.language}
                            {v.region ? '-' + v.region : ''}
                        </span>
                    )}
                    {v.engine === 'piper' && v.quality && <span className="badge">{v.quality}</span>}
                    {isDefault && <span className="badge default">server default</span>}
                </span>
                <span className="right">
                    <span className="chips">
                        {(['good', 'ok', 'bad'] as const).map((r) => (
                            <button
                                key={r}
                                className={`chip ${r}${m.rating === r ? ' on' : ''}`}
                                data-act="rate"
                                data-v={r}
                                onClick={() => onMeta(v.id, { rating: m.rating === r ? null : r })}
                            >
                                {r === 'ok' ? 'OK' : r[0].toUpperCase() + r.slice(1)}
                            </button>
                        ))}
                    </span>
                    {v.hidden ? (
                        <button className="btn small secondary" data-act="restore" title="Put this voice back in the voice pickers" onClick={() => onNukeRestore(v.id, false)}>
                            Restore
                        </button>
                    ) : (
                        <button
                            className="btn small danger"
                            data-act="nuke"
                            title="Hide this voice from every voice picker (model files are untouched; restore any time)"
                            onClick={() => onNukeRestore(v.id, true)}
                        >
                            Nuke
                        </button>
                    )}
                </span>
            </div>
            <div className="v-play">
                {DEMOS.map((d) => (
                    <button key={d.key} className={playCls(d.key)} data-act="play" data-sample={d.key} title={d.text} onClick={() => play(d.key)}>
                        <span className="tri">{PLAY_ICON}</span>
                        {d.label}
                    </button>
                ))}
                <button className={playCls('custom')} data-act="play" data-sample="custom" title="Plays the tester's custom text" onClick={() => play('custom')}>
                    <span className="tri">{PLAY_ICON}</span>Custom
                </button>
                <span className="v-status">{status}</span>
            </div>
            <div className="v-gain">
                <span>Gain</span>
                <input
                    type="range"
                    min={-18}
                    max={18}
                    step={0.5}
                    value={gain}
                    data-act="gain"
                    title="Level offset baked into every render of this voice, so it sits level with the others in the reader"
                    onChange={(e) => setGain(parseFloat(e.target.value))}
                    onMouseUp={async () => {
                        if (gain === gainSaved) return;
                        await onMeta(v.id, { gainDb: gain });
                        onStatus(v.id, 'gain saved — next play re-renders with it');
                    }}
                    onKeyUp={async () => {
                        if (gain === gainSaved) return;
                        await onMeta(v.id, { gainDb: gain });
                        onStatus(v.id, 'gain saved — next play re-renders with it');
                    }}
                    onTouchEnd={async () => {
                        if (gain === gainSaved) return;
                        await onMeta(v.id, { gainDb: gain });
                        onStatus(v.id, 'gain saved — next play re-renders with it');
                    }}
                />
                <span className="val">{fmtGain(gain)}</span>
                <button
                    className="reset"
                    data-act="gainreset"
                    onClick={async () => {
                        setGain(0);
                        await onMeta(v.id, { gainDb: 0 });
                    }}
                >
                    reset
                </button>
            </div>
            <div className="v-desc">
                <input
                    type="text"
                    data-act="desc"
                    value={desc}
                    placeholder="Description — e.g. warm, slightly nasal, good for narration, mangles numbers"
                    onChange={(e) => setDesc(e.target.value)}
                    onBlur={() => {
                        if (desc !== (m.description || '')) onMeta(v.id, { description: desc });
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    }}
                />
            </div>
            <div className="v-notes">
                <ul>
                    {(m.notes || []).map((n) => (
                        <li key={n.ts}>
                            <span className="ts">{new Date(n.ts).toLocaleDateString()}</span>
                            <span className="txt">{n.text}</span>
                            <button className="del" data-act="delnote" data-ts={n.ts} title="Delete note" onClick={() => onDelNote(v.id, n.ts)}>
                                ×
                            </button>
                        </li>
                    ))}
                </ul>
                <div className="note-add">
                    <textarea
                        rows={1}
                        data-act="notetext"
                        placeholder="Add a note on how it sounds (Ctrl+Enter to save)"
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                e.preventDefault();
                                submitNote();
                            }
                        }}
                    />
                    <button className="btn small secondary" data-act="addnote" onClick={submitNote}>
                        Add
                    </button>
                </div>
            </div>
        </article>
    );
}

export default function AuditionPage() {
    usePageClass('audition');
    const [voices, setVoices] = useState<AuditionVoice[]>([]);
    const [meta, setMeta] = useState<Record<string, VoiceMeta>>({});
    const [defaultVoice, setDefaultVoice] = useState<string | null>(null);
    const [effects, setEffects] = useState<TtsEffect[]>([]);
    const [serverStatus, setServerStatus] = useState('Connecting…');
    const [offline, setOffline] = useState(false);
    const [startDisabled, setStartDisabled] = useState(false);
    const [setup, setSetupState] = useState<Setup>(() => ({ ...DEFAULT_SETUP, ...store.getJSON<Partial<Setup>>(SETUP_KEY, {}) }));
    const [search, setSearch] = useState('');
    const [playing, setPlaying] = useState<Playing | null>(null);
    const [statuses, setStatuses] = useState<Record<string, string>>({});
    const [prerender, setPrerender] = useState<{ text: string; pct: number; running: boolean } | null>(null);
    const audio = useRef<HTMLAudioElement | null>(null);
    const playToken = useRef(0);
    const prerenderCancelled = useRef(false);
    const customRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        document.title = 'Voice audition';
    }, []);

    const setSetup = useCallback((patch: Partial<Setup>) => {
        setSetupState((s) => {
            const next = { ...s, ...patch };
            store.setJSON(SETUP_KEY, next);
            return next;
        });
    }, []);

    const setStatus = useCallback((id: string, text: string) => setStatuses((s) => ({ ...s, [id]: text })), []);

    const renderParams = useMemo<TtsRenderParams>(() => ({ speed: setup.speed, effect: setup.effect, smooth: setup.smooth }), [setup.speed, setup.effect, setup.smooth]);

    // ---- server I/O ----
    const loadAll = useCallback(async () => {
        const [v, m, cfg, stats] = await Promise.all([
            AuditionApi.voices(),
            AuditionApi.meta(),
            AuditionApi.config().catch(() => null),
            AuditionApi.cacheStats().catch(() => null),
        ]);
        setVoices(v);
        setMeta(m || {});
        setDefaultVoice(cfg?.defaultVoice || null);
        setEffects(cfg?.effects || []);
        const nuked = v.filter((x) => x.hidden).length;
        setServerStatus(`${v.length - nuked} voices listed · ${nuked} nuked` + (stats ? ` · cache ${stats.count} clips, ${stats.totalSizeMB} MB` : ''));
    }, []);

    useEffect(() => {
        loadAll().catch((err) => {
            setServerStatus(`TTS server unreachable (${(err as Error).message})`);
            setOffline(true);
        });
    }, [loadAll]);

    // The effect select only offers what the server has; the saved choice
    // survives if it is still listed.
    useEffect(() => {
        if (effects.length && !effects.some((e) => e.id === setup.effect) && setup.effect !== 'none') setSetup({ effect: 'none' });
    }, [effects, setup.effect, setSetup]);

    const saveMeta = useCallback(async (id: string, patch: Partial<VoiceMeta>) => {
        const saved = await AuditionApi.saveMeta(id, patch);
        setMeta((m) => ({ ...m, [id]: saved }));
    }, []);

    // ---- playback ----
    const getAudio = () => {
        if (!audio.current) {
            audio.current = new Audio();
            audio.current.addEventListener('ended', () => setPlaying(null));
        }
        return audio.current;
    };
    const stop = useCallback(() => {
        playToken.current++;
        const a = audio.current;
        if (a) {
            a.pause();
            if (a.src) {
                URL.revokeObjectURL(a.src);
                a.removeAttribute('src');
            }
        }
        setPlaying(null);
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') stop();
        };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            stop();
        };
    }, [stop]);

    useEffect(() => {
        if (audio.current) audio.current.volume = setup.volume;
    }, [setup.volume]);

    const play = useCallback(
        async (voiceId: string, sample: string, text: string) => {
            stop();
            const token = playToken.current;
            setPlaying({ voiceId, sample, loading: true });
            const t0 = performance.now();
            try {
                const r = await fetch(AuditionApi.renderUrl(voiceId, text, renderParams));
                if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
                const blob = await r.blob();
                if (token !== playToken.current) return;
                const ms = Math.round(performance.now() - t0);
                const hit = r.headers.get('X-Cache') === 'HIT';
                const gain = parseFloat(r.headers.get('X-Gain-Db') || '0');
                setStatus(voiceId, `${hit ? 'cached' : 'rendered'} in ${ms} ms${gain ? ` · ${gain > 0 ? '+' : ''}${gain} dB` : ''}`);
                const a = getAudio();
                a.src = URL.createObjectURL(blob);
                a.volume = setup.volume;
                setPlaying({ voiceId, sample, loading: false });
                await a.play();
            } catch (err) {
                if (token !== playToken.current) return;
                setPlaying(null);
                setStatus(voiceId, `error: ${(err as Error).message}`);
            }
        },
        [renderParams, setup.volume, stop, setStatus],
    );

    // ---- filtering ----
    const matches = useCallback(
        (v: AuditionVoice) => {
            const m = meta[v.id] || {};
            if (setup.engine && v.engine !== setup.engine) return false;
            if (setup.gender && v.gender !== setup.gender) return false;
            if (setup.rating === 'none' ? !!m.rating : setup.rating && m.rating !== setup.rating) return false;
            if (setup.englishOnly && v.language && v.language !== 'en') return false;
            const q = search.trim().toLowerCase();
            if (q) {
                const hay = [v.id, v.name, v.speaker, v.gender, v.engine, m.description, ...(m.notes || []).map((n) => n.text)].join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        },
        [meta, setup.engine, setup.gender, setup.rating, setup.englishOnly, search],
    );

    const listed = voices.filter((v) => !v.hidden);
    const nuked = voices.filter((v) => v.hidden);
    const shown = listed.filter(matches);
    const shownNuked = setup.showNuked ? nuked.filter(matches) : [];

    const nukeRestore = async (id: string, hidden: boolean) => {
        await saveMeta(id, { hidden });
        if (playing && playing.voiceId === id) stop();
        await loadAll().catch(() => {});
    };
    const addNote = async (id: string, text: string) => {
        const note = await AuditionApi.addNote(id, text);
        setMeta((m) => ({ ...m, [id]: { ...(m[id] || {}), notes: [...((m[id] || {}).notes || []), note] } }));
    };
    const delNote = async (id: string, ts: number) => {
        await AuditionApi.deleteNote(id, ts);
        setMeta((m) => ({ ...m, [id]: { ...(m[id] || {}), notes: ((m[id] || {}).notes || []).filter((n) => String(n.ts) !== String(ts)) } }));
    };

    // ---- pre-render every demo for every listed voice ----
    async function runPrerender() {
        const jobs: { id: string; text: string }[] = [];
        for (const v of shown) for (const d of DEMOS) jobs.push({ id: v.id, text: d.text });
        if (!jobs.length) return;
        prerenderCancelled.current = false;
        let done = 0;
        let hits = 0;
        let errors = 0;
        const update = () =>
            setPrerender({ text: `Rendering ${done}/${jobs.length} · ${hits} already cached · ${errors} errors`, pct: (done / jobs.length) * 100, running: true });
        update();
        let next = 0;
        const worker = async () => {
            while (next < jobs.length && !prerenderCancelled.current) {
                const job = jobs[next++];
                try {
                    const r = await fetch(AuditionApi.renderUrl(job.id, job.text, renderParams));
                    if (!r.ok) errors++;
                    else if (r.headers.get('X-Cache') === 'HIT') hits++;
                    await r.arrayBuffer();
                } catch {
                    errors++;
                }
                done++;
                update();
            }
        };
        // Two in flight: enough to keep the GPU sidecar busy without starving live plays.
        await Promise.all([worker(), worker()]);
        setPrerender({
            text: prerenderCancelled.current ? `Stopped at ${done}/${jobs.length}` : `Done: ${jobs.length} clips ready (${hits} were already cached, ${errors} errors)`,
            pct: 100,
            running: false,
        });
        loadAll().catch(() => {});
    }

    async function startServer() {
        setStartDisabled(true);
        try {
            await API.startTtsServer();
            setServerStatus('Starting TTS server…');
            setTimeout(() => location.reload(), 6000);
        } catch (err) {
            setServerStatus(`Could not start: ${(err as Error).message}`);
            setStartDisabled(false);
        }
    }

    const chips = (id: string, key: 'engine' | 'gender' | 'rating', opts: [string, string, string?][]) => (
        <span className="chips" id={id} data-filter={key}>
            {opts.map(([v, label, cls]) => (
                <button key={v} className={`chip${cls ? ' ' + cls : ''}${setup[key] === v ? ' on' : ''}`} data-v={v} onClick={() => setSetup({ [key]: v })}>
                    {label}
                </button>
            ))}
        </span>
    );

    const cardProps = (v: AuditionVoice) => ({
        v,
        m: meta[v.id] || {},
        isDefault: v.id === defaultVoice,
        playing,
        status: statuses[v.id] || '',
        customText: setup.customText,
        onPlay: play,
        onStop: stop,
        onMeta: saveMeta,
        onNukeRestore: nukeRestore,
        onAddNote: addNote,
        onDelNote: delNote,
        onStatus: setStatus,
        focusCustom: () => customRef.current?.focus(),
    });

    return (
        <>
            <header className="au-header">
                <h1>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z M5 11a7 7 0 0 0 14 0 M12 18v3" />
                    </svg>{' '}
                    Voice audition
                </h1>
                <span className="status" id="serverStatus">
                    {serverStatus}
                </span>
                <span className="spacer" />
                <button
                    className="btn secondary"
                    id="prerenderBtn"
                    title="Render every demo sentence for every listed voice into the server cache, using the tester's effect and speed"
                    disabled={shown.length === 0 || !!prerender?.running}
                    onClick={runPrerender}
                >
                    Pre-render all samples
                </button>
                <Link to="/library">← Library</Link>
            </header>

            <div className="au-wrap">
                {offline && (
                    <div id="offlineBanner" className="banner">
                        TTS server is not answering on port 4006.
                        <button className="btn small" id="startServerBtn" disabled={startDisabled} onClick={startServer}>
                            Start TTS server
                        </button>
                    </div>
                )}

                {prerender && (
                    <div id="prerenderBar" className="card">
                        <div className="row">
                            <span id="prerenderText" className="hint">
                                {prerender.text}
                            </span>
                            <div className="progress">
                                <div id="prerenderFill" style={{ width: `${prerender.pct}%` }} />
                            </div>
                            <button
                                className="btn small secondary"
                                id="prerenderCancel"
                                onClick={() => {
                                    prerenderCancelled.current = true;
                                }}
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                )}

                <section className="card" id="tester">
                    <h2>Tester</h2>
                    <div className="row">
                        <label>
                            Effect{' '}
                            <select id="effectSelect" value={setup.effect} onChange={(e) => setSetup({ effect: e.target.value })}>
                                {effects.length ? (
                                    effects.map((e) => (
                                        <option key={e.id} value={e.id} title={e.description}>
                                            {e.name}
                                            {e.description ? ` — ${e.description}` : ''}
                                        </option>
                                    ))
                                ) : (
                                    <option value="none">None</option>
                                )}
                            </select>
                        </label>
                        <label>
                            Speed{' '}
                            <select id="speedSelect" value={setup.speed} onChange={(e) => setSetup({ speed: e.target.value })}>
                                {['0.8', '1', '1.25', '1.5', '2', '2.5'].map((s) => (
                                    <option key={s} value={s}>
                                        {s}×
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label title="Above 1.5× the engine renders at 1.5× and ffmpeg time-stretches the rest, pitch preserved">
                            <input type="checkbox" id="smoothChk" checked={setup.smooth} onChange={(e) => setSetup({ smooth: e.target.checked })} /> Smooth speed
                        </label>
                        <label title="Playback volume in this browser only; the per-voice gain below is baked into the audio on the server">
                            Volume{' '}
                            <input
                                type="range"
                                id="localVolume"
                                min={0}
                                max={1}
                                step={0.05}
                                value={setup.volume}
                                style={{ width: 110 }}
                                onChange={(e) => setSetup({ volume: parseFloat(e.target.value) })}
                            />
                        </label>
                    </div>
                    <div className="row">
                        <label style={{ flex: '1 1 320px' }}>
                            Custom text{' '}
                            <input
                                type="text"
                                id="customText"
                                ref={customRef}
                                placeholder="Type your own sentence, then press Custom on any voice"
                                value={setup.customText}
                                onChange={(e) => setSetup({ customText: e.target.value })}
                            />
                        </label>
                    </div>
                    <div className="row">
                        <span className="hint">
                            Effect, speed and custom text apply to every play button on this page. <kbd>Esc</kbd> stops playback. Each rendered clip is
                            cached on the server, so the second play of anything is instant.
                        </span>
                    </div>
                </section>

                <section className="card">
                    <h2>Filter</h2>
                    <div className="row">
                        <input
                            type="search"
                            id="search"
                            placeholder="Search name, description, notes…"
                            style={{ flex: '1 1 220px' }}
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                        />
                        {chips('engineChips', 'engine', [
                            ['', 'All engines'],
                            ['piper', 'Piper (CPU)'],
                            ['kokoro', 'Kokoro (GPU)'],
                        ])}
                        {chips('genderChips', 'gender', [
                            ['', 'Any gender'],
                            ['female', 'Female'],
                            ['male', 'Male'],
                        ])}
                    </div>
                    <div className="row">
                        {chips('ratingChips', 'rating', [
                            ['', 'Any rating'],
                            ['good', 'Good', 'good'],
                            ['ok', 'OK', 'ok'],
                            ['bad', 'Bad', 'bad'],
                            ['none', 'Unrated'],
                        ])}
                        <label>
                            <input type="checkbox" id="englishOnly" checked={setup.englishOnly} onChange={(e) => setSetup({ englishOnly: e.target.checked })} /> English
                            only
                        </label>
                        <label>
                            <input type="checkbox" id="showNuked" checked={setup.showNuked} onChange={(e) => setSetup({ showNuked: e.target.checked })} /> Show nuked
                        </label>
                        <span className="filter-count" id="filterCount">
                            {voices.length ? `${shown.length} of ${listed.length} voices` : ''}
                        </span>
                    </div>
                </section>

                <div id="list">
                    {shown.map((v) => (
                        <VoiceCard key={v.id} {...cardProps(v)} />
                    ))}
                </div>
                {voices.length > 0 && shown.length === 0 && (
                    <div id="empty" className="empty">
                        No voices match.
                    </div>
                )}

                {setup.showNuked && nuked.length > 0 && (
                    <details className="nuked-section" id="nukedSection">
                        <summary>
                            Nuked voices (<span id="nukedCount">{nuked.length}</span>) — hidden from every voice picker
                        </summary>
                        <div id="nukedList">
                            {shownNuked.map((v) => (
                                <VoiceCard key={v.id} {...cardProps(v)} />
                            ))}
                        </div>
                    </details>
                )}
            </div>
        </>
    );
}
