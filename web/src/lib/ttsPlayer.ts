/**
 * TTSPlayer — the playback engine.
 *
 * A near-verbatim TypeScript port of public/js/tts-player.js. Deliberately
 * framework-agnostic: it owns one <audio> element, the sentence list, and all
 * playback settings, and reports out through callbacks. React wraps it in a
 * hook (useReader) and never mirrors its state into component state except
 * through those callbacks — the engine is the single source of truth for
 * what is playing.
 *
 * Three ways to make sound:
 *  - live TTS: one clip per sentence (or per voice segment) fetched from the
 *    TTS backend on demand
 *  - MP3: a single pre-rendered per-chapter track, seeked by a timestamps map
 *  - browser voice: the device's own speechSynthesis (no server; one voice)
 */

import { tts } from './config';
import { store } from './storage';
import type { Mp3Timestamps, Sentence } from './types';
import { appToast } from './toast';

/**
 * Why onSentenceChange fired: 'jump' when the listener asked for the sentence
 * (goTo), 'playback' when the reading arrived at it. Listeners that gate on
 * flow (slide-show mode parking at a section edge) must not gate a move the
 * reader made deliberately.
 */
export type SentenceChangeReason = 'jump' | 'playback';

export interface TTSPlayerOptions {
    ttsServerUrl?: string;
    preloadAhead?: number;
    onSentenceChange?: (index: number, sentence: Sentence | undefined, reason: SentenceChangeReason) => void;
    onPlayStateChange?: (isPlaying: boolean) => void;
    onProgressUpdate?: (current: number, total: number) => void;
    onChapterEnd?: (wasPlaying: boolean) => void;
    onError?: (err: unknown) => void;
    onServerError?: (msg: string) => void;
    /**
     * false: a secondary player (the second view) — it reads the saved
     * settings once but never writes them or a position back, so it cannot
     * overwrite the main player's voice, speeds or place. Default true.
     */
    persist?: boolean;
    /** Asked before each sentence playback reaches; true stops there (paused, cursor on it). */
    stopBefore?: (index: number) => boolean;
}

export type ReverbMode = 'off' | 'room' | 'hall';
export type ReverbPreset = Exclude<ReverbMode, 'off'>;
export type VolumeKind = 'master' | 'narrator' | 'character' | 'quote';

export interface PlayerSettings {
    browserVoice: boolean;
    browserVoiceName: string | null;
    serverSpeed: number;
    smoothSpeed: boolean;
    playbackSpeed: number;
    preloadEnabled: boolean;
    skipAttributions: boolean;
    skipCode: boolean;
    headingsOnly: boolean;
    skipNoRead: boolean;
    plainCode: boolean;
    skipUrls: boolean;
    shortenUrls: boolean;
    defaultVoice: string | null;
    quoteVoiceEnabled: boolean;
    quoteVoice: string | null;
    multivoiceEnabled: boolean;
    skipParens: boolean;
    skipCitations: boolean;
    quietParens: boolean;
    reverb: ReverbMode;
    reverbAmount: number;
    muted: boolean;
    masterVolume: number;
    narratorVolume: number;
    characterVolume: number;
    quoteVolume: number;
}

/**
 * Volume role of a clip: 'character' is a non-main voice (multivoice
 * assignment or per-quote override), 'quote' is the plain quotes voice on its
 * own slider, 'narrator' is everything else.
 */
export type Role = 'narrator' | 'character' | 'quote';

export interface Segment {
    text: string;
    voice: string | null;
    role: Role;
    volume: number;
}

interface QueuedClip {
    url: string;
    volume: number;
    role: Role;
}

interface ReverbGraph {
    ctx: AudioContext;
    dry: GainNode;
    conv: ConvolverNode;
    wet: GainNode;
    impulses: Partial<Record<ReverbPreset, AudioBuffer>>;
}

export class TTSPlayer {
    /** Pause at voice-change boundaries within a sentence, so the switch gets a breath. */
    static QUOTE_GAP_MS = 500;
    /** Science-article attribution: one word plus a year — (Collins 2023), (Meyer 2023a). */
    static CITATION_RE = /^\(\s*[A-Za-z][\w'’.-]*,?\s+(?:17|18|19|20)\d{2}[a-z]?\s*\)$/;
    /** Volume for parenthetical asides when quietParens is on. */
    static PAREN_VOLUME = 0.8;
    /**
     * Reverb presets (setReverb): the shape of the space. How much of it is
     * heard is the separate amount (setReverbAmount), 0–100.
     */
    static REVERB: Record<ReverbPreset, { decay: number; predelay: number }> = {
        room: { decay: 0.7, predelay: 0.008 },
        hall: { decay: 2.0, predelay: 0.025 },
    };
    /**
     * Wet level at amount 100. At the default 50 the tail sits well under the
     * voice — a little air, not an effect.
     */
    static REVERB_MAX_WET = 0.5;
    /**
     * How many sentences an unclosed quotation mark may carry the quotes voice
     * forward before it is treated as a stray mark.
     */
    static MAX_QUOTE_CARRY = 8;
    /** Characters of a URL kept when shortenUrls is on (scheme and www. dropped). */
    static SHORT_URL_CHARS = 6;

    options: Required<Omit<TTSPlayerOptions, 'persist' | 'stopBefore'>>;

    sentences: Sentence[] = [];
    elements: HTMLElement[] = [];
    currentIndex = 0;
    isPlaying = false;

    serverSpeed = 1;
    smoothSpeed = false;
    playbackSpeed = 1;
    preloadEnabled = false;
    skipAttributions = false;
    skipCode = false;
    /** Read only the section titles (sentences inside an h1–h6), passing over the body text. */
    headingsOnly = false;
    /**
     * Sentences the reader has been told never to read — a hand mark or a
     * "begins with" rule tags them `noRead`. On by default: a line put on that
     * list is meant to stay silent.
     */
    skipNoRead = true;
    /** Read code aloud with its punctuation stripped. */
    plainCode = false;
    skipUrls = false;
    shortenUrls = false;
    skipParens = false;
    skipCitations = false;
    quietParens = false;
    reverb: ReverbMode = 'off';
    reverbAmount = 50;

    bookId: string | null = null;
    chapterIndex = 0;
    ttsServerAvailable: boolean | null = null;
    /** Set when a voice engine (Kokoro) refused a clip; the health check then probes it too. */
    engineDown = false;
    private engineDownMessage = '';

    voiceAssignments: Record<string, string> = {};
    defaultVoice: string | null = null;
    quoteVoiceEnabled = false;
    quoteVoice: string | null = null;
    voiceOverrides: Record<number, string> = {};
    multivoiceEnabled = true;

    // Volume mixing (0..1 each): master scales everything; narrator scales
    // the main (narrator/default) voice; character scales non-main voices
    // (multivoice assignments, per-quote overrides); quote scales the plain
    // quotes voice. MP3 mode is a single pre-mixed track, so only master
    // applies there.
    masterVolume = 1;
    narratorVolume = 1;
    characterVolume = 1;
    quoteVolume = 1;
    muted = false;

    // Browser voice: speak with the device's own speechSynthesis voices (no
    // TTS server needed — handy on a phone). Single voice only.
    browserVoice = false;
    browserVoiceName: string | null = null;
    /**
     * The utterance being spoken. Kept referenced on purpose: Chrome garbage-
     * collects an unreferenced utterance mid-speech and never fires its end.
     */
    utterance: SpeechSynthesisUtterance | null = null;

    audio: HTMLAudioElement;

    // MP3 mode
    mp3Mode = false;
    mp3Url: string | null = null;
    mp3Timestamps: Mp3Timestamps | null = null;
    mp3SentenceMap: Record<number, { start: number; end: number }> = {};

    private currentClip: { role: Role; base: number } = { role: 'narrator', base: 1 };
    private segmentQueue: QueuedClip[] | null = null;
    private segmentGapTimer: ReturnType<typeof setTimeout> | null = null;
    private mp3TimeUpdateHandler: (() => void) | null = null;
    private preloadingSet = new Set<string>();
    /** Highest sentence index the preloader has already fetched up to. */
    private preloadedUpTo = -1;
    /** The breath between one sentence ending and the next starting. */
    private speakTimer: ReturnType<typeof setTimeout> | null = null;
    /** Guards stale utterance callbacks after speechSynthesis.cancel(). */
    private utterToken = 0;
    /** Web Audio graph, built the first time reverb is switched on. */
    private reverbGraph: ReverbGraph | null = null;
    private reverbWaiting = false;
    /** sentence.index → starts inside a quotation opened in an earlier sentence. */
    private quoteCarryMap: Record<number, boolean> = {};
    // Which sentence the clip in this.audio belongs to, and how far through a
    // multi-segment sentence it is — getSentenceProgress() needs both so the
    // bar never reads a finished clip against the next sentence's index.
    private clipIndex = -1;
    private segmentDone = 0;
    private segmentTotal = 1;

    private readonly persist: boolean;
    private readonly stopBefore: ((index: number) => boolean) | null;

    constructor(options: TTSPlayerOptions = {}) {
        this.options = {
            ttsServerUrl: options.ttsServerUrl ?? tts(''),
            preloadAhead: options.preloadAhead ?? 20,
            onSentenceChange: options.onSentenceChange ?? (() => {}),
            onPlayStateChange: options.onPlayStateChange ?? (() => {}),
            onProgressUpdate: options.onProgressUpdate ?? (() => {}),
            onChapterEnd: options.onChapterEnd ?? (() => {}),
            onError: options.onError ?? ((err) => console.error('TTS error:', err)),
            onServerError: options.onServerError ?? ((msg) => appToast(msg)),
        };
        this.persist = options.persist !== false;
        this.stopBefore = options.stopBefore ?? null;

        this.audio = new Audio();
        this.audio.playbackRate = this.playbackSpeed;
        this.audio.onended = () => this.onSpeechEnd();
        this.audio.onerror = (e) => {
            // Only a clip that was actually given to the element counts. The
            // src attribute is gone once stopSpeech has cleared it, and the
            // error the browser raises for that reset must not advance the
            // reader — that is how a jump used to land one sentence late.
            if (this.isPlaying && this.audio.getAttribute('src')) this.onSpeechError(e);
        };

        this.loadSettings();
        // muted lives on the <audio> element so it survives src swaps — set it
        // once here and only touch it again in setMuted().
        this.audio.muted = this.muted;
    }

    // ==================== Public API ====================

    setSentences(sentences: Sentence[], elements: HTMLElement[] = []) {
        this.sentences = sentences || [];
        this.elements = elements || [];
        this.quoteCarryMap = TTSPlayer.quoteCarry(this.sentences);

        const savedIndex = this.loadPosition();
        this.currentIndex = savedIndex !== null && savedIndex < this.sentences.length ? savedIndex : 0;

        this.updateProgress();
        this.preloadedUpTo = -1;
        if (this.preloadEnabled) this.preloadAhead(-1);
    }

    setBookInfo(bookId: string, chapterIndex: number) {
        this.bookId = bookId;
        this.chapterIndex = chapterIndex;
    }

    getCurrentIndex() {
        return this.currentIndex;
    }

    getTotalCount() {
        return this.sentences.length;
    }

    async play() {
        if (this.sentences.length === 0) return;
        // Reverb's AudioContext can only start from a user gesture; play is one.
        this.syncReverb();

        if (this.mp3Mode) {
            this.isPlaying = true;
            this.options.onPlayStateChange(true);
            this.audio.playbackRate = this.playbackSpeed;

            const sentence = this.sentences[this.currentIndex];
            if (sentence) {
                const ts = this.mp3SentenceMap[sentence.index];
                if (ts && Math.abs(this.audio.currentTime - ts.start) > 1) {
                    this.audio.currentTime = ts.start;
                }
            }
            void this.audio.play().catch((err) => this.options.onError(err));
            return;
        }

        if (this.browserVoice && hasSpeechSynthesis()) {
            this.isPlaying = true;
            this.options.onPlayStateChange(true);
            this.speak();
            return;
        }

        // A failed check is not remembered: the server may have come up since
        // (a restart takes a few seconds), so ask again on every play until it answers.
        if (this.ttsServerAvailable !== true) await this.checkTTSServer();
        if (this.ttsServerAvailable === false) {
            this.options.onServerError(
                this.engineDown
                    ? this.engineDownMessage
                    : `TTS Server at ${this.options.ttsServerUrl || 'the configured URL'} is not available. Please start the TTS server.`,
            );
            return;
        }

        this.isPlaying = true;
        this.options.onPlayStateChange(true);
        this.speak();
    }

    pause() {
        this.isPlaying = false;
        if (this.mp3Mode) this.audio.pause();
        else this.stopSpeech();
        this.savePosition();
        this.options.onPlayStateChange(false);
    }

    togglePlay() {
        if (this.isPlaying) this.pause();
        else void this.play();
    }

    stop() {
        this.pause();
        this.currentIndex = 0;
        this.updateProgress();
    }

    goTo(index: number) {
        if (index < 0 || index >= this.sentences.length) return;

        if (this.mp3Mode) {
            const wasPlaying = this.isPlaying;
            if (wasPlaying) this.audio.pause();
            this.mp3GoToSentence(index);
            this.savePosition();
            if (wasPlaying) void this.audio.play().catch(() => {});
            return;
        }

        const wasPlaying = this.isPlaying;
        this.stopSpeech();

        this.currentIndex = index;
        this.savePosition();
        this.updateProgress();
        this.options.onSentenceChange(index, this.sentences[index], 'jump');

        if (wasPlaying) {
            this.isPlaying = true;
            this.speak();
        }
    }

    next() {
        if (this.currentIndex < this.sentences.length - 1) this.goTo(this.currentIndex + 1);
        else this.options.onChapterEnd(this.isPlaying);
    }

    prev() {
        if (this.currentIndex > 0) this.goTo(this.currentIndex - 1);
    }

    setServerSpeed(speed: number) {
        this.serverSpeed = speed;
        this.saveSettings();
        if (this.isPlaying && !this.mp3Mode) {
            this.stopSpeech();
            this.speak();
        }
    }

    /**
     * "Smooth speed": high speeds are split server-side into a capped model
     * render plus a pitch-preserving time-stretch, so words don't run together.
     * Changing it re-fetches (different render + cache key).
     */
    setSmoothSpeed(enabled: boolean) {
        this.smoothSpeed = !!enabled;
        this.saveSettings();
        if (this.isPlaying && !this.mp3Mode) {
            this.stopSpeech();
            this.speak();
        }
    }

    setPlaybackSpeed(speed: number) {
        this.playbackSpeed = speed;
        this.audio.playbackRate = speed;
        this.saveSettings();
    }

    setPreloadEnabled(enabled: boolean) {
        this.preloadEnabled = enabled;
        this.saveSettings();
    }

    setSkipAttributions(enabled: boolean) {
        this.skipAttributions = enabled;
        this.saveSettings();
    }

    /** Skip code-snippet sentences. The two code modes are alternatives: this turns Plain code off. */
    setSkipCode(enabled: boolean) {
        this.skipCode = enabled;
        if (this.skipCode) this.plainCode = false;
        this.saveSettings();
    }

    /** Play only the section titles — every body sentence is passed over. */
    setHeadingsOnly(enabled: boolean) {
        this.headingsOnly = !!enabled;
        this.preloadedUpTo = this.currentIndex;
        this.markHeadingsOnly();
        this.saveSettings();
    }

    /** body.play-headings-only marks the titles that will be read (main player only). */
    private markHeadingsOnly() {
        if (!this.persist || typeof document === 'undefined') return;
        document.body.classList.toggle('play-headings-only', this.headingsOnly);
    }

    /** Skip the sentences marked "do not read". */
    setSkipNoRead(enabled: boolean) {
        this.skipNoRead = !!enabled;
        this.saveSettings();
    }

    /**
     * Read code snippets in plain form: the brackets and statement punctuation
     * come out, so a snippet is spoken as the words it is made of instead of a
     * stream of "open paren, close brace". Turning this on turns Skip code off.
     */
    setPlainCode(enabled: boolean) {
        this.plainCode = !!enabled;
        if (this.plainCode) this.skipCode = false;
        this.saveSettings();
    }

    /**
     * Strip the punctuation that carries structure for the eye but only noise
     * for the ear: brackets of every kind, and the statement terminators.
     *
     * Everything else is left alone on purpose. Commas and full stops shape
     * the phrasing TTS produces, and operators (=, +, ->) are usually the
     * point of the line being read.
     */
    plainCodeText(text: string) {
        return text
            .replace(/[(){}[\];:]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * Speak comment markers as words: a line comment opener and a block
     * comment opener become "comment", a block comment closer becomes
     * "end comment". The double slash inside a URL (https://) is left alone.
     */
    commentMarkerText(text: string) {
        return text
            .replace(/\/\*/g, ' comment ')
            .replace(/\*\//g, ' end comment ')
            .replace(/(^|[^:])\/\//g, '$1 comment ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * Mend words a publisher's line wrap broke in two. Reflowed EPUB/PDF text
     * keeps the typesetter's wrap hyphen (U+2010, and sometimes a soft hyphen)
     * followed by the space that used to be a line break: "necessitat‐ ing".
     * Read literally that comes out as two stuttered half-words, so the hyphen
     * and the space go and the word is spoken whole. Only the wrap glyphs are
     * touched; an ASCII hyphen with a space after it ("well - known", "x - y")
     * is ambiguous and left alone.
     */
    joinWrappedWords(text: string) {
        return text.replace(/(\p{L})[\u2010\u00ad]\s+(?=\p{L})/gu, '$1').replace(/\u00ad/g, '');
    }

    /** Text as it should be spoken, after the attribution, code and URL rewrites. */
    speechText(sentence: Sentence) {
        let text = this.skipAttributions && sentence.textForSpeech ? sentence.textForSpeech : sentence.text;
        if (text) text = this.joinWrappedWords(text);
        if (sentence.isCode && text) text = this.commentMarkerText(text);
        if (this.plainCode && sentence.isCode && text) text = this.plainCodeText(text);
        if (this.urlsNeedRewrite && text) text = this.replaceUrls(text);
        return text;
    }

    setSkipUrls(enabled: boolean) {
        this.skipUrls = enabled;
        this.saveSettings();
    }

    setShortenUrls(enabled: boolean) {
        this.shortenUrls = enabled;
        this.saveSettings();
    }

    get urlsNeedRewrite() {
        return this.shortenUrls || this.skipUrls;
    }

    setVoiceAssignments(assignments: Record<string, string>) {
        this.voiceAssignments = assignments || {};
    }

    setMultivoiceEnabled(enabled: boolean) {
        this.multivoiceEnabled = !!enabled;
        this.saveSettings();
    }

    setSkipParens(enabled: boolean) {
        this.skipParens = !!enabled;
        this.saveSettings();
    }

    setSkipCitations(enabled: boolean) {
        this.skipCitations = !!enabled;
        this.saveSettings();
    }

    setQuietParens(enabled: boolean) {
        this.quietParens = !!enabled;
        this.saveSettings();
    }

    /** Set one of the four volumes and apply it to whatever is playing. */
    setVolume(kind: VolumeKind, value: number) {
        const v = Math.min(1, Math.max(0, Number(value) || 0));
        if (kind === 'master') this.masterVolume = v;
        else if (kind === 'narrator') this.narratorVolume = v;
        else if (kind === 'character') this.characterVolume = v;
        else if (kind === 'quote') this.quoteVolume = v;
        this.applyLiveVolume();
        this.saveSettings();
    }

    /** Set master volume without persisting — used for the sleep-timer fade. */
    setMasterVolumeTransient(v: number) {
        this.masterVolume = Math.min(1, Math.max(0, v));
        this.applyLiveVolume();
    }

    private applyLiveVolume() {
        this.audio.volume = this.mp3Mode
            ? this.masterVolume
            : this.effectiveVolume(this.currentClip.role, this.currentClip.base);
    }

    // --- Reverb ----------------------------------------------------------------

    /**
     * Reverb on the voice: 'off', 'room' or 'hall'. Works on whatever
     * this.audio plays (live clips and MP3 mode), not on the device voice.
     * The Web Audio graph is only built the first time reverb is switched on,
     * so playback with reverb never used stays a plain <audio> element.
     */
    setReverb(mode: string) {
        this.reverb = isReverbPreset(mode) ? mode : 'off';
        this.saveSettings();
        this.syncReverb();
    }

    setReverbAmount(amount: number | string) {
        this.reverbAmount = Math.min(100, Math.max(0, Math.round(Number(amount) || 0)));
        this.saveSettings();
        this.syncReverb();
    }

    /**
     * Build the graph if reverb is on, then set the impulse and wet level.
     * Once built, the element stays routed through it for the page's life (a
     * media element can't be un-sourced); 'off' just mutes the wet path.
     */
    private syncReverb() {
        const preset = isReverbPreset(this.reverb) ? TTSPlayer.REVERB[this.reverb] : null;
        if (!this.reverbGraph) {
            if (!preset) return;
            if (typeof window === 'undefined') return;
            const Ctx =
                window.AudioContext ||
                (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (!Ctx) return;
            // Before the page has had a click or key, a new AudioContext
            // starts suspended — and routing the element into it would play
            // silence (e.g. auto-continue after a page load). Stay dry until
            // the first gesture, then build.
            const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
            if (activation && !activation.hasBeenActive) {
                if (!this.reverbWaiting) {
                    this.reverbWaiting = true;
                    const go = () => {
                        this.reverbWaiting = false;
                        for (const t of ['pointerdown', 'keydown']) document.removeEventListener(t, go, true);
                        this.syncReverb();
                    };
                    for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, go, true);
                }
                return;
            }
            try {
                const ctx = new Ctx();
                const src = ctx.createMediaElementSource(this.audio);
                const dry = ctx.createGain();
                const conv = ctx.createConvolver();
                const wet = ctx.createGain();
                src.connect(dry).connect(ctx.destination);
                src.connect(conv).connect(wet).connect(ctx.destination);
                this.reverbGraph = { ctx, dry, conv, wet, impulses: {} };
            } catch (err) {
                console.warn('Reverb unavailable:', err);
                return;
            }
        }
        const r = this.reverbGraph;
        if (r.ctx.state === 'suspended') void r.ctx.resume().catch(() => {});
        const now = r.ctx.currentTime;
        if (!preset || !isReverbPreset(this.reverb)) {
            r.wet.gain.setTargetAtTime(0, now, 0.05);
            r.dry.gain.setTargetAtTime(1, now, 0.05);
            return;
        }
        r.impulses[this.reverb] ||= TTSPlayer.makeImpulse(r.ctx, preset);
        r.conv.buffer = r.impulses[this.reverb]!;
        // Dry dips a touch as the wet rises, so turning it up adds space
        // rather than just loudness.
        const wet = (TTSPlayer.REVERB_MAX_WET * this.reverbAmount) / 100;
        r.wet.gain.setTargetAtTime(wet, now, 0.05);
        r.dry.gain.setTargetAtTime(1 - 0.4 * wet, now, 0.05);
    }

    /**
     * A synthetic impulse response: stereo noise after a short pre-delay,
     * decaying to -60 dB over `decay` seconds, and low-passed harder as it
     * fades (walls soak up the highs first) so the tail sounds warm, not hissy.
     */
    static makeImpulse(ctx: BaseAudioContext, { decay, predelay }: { decay: number; predelay: number }) {
        const rate = ctx.sampleRate;
        const pre = Math.round(predelay * rate);
        const len = pre + Math.round(decay * rate);
        const buf = ctx.createBuffer(2, len, rate);
        for (let ch = 0; ch < 2; ch++) {
            const d = buf.getChannelData(ch);
            let y = 0;
            for (let i = pre; i < len; i++) {
                const t = (i - pre) / rate;
                const env = Math.exp((-6.9 * t) / decay); // -60 dB at `decay`
                const a = 0.85 - 0.7 * Math.min(1, t / decay); // one-pole cutoff falls
                y += a * (Math.random() * 2 - 1 - y);
                d[i] = y * env;
            }
        }
        return buf;
    }

    // --- Mute ------------------------------------------------------------------

    setMuted(muted: boolean) {
        this.muted = !!muted;
        this.audio.muted = this.muted;
        this.saveSettings();
        // The transport bar's muted badge listens for this
        if (this.persist && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tts-muted-change', { detail: this.muted }));
    }

    toggleMuted() {
        this.setMuted(!this.muted);
        return this.muted;
    }

    /** master × role volume × per-clip base (the base carries quiet-parens). */
    private effectiveVolume(role: Role, base = 1) {
        const roleVolume =
            role === 'character' ? this.characterVolume : role === 'quote' ? this.quoteVolume : this.narratorVolume;
        return Math.min(1, Math.max(0, this.masterVolume * roleVolume * base));
    }

    setDefaultVoice(voiceId: string | null) {
        this.defaultVoice = voiceId || null;
        this.saveSettings();
    }

    getVoiceForSpeaker(speaker: string) {
        return this.voiceAssignments[speaker] || this.defaultVoice || null;
    }

    setQuoteVoiceEnabled(enabled: boolean) {
        this.quoteVoiceEnabled = !!enabled;
        this.saveSettings();
    }

    setQuoteVoice(voiceId: string | null) {
        this.quoteVoice = voiceId || null;
        this.saveSettings();
    }

    setVoiceOverrides(overrides: Record<number, string>) {
        this.voiceOverrides = overrides || {};
    }

    // --- Browser (Web Speech API) voice ------------------------------------------

    setBrowserVoice(enabled: boolean) {
        this.browserVoice = !!enabled;
        this.saveSettings();
        if (this.isPlaying) {
            const i = this.currentIndex;
            this.pause();
            this.currentIndex = i;
            void this.play();
        }
    }

    setBrowserVoiceName(name: string | null) {
        this.browserVoiceName = name || null;
        this.saveSettings();
    }

    static getBrowserVoices(): SpeechSynthesisVoice[] {
        return hasSpeechSynthesis() ? window.speechSynthesis.getVoices() : [];
    }

    private speakWithBrowser(text: string) {
        const synth = window.speechSynthesis;
        const token = ++this.utterToken;
        synth.cancel();
        const u = new SpeechSynthesisUtterance(text);
        const voice = this.browserVoiceName ? synth.getVoices().find((v) => v.name === this.browserVoiceName) : undefined;
        if (voice) {
            u.voice = voice;
            u.lang = voice.lang;
        }
        u.rate = Math.min(10, Math.max(0.1, this.serverSpeed * this.playbackSpeed));
        u.volume = this.muted ? 0 : this.effectiveVolume('narrator', 1);
        u.onend = () => {
            if (token !== this.utterToken || !this.isPlaying) return;
            this.advanceAndContinue();
        };
        u.onerror = (e) => {
            if (token !== this.utterToken || !this.isPlaying) return;
            if (e.error === 'interrupted' || e.error === 'canceled') return;
            this.onSpeechError(new Error('Browser voice: ' + e.error));
        };
        this.utterance = u;
        // Chrome needs a tick after cancel() before a new utterance starts reliably.
        setTimeout(() => {
            if (token === this.utterToken && this.isPlaying) synth.speak(u);
        }, 0);
    }

    // --- URL rewriting -------------------------------------------------------

    /**
     * Long URLs read aloud in full are unlistenable. Drop the scheme and the
     * www. every link shares, then keep just enough of what's left to tell one
     * link from another — "https://www.nytimes.com/2024/03/x" → "nytime".
     */
    private shortenUrl(url: string) {
        const bare = url.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
        return bare.slice(0, TTSPlayer.SHORT_URL_CHARS);
    }

    replaceUrls(text: string) {
        return text.replace(/\bhttps?:\/\/[^\s<>"')\]]+/gi, (url) => {
            // Sentence punctuation glued to the end of the match isn't part of
            // the link — keep it so the sentence still ends the way it reads.
            const trail = (url.match(/[.,;:!?]+$/) || [''])[0];
            const link = trail ? url.slice(0, -trail.length) : url;
            return (this.shortenUrls ? this.shortenUrl(link) : 'web link') + trail;
        });
    }

    // --- Segmentation --------------------------------------------------------

    /**
     * For each sentence, whether it begins inside a quotation opened in an
     * earlier sentence. The splitter cuts a multi-sentence quote into several
     * sentences, so only the first carries the opening mark; without this the
     * quotes voice would drop back to the narrator mid-speech. Curly quotes
     * pair exactly; a straight " toggles. An opener that is never closed is
     * abandoned after MAX_QUOTE_CARRY sentences so a typo cannot turn the rest
     * of the chapter into dialogue.
     */
    static quoteCarry(sentences: Sentence[]): Record<number, boolean> {
        const OPEN = '“«';
        const CLOSE = '”»';
        // Keyed by sentence.index (what speechSegments looks up), not by
        // array position — the two differ in every chapter but the first.
        const carry: Record<number, boolean> = {};
        let inQuote = false;
        let openedAt = -1;
        for (let i = 0; i < sentences.length; i++) {
            if (inQuote && i - openedAt > TTSPlayer.MAX_QUOTE_CARRY) inQuote = false;
            const key = sentences[i].index ?? i;
            carry[key] = inQuote;
            for (const ch of String(sentences[i].text || '')) {
                if (!inQuote && (ch === '"' || OPEN.includes(ch))) {
                    inQuote = true;
                    openedAt = i;
                } else if (inQuote && (ch === '"' || CLOSE.includes(ch))) {
                    inQuote = false;
                }
            }
        }
        return carry;
    }

    /**
     * Split a sentence into speech segments, each with its own voice.
     *
     * Quoted spans use: per-sentence override (Quotes panel) > the speaker's
     * multivoice assignment > the global quote voice. Narration between quotes
     * uses the narrator voice, so “Follow me,” said Clausewitz switches voice
     * mid-sentence. Parenthetical asides always use the narrator voice, and are
     * dropped entirely when skipParens is on.
     */
    speechSegments(sentence: Sentence, text: string): Segment[] {
        const speaker = sentence.speaker || 'Narrator';
        const override = this.voiceOverrides[sentence.index] || null;
        const assigned = this.multivoiceEnabled ? this.voiceAssignments[speaker] || null : null;
        const narratorVoice =
            (this.multivoiceEnabled && this.voiceAssignments['Narrator']) || this.defaultVoice || null;
        const quoteSpanVoice = override || assigned || (this.quoteVoiceEnabled ? this.quoteVoice : null);

        // Tokenize into narration / quote / paren runs
        const OPEN = '“«';
        const CLOSE = '”»';
        const runs: { text: string; kind: 'text' | 'quote' | 'paren' }[] = [];
        // Starts inside a quotation that opened in an earlier sentence?
        const carried = !!this.quoteCarryMap[sentence.index];
        let buf = '';
        let inQuote = carried;
        let parenDepth = 0;
        const flush = (kind: 'text' | 'quote' | 'paren') => {
            if (buf) runs.push({ text: buf, kind });
            buf = '';
        };
        for (const ch of text) {
            if (parenDepth === 0 && !inQuote && (ch === '"' || OPEN.includes(ch))) {
                flush('text');
                inQuote = true;
                buf += ch;
            } else if (parenDepth === 0 && inQuote && (ch === '"' || CLOSE.includes(ch))) {
                buf += ch;
                flush('quote');
                inQuote = false;
            } else if (!inQuote && ch === '(') {
                if (parenDepth === 0) flush('text');
                parenDepth++;
                buf += ch;
            } else if (!inQuote && ch === ')' && parenDepth > 0) {
                buf += ch;
                parenDepth--;
                if (parenDepth === 0) flush('paren');
            } else {
                buf += ch;
            }
        }
        // unpaired opener: rest of the sentence keeps that run's kind
        flush(inQuote ? 'quote' : parenDepth > 0 ? 'paren' : 'text');

        let kept = runs;
        if (this.skipParens) {
            const withoutParens = runs.filter((r) => r.kind !== 'paren');
            if (withoutParens.some((r) => /[A-Za-z0-9]/.test(r.text))) kept = withoutParens;
        } else if (this.skipCitations) {
            const withoutCites = runs.filter(
                (r) => r.kind !== 'paren' || !TTSPlayer.CITATION_RE.test(r.text.trim()),
            );
            if (withoutCites.some((r) => /[A-Za-z0-9]/.test(r.text))) kept = withoutCites;
        }

        const hasQuote = kept.some((r) => r.kind === 'quote');
        const narrationVoice = hasQuote ? narratorVoice : override || assigned || narratorVoice;
        // Volume role: 'character' when the segment is spoken by a non-main
        // voice (a whole-sentence assignment); 'narrator' otherwise.
        const narrationRole: Role = !hasQuote && (override || assigned) ? 'character' : 'narrator';
        // A quote read by a multivoice character/override is 'character'; one
        // read by the plain quotes voice is 'quote' (its own slider).
        const quoteRole: Role = override || assigned ? 'character' : quoteSpanVoice ? 'quote' : 'narrator';

        const voiced: Segment[] = kept.map((r) => ({
            text: r.text,
            voice:
                r.kind === 'quote'
                    ? quoteSpanVoice || narratorVoice
                    : r.kind === 'paren'
                      ? narratorVoice
                      : narrationVoice,
            role: r.kind === 'quote' ? quoteRole : r.kind === 'paren' ? 'narrator' : narrationRole,
            volume: r.kind === 'paren' && this.quietParens ? TTSPlayer.PAREN_VOLUME : 1,
        }));

        // Merge bare-punctuation fragments into their neighbour (so nothing is
        // dropped) and consecutive same-voice runs into one clip (fewer requests).
        const segments: Segment[] = [];
        for (const seg of voiced) {
            const prev = segments[segments.length - 1];
            if (
                prev &&
                ((prev.voice === seg.voice && prev.volume === seg.volume && prev.role === seg.role) ||
                    !/[A-Za-z0-9]/.test(seg.text))
            ) {
                prev.text += seg.text;
            } else {
                segments.push({ ...seg });
            }
        }
        if (segments.length > 1 && !/[A-Za-z0-9]/.test(segments[0].text)) {
            segments[1].text = segments[0].text + segments[1].text;
            segments.shift();
        }

        if (!segments.length) return [{ text, voice: narrationVoice, volume: 1, role: narrationRole }];
        return segments;
    }

    // ==================== MP3 Mode ====================

    enableMp3Mode(mp3Url: string, timestamps: Mp3Timestamps) {
        this.mp3Mode = true;
        this.mp3Url = mp3Url;
        this.mp3Timestamps = timestamps;

        this.mp3SentenceMap = {};
        for (const s of timestamps.sentences || []) this.mp3SentenceMap[s.index] = s;

        // A pre-mixed track, so master volume only.
        this.stopSpeech();
        this.audio.src = mp3Url;
        this.audio.volume = this.masterVolume;
        this.audio.load();
        this.audio.onended = null;
        this.setupMp3TimeTracking();
    }

    disableMp3Mode() {
        if (!this.mp3Mode) return;
        this.mp3Mode = false;
        this.mp3Url = null;
        this.mp3Timestamps = null;
        this.mp3SentenceMap = {};

        if (this.mp3TimeUpdateHandler) {
            this.audio.removeEventListener('timeupdate', this.mp3TimeUpdateHandler);
            this.mp3TimeUpdateHandler = null;
        }
        this.stopSpeech();
        this.audio.onended = () => this.onSpeechEnd();
    }

    isMp3Mode() {
        return this.mp3Mode;
    }

    getMp3Info() {
        if (!this.mp3Timestamps) return null;
        return {
            totalDuration: this.mp3Timestamps.totalDuration,
            sentenceCount: this.mp3Timestamps.sentenceCount,
            voiceId: this.mp3Timestamps.voiceId,
            generatedAt: this.mp3Timestamps.generatedAt,
        };
    }

    private setupMp3TimeTracking() {
        if (this.mp3TimeUpdateHandler) {
            this.audio.removeEventListener('timeupdate', this.mp3TimeUpdateHandler);
        }
        let lastReportedIndex = -1;

        this.mp3TimeUpdateHandler = () => {
            if (!this.mp3Mode || !this.isPlaying) return;
            const currentTime = this.audio.currentTime;

            for (let i = 0; i < this.sentences.length; i++) {
                const ts = this.mp3SentenceMap[this.sentences[i].index];
                if (ts && currentTime >= ts.start && currentTime < ts.end) {
                    if (i !== lastReportedIndex) {
                        lastReportedIndex = i;
                        this.currentIndex = i;
                        this.updateProgress();
                        this.options.onSentenceChange(i, this.sentences[i], 'playback');
                    }
                    break;
                }
            }

            if (this.mp3Timestamps && currentTime >= this.mp3Timestamps.totalDuration - 0.1) {
                const wasPlaying = this.isPlaying;
                this.isPlaying = false;
                this.options.onPlayStateChange(false);
                this.options.onChapterEnd(wasPlaying);
            }
        };

        this.audio.addEventListener('timeupdate', this.mp3TimeUpdateHandler);

        this.audio.onended = () => {
            if (this.mp3Mode) {
                const wasPlaying = this.isPlaying;
                this.isPlaying = false;
                this.options.onPlayStateChange(false);
                this.options.onChapterEnd(wasPlaying);
            } else {
                this.onSpeechEnd();
            }
        };
    }

    private mp3GoToSentence(index: number) {
        if (!this.mp3Mode || !this.mp3Timestamps) return false;
        const sentence = this.sentences[index];
        if (!sentence) return false;
        const ts = this.mp3SentenceMap[sentence.index];
        if (!ts) return false;

        this.audio.currentTime = ts.start;
        this.currentIndex = index;
        this.updateProgress();
        // Only ever reached from goTo, so this is a deliberate move.
        this.options.onSentenceChange(index, sentence, 'jump');
        return true;
    }

    /** How far through the current sentence's audio we are, 0..1. */
    getSentenceProgress(): number {
        if (this.mp3Mode) {
            const sentence = this.sentences[this.currentIndex];
            const ts = sentence && this.mp3SentenceMap[sentence.index];
            if (ts && ts.end > ts.start) {
                return Math.min(1, Math.max(0, (this.audio.currentTime - ts.start) / (ts.end - ts.start)));
            }
            return 0;
        }
        // The clip still loaded is the previous sentence's (index already
        // advanced, next clip not yet playing) or none at all: we are at the
        // start of this sentence, not the end of the last one.
        if (this.clipIndex !== this.currentIndex) return 0;
        const d = this.audio.duration;
        const frac = d > 0 && isFinite(d) ? Math.min(1, this.audio.currentTime / d) : 0;
        // A quoted sentence plays as several clips; each covers its share.
        const total = this.segmentTotal || 1;
        return Math.min(1, (this.segmentDone + frac) / total);
    }

    getSettings(): PlayerSettings {
        return {
            browserVoice: this.browserVoice,
            browserVoiceName: this.browserVoiceName,
            serverSpeed: this.serverSpeed,
            smoothSpeed: this.smoothSpeed,
            playbackSpeed: this.playbackSpeed,
            preloadEnabled: this.preloadEnabled,
            skipAttributions: this.skipAttributions,
            skipCode: this.skipCode,
            headingsOnly: this.headingsOnly,
            skipNoRead: this.skipNoRead,
            plainCode: this.plainCode,
            skipUrls: this.skipUrls,
            shortenUrls: this.shortenUrls,
            defaultVoice: this.defaultVoice,
            quoteVoiceEnabled: this.quoteVoiceEnabled,
            quoteVoice: this.quoteVoice,
            multivoiceEnabled: this.multivoiceEnabled,
            skipParens: this.skipParens,
            skipCitations: this.skipCitations,
            quietParens: this.quietParens,
            reverb: this.reverb,
            reverbAmount: this.reverbAmount,
            muted: this.muted,
            masterVolume: this.masterVolume,
            narratorVolume: this.narratorVolume,
            characterVolume: this.characterVolume,
            quoteVolume: this.quoteVolume,
        };
    }

    destroy() {
        this.isPlaying = false;
        this.stopSpeech();
        this.preloadingSet.clear();
        this.preloadedUpTo = -1;
        if (this.mp3TimeUpdateHandler) {
            this.audio.removeEventListener('timeupdate', this.mp3TimeUpdateHandler);
            this.mp3TimeUpdateHandler = null;
        }
        this.audio.onended = null;
        this.audio.onerror = null;
    }

    // ==================== Private ====================

    private loadSettings() {
        this.preloadEnabled = store.getBool('tts-preload');
        this.skipAttributions = store.getBool('tts-skip-attributions');
        this.skipCode = store.getBool('tts-skip-code');
        this.headingsOnly = store.getBool('tts-headings-only');
        this.markHeadingsOnly();
        // Unlike the others this one defaults on — see the field comment.
        this.skipNoRead = store.get('tts-skip-noread') !== 'false';
        this.plainCode = store.getBool('tts-plain-code');
        if (this.skipCode && this.plainCode) this.plainCode = false; // stale pair
        this.skipUrls = store.getBool('tts-skip-urls');
        this.shortenUrls = store.getBool('tts-shorten-urls');
        this.defaultVoice = store.get('tts-voice') || null;
        this.quoteVoiceEnabled = store.getBool('tts-quote-voice-enabled');
        this.quoteVoice = store.get('tts-quote-voice') || null;
        this.multivoiceEnabled = store.get('tts-multivoice-enabled') !== 'false';
        this.skipParens = store.getBool('tts-skip-parens');
        this.skipCitations = store.getBool('tts-skip-citations');
        this.quietParens = store.getBool('tts-quiet-parens');
        const savedReverb = store.get('tts-reverb');
        this.reverb = isReverbPreset(savedReverb) ? savedReverb : 'off';
        const savedReverbAmount = store.get('tts-reverb-amount');
        if (savedReverbAmount !== null) this.reverbAmount = Number(savedReverbAmount) || 0;
        this.muted = store.getBool('tts-muted');
        this.browserVoice = store.getBool('tts-browser-voice');
        this.browserVoiceName = store.get('tts-browser-voice-name') || null;
        this.serverSpeed = store.getNum('tts-server-speed', 1);
        this.smoothSpeed = store.getBool('tts-smooth-speed');
        this.playbackSpeed = store.getNum('tts-playback-speed', 1);
        this.audio.playbackRate = this.playbackSpeed;

        this.masterVolume = clamp01(store.getNum('tts-volume-master', 1));
        this.narratorVolume = clamp01(store.getNum('tts-volume-narrator', 1));
        this.characterVolume = clamp01(store.getNum('tts-volume-character', 1));
        this.quoteVolume = clamp01(store.getNum('tts-volume-quote', 1));
    }

    private saveSettings() {
        if (!this.persist) return;
        store.set('tts-preload', this.preloadEnabled);
        store.set('tts-skip-attributions', this.skipAttributions);
        store.set('tts-skip-code', this.skipCode);
        store.set('tts-headings-only', this.headingsOnly);
        store.set('tts-skip-noread', this.skipNoRead);
        store.set('tts-plain-code', this.plainCode);
        store.set('tts-skip-urls', this.skipUrls);
        store.set('tts-shorten-urls', this.shortenUrls);
        store.set('tts-server-speed', this.serverSpeed);
        store.set('tts-smooth-speed', this.smoothSpeed);
        store.set('tts-playback-speed', this.playbackSpeed);
        if (this.defaultVoice) store.set('tts-voice', this.defaultVoice);
        else store.remove('tts-voice');
        store.set('tts-quote-voice-enabled', this.quoteVoiceEnabled);
        store.set('tts-multivoice-enabled', this.multivoiceEnabled);
        store.set('tts-skip-parens', this.skipParens);
        store.set('tts-skip-citations', this.skipCitations);
        store.set('tts-quiet-parens', this.quietParens);
        store.set('tts-reverb', this.reverb);
        store.set('tts-reverb-amount', this.reverbAmount);
        store.set('tts-volume-master', this.masterVolume);
        store.set('tts-volume-narrator', this.narratorVolume);
        store.set('tts-volume-character', this.characterVolume);
        store.set('tts-volume-quote', this.quoteVolume);
        store.set('tts-muted', this.muted);
        store.set('tts-browser-voice', this.browserVoice);
        if (this.browserVoiceName) store.set('tts-browser-voice-name', this.browserVoiceName);
        else store.remove('tts-browser-voice-name');
        if (this.quoteVoice) store.set('tts-quote-voice', this.quoteVoice);
        else store.remove('tts-quote-voice');
    }

    /**
     * Is this sentence one playback should pass over? Both the run-skipping in
     * speak() and the preloader ask here, so the two cannot disagree about what
     * is about to be spoken.
     */
    private isSkippedSentence(sentence: Sentence | undefined) {
        if (!sentence) return false;
        if (this.headingsOnly && !sentence.heading) return true;
        if (this.skipCode && sentence.isCode) return true;
        if (this.skipNoRead && sentence.noRead) return true;
        return false;
    }

    /**
     * Will playback pass over the sentence at this index? The transport's
     * jumps ask, so a move backwards can land before a skipped run instead of
     * inside one — speak() only ever walks a run forwards, so a landing inside
     * a code block puts the reading straight back where it started.
     */
    isSkipped(index: number) {
        return this.isSkippedSentence(this.sentences[index]);
    }

    private speak() {
        if (!this.isPlaying || this.currentIndex >= this.sentences.length) {
            // Capture play state BEFORE clearing it, so onChapterEnd knows
            // whether to auto-continue into the next chapter.
            const wasPlaying = this.isPlaying;
            this.isPlaying = false;
            this.options.onPlayStateChange(false);
            this.options.onChapterEnd(wasPlaying);
            return;
        }

        // Skip over code snippets and "do not read" lines when enabled — jump
        // the whole run at once so a long block doesn't crawl by one line at a
        // time, and so a page of silenced preamble passes in one step.
        if (this.skipCode || this.skipNoRead || this.headingsOnly) {
            while (this.currentIndex < this.sentences.length && this.isSkippedSentence(this.sentences[this.currentIndex])) {
                this.currentIndex++;
            }
            if (this.currentIndex >= this.sentences.length) {
                this.isPlaying = false;
                this.options.onPlayStateChange(false);
                this.options.onChapterEnd(true); // was playing — the skip ran mid-playback
                return;
            }
            this.updateProgress();
        }

        const sentence = this.sentences[this.currentIndex];
        if (!sentence) {
            this.advanceAndContinue();
            return;
        }

        const text = this.speechText(sentence);
        if (!text || text.trim().length < 2) {
            this.advanceAndContinue();
            return;
        }

        this.updateProgress();
        if (this.stopBefore?.(this.currentIndex)) {
            this.isPlaying = false;
            this.options.onPlayStateChange(false);
            return;
        }
        this.options.onSentenceChange(this.currentIndex, sentence, 'playback');

        if (this.browserVoice && hasSpeechSynthesis()) {
            this.speakWithBrowser(text);
            return;
        }

        const segments = this.speechSegments(sentence, text);
        if (segments.length > 1) void this.speakSegments(segments);
        else void this.speakWithTTSServer(segments[0].text, segments[0].voice, segments[0].volume, segments[0].role);

        this.preloadAhead(this.currentIndex);
    }

    private ttsUrl(text: string, voice: string | null) {
        const params = new URLSearchParams({
            text,
            speed: String(this.serverSpeed),
            format: 'mp3',
            useCache: 'true',
        });
        if (this.smoothSpeed) params.append('smoothSpeed', '1');
        if (voice) params.append('voice', voice);
        return `${this.options.ttsServerUrl}/api/tts?${params}`;
    }

    private async fetchTTSBlob(text: string, voice: string | null = null) {
        const response = await fetch(this.ttsUrl(text, voice));
        if (!response.ok) {
            const body = (await response.json().catch(() => null)) as { error?: string; code?: string } | null;
            if (body?.code === 'engine_down') throw new EngineDownError(body.error || 'A voice engine is not running.');
            throw new Error(`TTS Server error: ${response.status}`);
        }
        return response.blob();
    }

    private playBlobUrl(url: string, volume = 1, role: Role = 'narrator') {
        if (this.audio.src && this.audio.src.startsWith('blob:')) URL.revokeObjectURL(this.audio.src);
        this.currentClip = { role, base: volume };
        this.clipIndex = this.currentIndex;
        this.segmentDone = 0;
        this.segmentTotal = 1;
        this.audio.src = url;
        this.audio.playbackRate = this.playbackSpeed;
        this.audio.volume = this.effectiveVolume(role, volume);
        void this.audio.play().catch(() => {});
    }

    private async speakWithTTSServer(text: string, voice: string | null, volume = 1, role: Role = 'narrator') {
        const mySentence = this.currentIndex;
        try {
            const blob = await this.fetchTTSBlob(text, voice);
            // Paused or skipped while the clip was in flight — playing it now
            // would speak over a stopped reader (see speakSegments, same guard)
            if (!this.isPlaying || this.currentIndex !== mySentence) return;
            this.playBlobUrl(URL.createObjectURL(blob), volume, role);
        } catch (err) {
            if (err instanceof EngineDownError) this.onEngineDown(err.message);
            else this.onSpeechError(err);
        }
    }

    /**
     * Multi-voice sentence: fetch every segment's clip in parallel, play the
     * first, queue the rest — onSpeechEnd chains through the queue before
     * advancing to the next sentence.
     */
    private async speakSegments(segments: Segment[]) {
        const mySentence = this.currentIndex;
        try {
            const blobs = await Promise.all(segments.map((s) => this.fetchTTSBlob(s.text, s.voice)));
            // A skip/pause happened while fetching — discard
            if (!this.isPlaying || this.currentIndex !== mySentence) return;

            const clips: QueuedClip[] = blobs.map((b, i) => ({
                url: URL.createObjectURL(b),
                volume: segments[i].volume,
                role: segments[i].role,
            }));
            this.segmentQueue = clips.slice(1);
            this.playBlobUrl(clips[0].url, clips[0].volume, clips[0].role);
            this.segmentTotal = clips.length;
        } catch (err) {
            if (err instanceof EngineDownError) this.onEngineDown(err.message);
            else this.onSpeechError(err);
        }
    }

    private clearSegmentQueue() {
        if (this.segmentGapTimer) {
            clearTimeout(this.segmentGapTimer);
            this.segmentGapTimer = null;
        }
        if (this.segmentQueue) {
            this.segmentQueue.forEach((c) => URL.revokeObjectURL(c.url));
            this.segmentQueue = null;
        }
    }

    private stopSpeech() {
        this.utterToken++;
        if (hasSpeechSynthesis()) window.speechSynthesis.cancel();
        // A sentence that had just ended was about to start the next one;
        // whoever is stopping speech gets to say what plays instead.
        if (this.speakTimer) {
            clearTimeout(this.speakTimer);
            this.speakTimer = null;
        }
        this.clearSegmentQueue();
        this.audio.pause();
        this.audio.currentTime = 0;
        if (this.audio.src && this.audio.src.startsWith('blob:')) URL.revokeObjectURL(this.audio.src);
        // Drop the source rather than setting it to '': an empty src makes the
        // element try to load the page URL as media and fire `error` for it.
        this.audio.removeAttribute('src');
        this.audio.load();
        this.clipIndex = -1;
    }

    private onSpeechEnd() {
        if (this.audio.src && this.audio.src.startsWith('blob:')) URL.revokeObjectURL(this.audio.src);

        // More segments of this sentence queued — play the next after a short
        // breath, so the voice change around quoted words doesn't jar.
        if (this.segmentQueue && this.segmentQueue.length > 0) {
            const clip = this.segmentQueue.shift()!;
            this.segmentGapTimer = setTimeout(() => {
                this.segmentGapTimer = null;
                if (!this.isPlaying) {
                    URL.revokeObjectURL(clip.url);
                    return;
                }
                this.currentClip = { role: clip.role, base: clip.volume };
                this.segmentDone++;
                this.audio.src = clip.url;
                this.audio.playbackRate = this.playbackSpeed;
                this.audio.volume = this.effectiveVolume(clip.role, clip.volume);
                void this.audio.play().catch(() => {});
            }, TTSPlayer.QUOTE_GAP_MS);
            return;
        }
        this.segmentQueue = null;
        this.advanceAndContinue();
    }

    /**
     * The voice engine for this clip is not running. Skipping on would fail
     * every sentence in turn, so stop where we are and say why.
     */
    private onEngineDown(message: string) {
        this.engineDown = true;
        this.engineDownMessage = message;
        this.ttsServerAvailable = false;
        this.isPlaying = false;
        this.stopSpeech();
        this.options.onPlayStateChange(false);
        this.options.onServerError(message);
    }

    private onSpeechError(err: unknown) {
        this.options.onError(err);
        this.advanceAndContinue();
    }

    private advanceAndContinue() {
        this.currentIndex++;
        this.updateProgress();
        if (this.isPlaying) {
            if (this.speakTimer) clearTimeout(this.speakTimer);
            this.speakTimer = setTimeout(() => {
                this.speakTimer = null;
                this.speak();
            }, 100);
        }
    }

    private updateProgress() {
        this.options.onProgressUpdate(this.currentIndex, this.sentences.length);
    }

    private preloadAhead(fromIndex: number) {
        if (!this.preloadEnabled) return;

        // Refill in bursts, not one sentence per advance: only fetch when the
        // buffered run ahead of the cursor has drained below half, then top
        // it back up to preloadAhead. Keeps the GPU idle between bursts.
        const ahead = this.options.preloadAhead;
        const buffered = this.preloadedUpTo - fromIndex;
        if (fromIndex >= 0 && buffered >= Math.ceil(ahead / 2)) return;
        const start = Math.max(fromIndex + 1, this.preloadedUpTo + 1);
        const end = fromIndex + ahead;
        this.preloadedUpTo = Math.min(end, this.sentences.length - 1);

        for (let idx = start; idx <= end; idx++) {
            if (idx >= this.sentences.length) break;

            const sentence = this.sentences[idx];
            if (!sentence) continue;
            if (this.isSkippedSentence(sentence)) continue;

            const text = this.speechText(sentence);
            if (!text || text.trim().length < 2) continue;

            // Preload every segment the sentence will be spoken as, so
            // segmented playback hits the server cache.
            this.speechSegments(sentence, text).forEach((seg, segIdx) => {
                const cacheKey = `${idx}.${segIdx}-${this.serverSpeed}${this.smoothSpeed ? 's' : ''}-${seg.voice || 'default'}`;
                if (this.preloadingSet.has(cacheKey)) return;
                this.preloadingSet.add(cacheKey);
                fetch(this.ttsUrl(seg.text, seg.voice))
                    .catch(() => {})
                    .finally(() => this.preloadingSet.delete(cacheKey));
            });
        }
    }

    private savePosition() {
        if (!this.bookId || !this.persist) return;
        store.setJSON(`tts-position-${this.bookId}`, {
            chapterIndex: this.chapterIndex,
            sentenceIndex: this.currentIndex,
            timestamp: Date.now(),
        });
    }

    private loadPosition(): number | null {
        if (!this.bookId || !this.persist) return null;
        const data = store.getJSON<{ chapterIndex?: number; sentenceIndex?: number } | null>(
            `tts-position-${this.bookId}`,
            null,
        );
        if (data && data.chapterIndex === this.chapterIndex) return data.sentenceIndex ?? null;
        return null;
    }

    async checkTTSServer(): Promise<boolean> {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 3000);
            const probe = this.engineDown ? '?probe=1' : '';
            const response = await fetch(`${this.options.ttsServerUrl}/api/health${probe}`, { signal: controller.signal });
            clearTimeout(timeoutId);
            let ok = response.ok;
            if (ok && this.engineDown) {
                const info = (await response.json().catch(() => null)) as { engines?: { enabled: boolean; up?: boolean }[] } | null;
                ok = !!info?.engines?.every((e) => !e.enabled || e.up !== false);
                if (ok) this.engineDown = false;
            }
            this.ttsServerAvailable = ok;
            return ok;
        } catch {
            this.ttsServerAvailable = false;
            return false;
        }
    }
}

/** The TTS server answered, but the engine behind the requested voice did not (HTTP 503 engine_down). */
class EngineDownError extends Error {}

function clamp01(n: number) {
    return Math.min(1, Math.max(0, n));
}

function isReverbPreset(mode: string | null | undefined): mode is ReverbPreset {
    return mode === 'room' || mode === 'hall';
}

function hasSpeechSynthesis() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && !!window.speechSynthesis;
}
