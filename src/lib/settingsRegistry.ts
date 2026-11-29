/**
 * Every setting in the reader, in one table — and the search over them.
 * Port of js/reader-settings-search.js (`ReaderSettings`).
 *
 * The original named each setting by the id of its control and set it by
 * poking the control and firing its change event. The port has no controls
 * to point at, so each entry here carries a `get()` and a `set()` that go
 * through the setting's real owner: the player instance for `tts-*`, the
 * reader controller for display and movement, lib/theme for colours, the
 * feature hooks' own setters (glance, learn rail, format code), the `store`
 * plus a `bkr:setting` document event for the flags whose owner listens for
 * it. Nothing here is a second copy of a value.
 *
 * The owners that only exist while the reader page is mounted (player,
 * reader, sleep timer, …) register themselves with `registerLiveSettings`;
 * an entry whose owner is absent falls back to the stored value, so the
 * catalogue stays readable from anywhere.
 */

import { API } from './api';
import { AvatarStyle } from './config';
import { ReaderFont, ReaderLetterSpacing, ReaderLineHeight, SKINS, ShelfLibraryPins, Skin, SkinOwnsFont, UI_FONTS, UiFont } from './prefs';
import { store } from './storage';
import * as theme from './theme';
import type { TTSPlayer, VolumeKind } from './ttsPlayer';
import { FORMAT_CODE_KEY, readFormatCode, setFormatCodeSetting } from '../hooks/useCodeFormat';
import { MAX_KEEP, readGlanceSettings, setGlanceSetting } from '../hooks/useGlance';
import { LEARN_RAIL_KEY, readLearnRail, setLearnRailSetting } from '../hooks/useLearn';
import { BOOKMARK_GUTTER_KEY } from '../hooks/useBookmarkGutter';
import { MARGIN_LEADERS_KEY, MARGIN_NOUNS_KEY } from '../hooks/useMargin';
import { NOTES_UNDERLINE_KEY } from '../hooks/useSentenceMarks';
import { NOTES_HIDE_MINOR_KEY } from '../components/reader/NotesSidebars';
import { SKIPPING_KEY } from './noread';
import type { ReaderController } from '../hooks/useReader';
import type { VoiceGroups } from '../hooks/useVoices';

export type SettingKind = 'switch' | 'select' | 'range' | 'color' | 'number' | 'text';
export type SettingValue = string | number | boolean;

export interface SettingOption {
    value: string;
    text: string;
}

export interface SettingEntry {
    /** Stable id; the original control's id where one existed, so the words someone remembers still match. */
    key: string;
    group: string;
    label: string;
    hint: string;
    /** Extra search terms — what someone would type looking for this, in words the label doesn't use. */
    words: string;
    kind: SettingKind;
    /** Select choices; a function when the list arrives late (voices). */
    options?: SettingOption[] | (() => SettingOption[]);
    min?: number;
    max?: number;
    step?: number;
    get(): SettingValue;
    set(value: SettingValue): void;
}

export const GROUP_ORDER = ['Reading aloud', 'Voice', 'Text & marking', 'Movement', 'Notes', 'Slide show', 'Appearance', 'Import', 'Debug'];

/** Where each settings group physically lives in the reader UI (the /settings page's badges). */
export const WHERE: Record<string, string> = {
    'Reading aloud': 'Playback panel',
    Voice: 'Playback panel',
    'Text & marking': 'Playback panel — Text marks',
    Movement: 'Playback panel — Scrolling',
    Notes: 'Notes sidebar',
    'Slide show': 'Slide bar — gear',
    Appearance: 'Settings panel (rail gear)',
    Import: 'Settings panel (rail gear)',
    Debug: 'Header — Debug row',
};

// ---------------------------------------------------------------------------
// Live owners
// ---------------------------------------------------------------------------

export interface LiveSettings {
    player?: TTSPlayer | null;
    reader?: ReaderController | null;
    voices?: VoiceGroups | null;
    sleep?: { minutes: number; start: (minutes: number) => void } | null;
    listen?: { hidden: boolean; setHidden: (v: boolean) => void } | null;
    noRead?: { skipping: boolean; setSkipping: (on: boolean) => void } | null;
    slideshow?: {
        view: { reveal: boolean; manual: boolean; showChapter: boolean; showProgress: boolean };
        setReveal: (on: boolean) => void;
        setManual: (on: boolean) => void;
        setShowChapter: (on: boolean) => void;
        setShowProgress: (on: boolean) => void;
    } | null;
    opacity?: { value: number; set: (v: number) => void } | null;
}

let live: LiveSettings = {};

/**
 * The reader page hands over its live owners (every render is fine — the
 * objects are re-read on each access). Returns the matching unregister.
 */
export function registerLiveSettings(bindings: LiveSettings) {
    live = { ...live, ...bindings };
    return () => {
        for (const k of Object.keys(bindings) as (keyof LiveSettings)[]) delete live[k];
    };
}

/** Test seam. */
export function getLiveSettings(): LiveSettings {
    return live;
}

export const SETTING_EVENT = 'bkr:setting';

/** Tell the rest of the reader a setting changed (same shape PlaybackBar uses). */
export function emitSetting(key: string, value: unknown) {
    if (typeof document === 'undefined') return;
    document.dispatchEvent(new CustomEvent(SETTING_EVENT, { detail: { key, value } }));
}

// ---------------------------------------------------------------------------
// Entry builders
// ---------------------------------------------------------------------------

type Meta = Pick<SettingEntry, 'key' | 'group' | 'label' | 'hint' | 'words'>;

const asBool = (v: SettingValue) => v === true || v === 'true' || v === '1' || v === 1;
const asNum = (v: SettingValue, fallback: number) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    return Number.isFinite(n) ? n : fallback;
};

/** A switch kept in `store` and announced on `bkr:setting`; the owner that listens acts on it. */
function storedSwitch(meta: Meta, storeKey: string, opts: { format: 'bit' | 'bool'; fallback: boolean; after?: (on: boolean) => void }): SettingEntry {
    return {
        ...meta,
        kind: 'switch',
        get() {
            const raw = store.get(storeKey);
            return raw === null ? opts.fallback : raw === '1' || raw === 'true';
        },
        set(v) {
            const on = asBool(v);
            store.set(storeKey, opts.format === 'bit' ? (on ? '1' : '0') : on ? 'true' : 'false');
            emitSetting(storeKey, on);
            opts.after?.(on);
        },
    };
}

/** A switch owned by the player; falls back to the stored `tts-*` value when no player is mounted. */
function playerSwitch(meta: Meta, storeKey: string, read: (p: TTSPlayer) => boolean, write: (p: TTSPlayer, on: boolean) => void): SettingEntry {
    return {
        ...meta,
        kind: 'switch',
        get: () => (live.player ? read(live.player) : store.getBool(storeKey)),
        set(v) {
            if (!live.player) return;
            write(live.player, asBool(v));
            live.reader?.bumpSettings();
        },
    };
}

function playerSelect(
    meta: Meta,
    storeKey: string,
    options: SettingEntry['options'],
    read: (p: TTSPlayer) => string,
    write: (p: TTSPlayer, value: string) => void,
): SettingEntry {
    return {
        ...meta,
        kind: 'select',
        options,
        get: () => (live.player ? read(live.player) : (store.get(storeKey) ?? '')),
        set(v) {
            if (!live.player) return;
            write(live.player, String(v));
            live.reader?.bumpSettings();
        },
    };
}

function volume(meta: Meta, kind: VolumeKind, prop: 'masterVolume' | 'narratorVolume' | 'characterVolume' | 'quoteVolume', storeKey: string): SettingEntry {
    return {
        ...meta,
        kind: 'range',
        min: 0,
        max: 100,
        step: 5,
        get: () => Math.round((live.player ? live.player[prop] : store.getNum(storeKey, 1)) * 100),
        set(v) {
            if (!live.player) return;
            live.player.setVolume(kind, asNum(v, 100) / 100);
            live.reader?.bumpSettings();
        },
    };
}

type DisplayKey = keyof ReaderController['display'];
const DISPLAY_STORE: Partial<Record<DisplayKey, string>> = {
    underlineQuotes: 'underline-quotes',
    underlineNouns: 'underline-nouns',
    doubleUnderlineNouns: 'double-underline-nouns',
    highlightVerbs: 'highlight-verbs',
    lookaheadNouns: 'lookahead-nouns',
    softHighlight: 'soft-highlight',
    h1Chime: 'h1-chime',
    debugHighlightCode: 'reader-debug-code',
    debugSentenceColors: 'reader-debug-sentence-colors',
    keepBookStyles: 'keepBookStyles',
};

function displaySwitch(meta: Meta, key: DisplayKey): SettingEntry {
    return {
        ...meta,
        kind: 'switch',
        get: () => (live.reader ? live.reader.display[key] : store.getBool(DISPLAY_STORE[key] ?? key)),
        set: (v) => live.reader?.setDisplay(key, asBool(v)),
    };
}

function readerSwitch(meta: Meta, storeKey: string, fallback: boolean, read: (r: ReaderController) => boolean, write: (r: ReaderController, on: boolean) => void): SettingEntry {
    return {
        ...meta,
        kind: 'switch',
        get: () => (live.reader ? read(live.reader) : store.getBool(storeKey, fallback)),
        set: (v) => {
            if (live.reader) write(live.reader, asBool(v));
        },
    };
}

function themeSwitch(meta: Meta, read: (t: theme.ResolvedTheme) => boolean, write: (on: boolean) => void): SettingEntry {
    return { ...meta, kind: 'switch', get: () => read(theme.current()), set: (v) => write(asBool(v)) };
}

type PdfKey = 'fit' | 'twoUp' | 'paged' | 'hideBg';
const PDF_STORE: Record<PdfKey, string> = { fit: 'readerPdfFitWidth', twoUp: 'readerPdfTwoUp', paged: 'readerPdfPaged', hideBg: 'readerPdfHideBg' };
function pdfSwitch(meta: Meta, key: PdfKey): SettingEntry {
    return {
        ...meta,
        kind: 'switch',
        get: () => (live.reader ? live.reader.pdfView.state[key] : store.getBool(PDF_STORE[key])),
        set: (v) => live.reader?.pdfView.setState(key, asBool(v)),
    };
}

const SERVER_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4];
const SLEEP_OPTIONS = [0, 5, 10, 15, 20, 30, 45, 60, 90];

const voiceLabel = (v: { id: string; name?: string; engine?: string }) => `${v.name || v.id}${v.engine ? ` (${v.engine})` : ''}`;
/** Options are read live: the voice list arrives from the server long after this table was written. */
const voiceOptions = (first: SettingOption) => (): SettingOption[] => [
    first,
    ...(live.voices?.voices ?? []).map((v) => ({ value: v.id, text: voiceLabel(v as { id: string; name?: string; engine?: string }) })),
];

// The import converter is an account preference, not a stored key: cached
// here once primed, so the row can show a value synchronously.
let importConverter: string | null = null;
export async function primeImportConverter(): Promise<string> {
    if (importConverter) return importConverter;
    try {
        const prefs = (await API.getPreferences()) as { importConverter?: string } | null;
        importConverter = prefs?.importConverter || 'pdftohtml';
    } catch {
        importConverter = 'pdftohtml';
    }
    return importConverter;
}

// ---------------------------------------------------------------------------
// The catalogue
// ---------------------------------------------------------------------------

const RA = 'Reading aloud';
const VO = 'Voice';
const TM = 'Text & marking';
const MV = 'Movement';
const AP = 'Appearance';

export const ENTRIES: SettingEntry[] = [
    // ---------------------------------------------------------- reading aloud
    playerSwitch(
        { key: 'skipCode', group: RA, label: 'Skip code', hint: 'Pass over code listings instead of reading them out.', words: 'snippet listing program source' },
        'tts-skip-code',
        (p) => p.skipCode,
        (p, on) => p.setSkipCode(on),
    ),
    {
        key: 'noReadSkipping',
        group: RA,
        label: 'Skip "do not read" lines',
        hint: 'Pass over the sentences and rules on the Do not read list (right rail). Off reads them again without unpicking the list.',
        words: 'silence mute preamble never skip banned exclude',
        kind: 'switch',
        get: () => (live.noRead ? live.noRead.skipping : store.get(SKIPPING_KEY) !== '0'),
        set: (v) => live.noRead?.setSkipping(asBool(v)),
    },
    playerSwitch(
        { key: 'headingsOnly', group: RA, label: 'Section titles only', hint: 'Read just the section titles, skipping the text under them. Also on a right-click of Play.', words: 'headings skim outline chapters titles' },
        'tts-headings-only',
        (p) => p.headingsOnly,
        (p, on) => p.setHeadingsOnly(on),
    ),
    playerSwitch(
        { key: 'plainCode', group: RA, label: 'Plain code', hint: 'Read code with its brackets and terminators stripped, so it comes out as words.', words: 'punctuation brackets snippet' },
        'tts-plain-code',
        (p) => p.plainCode,
        (p, on) => p.setPlainCode(on),
    ),
    playerSwitch(
        { key: 'skipAttributions', group: RA, label: 'Skip attributions', hint: 'Leave out speaker attributions like "she said".', words: 'said dialogue tags' },
        'tts-skip-attributions',
        (p) => p.skipAttributions,
        (p, on) => p.setSkipAttributions(on),
    ),
    playerSwitch(
        { key: 'skipParens', group: RA, label: 'Skip (parens)', hint: 'Leave out parenthetical asides entirely.', words: 'brackets aside parenthesis' },
        'tts-skip-parens',
        (p) => p.skipParens,
        (p, on) => p.setSkipParens(on),
    ),
    playerSwitch(
        {
            key: 'skipCitations',
            group: RA,
            label: 'Skip citations',
            hint: 'Leave out one-word-plus-year references like (Collins 2023); other parentheses still read.',
            words: 'references academic bibliography',
        },
        'tts-skip-citations',
        (p) => p.skipCitations,
        (p, on) => p.setSkipCitations(on),
    ),
    playerSwitch(
        { key: 'quietParens', group: RA, label: 'Quiet (parens)', hint: 'Read parentheses at reduced volume rather than skipping them.', words: 'softer aside volume' },
        'tts-quiet-parens',
        (p) => p.quietParens,
        (p, on) => p.setQuietParens(on),
    ),
    playerSwitch(
        {
            key: 'skipUrls',
            group: RA,
            label: 'Say "web link" for URLs',
            hint: 'Speak the words "web link" instead of reading a URL out character by character.',
            words: 'address http link',
        },
        'tts-skip-urls',
        (p) => p.skipUrls,
        (p, on) => p.setSkipUrls(on),
    ),
    playerSwitch(
        { key: 'shortenUrls', group: RA, label: 'Shorten links', hint: 'Read only the first few characters of a URL.', words: 'address http truncate' },
        'tts-shorten-urls',
        (p) => p.shortenUrls,
        (p, on) => p.setShortenUrls(on),
    ),
    displaySwitch({ key: 'h1Chime', group: RA, label: 'Heading chime', hint: 'Play a chime when the reading reaches a heading.', words: 'sound bell alert section' }, 'h1Chime'),
    storedSwitch(
        {
            key: 'pageMarkers',
            group: TM,
            label: 'Page labels',
            hint: 'Show the "Page N" label at the top of each converted-PDF page; double-click one to open the source PDF there.',
            words: 'page number marker pdf hide',
        },
        'page-markers',
        { format: 'bit', fallback: false },
    ),

    // ------------------------------------------------------------------ voice
    playerSelect(
        { key: 'voiceSelect', group: VO, label: 'Voice', hint: 'The voice used for live text-to-speech.', words: 'speaker narrator tts' },
        'tts-voice',
        voiceOptions({ value: '', text: 'Server default' }),
        (p) => p.defaultVoice ?? '',
        (p, v) => p.setDefaultVoice(v || null),
    ),
    playerSelect(
        { key: 'serverSpeedSelect', group: VO, label: 'Server speed', hint: 'How fast the TTS server generates the audio.', words: 'rate tempo generation' },
        'tts-server-speed',
        SERVER_SPEEDS.map((v) => ({ value: String(v), text: `${v}x` })),
        (p) => String(p.serverSpeed),
        (p, v) => p.setServerSpeed(parseFloat(v)),
    ),
    playerSelect(
        {
            key: 'reverbSelect',
            group: VO,
            label: 'Reverb',
            hint: 'A little room (short) or hall (longer) reverb on the voice, so it sounds less dry.',
            words: 'echo room hall dry ambience space effect',
        },
        'tts-reverb',
        [
            { value: 'off', text: 'Off' },
            { value: 'room', text: 'Room' },
            { value: 'hall', text: 'Hall' },
        ],
        (p) => p.reverb,
        (p, v) => p.setReverb(v),
    ),
    {
        key: 'reverbAmount',
        group: VO,
        label: 'Reverb amount',
        hint: 'How much of the Room or Hall reverb is mixed under the voice.',
        words: 'echo wet mix level dry ambience',
        kind: 'range',
        min: 0,
        max: 100,
        step: 5,
        get: () => (live.player ? live.player.reverbAmount : store.getNum('tts-reverb-amount', 30)),
        set(v) {
            if (!live.player) return;
            live.player.setReverbAmount(asNum(v, 30));
            live.reader?.bumpSettings();
        },
    },
    playerSelect(
        {
            key: 'playbackSpeedSelect',
            group: VO,
            label: 'Playback speed',
            hint: 'How fast the generated audio plays. + and - step it from anywhere.',
            words: 'rate tempo faster slower',
        },
        'tts-playback-speed',
        PLAYBACK_SPEEDS.map((v) => ({ value: String(v), text: `${v}x` })),
        (p) => String(p.playbackSpeed),
        (p, v) => p.setPlaybackSpeed(parseFloat(v)),
    ),
    playerSwitch(
        { key: 'smoothSpeedToggle', group: VO, label: 'Smooth speed', hint: 'Keep the pitch natural when the generation speed changes.', words: 'pitch quality' },
        'tts-smooth-speed',
        (p) => p.smoothSpeed,
        (p, on) => p.setSmoothSpeed(on),
    ),
    playerSwitch(
        { key: 'multivoiceEnabledChk', group: VO, label: 'Multivoice', hint: 'Speak each character in the voice assigned to them.', words: 'characters cast dialogue speakers' },
        'tts-multivoice-enabled',
        (p) => p.multivoiceEnabled,
        (p, on) => p.setMultivoiceEnabled(on),
    ),
    playerSwitch(
        { key: 'quoteVoiceEnabled', group: VO, label: 'Quotes voice', hint: 'Speak sentences containing quoted dialogue in a second voice.', words: 'dialogue speech character' },
        'tts-quote-voice-enabled',
        (p) => p.quoteVoiceEnabled,
        (p, on) => p.setQuoteVoiceEnabled(on),
    ),
    playerSelect(
        { key: 'quoteVoiceSelect', group: VO, label: 'Which quotes voice', hint: 'The voice used for quoted dialogue.', words: 'dialogue speech character' },
        'tts-quote-voice',
        voiceOptions({ value: '', text: 'Pick a voice…' }),
        (p) => p.quoteVoice ?? '',
        (p, v) => p.setQuoteVoice(v || null),
    ),
    readerSwitch(
        { key: 'useMp3Chk', group: VO, label: 'MP3 audio', hint: 'Play the pre-generated MP3 for this book instead of live speech.', words: 'offline generated audiobook' },
        'reader-use-mp3',
        true,
        (r) => r.useMp3Audio,
        (r, on) => r.setUseMp3Audio(on),
    ),
    playerSwitch(
        { key: 'preloadEnabled', group: VO, label: 'Pre-load audio', hint: 'Fetch the next few sentences ahead so playback does not stall.', words: 'buffer ahead cache' },
        'tts-preload',
        (p) => p.preloadEnabled,
        (p, on) => p.setPreloadEnabled(on),
    ),
    volume({ key: 'volMaster', group: VO, label: 'Volume — all', hint: 'Master volume; scales every voice and sound.', words: 'loud quiet sound level' }, 'master', 'masterVolume', 'tts-volume-master'),
    volume({ key: 'volNarrator', group: VO, label: 'Volume — narrator', hint: 'The main voice on its own.', words: 'loud quiet sound level' }, 'narrator', 'narratorVolume', 'tts-volume-narrator'),
    volume(
        { key: 'volCharacter', group: VO, label: 'Volume — characters', hint: 'Multivoice character voices and per-quote overrides.', words: 'loud quiet sound level' },
        'character',
        'characterVolume',
        'tts-volume-character',
    ),
    volume(
        { key: 'volQuote', group: VO, label: 'Volume — quotes voice', hint: 'Dialogue read by the quotes voice, when no character voice applies.', words: 'loud quiet sound level dialogue' },
        'quote',
        'quoteVolume',
        'tts-volume-quote',
    ),
    {
        key: 'sleepTimerSelect',
        group: VO,
        label: 'Sleep timer',
        hint: 'Fade out and pause after this long.',
        words: 'bedtime stop timer night',
        kind: 'select',
        options: SLEEP_OPTIONS.map((m) => ({ value: String(m), text: m === 0 ? 'Off' : `${m} min` })),
        get: () => String(live.sleep?.minutes ?? 0),
        set: (v) => live.sleep?.start(asNum(v, 0)),
    },

    // ------------------------------------------------------- text and marking
    displaySwitch(
        { key: 'softHighlight', group: TM, label: 'Soft highlight', hint: 'Mark the sentence being read with a translucent wash instead of a solid fill.', words: 'colour reading current' },
        'softHighlight',
    ),
    displaySwitch({ key: 'underlineQuotes', group: TM, label: 'Underline quotes', hint: 'Underline quoted dialogue.', words: 'speech dialogue orange' }, 'underlineQuotes'),
    displaySwitch({ key: 'underlineNouns', group: TM, label: 'Underline nouns', hint: 'Underline proper nouns — people and places.', words: 'names entities people places' }, 'underlineNouns'),
    displaySwitch(
        { key: 'doubleUnderlineNouns', group: TM, label: 'Double-underline nouns', hint: 'Mark every proper noun, including organisations.', words: 'names entities' },
        'doubleUnderlineNouns',
    ),
    displaySwitch({ key: 'highlightVerbs', group: TM, label: 'Highlight verbs', hint: 'Colour every verb in the text.', words: 'grammar parts of speech' }, 'highlightVerbs'),
    storedSwitch(
        {
            key: 'highlightTerms',
            group: TM,
            label: 'Highlight key terms',
            hint: 'Colour the book’s top capitalized words, acronyms and phrases (scan the book from the Key Terms panel first).',
            words: 'capitalized acronym phrase proper noun scan color teal',
        },
        'highlight-terms',
        { format: 'bit', fallback: false },
    ),
    displaySwitch(
        { key: 'lookaheadNouns', group: TM, label: 'Noun peek ahead', hint: 'Show the names coming up in the next couple of sentences.', words: 'preview upcoming entities' },
        'lookaheadNouns',
    ),
    {
        key: 'formatCodeBox',
        group: TM,
        label: 'Format code listings',
        hint: 'Set code a book left as plain paragraphs in a monospace block, indented as best it can be worked out.',
        words: `monospace indent listing pre snippet ${FORMAT_CODE_KEY}`,
        kind: 'switch',
        get: readFormatCode,
        set: (v) => setFormatCodeSetting(asBool(v)),
    },
    {
        key: 'contentOpacitySlider',
        group: TM,
        label: 'Content opacity',
        hint: 'Fade the page text.',
        words: 'dim transparent faded',
        kind: 'range',
        min: 20,
        max: 100,
        step: 5,
        get: () => live.opacity?.value ?? store.getNum('contentOpacity', 100),
        set: (v) => live.opacity?.set(Math.max(20, Math.min(100, asNum(v, 100)))),
    },

    // ------------------------------------------------------------- how it moves
    readerSwitch(
        { key: 'followScrollChk', group: MV, label: 'Auto-scroll', hint: 'Keep the sentence being read in view while it plays.', words: 'follow along scroll' },
        'reader-follow-scroll',
        true,
        (r) => r.followScroll,
        (r, on) => r.setFollowScroll(on),
    ),
    storedSwitch(
        { key: 'teleprompterChk', group: MV, label: 'Teleprompter', hint: 'Hold the read sentence on one line and move the text under it.', words: 'fixed line karaoke' },
        'reader-teleprompter',
        {
            format: 'bool',
            fallback: false,
            // Teleprompter only means anything while the view follows the reader.
            after: (on) => {
                if (on && live.reader && !live.reader.followScroll) live.reader.setFollowScroll(true);
            },
        },
    ),
    readerSwitch(
        { key: 'autoAdvance', group: MV, label: 'Auto-scroll sections', hint: 'Load the next section when you scroll past the end of this one.', words: 'next chapter continue' },
        'reader-auto-advance',
        true,
        (r) => r.autoAdvance,
        (r, on) => r.setAutoAdvance(on),
    ),
    storedSwitch(
        {
            key: 'letterKeysBox',
            group: MV,
            label: 'Letter keys',
            hint: 'f follows the reading, h the shelf, u the play options; aa back 5 sentences, dd on 5, cc settings, ee files, gg code & figures beside the text, ll books, nn notes, ss search, tt the contents.',
            words: 'keyboard shortcuts letters single key chord hotkey accelerator disable off',
        },
        'letter-keys',
        { format: 'bit', fallback: true },
    ),
    storedSwitch(
        {
            key: 'immersiveBox',
            group: MV,
            label: 'Clear the screen while playing',
            hint: 'Five seconds into playback the rail, header and bottom bars step aside; Esc Esc clears the screen at any time, and brings it back.',
            words: 'immersive hide chrome distraction free declutter auto-hide controls space clutter',
        },
        'immersive-play',
        { format: 'bit', fallback: false },
    ),
    storedSwitch(
        {
            key: 'immersiveTocBox',
            group: MV,
            label: 'Clear the contents too',
            hint: 'Send the table of contents away with the rest when the screen clears. Type tt at any time to show or hide the contents.',
            words: 'immersive toc table of contents sidebar hide clear chapters panel tt',
        },
        'immersive-toc',
        { format: 'bit', fallback: false },
    ),
    readerSwitch(
        { key: 'keyboardNav', group: MV, label: 'Arrow keys', hint: 'Move the play position with the arrow keys.', words: 'shortcut navigation left right' },
        'keyboardNav',
        false,
        (r) => r.keyboardNav,
        (r, on) => r.setKeyboardNav(on),
    ),

    // -------------------------------------------------------------------- notes
    storedSwitch(
        {
            key: 'notesShowAll',
            group: 'Notes',
            label: 'One list for everything you marked',
            hint: 'Show bookmarks and Things to Remember in the Notes panel too, each labelled with which it is.',
            words: 'merge combine bookmarks remember together single list',
        },
        'notes-show-all',
        { format: 'bit', fallback: false },
    ),
    storedSwitch(
        {
            key: 'notesUnderlineBox',
            group: 'Notes',
            label: 'Underline noted sentences',
            hint: "Underline the text each note was written about, in the note's colour.",
            words: 'underline note highlight sentence text color colour mark annotated',
        },
        NOTES_UNDERLINE_KEY,
        { format: 'bit', fallback: true },
    ),
    storedSwitch(
        {
            key: 'notesHideMinor',
            group: 'Notes',
            label: 'Hide minor notes from the Notes column',
            hint: 'Leave the minor notes — running commentary — to their own column. Off, they are listed among the other notes, badged Minor.',
            words: 'minor notes hide commentary column separate tier unimportant',
        },
        NOTES_HIDE_MINOR_KEY,
        { format: 'bit', fallback: false },
    ),

    // --------------------------------------------------------------- slide show
    {
        key: 'slideRevealToggle',
        group: 'Slide show',
        label: 'Start blank, reveal sentence by sentence',
        hint: 'A section opens with no text; each sentence appears as it is read, or one per Continue.',
        words: 'presentation build progressive',
        kind: 'switch',
        get: () => live.slideshow?.view.reveal ?? store.getBool('slideshow-reveal'),
        set: (v) => live.slideshow?.setReveal(asBool(v)),
    },
    {
        key: 'slideManualToggle',
        group: 'Slide show',
        label: 'Wait for "Continue" between sections',
        hint: 'Reading stops at the end of a section instead of sliding on by itself.',
        words: 'manual pause presentation',
        kind: 'switch',
        get: () => live.slideshow?.view.manual ?? store.getBool('slideshow-manual'),
        set: (v) => live.slideshow?.setManual(asBool(v)),
    },
    {
        key: 'slideChapterToggle',
        group: 'Slide show',
        label: 'Chapter name at the foot',
        hint: 'Show which chapter the section belongs to beside the Continue button.',
        words: 'title footer',
        kind: 'switch',
        get: () => live.slideshow?.view.showChapter ?? store.getBool('slideshow-chapter-name'),
        set: (v) => live.slideshow?.setShowChapter(asBool(v)),
    },
    {
        key: 'slideProgressToggle',
        group: 'Slide show',
        label: 'Section progress bar',
        hint: 'How far through the section in front of you the reading has got.',
        words: 'bar percent position',
        kind: 'switch',
        get: () => live.slideshow?.view.showProgress ?? store.getBool('slideshow-section-bar'),
        set: (v) => live.slideshow?.setShowProgress(asBool(v)),
    },

    // ---------------------------------------------------------------- appearance
    {
        key: 'uiSkin',
        group: AP,
        label: 'Skin',
        hint: 'Restyle the whole app — frames, type and colours — on top of the theme.',
        words: 'skin look style console sci-fi terminal amber orange retro hud telemetry zine newsprint newspaper collage manga black white rice gruvbox linux tiling wm ricing powerline spec sheet industrial blueprint technical orange grotesk',
        kind: 'select',
        options: SKINS.map((k) => ({ value: k.value, text: k.label })),
        get: () => Skin.get(),
        set: (v) => Skin.set(String(v) as ReturnType<typeof Skin.get>),
    },
    themeSwitch(
        { key: 'themeAuto', group: AP, label: 'Follow system', hint: 'Switch light and dark with your device.', words: 'dark night light mode automatic' },
        (t) => t.base === 'auto',
        (on) => theme.setBase(on ? 'auto' : theme.current().effectiveBase),
    ),
    {
        key: 'themeBgPicker',
        group: AP,
        label: 'Page colour',
        hint: 'The colour of the page you read on.',
        words: 'background paper custom sepia',
        kind: 'color',
        get: () => theme.current().readBg,
        set: (v) => theme.setColors(String(v), undefined),
    },
    {
        key: 'themeTxPicker',
        group: AP,
        label: 'Text colour',
        hint: 'The colour of the book text.',
        words: 'foreground ink custom',
        kind: 'color',
        get: () => theme.current().readTx,
        set: (v) => theme.setColors(undefined, String(v)),
    },
    themeSwitch(
        { key: 'themeRecolor', group: AP, label: 'Recolor book text', hint: 'Override colours baked into the book so they stay readable on a dark page.', words: 'publisher colours night' },
        (t) => t.recolor,
        theme.setRecolor,
    ),
    pdfSwitch(
        {
            key: 'pdfFitWidth',
            group: AP,
            label: 'PDF: fit to width',
            hint: 'Scale fixed-layout pages so a page (or spread) always fills the viewer.',
            words: 'zoom scale page fixed layout pdf2htmlex',
        },
        'fit',
    ),
    pdfSwitch(
        {
            key: 'pdfTwoUp',
            group: AP,
            label: 'Two columns / pages side by side',
            hint: 'Run the text in two columns; a PDF shows two pages across, like an open book.',
            words: 'spread facing two-up double fixed layout column columns 2 newspaper',
        },
        'twoUp',
    ),
    pdfSwitch(
        {
            key: 'pdfPaged',
            group: AP,
            label: 'PDF: one page at a time',
            hint: 'Turn pages instead of scrolling the section (disables continuous mode).',
            words: 'single page continuous paged turn fixed layout',
        },
        'paged',
    ),
    pdfSwitch(
        {
            key: 'pdfHideBg',
            group: AP,
            label: 'PDF: hide page backgrounds',
            hint: 'Hide the page images and show the text layer, so text baked into the background can be selected.',
            words: 'background image raster select text fixed layout pdf2htmlex',
        },
        'hideBg',
    ),
    themeSwitch(
        { key: 'themeInvert', group: AP, label: 'Invert PDF pages', hint: 'Darken scanned and fixed-layout pages, which are images.', words: 'negative dark scan raster' },
        (t) => t.invert,
        theme.setInvert,
    ),
    themeSwitch(
        { key: 'themeTableRules', group: AP, label: 'Table borders', hint: 'Rule the cells of data tables that came without borders.', words: 'grid lines cells' },
        (t) => t.tableRules,
        theme.setTableRules,
    ),
    themeSwitch(
        {
            key: 'themeTableForce',
            group: AP,
            label: 'Force borders on every table',
            hint: 'Including layout tables and ones the book styles as borderless.',
            words: 'grid lines cells',
        },
        (t) => t.tableRulesForce,
        theme.setTableRulesForce,
    ),
    themeSwitch(
        {
            key: 'themeSkinOwnsPage',
            group: AP,
            label: 'Skin owns the page',
            hint: 'The skin keeps its own page and text colours; every reading-colour preset, vanity and custom colours included, gives way to it.',
            words: 'skin preset page colour color override background vanity',
        },
        (t) => t.skinOwnsPage,
        theme.setSkinOwnsPage,
    ),
    {
        key: 'uiFont',
        group: AP,
        label: 'Interface font',
        hint: "Typeface of the buttons, labels and panels. Skin default keeps the skin's own; the book text has its own Font setting.",
        words: 'interface ui font typeface chrome buttons labels menu app sans serif mono',
        kind: 'select',
        options: UI_FONTS.map((f) => ({ value: f.value, text: f.label })),
        get: () => UiFont.get(),
        set: (v) => UiFont.set(String(v) as ReturnType<typeof UiFont.get>),
    },
    {
        key: 'skinOwnsFont',
        group: AP,
        label: 'Skin owns the font',
        hint: "The skin's own typeface for the book text; the Font choice is set aside while a skin is on.",
        words: 'skin font typeface override vanity',
        kind: 'switch',
        get: () => SkinOwnsFont.get(),
        set: (v) => SkinOwnsFont.set(asBool(v)),
    },
    themeSwitch({ key: 'themeTrack', group: AP, label: 'Scrollbar track', hint: 'Show the groove behind scrollbars.', words: 'scroll gutter thumb' }, (t) => t.track, theme.setTrack),
    {
        key: 'readerLineHeight',
        group: AP,
        label: 'Line spacing',
        hint: 'Space between lines of the book text. Every choice but Normal overrides the book\'s own spacing.',
        words: 'line height leading spacing epub text dense compact',
        kind: 'select',
        options: [
            { value: 'packed', text: 'Packed' },
            { value: 'dense', text: 'Dense' },
            { value: 'compact', text: 'Compact' },
            { value: 'tight', text: 'Tight' },
            { value: 'snug', text: 'Snug' },
            { value: 'normal', text: 'Normal' },
            { value: 'loose', text: 'Loose' },
        ],
        get: () => ReaderLineHeight.get(),
        set: (v) => ReaderLineHeight.set(String(v) as ReturnType<typeof ReaderLineHeight.get>),
    },
    {
        key: 'readerFont',
        group: AP,
        label: 'Font',
        hint: 'Typeface of the book text. Every choice but Book\'s own overrides the book\'s fonts; code stays monospace.',
        words: 'font typeface serif sans literata source atkinson hyperlegible lexend georgia dyslexia vanity gloock mincho cal special elite typewriter homemade apple handwriting press start pixel retro jetbrains mono monospace code',
        kind: 'select',
        options: [
            { value: 'book', text: "Book's own" },
            { value: 'app', text: 'Plus Jakarta Sans' },
            { value: 'literata', text: 'Literata' },
            { value: 'source-serif', text: 'Source Serif' },
            { value: 'atkinson', text: 'Atkinson Hyperlegible' },
            { value: 'lexend', text: 'Lexend' },
            { value: 'georgia', text: 'Georgia' },
            { value: 'gloock', text: 'Gloock (vanity)' },
            { value: 'mincho', text: 'BIZ UDPMincho (vanity)' },
            { value: 'cal-sans', text: 'Cal Sans (vanity)' },
            { value: 'special-elite', text: 'Special Elite (vanity)' },
            { value: 'homemade-apple', text: 'Homemade Apple (vanity)' },
            { value: 'press-start', text: 'Press Start 2P (vanity)' },
            { value: 'jetbrains-mono', text: 'JetBrains Mono (vanity)' },
        ],
        get: () => ReaderFont.get(),
        set: (v) => ReaderFont.set(String(v) as ReturnType<typeof ReaderFont.get>),
    },
    {
        key: 'readerLetterSpacing',
        group: AP,
        label: 'Letter spacing',
        hint: 'How close the letters of the book text sit. Normal leaves the book\'s own spacing.',
        words: 'kerning tracking letter spacing characters tight wide dense',
        kind: 'select',
        options: [
            { value: 'tightest', text: 'Tightest' },
            { value: 'tighter', text: 'Tighter' },
            { value: 'tight', text: 'Tight' },
            { value: 'normal', text: 'Normal' },
            { value: 'wide', text: 'Wide' },
            { value: 'wider', text: 'Wider' },
        ],
        get: () => ReaderLetterSpacing.get(),
        set: (v) => ReaderLetterSpacing.set(String(v) as ReturnType<typeof ReaderLetterSpacing.get>),
    },
    {
        key: 'shelfLibraryPinsBox',
        group: AP,
        label: 'Library pins on the shelf',
        hint: 'A third section in the shelf flyout for the books pinned on the library page.',
        words: 'shelf flyout pinned library board section',
        kind: 'switch',
        get: () => ShelfLibraryPins.get(),
        set: (v) => ShelfLibraryPins.set(asBool(v)),
    },
    storedSwitch(
        {
            key: 'bookmarkGutterBox',
            group: AP,
            label: 'Bookmarks in the margin',
            hint: 'A flag beside the page with a line to its sentence, instead of the flag in the text.',
            words: 'bookmark gutter marker flag leader line bar',
        },
        BOOKMARK_GUTTER_KEY,
        { format: 'bit', fallback: false },
    ),
    storedSwitch(
        {
            key: 'marginLeadersBox',
            group: AP,
            label: 'Arrows from margin notes',
            hint: 'An arrow from each margin note to the line it was written about.',
            words: 'margin note leader line pointer arrow sentence',
        },
        MARGIN_LEADERS_KEY,
        { format: 'bit', fallback: true },
    ),
    storedSwitch(
        {
            key: 'marginNounsBox',
            group: AP,
            label: 'Names beside the text',
            hint: 'Each sentence’s proper nouns in the margin, level with the sentence, in light grey behind the notes.',
            words: 'margin names proper nouns people places who characters grey skim gutter',
        },
        MARGIN_NOUNS_KEY,
        { format: 'bit', fallback: false },
    ),
    {
        key: 'learnRailBox',
        group: AP,
        label: 'Learning rail',
        hint: 'Keep the Learn panel’s icon rail on the right edge.',
        words: `code definitions sidebar icons ${LEARN_RAIL_KEY}`,
        kind: 'switch',
        get: readLearnRail,
        set: (v) => setLearnRailSetting(asBool(v)),
    },
    {
        key: 'glanceBox',
        group: AP,
        label: 'Keep code & figures beside the text',
        hint: 'A column on the right holding the last few code listings and figures you read past, exactly as the book set them, newest at the foot. gg toggles it.',
        words: 'beside glance snippet listing image diagram figure pin companion column sticky follow explain',
        kind: 'switch',
        get: () => readGlanceSettings().enabled,
        set: (v) => setGlanceSetting('enabled', asBool(v)),
    },
    {
        key: 'glanceKeepInput',
        group: AP,
        label: 'Keep the last N beside the text',
        hint: 'How many recent listings and figures the beside column stacks before the oldest drops off the top.',
        words: 'beside glance how many stack cards count last four five history',
        kind: 'number',
        min: 1,
        max: MAX_KEEP,
        step: 1,
        get: () => readGlanceSettings().keep,
        set: (v) => setGlanceSetting('keep', asNum(v, readGlanceSettings().keep)),
    },
    {
        key: 'glanceHoldBox',
        group: AP,
        label: 'Hold what has gone past',
        hint: 'Keep each listing or figure beside the text until the kept count pushes it off the top, however far that is. Off, each drops after the sentence count below.',
        words: 'beside glance sticky persist keep until next replace',
        kind: 'switch',
        get: () => readGlanceSettings().hold,
        set: (v) => setGlanceSetting('hold', asBool(v)),
    },
    {
        key: 'glanceWindowInput',
        group: AP,
        label: 'Or keep it beside for',
        hint: 'With holding off, how many sentences after a listing or figure the column keeps holding that one.',
        words: 'beside glance sentences window distance how long five',
        kind: 'number',
        min: 1,
        max: 40,
        step: 1,
        get: () => readGlanceSettings().window,
        set: (v) => setGlanceSetting('window', asNum(v, readGlanceSettings().window)),
    },
    {
        key: 'glanceFloatBox',
        group: AP,
        label: 'Float the beside column',
        hint: 'Lay the code-and-figures column over the page’s right edge instead of taking width from the text.',
        words: 'beside glance overlay float over width flyout',
        kind: 'switch',
        get: () => readGlanceSettings().floating,
        set: (v) => setGlanceSetting('floating', asBool(v)),
    },
    {
        key: 'hideTimerToggle',
        group: AP,
        label: 'Hide timer',
        hint: 'Hide the listening clock in the transport bar; time is still tracked.',
        words: 'clock stopwatch listening',
        kind: 'switch',
        get: () => live.listen?.hidden ?? store.getBool('hide-listen-timer'),
        set: (v) => live.listen?.setHidden(asBool(v)),
    },
    {
        key: 'avatarStyleSelect',
        group: AP,
        label: 'Generated avatar style',
        hint: 'Drawing style for characters with no uploaded picture.',
        words: 'characters portraits faces',
        kind: 'select',
        options: AvatarStyle.OPTIONS.map((o) => ({ value: o.id, text: o.label })),
        get: () => AvatarStyle.get(),
        set(v) {
            AvatarStyle.set(String(v));
            AvatarStyle.refreshRendered();
            emitSetting('avatar-style', String(v));
        },
    },

    // -------------------------------------------------------------------- import
    {
        key: 'importConverter',
        group: 'Import',
        label: 'PDF import converter',
        hint: 'Reflow gives selectable, flowing text; Fixed keeps the exact page layout.',
        words: 'pdf convert pdftohtml pdf2htmlex layout',
        kind: 'select',
        options: [
            { value: 'pdftohtml', text: 'Reflow (pdftohtml) — selectable text' },
            { value: 'pdf2htmlex', text: 'Fixed layout (pdf2htmlEX) — exact page image' },
        ],
        get: () => importConverter ?? 'pdftohtml',
        set(v) {
            importConverter = String(v);
            void API.savePreferences({ importConverter: importConverter }).catch(() => undefined);
            emitSetting('importConverter', importConverter);
        },
    },

    // --------------------------------------------------------------------- debug
    displaySwitch(
        { key: 'debugHighlightCode', group: 'Debug', label: 'Highlight code snippets', hint: 'Paint every detected code sentence so the heuristic can be eyeballed.', words: 'detector test diagnose' },
        'debugHighlightCode',
    ),
    displaySwitch(
        { key: 'debugSentenceColors', group: 'Debug', label: 'Show sentence boundaries', hint: 'Colour each sentence in turn so over-merged ones stand out.', words: 'split splitter diagnose' },
        'debugSentenceColors',
    ),
    displaySwitch(
        { key: 'debugKeepBookStyles', group: 'Debug', label: 'Keep the book’s embedded styles', hint: 'Stop stripping the <style> block converted chapters carry.', words: 'css publisher raw' },
        'keepBookStyles',
    ),
];

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** The fields a query is matched against. Pure, so the scoring is testable without the owners. */
export type Searchable = Pick<SettingEntry, 'key' | 'group' | 'label' | 'hint' | 'words'>;

/**
 * Rows matching a query, best first. Every word has to appear somewhere in
 * the row — label, hint, group, the extra search words or the key — so
 * "code skip" and "skip code" find the same thing. Empty query: the rows as
 * given (catalogue order).
 */
export function searchSettings<T extends Searchable>(rows: T[], query: string): T[] {
    const q = (query || '').trim().toLowerCase();
    if (!q) return rows;
    const terms = q.split(/\s+/);
    const scored: { row: T; score: number }[] = [];
    for (const row of rows) {
        const label = row.label.toLowerCase();
        const hay = `${label} ${row.hint} ${row.group} ${row.words || ''} ${row.key}`.toLowerCase();
        if (!terms.every((t) => hay.includes(t))) continue;
        let score = 0;
        if (label.startsWith(q)) score += 100;
        if (label.includes(q)) score += 50;
        for (const t of terms) if (label.includes(t)) score += 10;
        scored.push({ row, score });
    }
    // Stable: ties keep catalogue order.
    return scored.sort((a, b) => b.score - a.score).map((s) => s.row);
}

/** The catalogue grouped in GROUP_ORDER (the unsearched view). */
export function groupSettings<T extends Searchable>(rows: T[]): { group: string; rows: T[] }[] {
    const out: { group: string; rows: T[] }[] = [];
    for (const group of GROUP_ORDER) {
        const inGroup = rows.filter((r) => r.group === group);
        if (inGroup.length) out.push({ group, rows: inGroup });
    }
    return out;
}

export function optionsOf(entry: SettingEntry): SettingOption[] {
    return typeof entry.options === 'function' ? entry.options() : (entry.options ?? []);
}
