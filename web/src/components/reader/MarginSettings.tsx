/**
 * The three margin switches in the Settings flyout (reader.html
 * #bookmarkGutterBox, #marginLeadersBox, #marginNounsBox). The boxes own no
 * behaviour: each writes its key and announces it as a `bkr:setting` on
 * `document`, which useMargin and useBookmarkGutter act on — and they listen
 * for the same event, so a toggle made elsewhere (a settings import, the
 * Ctrl+K settings search) shows here live.
 */

import { useEffect, useState } from 'react';
import { store } from '../../lib/storage';
import { BOOKMARK_GUTTER_KEY } from '../../hooks/useBookmarkGutter';
import { MARGIN_LEADERS_KEY, MARGIN_NOUNS_KEY, settingOn } from '../../hooks/useMargin';
import { NOTES_UNDERLINE_KEY } from '../../hooks/useSentenceMarks';

interface BoxProps {
    id: string;
    settingKey: string;
    /** What an unset key means. */
    fallback: boolean;
    children: React.ReactNode;
}

function readBox(key: string, fallback: boolean) {
    const v = store.get(key);
    return v === null ? fallback : v === '1';
}

function SettingBox({ id, settingKey, fallback, children }: BoxProps) {
    const [on, setOn] = useState(() => readBox(settingKey, fallback));

    useEffect(() => {
        const onSetting = (e: Event) => {
            const { key, value } = (e as CustomEvent<{ key: string; value: unknown }>).detail ?? {};
            if (key === settingKey) setOn(settingOn(value));
        };
        document.addEventListener('bkr:setting', onSetting);
        return () => document.removeEventListener('bkr:setting', onSetting);
    }, [settingKey]);

    return (
        <label className="settings-radio">
            <input
                type="checkbox"
                id={id}
                checked={on}
                onChange={(e) => {
                    const v = e.target.checked;
                    setOn(v);
                    store.set(settingKey, v ? '1' : '0');
                    document.dispatchEvent(new CustomEvent('bkr:setting', { detail: { key: settingKey, value: v } }));
                }}
            />
            <span>{children}</span>
        </label>
    );
}

export default function MarginSettings() {
    return (
        <fieldset className="settings-group" style={{ marginTop: 12 }}>
            <legend>Margin</legend>
            <SettingBox id="bookmarkGutterBox" settingKey={BOOKMARK_GUTTER_KEY} fallback={false}>
                <strong>Bookmarks in the margin</strong> — draw each bookmark as a flag beside the page with a line pointing at its sentence, instead of the flag in the text
            </SettingBox>
            <SettingBox id="marginLeadersBox" settingKey={MARGIN_LEADERS_KEY} fallback={true}>
                <strong>Arrows from margin notes</strong> — draw an arrow from each note to the margin's edge, level with the line it was written about, so a note pushed down by its neighbours still says which line it means
            </SettingBox>
            <SettingBox id="notesUnderlineBox" settingKey={NOTES_UNDERLINE_KEY} fallback={true}>
                <strong>Underline noted sentences</strong> — underline the text each note was written about, in the note's colour, so the lines you have notes on stand out with the margin closed
            </SettingBox>
            <SettingBox id="marginNounsBox" settingKey={MARGIN_NOUNS_KEY} fallback={false}>
                <strong>Names beside the text</strong> — the proper nouns of each sentence in the margin, level with the sentence and in light grey behind the notes, so a page can be skimmed for who and what is in it (“The”, “It”, “That” and the rest of the sentence-opening capitals are left out)
            </SettingBox>
        </fieldset>
    );
}
