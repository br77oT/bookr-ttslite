// Right-click menu on a file entry: add to the tag cart, pin to the bottom
// shelf, copy to ~/Downloads/Bkr2 (localhost only) and move to _trash.
// Dropbox / peer files are not on this disk, so those two show disabled.

import { useLayoutEffect, useRef } from 'react';
import { isRemotePath, type FsFile } from '../../lib/browse';
import { isLocalhost } from '../../lib/config';

export interface FileMenuState {
    x: number;
    y: number;
    file: FsFile;
}

interface Props {
    menu: FileMenuState;
    onClose: () => void;
    onAddToCart: (f: FsFile) => void;
    onPin: (f: FsFile) => void;
    onDownload: (f: FsFile) => void;
    onTrash: (f: FsFile) => void;
}

export default function FileMenu({ menu, onClose, onAddToCart, onPin, onDownload, onTrash }: Props) {
    const ref = useRef<HTMLDivElement>(null);
    const f = menu.file;
    const remote = isRemotePath(f.path);

    // Keep the menu on screen near the pointer.
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        el.style.left = Math.min(menu.x, window.innerWidth - r.width - 8) + 'px';
        el.style.top = Math.min(menu.y, window.innerHeight - r.height - 8) + 'px';
    }, [menu]);

    const run = (fn: (f: FsFile) => void) => () => {
        onClose();
        fn(f);
    };

    return (
        <div ref={ref} className="ctx-menu" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
            <div className="ctx-title">{f.name}</div>
            <button type="button" onClick={run(onAddToCart)}>
                Add to tag cart
            </button>
            <button
                type="button"
                disabled={!f.imported}
                title={f.imported ? "Add to the reader's bottom shelf — the row of books you're reading now (Ctrl+Shift+click does the same)" : 'Import the book first'}
                onClick={run(onPin)}
            >
                Pin to bottom shelf
            </button>
            {isLocalhost() && (
                <button type="button" disabled={remote} title={remote ? 'Only files on this machine can be copied' : ''} onClick={run(onDownload)}>
                    Download to ~/Downloads/Bkr2
                </button>
            )}
            <button type="button" disabled={remote} title={remote ? 'Only files on this machine can be moved to _trash' : ''} onClick={run(onTrash)}>
                Move to _trash
            </button>
        </div>
    );
}
