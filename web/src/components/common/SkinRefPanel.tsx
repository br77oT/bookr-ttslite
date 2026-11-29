import { SKINS, Skin, usePref } from '../../lib/prefs';
import { setSkinRef, useSkinRef } from '../../lib/skinRef';

/**
 * Floating picture of the image the current skin was based on (Settings ▸
 * Skin ▸ "Show original"), so the skin can be compared with its source.
 * Click the picture to toggle large/small.
 */
export default function SkinRefPanel() {
    const skin = usePref(Skin);
    const ref = useSkinRef();
    const entry = SKINS.find((k) => k.value === skin);
    if (!ref.open || !entry?.ref) return null;
    return (
        <div className={`skin-ref skin-ref-${ref.side}${ref.large ? ' skin-ref-large' : ''}`} role="complementary" aria-label={`${entry.label} skin reference`}>
            <div className="skin-ref-head">
                <span className="skin-ref-title">{entry.label} — original</span>
                <button type="button" title={ref.large ? 'Smaller' : 'Larger'} onClick={() => setSkinRef({ large: !ref.large })}>
                    {ref.large ? '−' : '+'}
                </button>
                <button type="button" title="Move to the other side" onClick={() => setSkinRef({ side: ref.side === 'right' ? 'left' : 'right' })}>
                    ⇄
                </button>
                <button type="button" title="Close" onClick={() => setSkinRef({ open: false })}>
                    ×
                </button>
            </div>
            <img src={entry.ref} alt={`The image the ${entry.label} skin is based on`} onClick={() => setSkinRef({ large: !ref.large })} />
        </div>
    );
}
