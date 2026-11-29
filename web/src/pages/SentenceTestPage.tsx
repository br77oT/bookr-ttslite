import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DevTestApi, type SentenceTestResult } from '../lib/apiPages';
import { TTSPlayer } from '../lib/ttsPlayer';
import type { Sentence } from '../lib/types';
import { usePageClass } from '../hooks/usePageClass';
import { appToast } from '../lib/toast';

// Citation shapes marked in the sentence list when "Skip attributions" is on
// (the same patterns the original harness carried client-side).
const ATTRIBUTION_PATTERNS = [
    /\([A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:,\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+)?\)/g,
    /\(\s*(?:see\s+also|see|cf\.?|compare|but\s+see)\s+[A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:,\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+)?\)/gi,
    /\([A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:;\s*[A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?)+\)/g,
    /\(\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+\s*\)/gi,
    /\(\s*ibid\.?(?:,\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+)?\s*\)/gi,
    /\(\s*op\.?\s*cit\.?\s*\)/gi,
];

function escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function markAttributionsInText(text: string): string {
    let result = escapeHtml(text);
    for (const pattern of ATTRIBUTION_PATTERNS) {
        pattern.lastIndex = 0;
        result = result.replace(pattern, (match) => `<span class="attribution">${match}</span>`);
    }
    return result;
}

const SPEEDS = ['0.5', '0.75', '1', '1.25', '1.5', '2'];

/**
 * Sentence-processing harness (tests/sentenceProcessing/index.html): run one
 * example file through the server's sentence processor, see the tagged HTML
 * beside the extracted list, and play it through the TTS engine.
 */
export default function SentenceTestPage() {
    usePageClass('sentence-test');
    const [params, setParams] = useSearchParams();
    const [files, setFiles] = useState<string[]>([]);
    const [file, setFile] = useState(params.get('testFile') || '');
    const [result, setResult] = useState<SentenceTestResult | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [progress, setProgress] = useState<[number, number]>([0, 0]);
    const [current, setCurrent] = useState<number | null>(null);
    const [speed, setSpeed] = useState('1');
    const [useSpeech, setUseSpeech] = useState(true);
    const [preload, setPreload] = useState(true);
    const [skipAttributions, setSkipAttributions] = useState(false);

    const outputRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const playerRef = useRef<TTSPlayer | null>(null);
    const elementsRef = useRef<HTMLElement[]>([]);

    // One engine for the page's lifetime; it reports back through callbacks.
    useEffect(() => {
        document.title = 'Sentence Processing Test';
        const player = new TTSPlayer({
            onSentenceChange: (index) => setCurrent(index),
            onPlayStateChange: setIsPlaying,
            onProgressUpdate: (cur, total) => setProgress([cur, total]),
            onError: (err) => console.error('TTS error:', err),
        });
        playerRef.current = player;
        const s = player.getSettings();
        setSpeed(String(s.playbackSpeed));
        setUseSpeech(!s.browserVoice);
        setPreload(s.preloadEnabled);
        setSkipAttributions(s.skipAttributions);
        return () => {
            player.destroy();
            playerRef.current = null;
        };
    }, []);

    useEffect(() => {
        document.body.classList.toggle('skip-attributions', skipAttributions);
        return () => document.body.classList.remove('skip-attributions');
    }, [skipAttributions]);

    const processFile = useCallback(
        async (name: string, mark: boolean) => {
            if (!name) {
                appToast('Please select a file');
                return;
            }
            setParams(name ? { testFile: name } : {}, { replace: true });
            playerRef.current?.pause();
            setBusy(true);
            setError(null);
            setResult(null);
            setCurrent(null);
            try {
                const r = await DevTestApi.sentenceProcess(name, mark);
                if (r.error) throw new Error(r.error);
                setResult(r);
            } catch (err) {
                setError((err as Error).message);
            } finally {
                setBusy(false);
            }
        },
        [setParams],
    );

    // The file list, then the ?testFile= auto-run the original did.
    useEffect(() => {
        DevTestApi.sentenceFiles()
            .then((list) => {
                setFiles(list);
                const wanted = params.get('testFile');
                if (wanted && list.includes(wanted)) void processFile(wanted, skipAttributions);
            })
            .catch((err) => console.error('Error loading files:', err));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // After a result lands, wire the server's HTML: sort the [data-sentence]
    // spans, colour them, click-to-seek, and hand them to the player.
    useEffect(() => {
        const out = outputRef.current;
        const player = playerRef.current;
        if (!out || !player || !result) return;
        const els = Array.from(out.querySelectorAll<HTMLElement>('[data-sentence]'));
        els.sort((a, b) => parseInt(a.dataset.sentence || '0', 10) - parseInt(b.dataset.sentence || '0', 10));
        els.forEach((el) => {
            const idx = parseInt(el.dataset.sentence || '0', 10);
            el.classList.add('sentence', 'sentence-color-' + (idx % 4));
            el.title = `Sentence ${idx}`;
            el.onclick = () => player.goTo(idx);
        });
        elementsRef.current = els;
        if (result.sentences.length > 0) player.setSentences(result.sentences, els);
    }, [result]);

    // Highlight the current sentence in both panels and keep it in view.
    useEffect(() => {
        const els = elementsRef.current;
        const list = listRef.current;
        els.forEach((s) => s.classList.remove('current', 'highlight'));
        list?.querySelectorAll('.sentence-item').forEach((s) => s.classList.remove('current', 'highlight'));
        if (current == null) return;
        const sentence = playerRef.current?.sentences[current];
        if (sentence) {
            const matching = els.filter((el) => parseInt(el.dataset.sentence || '-1', 10) === sentence.index);
            matching.forEach((el) => el.classList.add('current'));
            matching[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        const item = list?.querySelector(`[data-idx="${current}"]`);
        if (item) {
            item.classList.add('current');
            item.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, [current]);

    const onSkipAttributions = (on: boolean) => {
        setSkipAttributions(on);
        playerRef.current?.setSkipAttributions(on);
        if (result) void processFile(file, on);
    };

    const [cur, total] = progress;
    const padLen = String(total).length || 1;
    const progressText = `${String(total > 0 ? cur + 1 : 0).padStart(padLen, '0')} / ${total}`;
    const progressPct = total > 0 ? `${((cur + 1) / total) * 100}%` : '0%';

    const listItem = (s: Sentence, idx: number) => {
        const html = skipAttributions && s.textForSpeech ? markAttributionsInText(s.text) : escapeHtml(s.text);
        return (
            <div
                key={idx}
                className={`sentence-item sentence-color-${idx % 4}`}
                data-idx={idx}
                onClick={() => playerRef.current?.goTo(idx)}
            >
                <span className="sentence-index">{String(s.index).padStart(3, '0')}</span>
                <span className="sentence-text" dangerouslySetInnerHTML={{ __html: html }} />
            </div>
        );
    };

    return (
        <div className="container">
            <h1>Sentence Processing Test</h1>

            <div className="controls">
                <label>
                    <strong>Test File:</strong>{' '}
                    <select id="fileSelect" value={file} onChange={(e) => {
                        setFile(e.target.value);
                        setParams(e.target.value ? { testFile: e.target.value } : {}, { replace: true });
                    }}>
                        <option value="">-- Select a file --</option>
                        {files.map((f) => (
                            <option key={f} value={f}>
                                {f}
                            </option>
                        ))}
                    </select>
                </label>
                <button id="processBtn" disabled={busy} onClick={() => void processFile(file, skipAttributions)}>
                    Process
                </button>
                <button
                    id="saveBtn"
                    onClick={() =>
                        appToast(
                            !result
                                ? 'No processed result to save'
                                : result.saved
                                  ? 'Already saved to output folder during processing!'
                                  : 'Process the file first to save output.',
                        )
                    }
                >
                    Save Output
                </button>
                {result && (
                    <div id="stats" className="stats">
                        Found {result.sentences.length} sentences (saved to output/)
                    </div>
                )}
            </div>

            {result && result.sentences.length > 0 && (
                <div className="player" id="playerControls">
                    <div className="player-controls">
                        <button id="prevBtn" title="Previous sentence" onClick={() => playerRef.current?.prev()}>
                            &#9664;&#9664;
                        </button>
                        <button
                            id="playBtn"
                            className={isPlaying ? 'playing' : undefined}
                            title="Play/Pause"
                            onClick={() => playerRef.current?.togglePlay()}
                        >
                            {isPlaying ? '⏸' : '▶'}
                        </button>
                        <button id="nextBtn" title="Next sentence" onClick={() => playerRef.current?.next()}>
                            &#9654;&#9654;
                        </button>
                    </div>
                    <div className="progress-container">
                        <div className="progress-bar-wrapper">
                            <div className="progress-bar" id="progressBar" style={{ width: progressPct }} />
                        </div>
                        <div className="progress-text" id="progressText">
                            {progressText}
                        </div>
                    </div>
                    <div className="speed-control">
                        <label htmlFor="speedSelect">Speed:</label>
                        <select
                            id="speedSelect"
                            value={speed}
                            onChange={(e) => {
                                setSpeed(e.target.value);
                                playerRef.current?.setPlaybackSpeed(parseFloat(e.target.value));
                            }}
                        >
                            {SPEEDS.map((v) => (
                                <option key={v} value={v}>
                                    {v}x
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className={`speech-toggle${useSpeech ? ' active' : ''}`} id="speechToggle">
                        <input
                            type="checkbox"
                            id="useSpeech"
                            checked={useSpeech}
                            onChange={(e) => {
                                setUseSpeech(e.target.checked);
                                playerRef.current?.setBrowserVoice(!e.target.checked);
                            }}
                        />
                        <label htmlFor="useSpeech">Use TTS Server</label>
                    </div>
                    <div className={`speech-toggle${preload ? ' active' : ''}`} id="preloadToggle">
                        <input
                            type="checkbox"
                            id="preloadEnabled"
                            checked={preload}
                            onChange={(e) => {
                                setPreload(e.target.checked);
                                playerRef.current?.setPreloadEnabled(e.target.checked);
                            }}
                        />
                        <label htmlFor="preloadEnabled">Pre-load</label>
                    </div>
                    <div className={`speech-toggle${skipAttributions ? ' active' : ''}`} id="skipAttributionsToggle">
                        <input
                            type="checkbox"
                            id="skipAttributions"
                            checked={skipAttributions}
                            onChange={(e) => onSkipAttributions(e.target.checked)}
                        />
                        <label htmlFor="skipAttributions">Skip attributions</label>
                    </div>
                </div>
            )}

            <div className="panels">
                <div className="panel">
                    <div className="panel-header">Processed HTML (with highlighted sentences)</div>
                    {error ? (
                        <div className="panel-content" id="outputHtml">
                            <p className="error">Error: {error}</p>
                        </div>
                    ) : result ? (
                        <div
                            className="panel-content"
                            id="outputHtml"
                            ref={outputRef}
                            dangerouslySetInnerHTML={{ __html: result.html }}
                        />
                    ) : (
                        <div className="panel-content" id="outputHtml">
                            <p className="loading">{busy ? 'Processing...' : 'Select a file and click Process'}</p>
                        </div>
                    )}
                </div>
                <div className="panel">
                    <div className="panel-header">Extracted Sentences</div>
                    <div className="panel-content" id="sentenceList" ref={listRef}>
                        {result ? (
                            result.sentences.map(listItem)
                        ) : error ? null : (
                            <p className="loading">{busy ? 'Processing...' : 'Sentences will appear here'}</p>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
