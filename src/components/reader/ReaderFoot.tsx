/**
 * The foot of the reader pane (#readerFoot), sticky so it is in reach wherever
 * you have scrolled. Two bands: the slide-show controls (only in slide mode —
 * passed in as `children`) and the ask/report row, which is there in both
 * modes. Port of the foot markup in reader.html and the foot half of
 * reader-ask.js.
 *
 * The one-line box is a doorway to the Ask dialog, not a form of its own:
 * focusing or clicking it opens the dialog, Enter opens it and asks what was
 * typed. The thumbs-down opens the Report-a-problem dialog.
 *
 * The bar's height is published as `--reader-foot-h`: it grows and shrinks
 * with the slide band, and anything else floating at the bottom of the reader
 * (the page-number badge) sits on top of that measurement rather than a guess.
 */

import { useEffect, useRef, type ReactNode } from 'react';

interface Props {
    /** Open the Ask dialog; `sendNow` when Enter was pressed, `text` is what was typed. */
    onOpenAsk: (sendNow: boolean, text: string) => void;
    onReport: () => void;
    /** The slide-show band, when in slide mode. */
    children?: ReactNode;
}

export default function ReaderFoot({ onOpenAsk, onReport, children }: Props) {
    const footRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const foot = footRef.current;
        if (!foot || typeof ResizeObserver === 'undefined') return;
        const publish = () => document.documentElement.style.setProperty('--reader-foot-h', `${Math.round(foot.offsetHeight)}px`);
        const ro = new ResizeObserver(publish);
        ro.observe(foot);
        publish();
        return () => {
            ro.disconnect();
            document.documentElement.style.removeProperty('--reader-foot-h');
        };
    }, []);

    // Anything typed into the box is carried across rather than submitted
    // here; the box itself is cleared, so a leftover word is never a lie.
    const open = (sendNow: boolean) => {
        const input = inputRef.current;
        const text = (input?.value || '').trim();
        if (input) {
            input.value = '';
            input.blur();
        }
        onOpenAsk(sendNow, text);
    };

    return (
        <div id="readerFoot" className="reader-foot" ref={footRef}>
            {children}
            <div className="reader-ask-row">
                <input
                    type="text"
                    id="askInput"
                    className="reader-ask-input"
                    placeholder="Ask or Comment …"
                    autoComplete="off"
                    aria-label="Ask a question about this book"
                    ref={inputRef}
                    onFocus={() => open(false)}
                    onClick={() => open(false)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            open(true);
                        }
                    }}
                />
                <button id="reportBtn" className="reader-report-btn" type="button" title="Report a problem with this book" aria-label="Report a problem with this book" onClick={onReport}>
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M17 14V3" />
                        <path d="M9.4 18.1 10.3 14H4.6a2 2 0 0 1-2-2.5l2.2-7.5A2 2 0 0 1 6.7 3H17v11h-1.6a2 2 0 0 0-1.7 1l-2.3 4a2.8 2.8 0 0 1-2-3.9z" />
                    </svg>
                </button>
            </div>
        </div>
    );
}
