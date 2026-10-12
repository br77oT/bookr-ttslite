/**
 * The Appearance boxes of the Settings flyout that govern the reader's chrome
 * (reader.html #showCoversBox, #shelfLibraryPinsBox, #showProgressBox,
 * #miniPlayBox). Each is a remote control for one of the chrome flags — the
 * header / transport buttons read the same value — except the shelf pins box,
 * whose preference follows the account (lib/prefs.ts ShelfLibraryPins).
 */

import { CoversHidden, MiniPlayHidden, ProgressHidden, useChromeFlag } from '../../hooks/useChromeToggles';
import { ShelfLibraryPins, usePref } from '../../lib/prefs';

export default function DisplaySettings() {
    const [coversHidden, setCoversHidden] = useChromeFlag(CoversHidden);
    const [progressHidden, setProgressHidden] = useChromeFlag(ProgressHidden);
    const [miniPlayHidden, setMiniPlayHidden] = useChromeFlag(MiniPlayHidden);
    const libraryPins = usePref(ShelfLibraryPins);
    return (
        <>
            <label className="settings-radio">
                <input type="checkbox" id="showCoversBox" checked={!coversHidden} onChange={(e) => setCoversHidden(!e.target.checked)} />
                <span>
                    <strong>Show book cover</strong> — a thumbnail beside the title in the header and in the transport bar
                </span>
            </label>
            <label className="settings-radio">
                <input type="checkbox" id="shelfLibraryPinsBox" checked={libraryPins} onChange={(e) => ShelfLibraryPins.set(e.target.checked)} />
                <span>
                    <strong>Library pins on the shelf</strong> — a third section in the shelf flyout for the books you pinned on the library page
                </span>
            </label>
            <label className="settings-radio">
                <input type="checkbox" id="showProgressBox" checked={!progressHidden} onChange={(e) => setProgressHidden(!e.target.checked)} />
                <span>
                    <strong>Show progress bars</strong> — the chapter and book rows above the play controls
                </span>
            </label>
            <label className="settings-radio">
                <input type="checkbox" id="miniPlayBox" checked={!miniPlayHidden} onChange={(e) => setMiniPlayHidden(!e.target.checked)} />
                <span>
                    <strong>Second play button</strong> — a play button beside the bookmark that starts reading at the top of the viewer, wherever you have scrolled to
                </span>
            </label>
        </>
    );
}
