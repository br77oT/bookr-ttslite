// Tag cart: drag files in (or right-click ▸ Add to tag cart), then tag or
// download the whole pile at once. The cart survives navigation so files can
// be gathered across folders. Port of the cart half of browse.html.

import { useEffect, useRef, useState, type DragEvent } from 'react';
import { BrowseApi } from '../../lib/apiPages';
import type { CartItem } from '../../lib/browse';
import { isLocalhost } from '../../lib/config';
import { BrowseIcon } from './icons';

interface Props {
    cart: CartItem[];
    open: boolean;
    onToggle: () => void;
    onChange: (cart: CartItem[]) => void;
    onDrop: (item: { path?: string; name?: string }) => void;
    /** path → resulting tags, after a bulk change, so the listing can refresh. */
    onTagsChanged: (tags: Record<string, string[]>, tag: string) => void;
    onError: (msg: string) => void;
    /** A short status flash ("Added 2"), driven by the page as well. */
    flash: string;
    setFlash: (msg: string) => void;
}

export default function TagCart({ cart, open, onToggle, onChange, onDrop, onTagsChanged, onError, flash, setFlash }: Props) {
    const [tag, setTag] = useState('');
    const [dragOver, setDragOver] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const local = isLocalhost();

    // The flash clears itself after 2.5 s.
    useEffect(() => {
        if (!flash) return;
        const t = setTimeout(() => setFlash(''), 2500);
        return () => clearTimeout(t);
    }, [flash, setFlash]);

    async function apply(mode: 'add' | 'remove') {
        const t = tag.trim();
        if (!t) return inputRef.current?.focus();
        if (!cart.length) return;
        try {
            const data = await BrowseApi.bulkTags(
                cart.map((it) => it.path),
                mode,
                [t],
            );
            onTagsChanged(data.tags, t);
            setTag('');
            const verb = mode === 'add' ? 'Tagged' : 'Untagged';
            setFlash(data.changed ? `${verb} ${data.changed} file${data.changed === 1 ? '' : 's'}` : 'No change');
        } catch (err) {
            onError(`Bulk tag failed: ${(err as Error).message}`);
        }
    }

    async function downloadAll() {
        if (!cart.length) return setFlash('Cart is empty');
        setDownloading(true);
        try {
            const data = await BrowseApi.downloadMany(cart.map((it) => it.path));
            setFlash(`Copied ${data.copied.length} to ${data.dir}`);
            if (data.errors.length) onError('Not copied: ' + data.errors.map((e) => `${e.path.split('/').pop()} (${e.error})`).join('; '));
        } catch (err) {
            onError(`Download failed: ${(err as Error).message}`);
        } finally {
            setDownloading(false);
        }
    }

    function drop(e: DragEvent) {
        e.preventDefault();
        setDragOver(false);
        document.body.classList.remove('dragging-file', 'dragging-book');
        let it: { path?: string; name?: string } | null = null;
        try {
            it = JSON.parse(e.dataTransfer.getData('text/plain'));
        } catch {
            return;
        }
        if (it && it.path) onDrop(it);
    }

    return (
        <aside
            className={`tag-cart${open ? '' : ' collapsed'}${dragOver ? ' drag-over' : ''}`}
            id="tagCart"
            onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                setDragOver(true);
            }}
            onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
            }}
            onDrop={drop}
        >
            <div className="tag-cart-header" id="cartHeader" title="Click to collapse or expand" onClick={onToggle}>
                <span className="tag-cart-title" id="cartTitle">
                    <BrowseIcon name="cart" />
                    Tag cart
                </span>
                <span className="tag-cart-count" id="cartCount">
                    {cart.length}
                </span>
                <span className="tag-cart-chevron" id="cartChevron">
                    {open ? '▾' : '▸'}
                </span>
            </div>
            <div className="tag-cart-body" id="cartBody">
                <div className="tag-cart-list" id="cartList">
                    {cart.length ? (
                        cart.map((it) => (
                            <div key={it.path} className="cart-item" title={it.name}>
                                <span className="cart-item-title">{it.name}</span>
                                <button
                                    type="button"
                                    className="cart-item-remove"
                                    title="Remove"
                                    onClick={() => onChange(cart.filter((x) => x.path !== it.path))}
                                >
                                    ×
                                </button>
                            </div>
                        ))
                    ) : (
                        <div className="cart-empty">Drag files here (or right-click one ▸ Add to tag cart), then tag or download them all at once.</div>
                    )}
                </div>
                <input
                    ref={inputRef}
                    type="text"
                    id="cartTagInput"
                    className="bulk-tag-input"
                    placeholder="Tag name…"
                    list="tagVocab"
                    autoComplete="off"
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            void apply('add');
                        }
                    }}
                />
                <div className="tag-cart-actions">
                    <button type="button" className="bulk-btn add" id="cartAdd" disabled={!cart.length} onClick={() => void apply('add')}>
                        Add to all
                    </button>
                    <button type="button" className="bulk-btn remove" id="cartRemove" disabled={!cart.length} onClick={() => void apply('remove')}>
                        Remove
                    </button>
                </div>
                <div className="tag-cart-footer">
                    <button type="button" className="link-btn" id="cartClear" onClick={() => onChange([])}>
                        Empty cart
                    </button>
                    {local && (
                        <button
                            type="button"
                            className="link-btn"
                            id="cartDownload"
                            title="Copy every file in the cart to ~/Downloads/Bkr2"
                            disabled={downloading}
                            onClick={() => void downloadAll()}
                        >
                            Download all
                        </button>
                    )}
                    <span className="tag-cart-status" id="cartStatus">
                        {flash}
                    </span>
                </div>
            </div>
        </aside>
    );
}
