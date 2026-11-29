import { usePref, type BoolPref } from '../../../lib/prefs';

/**
 * A view-option button in a flyout header bound to an on/off preference —
 * the port of `pref.bind(btn)` in config.js: `.active` while on, a click
 * toggles, and the account copy landing later re-renders it.
 */
export default function PrefButton({ id, pref, title, children }: { id: string; pref: BoolPref; title: string; children: React.ReactNode }) {
    const on = usePref(pref);
    return (
        <button id={id} type="button" className={`shelf-opt-btn${on ? ' active' : ''}`} title={title} aria-pressed={on} onClick={() => pref.toggle()}>
            {children}
        </button>
    );
}

export const SHORT_TITLE = 'Short — 60% height at the bottom, so the page shows above';
export const GLASS_TITLE = 'See-through — a blurred, semi-transparent background';
