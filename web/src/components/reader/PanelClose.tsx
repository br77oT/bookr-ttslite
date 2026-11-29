/**
 * The × in a side panel's header. Panels don't all take an onClose, so it
 * asks the reader page to close whichever panel is open (`reader-close-panel`
 * on document); a panel with its own close handler can pass `onClose`.
 */
export default function PanelClose({ onClose, label = 'Close this panel' }: { onClose?: () => void; label?: string }) {
    return (
        <button
            type="button"
            className="panel-close"
            title={label}
            aria-label={label}
            onClick={() => (onClose ? onClose() : document.dispatchEvent(new CustomEvent('reader-close-panel')))}
        >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
                <path d="m6 6 12 12" />
                <path d="m18 6-12 12" />
            </svg>
        </button>
    );
}
