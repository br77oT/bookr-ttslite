/**
 * A fast-opened import may still be finishing its tail (figures, page
 * screenshots) when the reader opens. Show a quiet chip so the user knows,
 * and poll the (side-effect-free) processing-status endpoint until it
 * finishes. If finishing changed the page rendering, offer a reload.
 * Port of watchProcessing in reader.js (8574–8627).
 */
import { useEffect, useRef, useState } from 'react';
import { API } from '../../lib/api';
import type { Book } from '../../lib/types';

const POLL_MS = 4000;
const DONE_LINGER_MS = 4000;

const CHIP_STYLE: React.CSSProperties = {
    position: 'fixed',
    bottom: '1rem',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 950,
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    padding: '0.45rem 0.9rem',
    background: 'var(--bg-panel, #1c2128)',
    border: '1px solid var(--line, #333)',
    borderRadius: 20,
    boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
    fontSize: '0.82rem',
    color: 'var(--tx, #ccc)',
};
const SPIN_STYLE: React.CSSProperties = {
    width: 11,
    height: 11,
    border: '2px solid var(--ac, #4a9eff)',
    borderTopColor: 'transparent',
    borderRadius: '50%',
    display: 'inline-block',
    animation: 'share-spin 0.8s linear infinite',
};
const RELOAD_STYLE: React.CSSProperties = {
    border: '1px solid var(--ac, #4a9eff)',
    background: 'none',
    color: 'var(--ac-ink, #6cb6ff)',
    borderRadius: 4,
    padding: '0.15rem 0.6rem',
    font: 'inherit',
    fontSize: '0.78rem',
    cursor: 'pointer',
};

type Phase = 'processing' | 'changed' | 'done' | 'gone';

export default function ProcessingChip({ book }: { book: Book | null }) {
    const [phase, setPhase] = useState<Phase>('gone');
    // Only the book as first loaded matters: the tail of a PDF import
    // re-renders page backgrounds, so both the whole-book flag and the count of
    // individually rasterised pages are compared against their initial values.
    const started = useRef<string | null>(null);

    useEffect(() => {
        if (!book || !book.processing || started.current === book.id) return;
        started.current = book.id;
        const bookId = book.id;
        const initialPageImageMode = !!book.pageImageMode;
        const initialPageImages = (book.pageImagePages || []).length;
        setPhase('processing');
        let linger: ReturnType<typeof setTimeout> | undefined;
        const timer = setInterval(async () => {
            let status;
            try {
                status = await API.getProcessingStatus(bookId);
            } catch {
                return;
            }
            if (status.processing) return;
            clearInterval(timer);
            if (status.pageImageMode !== initialPageImageMode || (status.pageImagePages || 0) !== initialPageImages) {
                setPhase('changed');
            } else {
                setPhase('done');
                linger = setTimeout(() => setPhase('gone'), DONE_LINGER_MS);
            }
        }, POLL_MS);
        return () => {
            clearInterval(timer);
            clearTimeout(linger);
        };
    }, [book]);

    if (phase === 'gone') return null;
    return (
        <div id="processingChip" style={CHIP_STYLE}>
            {phase === 'processing' && <span style={SPIN_STYLE} />}
            <span>
                {phase === 'processing'
                    ? 'Further processing — figures and extras are still being prepared'
                    : phase === 'changed'
                      ? 'Processing finished — reload for the final page rendering'
                      : 'Processing finished'}
            </span>
            {phase === 'changed' && (
                <button type="button" style={RELOAD_STYLE} onClick={() => location.reload()}>
                    Reload
                </button>
            )}
        </div>
    );
}
