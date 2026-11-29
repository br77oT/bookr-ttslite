/**
 * The AI-server pill: a dot, a word, and — when it is down — the button that
 * tries to start it. Every mount shows the same shared state (lib/aiStatus.ts).
 * Mount points in the original: #summaryAiState, #reportsAiState, #askAiState,
 * #askSidebarAiState, #learnAiState.
 */

import { useEffect } from 'react';
import { describeAiState, refreshAiStatus, startAi, useAiStatus } from '../../lib/aiStatus';

export default function AiStatusPill({ id, className = '' }: { id?: string; className?: string }) {
    const state = useAiStatus();
    const { cls, label, title, canStart } = describeAiState(state);

    useEffect(() => {
        void refreshAiStatus();
    }, []);

    return (
        <span id={id} className={`${className} ai-state ai-state-${cls}`.trim()} title={title}>
            <span className="ai-dot" aria-hidden="true" />
            <span className="ai-label">{label}</span>
            {canStart && (
                <button
                    type="button"
                    className="ai-start"
                    onClick={(e) => {
                        e.preventDefault();
                        void startAi();
                    }}
                >
                    Start it
                </button>
            )}
        </span>
    );
}
