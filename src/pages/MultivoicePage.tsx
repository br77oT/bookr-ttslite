import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { API } from '../lib/api';
import { AvatarStyle, setPageTitle, tts } from '../lib/config';
import { Icon } from '../lib/icons';
import { useVoices, VoiceOptions } from '../hooks/useVoices';
import type { Book, MultivoiceCharacter } from '../lib/types';
import { confirmDialog } from '../lib/dialog';
import { appToast } from '../lib/toast';

// Multivoice settings page. Port of public/multivoice.html + js/multivoice.js.
// Lists every detected character in the book with inferred gender/age, avatar,
// and voice assignment. Changes save automatically to voice-assignments.json
// via PUT /api/books/:id/multivoice.

const GENDERS = ['male', 'female', 'unknown'];
const AGE_BANDS = ['child', 'young', 'adult', 'senior', 'unknown'];

interface Assignment {
    voiceId?: string | null;
    gender?: string;
    ageBand?: string;
}
type Assignments = Record<string, Assignment>;

// The character's effective gender/age: manual assignment wins over inference
function effective(c: MultivoiceCharacter, assignments: Assignments) {
    const a = assignments[c.name] || {};
    return {
        gender: a.gender || c.gender || 'unknown',
        ageBand: a.ageBand || c.ageBand || 'unknown',
        voiceId: a.voiceId || null,
        isManualGender: !!a.gender,
        isManualAge: !!a.ageBand,
    };
}

// Drop empty entries so the file stays clean
function clean(assignments: Assignments): Assignments {
    const out: Assignments = {};
    for (const [name, a] of Object.entries(assignments)) {
        const entry: Assignment = {};
        if (a.voiceId) entry.voiceId = a.voiceId;
        if (a.gender) entry.gender = a.gender;
        if (a.ageBand) entry.ageBand = a.ageBand;
        if (Object.keys(entry).length) out[name] = entry;
    }
    return out;
}

export default function MultivoicePage() {
    const [searchParams] = useSearchParams();
    const bookId = searchParams.get('id') ?? '';

    const [book, setBook] = useState<Book | null>(null);
    const [characters, setCharacters] = useState<MultivoiceCharacter[]>([]);
    const [assignments, setAssignments] = useState<Assignments>({});
    const [enabled, setEnabled] = useState(true);
    const [loading, setLoading] = useState<string | null>('Loading characters…');
    const [busy, setBusy] = useState<string | null>(null); // 'avatars' | 'regen:<name>' | 'preview:<name>'
    const voices = useVoices();
    const previewAudio = useRef<HTMLAudioElement | null>(null);

    const load = useCallback(
        async (refresh = false) => {
            if (!bookId) return;
            setLoading('Loading characters…');
            setCharacters([]);
            try {
                const [b, mv, chars] = await Promise.all([API.getBook(bookId), API.getMultivoice(bookId), API.getCharacters(bookId, refresh)]);
                setBook(b);
                document.title = `Multivoice — ${b?.title || bookId}`;
                setEnabled(mv?.enabled ?? true);
                setAssignments((mv?.voiceAssignments as Assignments) ?? {});
                setCharacters(chars);
                setLoading(null);
            } catch (err) {
                setLoading('Failed to load: ' + (err as Error).message);
            }
        },
        [bookId],
    );

    useEffect(() => {
        setPageTitle('Multivoice');
        void load();
    }, [load]);

    useEffect(
        () => () => {
            const a = previewAudio.current;
            if (a) {
                a.pause();
                URL.revokeObjectURL(a.src);
            }
        },
        [],
    );

    const save = useCallback(
        async (next: Assignments, nextEnabled = enabled) => {
            const cleaned = clean(next);
            setAssignments(cleaned);
            setEnabled(nextEnabled);
            try {
                await API.saveMultivoice(bookId, { enabled: nextEnabled, voiceAssignments: cleaned });
            } catch (err) {
                appToast('Save failed: ' + (err as Error).message);
            }
        },
        [bookId, enabled],
    );

    // Picking the inferred value again clears the override
    function setTrait(c: MultivoiceCharacter, key: 'gender' | 'ageBand', value: string) {
        const entry = { ...(assignments[c.name] || {}) };
        const inferred = key === 'gender' ? c.gender : c.ageBand;
        if (value === inferred) delete entry[key];
        else entry[key] = value;
        void save({ ...assignments, [c.name]: entry });
    }

    function setVoice(c: MultivoiceCharacter, voiceId: string) {
        const entry = { ...(assignments[c.name] || {}) };
        if (voiceId) entry.voiceId = voiceId;
        else delete entry.voiceId;
        void save({ ...assignments, [c.name]: entry });
    }

    async function regen(c: MultivoiceCharacter) {
        setBusy('regen:' + c.name);
        try {
            const e = effective(c, assignments);
            const r = await API.generateAvatar(bookId, c.name, e.gender, e.ageBand);
            const url = r.avatar + '?t=' + Date.now(); // bust cache
            setCharacters((list) => list.map((x) => (x.name === c.name ? { ...x, avatar: url } : x)));
        } catch (err) {
            appToast('Avatar generation failed: ' + (err as Error).message);
        }
        setBusy(null);
    }

    async function preview(c: MultivoiceCharacter) {
        const e = effective(c, assignments);
        if (!e.voiceId) return;
        setBusy('preview:' + c.name);
        try {
            const text = `Hello, my name is ${c.name}. This is how I sound.`;
            const params = new URLSearchParams({ text, format: 'mp3', useCache: 'true', voice: e.voiceId });
            const resp = await fetch(tts(`/api/tts?${params}`));
            if (!resp.ok) throw new Error(`TTS server error ${resp.status}`);
            const blob = await resp.blob();
            if (previewAudio.current) {
                previewAudio.current.pause();
                URL.revokeObjectURL(previewAudio.current.src);
            }
            previewAudio.current = new Audio(URL.createObjectURL(blob));
            void previewAudio.current.play();
        } catch (err) {
            appToast('Preview failed: ' + (err as Error).message);
        }
        setBusy(null);
    }

    // Round-robin voices within each gender pool, most-quoted characters first.
    // Keeps existing manual voice picks.
    function autoAssign() {
        if (!voices.voices.length) {
            appToast('TTS server not reachable — no voices to assign.');
            return;
        }
        const pools: Record<string, typeof voices.voices> = {
            male: voices.voices.filter((v) => v.gender === 'male'),
            female: voices.voices.filter((v) => v.gender === 'female'),
            unknown: voices.voices,
        };
        const used: Record<string, number> = { male: 0, female: 0, unknown: 0 };
        const next: Assignments = { ...assignments };
        for (const c of characters) {
            const e = effective(c, next);
            if (e.voiceId) continue; // keep manual/existing picks
            const g = pools[e.gender]?.length ? e.gender : 'unknown';
            const pool = pools[g];
            if (!pool.length) continue;
            next[c.name] = { ...(next[c.name] || {}), voiceId: pool[used[g] % pool.length].id };
            used[g]++;
        }
        void save(next);
    }

    // Clear every character's voice (gender/age overrides and avatars survive)
    async function resetVoices() {
        const count = Object.values(assignments).filter((a) => a.voiceId).length;
        if (!count) {
            appToast('No voices are assigned.');
            return;
        }
        if (!await confirmDialog(`Clear the assigned voice for ${count} character${count === 1 ? '' : 's'}?`)) return;
        const next: Assignments = {};
        for (const [name, a] of Object.entries(assignments)) {
            const { voiceId: _drop, ...rest } = a;
            void _drop;
            next[name] = rest;
        }
        void save(next);
    }

    async function generateMissingAvatars() {
        setBusy('avatars');
        try {
            for (const c of characters) {
                if (c.avatar) continue;
                const e = effective(c, assignments);
                const r = await API.generateAvatar(bookId, c.name, e.gender, e.ageBand);
                setCharacters((list) => list.map((x) => (x.name === c.name ? { ...x, avatar: r.avatar } : x)));
            }
        } catch (err) {
            appToast('Avatar generation failed: ' + (err as Error).message);
        }
        setBusy(null);
    }

    const readerHref = `/reader/${encodeURIComponent(book?.slug || bookId)}`;

    return (
        <div className="mv-page">
            <header className="mv-header">
                <h1>
                    <Icon name="users" size={22} /> Multivoice
                </h1>
                <span id="bookTitle" className="book-title">
                    {book?.title || bookId}
                </span>
                <span id="statusBadge">{loading === null ? <span className={`badge ${enabled ? 'auto' : 'off'}`}>{enabled ? 'on' : 'off'}</span> : null}</span>
                <Link id="backToReader" className="back btn-small secondary" to={readerHref}>
                    ← Back to reader
                </Link>
            </header>

            <div className="mv-wrap">
                {!bookId ? (
                    <div className="mv-empty">No book id — open this page as /multivoice?id=&lt;book&gt;</div>
                ) : (
                    <>
                        <div className="mv-controls">
                            <label className="mv-enable" title="When off, character voice assignments are ignored during playback for this book">
                                <input type="checkbox" id="mvEnabled" checked={enabled} onChange={(e) => void save(assignments, e.target.checked)} />
                                <span>Multivoice enabled for this book</span>
                            </label>
                            <span className="spacer" />
                            <button
                                id="autoAssignBtn"
                                className="btn-small"
                                title="Assign a voice matching each character's gender (round-robin). Only fills characters without a voice — use Reset voices first to start over"
                                onClick={autoAssign}
                            >
                                Auto-assign voices
                            </button>
                            <button
                                id="resetVoicesBtn"
                                className="btn-small secondary"
                                title="Clear every character's assigned voice (keeps gender/age edits and avatars)"
                                onClick={resetVoices}
                            >
                                Reset voices
                            </button>
                            <button
                                id="genAvatarsBtn"
                                className="btn-small"
                                title="Generate a random avatar (by gender + age) for every character without one"
                                disabled={busy === 'avatars'}
                                onClick={() => void generateMissingAvatars()}
                            >
                                Generate missing avatars
                            </button>
                            <button id="rescanBtn" className="btn-small secondary" title="Re-run character detection over the whole book" onClick={() => void load(true)}>
                                Re-scan book
                            </button>
                            <span className="mv-note">
                                Gender and age are inferred from the text (pronouns and descriptors near each name) — edit them below if wrong. Age affects
                                the avatar; voice matching uses gender. Changes save automatically.
                            </span>
                        </div>

                        <div className="mv-table-card">
                            <table className="mv">
                                <thead>
                                    <tr>
                                        <th>Avatar</th>
                                        <th>Character</th>
                                        <th>Quotes</th>
                                        <th>Gender</th>
                                        <th>Age</th>
                                        <th>Voice</th>
                                        <th></th>
                                    </tr>
                                </thead>
                                <tbody id="charRows">
                                    {loading === null &&
                                        characters.map((c) => {
                                            const e = effective(c, assignments);
                                            const avatarUrl = c.avatar || AvatarStyle.url(bookId, c.name);
                                            return (
                                                <tr key={c.name} className={enabled ? '' : 'disabled-row'}>
                                                    <td>
                                                        <div className="avatar-cell">
                                                            <img className="avatar-img" src={avatarUrl} alt="" />
                                                            <button
                                                                className="avatar-regen"
                                                                data-act="regen"
                                                                title="Generate a new random avatar (uses gender + age)"
                                                                disabled={busy === 'regen:' + c.name}
                                                                onClick={() => void regen(c)}
                                                            >
                                                                <Icon name="dice" size={15} />
                                                            </button>
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <div className="char-name">{c.name}</div>
                                                        <div className="char-meta">
                                                            {c.chapterCount ?? 0} chapter{c.chapterCount === 1 ? '' : 's'}
                                                        </div>
                                                    </td>
                                                    <td>{c.quoteCount ?? 0}</td>
                                                    <td>
                                                        <select
                                                            className={`mv-select${e.isManualGender ? '' : ' inferred'}`}
                                                            data-act="gender"
                                                            value={e.gender}
                                                            onChange={(ev) => setTrait(c, 'gender', ev.target.value)}
                                                        >
                                                            {GENDERS.map((g) => (
                                                                <option key={g} value={g}>
                                                                    {g}
                                                                    {!e.isManualGender && g === e.gender && c.gender ? ' (auto)' : ''}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </td>
                                                    <td>
                                                        <select
                                                            className={`mv-select${e.isManualAge ? '' : ' inferred'}`}
                                                            data-act="age"
                                                            value={e.ageBand}
                                                            onChange={(ev) => setTrait(c, 'ageBand', ev.target.value)}
                                                        >
                                                            {AGE_BANDS.map((a) => (
                                                                <option key={a} value={a}>
                                                                    {a}
                                                                    {!e.isManualAge && a === e.ageBand && c.ageBand ? ' (auto)' : ''}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </td>
                                                    <td>
                                                        <select className="mv-select" data-act="voice" value={e.voiceId || ''} onChange={(ev) => setVoice(c, ev.target.value)}>
                                                            <option value="">— no voice —</option>
                                                            <VoiceOptions byEngine={voices.byEngine} />
                                                        </select>
                                                    </td>
                                                    <td>
                                                        <button
                                                            className="preview-btn"
                                                            data-act="preview"
                                                            title="Preview this character's voice"
                                                            disabled={!e.voiceId || !voices.voices.length || busy === 'preview:' + c.name}
                                                            onClick={() => void preview(c)}
                                                        >
                                                            <Icon name="play" size={12} />
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                </tbody>
                            </table>
                            {loading === null && characters.length === 0 && (
                                <div id="emptyMsg" className="mv-empty">
                                    No characters detected in this book yet. Try “Re-scan book”.
                                </div>
                            )}
                            {loading !== null && (
                                <div id="loadingMsg" className="mv-empty">
                                    {loading}
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
