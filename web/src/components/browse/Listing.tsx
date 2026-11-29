// The folder listing: an "up" row, folders, then files — each file as a row
// (or a tile in grid view) with its cover or type icon, a badge for its
// library state, and a tag editor underneath. Port of renderListing /
// makeEntry / makeTagEditor / loadCovers in browse.html.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { coverAt, coverWidth } from '../../lib/covers';
import { dragPayload, fileCover, fileIcon, fileMeta, hitLoc, isRemotePath, withTag, withoutTag, type FsDirHit, type FsFileHit, type FsSearch } from '../../lib/browse';
import CollPill from '../collections/CollPill';
import { BrowseIcon, Spinner } from './icons';

/** A transient badge for a file being imported, keyed by path. */
export interface BadgeState {
    kind: 'importing' | 'imported' | 'error';
    text: string;
}

interface Props {
    dirs: FsDirHit[];
    files: FsFileHit[];
    searching: boolean;
    search: FsSearch | null;
    parent: string | null;
    filter: string;
    dirsOnly: boolean;
    noDirs: boolean;
    view: 'list' | 'grid';
    collPills: boolean;
    badges: Record<string, BadgeState>;
    /** Shown instead of the entries while a folder loads or failed to. */
    placeholder: string | null;
    onOpenDir: (path: string, e: MouseEvent) => void;
    onOpenFile: (f: FsFileHit, e: MouseEvent) => void;
    onFileMenu: (f: FsFileHit, e: MouseEvent) => void;
    onSaveTags: (f: FsFileHit, tags: string[]) => Promise<void>;
    onTrash: (f: FsFileHit) => void;
    onOpenCollection: (id: number) => void;
}

const ROW_COVER_W = 30;

export default function Listing(p: Props) {
    const ref = useRef<HTMLDivElement>(null);
    // A tile's drawn width is only known once the grid is laid out; every
    // cover asks for its own rendered width × devicePixelRatio (rounded up
    // to a 30px step) so the browser draws the thumb ~1:1. Hidden (the
    // reader's flyout closed mid-render): keep the width used last time.
    const [tileW, setTileW] = useState(200);
    const measure = useCallback(() => {
        const el = ref.current;
        if (!el || p.view !== 'grid') return;
        const first = el.querySelector<HTMLElement>('.entry-row');
        if (first && first.clientWidth) setTileW(first.clientWidth);
    }, [p.view]);
    useLayoutEffect(measure, [measure, p.files, p.dirs]);
    useEffect(() => {
        let t: ReturnType<typeof setTimeout> | null = null;
        const onResize = () => {
            if (t) clearTimeout(t);
            t = setTimeout(measure, 250);
        };
        window.addEventListener('resize', onResize);
        return () => {
            window.removeEventListener('resize', onResize);
            if (t) clearTimeout(t);
        };
    }, [measure]);
    // Only the rounded source width matters, so a 1px resize re-renders nothing.
    const coverPx = p.view === 'grid' ? tileW : ROW_COVER_W;
    const coverStep = coverWidth(coverPx);

    function dragStart(e: DragEvent<HTMLButtonElement>, f: FsFileHit) {
        e.dataTransfer.setData('text/plain', JSON.stringify(dragPayload(f)));
        e.dataTransfer.effectAllowed = 'copy';
        e.currentTarget.classList.add('dragging');
        document.body.classList.add('dragging-file', 'dragging-book');
    }
    function dragEnd(e: DragEvent<HTMLButtonElement>) {
        e.currentTarget.classList.remove('dragging');
        document.body.classList.remove('dragging-file', 'dragging-book');
        document.querySelectorAll('.coll-dock .drag-over, .tag-cart.drag-over').forEach((el) => el.classList.remove('drag-over'));
    }

    if (p.placeholder) {
        return (
            <div className={`listing${p.view === 'grid' ? ' grid' : ''}`} id="listing" ref={ref}>
                <div className="listing-empty">{p.placeholder}</div>
            </div>
        );
    }

    const { dirs, files, searching, search } = p;
    const empty = !dirs.length && !files.length;
    let note: string | null = null;
    if (searching) {
        if (search?.noIndexes) note = 'No folders indexed yet — open a folder and click "Index current folder" in the sidebar.';
        else if (empty) note = 'No matches in the indexed folders' + (p.dirsOnly ? ' ("Folders only" is on)' : p.noDirs ? ' ("Hide folders" is on)' : '');
        else if (search?.truncated) note = 'Showing the first matches only — narrow the search.';
    } else if (empty && !p.parent) note = 'Nothing here';
    else if (empty && p.filter.trim()) note = 'No matches in this folder';
    const onlyNote = searching && (search?.noIndexes || empty);

    return (
        <div className={`listing${p.view === 'grid' ? ' grid' : ''}`} id="listing" ref={ref}>
            {!onlyNote && !searching && p.parent && (
                <button type="button" className="entry" onClick={(e) => p.onOpenDir(p.parent!, e)}>
                    <span className="entry-icon icon-folder">
                        <BrowseIcon name="up" />
                    </span>
                    <div className="entry-info">
                        <div className="entry-name">..</div>
                        <div className="entry-meta">Up one folder</div>
                    </div>
                </button>
            )}
            {!onlyNote &&
                dirs.map((d) => (
                    <button key={d.path} type="button" className="entry" onClick={(e) => p.onOpenDir(d.path, e)}>
                        <span className="entry-icon icon-folder">
                            <BrowseIcon name="folder" />
                        </span>
                        <div className="entry-info">
                            <div className="entry-name">{d.name}</div>
                            {searching && <div className="entry-meta">{hitLoc(d)}</div>}
                        </div>
                    </button>
                ))}
            {!onlyNote &&
                files.map((f) => {
                    const badge = p.badges[f.path];
                    return (
                        <div key={f.path} className="entry-row">
                            <button
                                type="button"
                                className="entry"
                                draggable
                                data-path={f.path}
                                data-name={f.name}
                                data-book-id={f.imported ? f.imported.id : undefined}
                                onClick={(e) => p.onOpenFile(f, e)}
                                onContextMenu={(e) => p.onFileMenu(f, e)}
                                onDragStart={(e) => dragStart(e, f)}
                                onDragEnd={dragEnd}
                            >
                                <EntryCover cover={fileCover(f)} px={coverPx} step={coverStep} icon={fileIcon(f.ext)} />
                                <div className="entry-info">
                                    <div className="entry-name">{f.name}</div>
                                    <div className="entry-meta">{fileMeta(f, searching)}</div>
                                </div>
                                {badge ? (
                                    <span className={`entry-badge badge-${badge.kind}`}>
                                        {badge.kind === 'importing' && <Spinner />}
                                        {badge.text}
                                    </span>
                                ) : (
                                    <span className={`entry-badge ${f.imported ? 'badge-imported' : 'badge-new'}`}>
                                        {f.imported ? 'In library' : 'Click to import'}
                                    </span>
                                )}
                            </button>
                            <TagEditor f={f} collPills={p.collPills} onSave={(tags) => p.onSaveTags(f, tags)} onTrash={() => p.onTrash(f)} onOpenCollection={p.onOpenCollection} />
                        </div>
                    );
                })}
            {note && <div className="listing-empty">{note}</div>}
        </div>
    );
}

/**
 * A file's cover at the drawn size, or its type icon. A failed thumb drops
 * back to the full cover and only then to the icon.
 */
function EntryCover({ cover, px, step, icon }: { cover: string | null | undefined; px: number; step: number; icon: 'book' | 'fileText' | 'globe' | 'file' }) {
    const [stage, setStage] = useState<0 | 1 | 2>(0); // 0 thumb, 1 full cover, 2 icon
    useEffect(() => setStage(0), [cover]);
    if (!cover || stage === 2) {
        return (
            <span className="entry-icon">
                <BrowseIcon name={icon} />
            </span>
        );
    }
    // `step` is in the key so a resize past a 30px boundary swaps the src.
    const src = stage === 0 ? coverAt(cover, px) || cover : cover;
    return <img key={`${cover}:${stage === 0 ? step : 'full'}`} className="entry-cover" alt="" loading="lazy" src={src} onError={() => setStage((s) => (s === 0 ? 1 : 2))} />;
}

/**
 * Inline tag editor under a file: removable chips plus an input that
 * autocompletes from the known-tag vocabulary. Lives outside the .entry
 * button (buttons can't hold inputs), so tagging never triggers open/import.
 * Saves are optimistic; the page rolls back on failure.
 */
function TagEditor({
    f,
    collPills,
    onSave,
    onTrash,
    onOpenCollection,
}: {
    f: FsFileHit;
    collPills: boolean;
    onSave: (tags: string[]) => Promise<void>;
    onTrash: () => void;
    onOpenCollection: (id: number) => void;
}) {
    const [value, setValue] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const tags = f.tags || [];
    const remote = isRemotePath(f.path);

    // The input stays mounted across saves, so focus only has to be put back
    // after a chip's × (the button under the pointer is about to vanish).
    function add(raw: string) {
        const next = withTag(tags, raw);
        setValue('');
        inputRef.current?.focus();
        if (next) void onSave(next);
    }
    function remove(t: string) {
        inputRef.current?.focus();
        void onSave(withoutTag(tags, t));
    }

    return (
        <div className="entry-tags">
            {tags.map((t) => (
                <span key={t} className="tag-chip">
                    {t}
                    <button type="button" className="tag-x" title={`Remove "${t}"`} onClick={() => remove(t)}>
                        ×
                    </button>
                </span>
            ))}
            <input
                ref={inputRef}
                className="tag-input"
                placeholder={tags.length ? '+ tag' : '+ add tag'}
                list="tagVocab"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        add(value);
                    } else if (e.key === 'Backspace' && !value && tags.length) remove(tags[tags.length - 1]);
                }}
                onBlur={() => {
                    if (value.trim()) add(value);
                }}
            />
            {collPills && (
                <CollPill bookId={f.imported ? f.imported.id : undefined} path={f.imported ? undefined : f.path} name={f.name} onOpen={onOpenCollection} />
            )}
            <button
                type="button"
                className="tag-del"
                disabled={remote}
                title={remote ? 'Only files on this machine can be moved to _trash' : `Move "${f.name}" to _trash`}
                onClick={onTrash}
            >
                <BrowseIcon name="trash" />
            </button>
        </div>
    );
}
