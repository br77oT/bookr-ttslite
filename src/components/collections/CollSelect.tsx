// A <select> of every collection (hidden ones marked), with a "Collection…"
// placeholder. Port of Collections.fillSelect — used by the bulk bar and the
// tag cart's "Add to collection".

import { useCollections } from '../../hooks/useCollections';

export default function CollSelect({
    id,
    value,
    onChange,
    ariaLabel = 'Collection',
}: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    ariaLabel?: string;
}) {
    const { all } = useCollections();
    const known = value && all.some((c) => String(c.id) === value) ? value : '';
    return (
        <select id={id} className="coll-select" aria-label={ariaLabel} value={known} onChange={(e) => onChange(e.target.value)}>
            <option value="">Collection…</option>
            {all.map((c) => (
                <option key={c.id} value={c.id}>
                    {c.name}
                    {c.hidden ? ' (hidden)' : ''}
                </option>
            ))}
        </select>
    );
}
