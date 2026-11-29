/**
 * The Appearance boxes of the Settings flyout that govern the reader's chrome
 * (reader.html #showCoversBox, #shelfLibraryPinsBox, #showProgressBox,
 * #miniPlayBox). Each is a remote control for one of the chrome flags — the
 * header / transport buttons read the same value — except the shelf pins box,
 * whose preference follows the account (lib/prefs.ts ShelfLibraryPins).
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { CoversHidden, TransportCoverShown, MiniPlayHidden, ProgressHidden, useChromeFlag } from '../../hooks/useChromeToggles';
import { ReaderFont, ReaderLetterSpacing, ReaderLineHeight, ShelfLibraryPins, usePref } from '../../lib/prefs';

const LINE_SPACINGS = [
    { value: 'packed', label: 'Packed' },
    { value: 'dense', label: 'Dense' },
    { value: 'compact', label: 'Compact' },
    { value: 'tight', label: 'Tight' },
    { value: 'snug', label: 'Snug' },
    { value: 'normal', label: 'Normal' },
    { value: 'loose', label: 'Loose' },
] as const;

const LETTER_SPACINGS = [
    { value: 'tightest', label: 'Tightest' },
    { value: 'tighter', label: 'Tighter' },
    { value: 'tight', label: 'Tight' },
    { value: 'normal', label: 'Normal' },
    { value: 'wide', label: 'Wide' },
    { value: 'wider', label: 'Wider' },
] as const;

export const READER_FONTS = [
    { value: 'book', label: "Book's own" },
    { value: 'app', label: 'Plus Jakarta Sans' },
    { value: 'literata', label: 'Literata' },
    { value: 'source-serif', label: 'Source Serif' },
    { value: 'atkinson', label: 'Atkinson Hyperlegible' },
    { value: 'lexend', label: 'Lexend' },
    { value: 'georgia', label: 'Georgia' },
] as const;

/** Display faces for fun rather than long reading — their own group in the menu. */
export const VANITY_FONTS = [
    { value: 'gloock', label: 'Gloock' },
    { value: 'mincho', label: 'BIZ UDPMincho' },
    { value: 'cal-sans', label: 'Cal Sans' },
    { value: 'special-elite', label: 'Special Elite' },
    { value: 'homemade-apple', label: 'Homemade Apple' },
    { value: 'press-start', label: 'Press Start 2P' },
    { value: 'jetbrains-mono', label: 'JetBrains Mono' },
] as const;

export type FontChoice = ReturnType<typeof ReaderFont.get>;

/**
 * A pre-rendered sample of the font (public/font-samples/<key>.png — an alpha
 * mask, so it takes the theme's text colour). An image rather than live text so
 * opening the menu does not download every font.
 */
export function FontSample({ value }: { value: FontChoice }) {
    if (value === 'book') return <span className="font-pick-book">As the book sets it</span>;
    const url = `url(/font-samples/${value}.png)`;
    return <span className="font-pick-img" aria-hidden="true" style={{ maskImage: url, WebkitMaskImage: url }} />;
}

/** The Font override: a menu that shows each font's sample, not just its name. */
function FontPicker() {
    const font = usePref(ReaderFont);
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    const current = [...READER_FONTS, ...VANITY_FONTS].find((o) => o.value === font) ?? READER_FONTS[0];

    useEffect(() => {
        if (!open) return;
        const away = (e: MouseEvent) => {
            if (!box.current?.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', away);
        box.current?.querySelector<HTMLButtonElement>('.font-pick-opt[aria-selected="true"]')?.focus();
        return () => document.removeEventListener('mousedown', away);
    }, [open]);

    const pick = (v: FontChoice) => {
        ReaderFont.set(v);
        setOpen(false);
        box.current?.querySelector<HTMLButtonElement>('#readerFont')?.focus();
    };

    const onKey = (e: KeyboardEvent) => {
        if (!open) return;
        if (e.key === 'Escape') {
            e.stopPropagation();
            setOpen(false);
            box.current?.querySelector<HTMLButtonElement>('#readerFont')?.focus();
            return;
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const opts = [...(box.current?.querySelectorAll<HTMLButtonElement>('.font-pick-opt') ?? [])];
        const i = opts.indexOf(document.activeElement as HTMLButtonElement);
        opts[(i + (e.key === 'ArrowDown' ? 1 : opts.length - 1)) % opts.length]?.focus();
    };

    const option = (o: { value: FontChoice; label: string }) => (
        <button
            key={o.value}
            type="button"
            role="option"
            aria-selected={o.value === font}
            className="font-pick-opt"
            onClick={() => pick(o.value)}
        >
            <span className="font-pick-name">{o.label}</span>
            <FontSample value={o.value} />
        </button>
    );

    return (
        <div className="settings-radio font-pick" ref={box} onKeyDown={onKey}>
            <span>
                <strong>Font</strong> — override the book's typeface
                <button
                    type="button"
                    id="readerFont"
                    className="font-pick-btn"
                    aria-haspopup="listbox"
                    aria-expanded={open}
                    onClick={() => setOpen((v) => !v)}
                >
                    <span className="font-pick-name">{current.label}</span>
                    <FontSample value={current.value} />
                    <span className="font-pick-caret" aria-hidden="true">▾</span>
                </button>
                <button
                    type="button"
                    className="font-pick-all"
                    title="Show every font in a side panel"
                    onClick={() => {
                        setOpen(false);
                        document.dispatchEvent(new CustomEvent('reader-open-fonts'));
                    }}
                >
                    All fonts
                </button>
                {open && (
                    <div className="font-pick-list" role="listbox" aria-label="Font">
                        {READER_FONTS.map(option)}
                        <div className="font-pick-group">Vanity</div>
                        {VANITY_FONTS.map(option)}
                    </div>
                )}
            </span>
        </div>
    );
}

/** Line and letter spacing of the book text — sits under the theme sample in Appearance. */
export function TextSpacingSettings() {
    const lineHeight = usePref(ReaderLineHeight);
    const letterSpacing = usePref(ReaderLetterSpacing);
    return (
        <>
            <FontPicker />
            <label className="settings-radio">
                <span>
                    <strong>Line spacing</strong> — space between lines of the book text{' '}
                    <select id="readerLineHeight" value={lineHeight} onChange={(e) => ReaderLineHeight.set(e.target.value as typeof lineHeight)}>
                        {LINE_SPACINGS.map((o) => (
                            <option key={o.value} value={o.value}>
                                {o.label}
                            </option>
                        ))}
                    </select>
                </span>
            </label>
            <label className="settings-radio">
                <span>
                    <strong>Letter spacing</strong> — how close the letters sit{' '}
                    <select id="readerLetterSpacing" value={letterSpacing} onChange={(e) => ReaderLetterSpacing.set(e.target.value as typeof letterSpacing)}>
                        {LETTER_SPACINGS.map((o) => (
                            <option key={o.value} value={o.value}>
                                {o.label}
                            </option>
                        ))}
                    </select>
                </span>
            </label>
        </>
    );
}

export default function DisplaySettings() {
    const [coversHidden, setCoversHidden] = useChromeFlag(CoversHidden);
    const [transportCover, setTransportCover] = useChromeFlag(TransportCoverShown);
    const [progressHidden, setProgressHidden] = useChromeFlag(ProgressHidden);
    const [miniPlayHidden, setMiniPlayHidden] = useChromeFlag(MiniPlayHidden);
    const libraryPins = usePref(ShelfLibraryPins);
    return (
        <>
            <label className="settings-radio">
                <input type="checkbox" id="showCoversBox" checked={!coversHidden} onChange={(e) => setCoversHidden(!e.target.checked)} />
                <span>
                    <strong>Show book cover</strong> — a thumbnail beside the title in the header (and in the transport bar, below)
                </span>
            </label>
            <label className="settings-radio">
                <input
                    type="checkbox"
                    id="transportCoverBox"
                    checked={transportCover}
                    disabled={coversHidden}
                    onChange={(e) => setTransportCover(e.target.checked)}
                />
                <span>
                    <strong>Cover in the transport bar</strong> — the album-art thumbnail beside the chapter name at the bottom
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
