// The view-settings dropdown on the library and home pages. Port of
// public/js/view-menu.js plus the Pref.bind() / bindOptions() wiring from
// config.js: each item is an ordinary preference button that keeps its own
// checked state, so the menu itself need not know what a preference does.
//
// Clicking an item toggles its preference but leaves the menu up, so several
// settings can be tried in one go. An outside click or Escape closes it.

import { useEffect, useState } from 'react';
import { Icon } from '../../lib/icons';
import { usePref, type BoolPref, type ChoicePref } from '../../lib/prefs';

export default function ViewMenu({ children, label = 'Settings', title = 'View settings' }: { children: React.ReactNode; label?: string; title?: string }) {
    const [open, setOpen] = useState(false);

    useEffect(() => {
        if (!open) return;
        const onClick = () => setOpen(false);
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        document.addEventListener('click', onClick);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('click', onClick);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    return (
        <div className={`view-menu${open ? ' open' : ''}`}>
            <button
                className="link-btn view-menu-btn"
                aria-expanded={open}
                title={title}
                onClick={(e) => {
                    e.stopPropagation();
                    setOpen((v) => !v);
                }}
            >
                <Icon name="gear" size={15} /> {label}
            </button>
            <div className="view-menu-panel" onClick={(e) => e.stopPropagation()}>
                {children}
            </div>
        </div>
    );
}

function Check() {
    return (
        <span className="view-menu-check">
            <svg
                className="ico"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
            >
                <path d="m5 12.5 4.5 4.5L19 7" />
            </svg>
        </span>
    );
}

/** An on/off item bound to a boolean preference (Pref.bind). */
export function ViewMenuItem({
    pref,
    id,
    label,
    hint,
    title,
    onChange,
}: {
    pref: BoolPref;
    id?: string;
    label: string;
    hint?: string;
    title?: string;
    onChange?: (on: boolean) => void;
}) {
    const on = usePref(pref);
    return (
        <button
            type="button"
            id={id}
            className={`view-menu-item${on ? ' active' : ''}`}
            title={title ?? hint}
            onClick={() => {
                const next = pref.toggle();
                onChange?.(next);
            }}
        >
            <Check />
            <span className="view-menu-label">
                {label}
                {hint ? <span className="view-menu-hint">{hint}</span> : null}
            </span>
        </button>
    );
}

/** A group of exclusive items bound to a choice preference (Pref.bindOptions). */
export function ViewMenuGroup<T extends string>({
    pref,
    id,
    heading,
    badge,
    options,
    onChange,
}: {
    pref: ChoicePref<T>;
    id?: string;
    heading: string;
    /** The small tag after the heading, e.g. "shelf view". */
    badge?: string;
    options: { value: T; label: string; hint?: string; title?: string }[];
    onChange?: (value: T) => void;
}) {
    const current = usePref(pref);
    return (
        <div className="view-menu-group" id={id}>
            <div className="view-menu-heading">
                {heading} {badge ? <span>{badge}</span> : null}
            </div>
            {options.map((o) => (
                <button
                    key={o.value}
                    type="button"
                    className={`view-menu-item${current === o.value ? ' active' : ''}`}
                    data-value={o.value}
                    title={o.title ?? o.hint}
                    onClick={() => {
                        pref.set(o.value);
                        onChange?.(o.value);
                    }}
                >
                    <Check />
                    <span className="view-menu-label">
                        {o.label}
                        {o.hint ? <span className="view-menu-hint">{o.hint}</span> : null}
                    </span>
                </button>
            ))}
        </div>
    );
}
