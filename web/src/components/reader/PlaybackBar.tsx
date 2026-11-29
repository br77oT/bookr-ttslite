import { useCallback, useEffect, useState } from 'react';
import { VoiceOptions, type VoiceGroups } from '../../hooks/useVoices';
import type { ReaderController } from '../../hooks/useReader';
import type { useSleepTimer } from '../../hooks/useSleepTimer';
import { store } from '../../lib/storage';
import { TTSPlayer, type VolumeKind } from '../../lib/ttsPlayer';

const SERVER_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
export const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4];
const SLEEP_OPTIONS = [0, 5, 10, 15, 20, 30, 45, 60, 90];

/** Engines that run on the GPU; hidden from the voice lists when "CPU only" is on. */
const GPU_ENGINES = new Set(['kokoro']);

/**
 * Tell the rest of the reader a setting changed. Settings whose behaviour
 * lives elsewhere (teleprompter scroll, immersive mode, letter keys, key
 * terms, page markers) are persisted here and acted on by their owners, which
 * listen for this on `document` — the same shape a `storage` event would carry.
 */
function emitSetting(key: string, value: unknown) {
    document.dispatchEvent(new CustomEvent('bkr:setting', { detail: { key, value } }));
}

/**
 * A boolean kept in the per-user store under the original reader's key and
 * encoding: 'bit' writes '1'/'0', 'bool' writes 'true'/'false'. Reads accept
 * either, so a key written by the other encoding still comes back right.
 */
function useStoredFlag(key: string, format: 'bit' | 'bool', fallback = false) {
    const [value, setValue] = useState(() => {
        const raw = store.get(key);
        if (raw === null) return fallback;
        return raw === '1' || raw === 'true';
    });
    const set = useCallback(
        (next: boolean) => {
            setValue(next);
            store.set(key, format === 'bit' ? (next ? '1' : '0') : next ? 'true' : 'false');
            emitSetting(key, next);
        },
        [key, format],
    );
    // Set elsewhere (the Ctrl+K settings search, a settings import): follow it,
    // so the body classes and the toggle here stay right.
    useEffect(() => {
        const onSetting = (e: Event) => {
            const d = (e as CustomEvent<{ key: string; value: unknown }>).detail;
            if (d?.key === key) setValue(d.value === true || d.value === '1' || d.value === 'true');
        };
        document.addEventListener('bkr:setting', onSetting);
        return () => document.removeEventListener('bkr:setting', onSetting);
    }, [key]);
    return [value, set] as const;
}

/** A lit/unlit pill checkbox — the reader's standard on/off affordance. */
function Toggle({
    checked,
    onChange,
    label,
    title,
    overridden = false,
    hidden = false,
}: {
    checked: boolean;
    onChange: (v: boolean) => void;
    label: React.ReactNode;
    title?: string;
    overridden?: boolean;
    hidden?: boolean;
}) {
    return (
        <label
            className={`transport-toggle${checked ? ' active' : ''}${overridden ? ' overridden' : ''}`}
            title={title}
            style={hidden ? { display: 'none' } : undefined}
        >
            <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
            <span>{label}</span>
        </label>
    );
}

/** The small uppercase caption that heads each group of options. */
function GroupLabel({ path, children }: { path: string; children: React.ReactNode }) {
    return (
        <span className="playback-group-label">
            <svg
                className="ico"
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
            >
                <path d={path} />
            </svg>
            {children}
        </span>
    );
}

function CloseIcon({ size }: { size: number }) {
    return (
        <svg
            className="ico"
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <path d="m6 6 12 12" />
            <path d="m18 6-12 12" />
        </svg>
    );
}

interface Props {
    open: boolean;
    onClose: () => void;
    reader: ReaderController;
    voices: VoiceGroups;
    sleep: ReturnType<typeof useSleepTimer>;
    hideTimer: boolean;
    setHideTimer: (v: boolean) => void;
}

export default function PlaybackBar({ open, onClose, reader, voices, sleep, hideTimer, setHideTimer }: Props) {
    const { player, bumpSettings, display, setDisplay } = reader;
    const [, force] = useState(0);
    const rerender = () => {
        bumpSettings();
        force((n) => n + 1);
    };

    // --- Settings owned by the reader UI, not the player ----------------------
    const [cpuOnly, setCpuOnly] = useStoredFlag('tts-cpu-only-voices', 'bool');
    const [teleprompter, setTeleprompterFlag] = useStoredFlag('reader-teleprompter', 'bool');
    const [letterKeys, setLetterKeys] = useStoredFlag('letter-keys', 'bit', true);
    const [immersive, setImmersive] = useStoredFlag('immersive-play', 'bit');
    const [immersiveToc, setImmersiveToc] = useStoredFlag('immersive-toc', 'bit');
    const [highlightTerms, setHighlightTerms] = useStoredFlag('highlight-terms', 'bit');
    const [pageMarkers, setPageMarkers] = useStoredFlag('page-markers', 'bit');

    // Body classes the stylesheet keys off, applied on load and on change.
    useEffect(() => {
        document.body.classList.toggle('teleprompter', teleprompter);
    }, [teleprompter]);
    useEffect(() => {
        document.body.classList.toggle('show-page-markers', pageMarkers);
    }, [pageMarkers]);
    useEffect(() => {
        document.body.classList.toggle('highlight-terms', highlightTerms);
    }, [highlightTerms]);

    // Teleprompter only means anything while the view is following the
    // reader, so switching it on switches auto-scroll on too.
    const setTeleprompter = (on: boolean) => {
        setTeleprompterFlag(on);
        if (on && !reader.followScroll) reader.setFollowScroll(true);
        else if (on) reader.highlightSentence(player?.getCurrentIndex() ?? 0, true);
    };

    // --- Voice lists -----------------------------------------------------------
    const byEngine = cpuOnly ? voices.byEngine.filter(([eng]) => !GPU_ENGINES.has(eng)) : voices.byEngine;
    const voiceList = cpuOnly ? voices.voices.filter((v) => !GPU_ENGINES.has(v.engine ?? '')) : voices.voices;

    // Browser (device) voice: the speechSynthesis list, local voices first.
    const browserSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
    const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
    useEffect(() => {
        if (!browserSupported) return;
        const fill = () =>
            setBrowserVoices(
                TTSPlayer.getBrowserVoices()
                    .slice()
                    .sort(
                        (a, b) =>
                            Number(b.localService) - Number(a.localService) ||
                            a.lang.localeCompare(b.lang) ||
                            a.name.localeCompare(b.name),
                    ),
            );
        fill();
        window.speechSynthesis.addEventListener?.('voiceschanged', fill);
        return () => window.speechSynthesis.removeEventListener?.('voiceschanged', fill);
    }, [browserSupported]);

    // The quote voice is only useful if it differs from the main one, so on a
    // fresh profile pick any other voice — enabling the checkbox is then
    // audible immediately instead of a silent no-op.
    useEffect(() => {
        if (!player || !voices.loaded || player.quoteVoice) return;
        const main = player.defaultVoice || voices.serverDefault;
        const alt = voiceList.find((v) => v.id !== main);
        if (alt) {
            player.setQuoteVoice(alt.id);
            rerender();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [player, voices.loaded]);

    // Body classes for the player's own read-aloud toggles, synced from its
    // saved state so a reload dims code / attributions the same way.
    const skipAttributions = player?.skipAttributions ?? false;
    const skipCode = player?.skipCode ?? false;
    const plainCode = player?.plainCode ?? false;
    useEffect(() => {
        document.body.classList.toggle('skip-attributions', skipAttributions);
        document.body.classList.toggle('skip-code', skipCode);
        document.body.classList.toggle('plain-code', plainCode);
    }, [skipAttributions, skipCode, plainCode]);

    if (!player) return null;
    const s = player.getSettings();
    const browserVoiceOn = browserSupported && s.browserVoice;
    const browserVoiceValue = browserVoices.some((v) => v.name === s.browserVoiceName) ? s.browserVoiceName! : '';
    const fixHref = reader.book?.id ? `/fix?book=${encodeURIComponent(reader.book.id)}` : '/fix';

    const volumes: { kind: VolumeKind; name: React.ReactNode; title: string; value: number }[] = [
        {
            kind: 'master',
            name: (
                <>
                    <svg
                        className="ico"
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                    >
                        <path d="M11 5 6.5 8.5H3v7h3.5L11 19z" />
                        <path d="M15 9.2a4 4 0 0 1 0 5.6" />
                        <path d="M17.8 6.4a8 8 0 0 1 0 11.2" />
                    </svg>{' '}
                    All
                </>
            ),
            title: 'Master volume — scales every voice and sound (and pre-generated MP3 audio)',
            value: s.masterVolume,
        },
        { kind: 'narrator', name: 'Narrator', title: 'Main voice volume — the narrator/default voice', value: s.narratorVolume },
        {
            kind: 'character',
            name: 'Characters',
            title: 'Other voices volume — multivoice character voices and per-quote overrides',
            value: s.characterVolume,
        },
        {
            kind: 'quote',
            name: 'Quotes',
            title: 'Quotes voice volume — dialogue read by the quotes voice when no character voice applies',
            value: s.quoteVolume,
        },
    ];

    return (
        <div className={`playback-bar${open ? '' : ' hidden'}`}>
            {/* On phones this is a bottom sheet; the head (title + close) is
                sticky above the scrolling option groups. Desktop hides the head
                and shows the corner close instead. */}
            <div className="playback-sheet-head">
                <span className="playback-sheet-title">Play options</span>
                <button className="playback-close-btn" title="Close play options" aria-label="Close play options" onClick={onClose}>
                    <CloseIcon size={17} />
                </button>
            </div>
            <button className="playback-close-desktop" title="Close play options" aria-label="Close play options" onClick={onClose}>
                <CloseIcon size={16} />
            </button>
            <div className="playback-scroll">
                <div className="playback-row playback-group">
                    <GroupLabel path="M11 5 6.5 8.5H3v7h3.5L11 19z M15 9.2a4 4 0 0 1 0 5.6 M17.8 6.4a8 8 0 0 1 0 11.2">Voice</GroupLabel>
                    <label className="speed-label" title="Voice used for live TTS">
                        Voice:
                        <select
                            className="speed-select"
                            value={s.defaultVoice ?? ''}
                            onChange={(e) => {
                                player.setDefaultVoice(e.target.value || null);
                                rerender();
                            }}
                        >
                            <option value="">Server default{voices.serverDefault ? ` (${voices.serverDefault})` : ''}</option>
                            <VoiceOptions byEngine={byEngine} />
                        </select>
                    </label>
                    <label className="speed-label" title="Show only CPU voices (Piper) in the voice lists; hides GPU voices (Kokoro)">
                        <input type="checkbox" checked={cpuOnly} onChange={(e) => setCpuOnly(e.target.checked)} /> CPU only
                    </label>
                    <a
                        className="speed-label playback-link"
                        href="/audition"
                        target="_blank"
                        rel="noopener"
                        title="Audition every voice: demo sentences, notes, gain offset, and nuke the bad ones out of these lists"
                    >
                        Audition
                    </a>
                    <label
                        className={`speed-label${browserSupported ? '' : ' hidden'}`}
                        title="Read with this device's own text-to-speech voice (Web Speech API) instead of the TTS server — works offline on a phone; single voice, no multivoice"
                    >
                        <input
                            type="checkbox"
                            checked={browserVoiceOn}
                            onChange={(e) => {
                                player.setBrowserVoice(e.target.checked);
                                rerender();
                            }}
                        />{' '}
                        Browser voice
                    </label>
                    <label
                        className={`speed-label browser-voice-label${browserVoiceOn ? '' : ' hidden'}`}
                        title="Which of the device's voices to use"
                    >
                        Device voice:
                        <select
                            className="speed-select"
                            value={browserVoiceValue}
                            onChange={(e) => {
                                player.setBrowserVoiceName(e.target.value || null);
                                rerender();
                            }}
                        >
                            <option value="">Default</option>
                            {browserVoices.map((v) => (
                                <option key={`${v.name}|${v.lang}`} value={v.name}>
                                    {v.name} ({v.lang}){v.localService ? '' : ' (online)'}
                                </option>
                            ))}
                        </select>
                    </label>
                    <Toggle
                        checked={s.multivoiceEnabled}
                        onChange={(v) => {
                            player.setMultivoiceEnabled(v);
                            rerender();
                        }}
                        label="Multivoice"
                        title="Speak each character in their assigned voice (set up on the Multivoice page)"
                    />
                    <Toggle
                        checked={s.quoteVoiceEnabled}
                        onChange={(v) => {
                            player.setQuoteVoiceEnabled(v);
                            rerender();
                        }}
                        label="Quotes voice"
                        title="Speak sentences containing quotes in a different voice"
                    />
                    <label className="speed-label" title="Voice used for quoted dialogue">
                        <select
                            className="speed-select"
                            disabled={!s.quoteVoiceEnabled}
                            value={s.quoteVoice ?? ''}
                            onChange={(e) => {
                                player.setQuoteVoice(e.target.value || null);
                                rerender();
                            }}
                        >
                            <option value="">Pick a voice…</option>
                            <VoiceOptions byEngine={byEngine} />
                        </select>
                    </label>
                    <label
                        className="speed-label"
                        title="A little reverb on the voice, so it sounds less dry. Room is short and close, Hall is longer. Not applied to the device voice."
                    >
                        Reverb:
                        <select
                            className="speed-select"
                            value={s.reverb}
                            onChange={(e) => {
                                player.setReverb(e.target.value);
                                rerender();
                            }}
                        >
                            <option value="off">Off</option>
                            <option value="room">Room</option>
                            <option value="hall">Hall</option>
                        </select>
                    </label>
                    {/* Dimmed while reverb is Off, but still usable so the
                        level can be set before switching it on. */}
                    <label
                        className={`volume-control reverb-amount${s.reverb === 'off' ? ' is-off' : ''}`}
                        title="How much reverb — the Room or Hall tail mixed under the voice"
                    >
                        <span className="volume-name">Amount</span>
                        <input
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            value={s.reverbAmount}
                            onChange={(e) => {
                                player.setReverbAmount(parseInt(e.target.value, 10));
                                rerender();
                            }}
                        />
                        <span className="volume-value">{s.reverbAmount}%</span>
                    </label>
                </div>

                <div className="playback-row playback-group">
                    <GroupLabel path="M12 2v4 M12 18v4 M4.9 4.9l2.8 2.8 M16.3 16.3l2.8 2.8 M2 12h4 M18 12h4 M4.9 19.1l2.8-2.8 M16.3 7.7l2.8-2.8">
                        Speed
                    </GroupLabel>
                    {/* Server speed and pre-load are meaningless while a pre-mixed
                        MP3 is playing — hide rather than silently ignore them. */}
                    <label className="speed-label" title="TTS server generation speed" style={reader.mp3Active ? { display: 'none' } : undefined}>
                        Server:
                        <select
                            className="speed-select"
                            value={s.serverSpeed}
                            onChange={(e) => {
                                player.setServerSpeed(parseFloat(e.target.value));
                                rerender();
                            }}
                        >
                            {SERVER_SPEEDS.map((v) => (
                                <option key={v} value={v}>
                                    {v}x
                                </option>
                            ))}
                        </select>
                    </label>
                    <label
                        className="speed-label"
                        title="Smooth speed: split high server speeds into a capped voice render + a pitch-preserving time-stretch so words don't run together. Toggle to A/B against the plain model speed."
                    >
                        <input
                            type="checkbox"
                            checked={s.smoothSpeed}
                            onChange={(e) => {
                                player.setSmoothSpeed(e.target.checked);
                                rerender();
                            }}
                        />{' '}
                        Smooth
                    </label>
                    <label className="speed-label" title="Local audio playback speed — press + / - anywhere to step it up / down">
                        Playback:
                        <select
                            className="speed-select"
                            value={s.playbackSpeed}
                            onChange={(e) => {
                                player.setPlaybackSpeed(parseFloat(e.target.value));
                                rerender();
                            }}
                        >
                            {PLAYBACK_SPEEDS.map((v) => (
                                <option key={v} value={v}>
                                    {v}x
                                </option>
                            ))}
                        </select>
                    </label>
                    <Toggle
                        hidden={reader.mp3Active}
                        checked={s.preloadEnabled}
                        onChange={(v) => {
                            player.setPreloadEnabled(v);
                            rerender();
                        }}
                        label="Pre-load"
                    />
                    <Toggle
                        checked={reader.useMp3Audio}
                        onChange={reader.setUseMp3Audio}
                        label="MP3 audio"
                        title="When a pre-generated MP3 exists, play it instead of live TTS. Turn off to always use live TTS (multivoice and skip options only work live)"
                    />
                </div>

                <div className="playback-row playback-group">
                    <GroupLabel path="M4 6h16 M4 12h10 M4 18h7">Read aloud</GroupLabel>
                    <Toggle
                        checked={s.skipAttributions}
                        onChange={(v) => {
                            player.setSkipAttributions(v);
                            rerender();
                        }}
                        label="Skip attributions"
                    />
                    <Toggle
                        checked={s.headingsOnly}
                        onChange={(v) => {
                            player.setHeadingsOnly(v);
                            rerender();
                        }}
                        label="Section titles only"
                        title="Read just the section titles (h1–h6), skipping the text under them. Also on a right-click of Play"
                    />
                    {/* Skip code and Plain code are two answers to the same
                        question, so they behave as one control with three
                        states: skip it, flatten it, or read it as-is. The
                        player clears the other when either is turned on. */}
                    <Toggle
                        checked={s.skipCode}
                        onChange={(v) => {
                            player.setSkipCode(v);
                            rerender();
                        }}
                        label="Skip code"
                        title="Don't read code snippets aloud (turns off Plain code)"
                    />
                    <Toggle
                        checked={s.plainCode}
                        onChange={(v) => {
                            player.setPlainCode(v);
                            rerender();
                        }}
                        label="Plain code"
                        title="Read code snippets aloud with the brackets and terminators stripped — ( ) { } [ ] ; : come out, so a snippet is spoken as words instead of punctuation. Live TTS only; turns off Skip code"
                    />
                    <a
                        className="playback-fixlink"
                        href={fixHref}
                        target="_blank"
                        rel="noopener"
                        title="Code listings never read aloud, whatever these toggles say? The book was imported before code lines became sentences — repair it here."
                    >
                        Code never read?
                    </a>
                    <Toggle
                        checked={s.skipParens}
                        onChange={(v) => {
                            player.setSkipParens(v);
                            rerender();
                        }}
                        label="Skip (parens)"
                        title="Don't read parenthetical asides like (Collins 1998) aloud"
                    />
                    <Toggle
                        checked={s.skipCitations}
                        onChange={(v) => {
                            player.setSkipCitations(v);
                            rerender();
                        }}
                        label="Skip citations"
                        title="Skip only one-word-plus-year attributions like (Collins 2023) — other parentheses are still read"
                    />
                    <Toggle
                        checked={s.quietParens}
                        onChange={(v) => {
                            player.setQuietParens(v);
                            rerender();
                        }}
                        label="Quiet (parens)"
                        title="Speak text inside parentheses at 20% reduced volume"
                    />
                    {/* Shortening wins over "web link", so grey that one out while it's on. */}
                    <Toggle
                        checked={s.skipUrls}
                        overridden={s.shortenUrls}
                        onChange={(v) => {
                            player.setSkipUrls(v);
                            rerender();
                        }}
                        label={'Say “web link” for URLs'}
                        title={'Speak “web link” instead of reading URLs out loud'}
                    />
                    <Toggle
                        checked={s.shortenUrls}
                        onChange={(v) => {
                            player.setShortenUrls(v);
                            rerender();
                        }}
                        label="Shorten links"
                        title={'Read only the first 6 characters of a link (scheme and www. dropped), so long URLs don’t get spelled out — overrides “web link”'}
                    />
                </div>

                <div className="playback-row playback-group">
                    <GroupLabel path="M12 3v18 M8 7l4-4 4 4 M8 17l4 4 4-4">Scrolling</GroupLabel>
                    <Toggle
                        checked={reader.followScroll}
                        onChange={reader.setFollowScroll}
                        label="Auto-scroll"
                        title="Auto-scroll to keep the sentence being read in view during playback"
                    />
                    <Toggle
                        checked={teleprompter}
                        onChange={setTeleprompter}
                        label="Teleprompter"
                        title="Teleprompter — hold the sentence being read on a fixed line and scroll the text under it (turns on Auto-scroll)"
                    />
                    <Toggle
                        checked={reader.autoAdvance}
                        onChange={reader.setAutoAdvance}
                        label="Auto-scroll sections"
                        title="Load the next section automatically when you scroll to the bottom"
                    />
                    <Toggle
                        checked={immersive}
                        onChange={setImmersive}
                        label="Clear the screen"
                        title="Clear the screen while playing — five seconds in, the rail, header and these bars step aside, leaving the page and any panel you opened. Esc Esc clears the screen at any time, and brings it all back."
                    />
                    <Toggle
                        checked={immersiveToc}
                        onChange={setImmersiveToc}
                        label="…and the contents"
                        title="Send the table of contents away too when the screen clears — it comes back with everything else. Type tt at any time to show or hide the contents."
                    />
                    <Toggle
                        checked={reader.keyboardNav}
                        onChange={reader.setKeyboardNav}
                        label="Arrow keys"
                        title="Navigate with the keyboard: ← / → jump 5 sentences, Shift+← / Shift+→ move one sentence"
                    />
                    <Toggle
                        checked={letterKeys}
                        onChange={setLetterKeys}
                        label="Letter keys"
                        title="Letter keys: f follows the reading, h the shelf, u these play options; aa back 5 sentences, dd on 5, cc settings, ee files, gg code & figures beside the text, nn notes, ss search, tt the contents. Never while you are typing in a box."
                    />
                </div>

                <div className="playback-row playback-group">
                    <GroupLabel path="M4 20h16 M6 16 12 4l6 12 M8.5 11h7">Text marks</GroupLabel>
                    <Toggle
                        checked={display.underlineQuotes}
                        onChange={(v) => setDisplay('underlineQuotes', v)}
                        label="Underline quotes"
                        title="Underline quoted dialogue in dark orange"
                    />
                    <Toggle
                        checked={display.underlineNouns}
                        onChange={(v) => setDisplay('underlineNouns', v)}
                        label="Underline nouns"
                        title="Underline proper nouns (people, places)"
                    />
                    <Toggle
                        checked={display.doubleUnderlineNouns}
                        onChange={(v) => setDisplay('doubleUnderlineNouns', v)}
                        label="Double-underline nouns"
                        title="Double-underline every proper noun (people, places, organizations)"
                    />
                    <Toggle
                        checked={highlightTerms}
                        onChange={setHighlightTerms}
                        label="Highlight key terms"
                        title="Colour the book's key terms — its top capitalized words, acronyms and phrases (scan the book from the Key Terms panel first)"
                    />
                    <Toggle
                        checked={display.highlightVerbs}
                        onChange={(v) => setDisplay('highlightVerbs', v)}
                        label="Highlight verbs"
                        title="Colour every verb in the text"
                    />
                    <Toggle
                        checked={display.lookaheadNouns}
                        onChange={(v) => setDisplay('lookaheadNouns', v)}
                        label="Noun peek ahead"
                        title="Show proper nouns coming up in the rest of the paragraph in a bar at the bottom"
                    />
                    <Toggle
                        checked={display.softHighlight}
                        onChange={(v) => setDisplay('softHighlight', v)}
                        label="Soft highlight"
                        title="Highlight the sentence being read with a translucent sky blue instead of solid blue with white text"
                    />
                    <Toggle
                        checked={display.h1Chime}
                        onChange={(v) => {
                            setDisplay('h1Chime', v);
                            if (v) reader.playChime(); // audible preview
                        }}
                        label="Heading chime"
                        title="Play a chime when playback reaches an H1 or H2 heading"
                    />
                    <Toggle
                        checked={pageMarkers}
                        onChange={setPageMarkers}
                        label="Page labels"
                        title="Show the “Page N” label at the top of each page of a converted PDF (double-click one to open the source PDF at that page)"
                    />
                </div>

                <div className="playback-row volume-row playback-group">
                    <GroupLabel path="M11 5 6 9H2v6h4l5 4z">Volume</GroupLabel>
                    {volumes.map(({ kind, name, title, value }) => {
                        const pct = Math.round(value * 100);
                        return (
                            <label key={kind} className="volume-control" title={title}>
                                <span className="volume-name">{name}</span>
                                <input
                                    type="range"
                                    min={0}
                                    max={100}
                                    step={5}
                                    value={pct}
                                    onChange={(e) => {
                                        player.setVolume(kind, parseInt(e.target.value, 10) / 100);
                                        rerender();
                                    }}
                                />
                                <span className="volume-value">{pct}%</span>
                            </label>
                        );
                    })}

                    <button
                        type="button"
                        className={`transport-toggle mute-btn${s.muted ? ' active' : ''}`}
                        title={s.muted ? 'Unmute all audio (M)' : 'Mute all audio (M)'}
                        onClick={() => {
                            player.toggleMuted();
                            rerender();
                        }}
                    >
                        <span className="mute-icon" aria-hidden="true">
                            <svg className="icon-volume" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M11 5 6 9H2v6h4l5 4z" />
                                <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                                <path d="M18.5 5.5a9 9 0 0 1 0 13" />
                            </svg>
                            <svg className="icon-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M11 5 6 9H2v6h4l5 4z" />
                                <line x1="22" y1="9" x2="16" y2="15" />
                                <line x1="16" y1="9" x2="22" y2="15" />
                            </svg>
                        </span>
                        <span>{s.muted ? 'Muted' : 'Mute'}</span>
                    </button>

                    <label
                        className="speed-label sleep-label"
                        title="Sleep timer — fade out and pause after this long; a tap-to-continue prompt appears when it ends"
                    >
                        <svg className="sleep-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
                        </svg>
                        Sleep:
                        <select className="speed-select" value={sleep.minutes} onChange={(e) => sleep.start(parseInt(e.target.value, 10))}>
                            {SLEEP_OPTIONS.map((m) => (
                                <option key={m} value={m}>
                                    {m === 0 ? 'Off' : `${m} min`}
                                </option>
                            ))}
                        </select>
                        <span className="sleep-remaining">{sleep.remaining}</span>
                    </label>

                    <label
                        className="speed-label"
                        title="Hide the ticking listening timer in the transport bar (time is still tracked in the background)"
                    >
                        <input type="checkbox" checked={hideTimer} onChange={(e) => setHideTimer(e.target.checked)} /> Hide timer
                    </label>
                </div>
            </div>
        </div>
    );
}
