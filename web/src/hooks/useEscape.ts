import { useEffect } from 'react';

/**
 * Esc closes a modal, the way clicking its backdrop does. The original only
 * wired this for the companion and shortcuts modals; here every modal with a
 * backdrop gets it. The reader's own Esc handler still runs and only ever
 * closes more things. Pass the same guard the backdrop uses (e.g. the share
 * modal's "not while generating"), so Esc can never close more than a click.
 */
export function useEscape(onClose: () => void) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);
}
