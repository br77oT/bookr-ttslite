// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { TTSPlayer } from './ttsPlayer';
import type { Sentence } from './types';

const s = (text: string, extra: Partial<Sentence> = {}): Sentence => ({ index: 0, text, ...extra });

function player() {
    localStorage.clear();
    return new TTSPlayer();
}

describe('speechSegments', () => {
    it('speaks a quote-free sentence as one segment in the narrator voice', () => {
        const p = player();
        p.setDefaultVoice('narrator-voice');
        const segs = p.speechSegments(s('The ship drifted at the edge of the debris field.'), 'The ship drifted at the edge of the debris field.');
        expect(segs).toHaveLength(1);
        expect(segs[0].voice).toBe('narrator-voice');
        expect(segs[0].role).toBe('narrator');
    });

    it('switches voice mid-sentence around a quotation', () => {
        const p = player();
        p.setDefaultVoice('narrator-voice');
        p.setQuoteVoiceEnabled(true);
        p.setQuoteVoice('quote-voice');
        const text = '“Follow me,” said Clausewitz.';
        const segs = p.speechSegments(s(text), text);

        expect(segs.map((x) => x.voice)).toEqual(['quote-voice', 'narrator-voice']);
        // The plain quotes voice has its own slider: role 'quote', not 'character'.
        expect(segs.map((x) => x.role)).toEqual(['quote', 'narrator']);
        // Nothing is dropped: the segments still reconstruct the sentence.
        expect(segs.map((x) => x.text).join('')).toBe(text);
    });

    it('prefers a per-quote override over the speaker assignment', () => {
        const p = player();
        p.setDefaultVoice('narrator-voice');
        p.setVoiceAssignments({ Vega: 'vega-voice' });
        p.setVoiceOverrides({ 7: 'override-voice' });
        const text = '“There it is again,” she said.';
        const segs = p.speechSegments(s(text, { index: 7, speaker: 'Vega' }), text);
        expect(segs[0].voice).toBe('override-voice');
    });

    it('uses the character voice for a whole sentence with no quote marks', () => {
        const p = player();
        p.setDefaultVoice('narrator-voice');
        p.setVoiceAssignments({ Moss: 'moss-voice' });
        const text = 'It is a distress beacon.';
        const segs = p.speechSegments(s(text, { speaker: 'Moss' }), text);
        expect(segs).toHaveLength(1);
        expect(segs[0].voice).toBe('moss-voice');
        expect(segs[0].role).toBe('character');
    });

    it('ignores voice assignments while multivoice is off', () => {
        const p = player();
        p.setDefaultVoice('narrator-voice');
        p.setVoiceAssignments({ Moss: 'moss-voice' });
        p.setMultivoiceEnabled(false);
        const segs = p.speechSegments(s('It is a distress beacon.', { speaker: 'Moss' }), 'It is a distress beacon.');
        expect(segs[0].voice).toBe('narrator-voice');
    });

    it('drops parentheticals when skipParens is on', () => {
        const p = player();
        const text = 'The result was decisive (see the appendix).';
        expect(p.speechSegments(s(text), text).map((x) => x.text).join('')).toBe(text);
        p.setSkipParens(true);
        expect(p.speechSegments(s(text), text).map((x) => x.text).join('')).toBe('The result was decisive .');
    });

    it('skipCitations drops only "(Name 2023)"-style attributions', () => {
        const p = player();
        p.setSkipCitations(true);
        const cite = 'Growth slowed sharply (Collins 1998).';
        const aside = 'Growth slowed sharply (though not everywhere).';
        expect(p.speechSegments(s(cite), cite).map((x) => x.text).join('')).toBe('Growth slowed sharply .');
        expect(p.speechSegments(s(aside), aside).map((x) => x.text).join('')).toBe(aside);
    });

    it('never drops every speakable run', () => {
        const p = player();
        p.setSkipParens(true);
        const text = '(Collins 1998)';
        // Nothing speakable would remain, so the paren is kept.
        expect(p.speechSegments(s(text), text).map((x) => x.text).join('')).toBe(text);
    });

    it('reads parentheticals quietly rather than dropping them', () => {
        const p = player();
        p.setQuietParens(true);
        const text = 'The result was decisive (see the appendix).';
        const segs = p.speechSegments(s(text), text);
        expect(segs.some((x) => x.volume === TTSPlayer.PAREN_VOLUME)).toBe(true);
    });
});

describe('URL rewriting', () => {
    it('replaces links with "web link" and keeps sentence punctuation', () => {
        const p = player();
        p.setSkipUrls(true);
        expect(p.replaceUrls('See https://example.com/a/b.')).toBe('See web link.');
    });

    it('shortens links to a recognisable stub', () => {
        const p = player();
        p.setShortenUrls(true);
        expect(p.replaceUrls('See https://www.nytimes.com/2024/03/x')).toBe('See nytime');
    });

    it('shortening wins over "web link" when both are on', () => {
        const p = player();
        p.setSkipUrls(true);
        p.setShortenUrls(true);
        expect(p.replaceUrls('https://www.nytimes.com/x')).toBe('nytime');
    });
});

describe('settings persistence', () => {
    beforeEach(() => localStorage.clear());

    it('round-trips through localStorage', () => {
        const a = player();
        a.setServerSpeed(1.5);
        a.setPlaybackSpeed(2);
        a.setSkipAttributions(true);
        a.setVolume('narrator', 0.4);
        a.setDefaultVoice('en_GB-alba-medium');

        const b = new TTSPlayer();
        expect(b.getSettings()).toMatchObject({
            serverSpeed: 1.5,
            playbackSpeed: 2,
            skipAttributions: true,
            narratorVolume: 0.4,
            defaultVoice: 'en_GB-alba-medium',
        });
    });

    it('clamps volumes to 0..1', () => {
        const p = player();
        p.setVolume('master', 5);
        p.setVolume('character', -2);
        expect(p.getSettings().masterVolume).toBe(1);
        expect(p.getSettings().characterVolume).toBe(0);
    });
});

describe('MP3 mode', () => {
    it('maps sentence indices to timestamps and reports fractional progress', () => {
        const p = player();
        p.setSentences([s('one', { index: 4 }), s('two', { index: 5 })]);
        p.enableMp3Mode('/library/x/audio_0.mp3', {
            totalDuration: 20,
            sentences: [
                { index: 4, start: 0, end: 10 },
                { index: 5, start: 10, end: 20 },
            ],
        });
        expect(p.isMp3Mode()).toBe(true);
        // jsdom has no media pipeline, so currentTime stays 0 — the map itself
        // is what matters here.
        expect(p.mp3SentenceMap[5].start).toBe(10);
        expect(p.getSentenceProgress()).toBe(0);

        p.disableMp3Mode();
        expect(p.isMp3Mode()).toBe(false);
    });
});

describe('quoteCarry', () => {
    it('carries an open quotation into the following sentences until it closes', () => {
        const sents = [
            s('“We leave at dawn.', { index: 10 }),
            s('Pack light.', { index: 11 }),
            s('And tell no one.”', { index: 12 }),
            s('She nodded.', { index: 13 }),
        ];
        expect(TTSPlayer.quoteCarry(sents)).toEqual({ 10: false, 11: true, 12: true, 13: false });
    });

    it('is keyed by sentence.index, not array position', () => {
        const carry = TTSPlayer.quoteCarry([s('“Open', { index: 40 }), s('still open', { index: 41 })]);
        expect(carry[41]).toBe(true);
        expect(carry[1]).toBeUndefined();
    });

    it('treats a straight " as a toggle and curly quotes as a pair', () => {
        const carry = TTSPlayer.quoteCarry([s('"One', { index: 0 }), s('two"', { index: 1 }), s('three', { index: 2 })]);
        expect(carry).toEqual({ 0: false, 1: true, 2: false });
    });

    it('abandons an unclosed opener after MAX_QUOTE_CARRY sentences', () => {
        const sents = [s('“Never closed', { index: 0 })];
        for (let i = 1; i <= TTSPlayer.MAX_QUOTE_CARRY + 2; i++) sents.push(s(`line ${i}`, { index: i }));
        const carry = TTSPlayer.quoteCarry(sents);
        expect(carry[TTSPlayer.MAX_QUOTE_CARRY]).toBe(true);
        expect(carry[TTSPlayer.MAX_QUOTE_CARRY + 1]).toBe(false);
        expect(carry[TTSPlayer.MAX_QUOTE_CARRY + 2]).toBe(false);
    });

    it('keeps the quotes voice for a sentence that starts mid-quotation', () => {
        const p = player();
        p.setDefaultVoice('narrator-voice');
        p.setQuoteVoiceEnabled(true);
        p.setQuoteVoice('quote-voice');
        const sents = [s('“We leave at dawn.', { index: 0 }), s('Tell no one,” she said.', { index: 1 })];
        p.setSentences(sents);
        const segs = p.speechSegments(sents[1], sents[1].text);
        expect(segs.map((x) => x.voice)).toEqual(['quote-voice', 'narrator-voice']);
        expect(segs[0].role).toBe('quote');
        expect(segs.map((x) => x.text).join('')).toBe(sents[1].text);
    });
});

describe('volume roles', () => {
    it('gives a quote read by a multivoice character the character role', () => {
        const p = player();
        p.setDefaultVoice('narrator-voice');
        p.setVoiceAssignments({ Vega: 'vega-voice' });
        const text = '“There it is again,” she said.';
        const segs = p.speechSegments(s(text, { index: 3, speaker: 'Vega' }), text);
        expect(segs[0].role).toBe('character');
    });

    it('accepts the quote volume and persists it', () => {
        const p = player();
        p.setVolume('quote', 0.3);
        expect(p.getSettings().quoteVolume).toBe(0.3);
        expect(new TTSPlayer().getSettings().quoteVolume).toBe(0.3);
    });
});

describe('isSkipped', () => {
    it('skips "do not read" sentences by default', () => {
        const p = player();
        p.setSentences([s('read me', { index: 0 }), s('silence', { index: 1, noRead: true, noReadWhy: 'manual' })]);
        expect(p.getSettings().skipNoRead).toBe(true);
        expect(p.isSkipped(0)).toBe(false);
        expect(p.isSkipped(1)).toBe(true);
        expect(p.isSkipped(99)).toBe(false);
    });

    it('reads them again once skipNoRead is off', () => {
        const p = player();
        p.setSentences([s('silence', { index: 0, noRead: true })]);
        p.setSkipNoRead(false);
        expect(p.isSkipped(0)).toBe(false);
        // Stored as the literal 'false' so the "!== false" default read holds.
        expect(localStorage.getItem('tts-skip-noread')).toBe('false');
        expect(new TTSPlayer().getSettings().skipNoRead).toBe(false);
    });

    it('skips code only while skipCode is on', () => {
        const p = player();
        p.setSentences([s('x = 1', { index: 0, isCode: true })]);
        expect(p.isSkipped(0)).toBe(false);
        p.setSkipCode(true);
        expect(p.isSkipped(0)).toBe(true);
    });
});

describe('wrap hyphens', () => {
    it('joinWrappedWords mends a word split by a typesetter wrap hyphen', () => {
        const p = player();
        expect(p.joinWrappedWords('order, necessitat\u2010 ing data')).toBe('order, necessitating data');
        expect(p.joinWrappedWords('new tech\u2010\n nologies')).toBe('new technologies');
        expect(p.joinWrappedWords('soft\u00ad ware and soft\u00adware')).toBe('software and software');
        // A real hyphenated compound keeps its hyphen, as does an ASCII one.
        expect(p.joinWrappedWords('well\u2010known')).toBe('well\u2010known');
        expect(p.joinWrappedWords('well- known')).toBe('well- known');
        expect(p.joinWrappedWords('x\u2010 1')).toBe('x\u2010 1');
    });

    it('speechText speaks the mended word', () => {
        const p = player();
        expect(p.speechText(s('Transformers use encodings, necessitat\u2010 ing data preparation.'))).toBe(
            'Transformers use encodings, necessitating data preparation.',
        );
    });
});

describe('code reading', () => {
    it('plainCodeText strips brackets and terminators but keeps operators', () => {
        const p = player();
        expect(p.plainCodeText('if (a) { return b[0]; }')).toBe('if a return b 0');
        expect(p.plainCodeText('x = a + b -> c')).toBe('x = a + b -> c');
    });

    it('commentMarkerText speaks comment markers and leaves URLs alone', () => {
        const p = player();
        expect(p.commentMarkerText('// note')).toBe('comment note');
        expect(p.commentMarkerText('/* a */ b')).toBe('comment a end comment b');
        expect(p.commentMarkerText('see https://x.io')).toBe('see https://x.io');
    });

    it('speechText applies attribution, comment markers, plain code and URL rewrites in order', () => {
        const p = player();
        const code = s('// see https://example.com/a;', { index: 0, isCode: true });
        expect(p.speechText(code)).toBe('comment see https://example.com/a;');
        p.setSkipUrls(true);
        expect(p.speechText(code)).toBe('comment see web link;');
        p.setSkipUrls(false);
        p.setPlainCode(true);
        expect(p.speechText(s('if (ok) { run(); }', { index: 3, isCode: true }))).toBe('if ok run');
        // Plain code runs before the URL rewrite, so a link inside a snippet
        // loses its colon first and is then read as-is (original order).
        p.setSkipUrls(true);
        expect(p.speechText(code)).toBe('comment see https //example.com/a');

        const prose = s('“Go,” he said.', { index: 1, textForSpeech: '“Go,”' });
        expect(p.speechText(prose)).toBe('“Go,” he said.');
        p.setSkipAttributions(true);
        expect(p.speechText(prose)).toBe('“Go,”');
        // Comment markers only apply to code sentences.
        expect(p.speechText(s('// not code', { index: 2 }))).toBe('// not code');
    });

    it('skipCode and plainCode are mutually exclusive', () => {
        const p = player();
        p.setSkipCode(true);
        p.setPlainCode(true);
        expect(p.getSettings()).toMatchObject({ skipCode: false, plainCode: true });
        p.setSkipCode(true);
        expect(p.getSettings()).toMatchObject({ skipCode: true, plainCode: false });
    });

    it('repairs a stale pair on load', () => {
        localStorage.clear();
        localStorage.setItem('tts-skip-code', 'true');
        localStorage.setItem('tts-plain-code', 'true');
        expect(new TTSPlayer().getSettings()).toMatchObject({ skipCode: true, plainCode: false });
    });
});

describe('segment-aware sentence progress', () => {
    it('reads 0 while the loaded clip belongs to another sentence, then shares out the segments', () => {
        const p = player();
        p.setSentences([s('one', { index: 0 }), s('two', { index: 1 })]);
        Object.defineProperty(p.audio, 'duration', { configurable: true, get: () => 10 });
        let t = 5;
        Object.defineProperty(p.audio, 'currentTime', { configurable: true, get: () => t, set: (v: number) => (t = v) });
        const priv = p as unknown as { clipIndex: number; segmentDone: number; segmentTotal: number };

        expect(p.getSentenceProgress()).toBe(0); // nothing loaded yet

        priv.clipIndex = 0;
        priv.segmentDone = 0;
        priv.segmentTotal = 1;
        expect(p.getSentenceProgress()).toBeCloseTo(0.5);

        priv.segmentTotal = 3;
        priv.segmentDone = 2;
        expect(p.getSentenceProgress()).toBeCloseTo(2.5 / 3);

        // Index advanced, next clip not yet playing: start of the new sentence.
        p.currentIndex = 1;
        expect(p.getSentenceProgress()).toBe(0);
    });
});

describe('new settings persistence', () => {
    beforeEach(() => localStorage.clear());

    it('round-trips browser voice, reverb and the no-read skip', () => {
        const a = player();
        a.setBrowserVoice(true);
        a.setBrowserVoiceName('Daniel');
        a.setReverb('hall');
        a.setReverbAmount(72.4);
        a.setSkipNoRead(false);
        expect(new TTSPlayer().getSettings()).toMatchObject({
            browserVoice: true,
            browserVoiceName: 'Daniel',
            reverb: 'hall',
            reverbAmount: 72,
            skipNoRead: false,
        });
        expect(localStorage.getItem('tts-browser-voice')).toBe('true');
        expect(localStorage.getItem('tts-reverb')).toBe('hall');
        expect(localStorage.getItem('tts-reverb-amount')).toBe('72');
    });

    it('falls back to "off" for an unknown reverb and clamps the amount', () => {
        const p = player();
        p.setReverb('cathedral');
        p.setReverbAmount(500);
        expect(p.getSettings()).toMatchObject({ reverb: 'off', reverbAmount: 100 });
        p.setReverbAmount(-3);
        expect(p.getSettings().reverbAmount).toBe(0);
    });

    it('drops the browser voice name key when cleared', () => {
        const p = player();
        p.setBrowserVoiceName('Daniel');
        p.setBrowserVoiceName(null);
        expect(localStorage.getItem('tts-browser-voice-name')).toBeNull();
    });
});

describe('onSentenceChange reason', () => {
    it('reports "jump" from goTo', () => {
        localStorage.clear();
        const calls: unknown[][] = [];
        const p = new TTSPlayer({ onSentenceChange: (...args) => calls.push(args) });
        p.setSentences([s('one', { index: 0 }), s('two', { index: 1 })]);
        p.goTo(1);
        expect(calls).toHaveLength(1);
        expect(calls[0][0]).toBe(1);
        expect(calls[0][2]).toBe('jump');
    });
});
