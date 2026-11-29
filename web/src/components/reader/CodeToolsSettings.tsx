/**
 * Settings rows for the code tools (reader.html #learnRailBox, #glanceBox and
 * its sub-options, #formatCodeBox). Mount anywhere inside the Settings flyout:
 *
 *     <CodeToolsSettings />
 *
 * It holds no state of its own: every row reads the store and writes through
 * the same setter the feature's hook uses, which announces the change on a
 * window event — so the box and the feature can never disagree.
 */

import { useEffect, useState } from 'react';
import { FORMAT_CODE_EVENT, readFormatCode, setFormatCodeSetting } from '../../hooks/useCodeFormat';
import { GLANCE_EVENT, MAX_KEEP, readGlanceSettings, setGlanceSetting } from '../../hooks/useGlance';
import { LEARN_RAIL_EVENT, readLearnRail, setLearnRailSetting } from '../../hooks/useLearn';

function useLive<T>(read: () => T, event: string): T {
    const [v, setV] = useState(read);
    useEffect(() => {
        const on = () => setV(read());
        window.addEventListener(event, on);
        return () => window.removeEventListener(event, on);
    }, [read, event]);
    return v;
}

export function LearnRailSetting() {
    const on = useLive(readLearnRail, LEARN_RAIL_EVENT);
    return (
        <label className="settings-radio">
            <input type="checkbox" id="learnRailBox" checked={on} onChange={(e) => setLearnRailSetting(e.target.checked)} />
            <span>
                <strong>Learning rail</strong> — keep the Learn panel's icon rail on the right edge, so Code and Definitions are always one click away
            </span>
        </label>
    );
}

export function GlanceSettings() {
    const g = useLive(readGlanceSettings, GLANCE_EVENT);
    return (
        <>
            <label className="settings-radio">
                <input type="checkbox" id="glanceBox" checked={g.enabled} onChange={(e) => setGlanceSetting('enabled', e.target.checked)} />
                <span>
                    <strong>Keep code &amp; figures beside the text</strong> — a column on the right holding the last few code listings and figures you read past, exactly as the book set it, newest at the foot (<kbd>gg</kbd>, or the ⟨⟩ button on the right rail)
                </span>
            </label>
            <label className="settings-radio settings-radio-sub">
                <span>
                    <strong>Keep the last</strong>{' '}
                    <input
                        type="number"
                        id="glanceKeepInput"
                        className="settings-number"
                        min={1}
                        max={MAX_KEEP}
                        step={1}
                        value={g.keep}
                        onChange={(e) => setGlanceSetting('keep', parseInt(e.target.value, 10))}
                    />{' '}
                    listings or figures — how many cards the column stacks before the oldest drops off the top
                </span>
            </label>
            <label className="settings-radio settings-radio-sub">
                <input type="checkbox" id="glanceHoldBox" checked={g.hold} onChange={(e) => setGlanceSetting('hold', e.target.checked)} />
                <span>
                    <strong>Hold what has gone past</strong> — keep each listing or figure in the column until the count above pushes it off the top. Off, each stands down after the sentence count below instead.
                </span>
            </label>
            <label className="settings-radio settings-radio-sub">
                <span>
                    <strong>Or keep it for</strong>{' '}
                    <input
                        type="number"
                        id="glanceWindowInput"
                        className="settings-number"
                        min={1}
                        max={40}
                        step={1}
                        value={g.window}
                        onChange={(e) => setGlanceSetting('window', parseInt(e.target.value, 10))}
                    />{' '}
                    sentences — with holding off, how far past a listing or figure the column keeps holding it before dropping it
                </span>
            </label>
            <label className="settings-radio settings-radio-sub">
                <input type="checkbox" id="glanceFloatBox" checked={g.floating} onChange={(e) => setGlanceSetting('floating', e.target.checked)} />
                <span>
                    <strong>Float over the page</strong> — let the text keep its full width and lay the column over its right edge instead of beside it
                </span>
            </label>
        </>
    );
}

export function FormatCodeSetting() {
    const on = useLive(readFormatCode, FORMAT_CODE_EVENT);
    return (
        <label className="settings-radio">
            <input type="checkbox" id="formatCodeBox" checked={on} onChange={(e) => setFormatCodeSetting(e.target.checked)} />
            <span>
                <strong>Format code listings</strong> — set the code this book left as plain paragraphs in a monospace block, indented as best it can be worked out. Each block keeps a button to put it back.
            </span>
        </label>
    );
}

/** All three groups in one, for a single mount line. */
export default function CodeToolsSettings() {
    return (
        <>
            <LearnRailSetting />
            <GlanceSettings />
            <FormatCodeSetting />
        </>
    );
}
