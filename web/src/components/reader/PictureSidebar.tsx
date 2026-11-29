/**
 * "Find a picture" panel (port of #pictureSidebar in reader.html): the image
 * clicked here is saved into the picture note the panel was opened for.
 */

import { API } from '../../lib/api';
import type { PictureController } from '../../hooks/usePicture';
import PanelClose from './PanelClose';

const SEARCH_ICON = (
    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m20 20-4.8-4.8" />
    </svg>
);

export default function PictureSidebar({ open, picture }: { open: boolean; picture: PictureController }) {
    return (
        <aside id="pictureSidebar" className={`picture-sidebar${open ? '' : ' hidden'}`} aria-label="Find a picture">
            <div className="sidebar-header">
                <PanelClose />
                <span>
                    <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <path d="m21 15-5-5L5 21" />
                    </svg>{' '}
                    Picture
                </span>
                <button id="pictureClose" className="picture-close" type="button" title="Close" onClick={picture.close}>
                    &times;
                </button>
            </div>
            <div className="search-header">
                <input
                    ref={picture.inputRef}
                    type="text"
                    id="pictureInput"
                    className="search-input"
                    placeholder="Who or what to picture…"
                    value={picture.query}
                    onChange={(e) => picture.setQuery(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            void picture.search(picture.query, { force: true });
                        }
                        if (e.key === 'Escape') picture.close();
                    }}
                />
                <button id="pictureGo" className="websearch-go" title="Search for pictures" onClick={() => void picture.search(picture.query, { force: true })}>
                    {SEARCH_ICON}
                </button>
            </div>
            <p id="pictureFor" className="picture-for">
                {picture.forText}
            </p>
            <p id="pictureStatus" className="picture-status" aria-live="polite">
                {picture.status}
            </p>
            <div id="pictureGrid" className="picture-grid">
                {picture.results.map((r, i) => (
                    <button
                        key={`${r.image}-${i}`}
                        className={`picture-cell${picture.saving === r.image ? ' saving' : ''}`}
                        type="button"
                        title={`${r.title || ''}\n${r.source || ''}`}
                        onClick={() => void picture.use(r.image, r.title || '', r.thumbnail)}
                    >
                        {/* Proxied: many hosts refuse hotlinked requests from the page */}
                        <img src={API.imageProxyUrl(r.thumbnail)} alt={r.title || ''} loading="lazy" />
                    </button>
                ))}
            </div>
            <p id="pictureEmpty" className={`toc-empty${picture.note ? ' hidden' : ''}`}>
                Select a name in the text, right-click it and choose “Find a picture”. Pasting an https image address in the box above uses that picture directly.
            </p>
        </aside>
    );
}
