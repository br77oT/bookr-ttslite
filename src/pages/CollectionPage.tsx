// One collection on its own page: /collection/<id>-<slug>. The same drawer
// the library opens, rendered inline, so name, notes, tasks, books and files
// are all editable here and the URL can be linked or bookmarked. Port of
// collection.html.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import CollDrawer from '../components/collections/CollDrawer';
import { useCollections } from '../hooks/useCollections';
import { API } from '../lib/api';
import { parsePageId } from '../lib/collections';
import { setPageTitle } from '../lib/config';
import type { BookSummary } from '../lib/types';

const PAGE_CSS = `
.coll-page-head { display: flex; align-items: center; gap: 1rem; margin: 0 0 1rem; }
.coll-page-head h1 { font-size: 1.1rem; margin: 0; color: var(--tx-faint); font-weight: 500; }
.coll-page-links { display: flex; gap: 0.75rem; margin: 1rem 0 0; font-size: 0.85rem; }
.coll-page-note { color: var(--tx-faint); padding: 2rem 0; }
`;

export default function CollectionPage() {
    const { id: segment } = useParams();
    const id = parsePageId(segment);
    const navigate = useNavigate();
    const coll = useCollections();
    const [books, setBooks] = useState<BookSummary[]>([]);
    const hadIt = useRef(false);

    // The drawer is the page: body.coll-page lays it out inline, and the
    // dock/panel state keys (none are used here) would live under 'page'.
    useLayoutEffect(() => {
        document.body.classList.add('coll-page');
        document.body.dataset.collStore = 'page';
        return () => {
            document.body.classList.remove('coll-page');
            delete document.body.dataset.collStore;
        };
    }, []);

    useEffect(() => {
        setPageTitle('Collection');
        API.getLibrary()
            .then((r) => setBooks(Array.isArray(r) ? r : []))
            .catch(() => setBooks([]));
    }, []);

    const exists = !!(id && coll.byId(id));
    useEffect(() => {
        if (!coll.loaded || !id) return;
        if (exists) {
            hadIt.current = true;
            coll.actions.openDetail(id);
        } else if (hadIt.current) {
            // The collection was deleted from this page: back to the library
            navigate('/library');
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [coll.loaded, exists, id]);

    useEffect(() => () => coll.actions.closeDetail(), [coll.actions]);

    let note: string | null = null;
    if (!id) note = 'No collection in the address.';
    else if (coll.loaded && !exists && !hadIt.current) note = 'No such collection — it may have been deleted, or it belongs to another account.';

    return (
        <div className="container">
            <style>{PAGE_CSS}</style>
            <div className="coll-page-head">
                <Link to="/library" className="back-link">
                    ← Library
                </Link>
                <h1>Collection</h1>
            </div>
            {exists && <CollDrawer books={books} page filterLabel="Open in library" />}
            {note && (
                <div className="coll-page-note" id="collPageNote">
                    {note}
                </div>
            )}
        </div>
    );
}
