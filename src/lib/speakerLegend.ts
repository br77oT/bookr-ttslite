/**
 * The legend bar above a chapter whose sentences carry speaker labels: each
 * speaker with its colour swatch, how many sentences it has and the voice
 * assigned to it. Port of renderSpeakerLegend in public/js/reader.js, built
 * with DOM calls rather than markup so names need no escaping.
 */

import type { SpeakersPayload } from './types';

export const SPEAKER_LEGEND_ID = 'speakerLegend';

export function clearSpeakerLegend(root: ParentNode = document) {
    root.querySelectorAll(`#${SPEAKER_LEGEND_ID}`).forEach((el) => el.remove());
}

export function buildSpeakerLegend(
    distinct: SpeakersPayload['distinct'],
    hasAssignments: boolean,
    color: (name: string) => string,
): HTMLDivElement {
    const bar = document.createElement('div');
    bar.id = SPEAKER_LEGEND_ID;
    bar.className = 'speaker-legend';
    const strong = document.createElement('strong');
    strong.textContent = 'Speakers:';
    bar.appendChild(strong);
    bar.appendChild(document.createTextNode(' '));
    distinct.forEach((d) => {
        const item = document.createElement('span');
        item.className = 'speaker-legend-item';
        const swatch = document.createElement('span');
        swatch.className = 'swatch';
        swatch.style.background = color(d.speaker);
        item.appendChild(swatch);
        item.appendChild(document.createTextNode(`${d.speaker} `));
        const ct = document.createElement('span');
        ct.className = 'ct';
        ct.textContent = `(${d.count})`;
        item.appendChild(ct);
        if (d.voiceId) {
            item.appendChild(document.createTextNode(' · '));
            const vc = document.createElement('span');
            vc.className = 'vc';
            vc.textContent = d.voiceId;
            item.appendChild(vc);
        }
        bar.appendChild(item);
    });
    if (!hasAssignments) {
        bar.appendChild(document.createTextNode(' '));
        const note = document.createElement('span');
        note.className = 'note';
        note.textContent = '(no voice assignments — showing detection only)';
        bar.appendChild(note);
    }
    return bar;
}

/** Put the legend at the head of `host`, replacing any earlier one. */
export function renderSpeakerLegend(
    host: HTMLElement,
    distinct: SpeakersPayload['distinct'],
    hasAssignments: boolean,
    color: (name: string) => string,
) {
    clearSpeakerLegend(host);
    host.insertBefore(buildSpeakerLegend(distinct, hasAssignments, color), host.firstChild);
}
