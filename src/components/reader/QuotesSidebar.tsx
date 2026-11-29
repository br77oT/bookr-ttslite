import { useEffect, useMemo, useState } from 'react';
import { API } from '../../lib/api';
import { VoiceOptions, type VoiceGroups } from '../../hooks/useVoices';
import { speakerColor } from '../../lib/decorations';
import type { SpeakersPayload } from '../../lib/types';
import type { TTSPlayer } from '../../lib/ttsPlayer';
import PanelClose from './PanelClose';
import { PANEL_ICON } from './panelIcons';

/**
 * Every quote in the current section with its detected speaker, and a per-quote
 * voice picker that overrides the voice used for that sentence during live TTS.
 * Overrides persist per book on the backend (voice-overrides.json), keyed
 * "chapterIndex:sentenceIndex".
 */
export default function QuotesSidebar({
    open,
    bookId,
    chapterIndex,
    player,
    voices,
    onNavigate,
}: {
    open: boolean;
    bookId: string;
    chapterIndex: number;
    player: TTSPlayer | null;
    voices: VoiceGroups;
    onNavigate: (sentenceIndex: number) => void;
}) {
    const [speakers, setSpeakers] = useState<SpeakersPayload | null>(null);
    const [avatars, setAvatars] = useState<Record<string, string>>({});
    const [overrides, setOverrides] = useState<Record<string, string>>({});

    useEffect(() => {
        void API.getVoiceOverrides(bookId).then(setOverrides);
        void API.getCharacterAvatars(bookId).then(setAvatars);
    }, [bookId]);

    useEffect(() => {
        setSpeakers(null);
    }, [chapterIndex]);

    useEffect(() => {
        if (!open || speakers) return;
        void API.getSpeakers(bookId, chapterIndex).then((d) => setSpeakers(d ?? { speakers: [], distinct: [], hasAssignments: false }));
    }, [open, speakers, bookId, chapterIndex]);

    // Hand the current chapter's overrides to the player as
    // { sentenceIndex: voiceId } whenever either changes.
    useEffect(() => {
        if (!player) return;
        const prefix = `${chapterIndex}:`;
        const map: Record<number, string> = {};
        for (const [key, voiceId] of Object.entries(overrides)) {
            if (key.startsWith(prefix)) map[parseInt(key.slice(prefix.length))] = voiceId;
        }
        player.setVoiceOverrides(map);
    }, [overrides, chapterIndex, player]);

    const quotes = useMemo(() => (speakers?.speakers || []).filter((s) => s.isDialogue), [speakers]);
    const textByIndex = useMemo(() => new Map((player?.sentences || []).map((s) => [s.index, s.text])), [player, chapterIndex, open]);

    function setOverride(sentenceIndex: number, voiceId: string) {
        const key = `${chapterIndex}:${sentenceIndex}`;
        const next = { ...overrides };
        if (voiceId) next[key] = voiceId;
        else delete next[key];
        setOverrides(next);
        void API.saveVoiceOverrides(bookId, next);
    }

    return (
        <aside className={`quotes-sidebar${open ? '' : ' hidden'}`}>
            <div className="sidebar-header">
                <PanelClose />
                <span>{PANEL_ICON.quotes} Quotes</span>
                <span className="sidebar-count">{quotes.length || ''}</span>
            </div>
            <div className="quotes-list">
                {quotes.map((q) => {
                    const override = overrides[`${chapterIndex}:${q.index}`] || '';
                    return (
                        <div key={q.index} className={`quote-item${override ? ' overridden' : ''}`} data-sentence-index={q.index}>
                            <div className="quote-item-head">
                                {avatars[q.speaker] && <img className="quote-avatar" src={avatars[q.speaker]} alt={q.speaker} />}
                                <span className="quote-speaker" style={{ background: speakerColor(q.speaker) }}>
                                    {q.speaker}
                                </span>
                                {q.voiceId && (
                                    <span className="quote-assigned-voice" title="Voice assigned to this speaker (multi-voice)">
                                        {q.voiceId}
                                    </span>
                                )}
                            </div>
                            <div className="quote-text" title="Click to jump playback to this quote" onClick={() => onNavigate(q.index)}>
                                {textByIndex.get(q.index) || ''}
                            </div>
                            <div className="quote-voice-row">
                                <select
                                    className="quote-voice-select"
                                    title="Override the voice used for this quote"
                                    value={voices.voices.some((v) => v.id === override) ? override : ''}
                                    onChange={(e) => setOverride(q.index, e.target.value)}
                                >
                                    <option value="">Auto</option>
                                    <VoiceOptions byEngine={voices.byEngine} />
                                </select>
                            </div>
                        </div>
                    );
                })}
            </div>
            {quotes.length === 0 && <p className="toc-empty">No quotes detected in this section.</p>}
        </aside>
    );
}
