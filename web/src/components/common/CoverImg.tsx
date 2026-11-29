import { useEffect, useState } from 'react';
import { coverAt, coverSrcset, coverThumb, type HasCover } from '../../lib/covers';

/**
 * An <img> for a book cover that asks for a resampled variant and falls back
 * to the full-size original when that does not exist yet (a book imported
 * seconds ago has no thumbnails). Port of covers.js / setCoverImg.
 *
 * Two ways to size it:
 *   <CoverImg book={book} sizes="(max-width: 768px) 50vw, 260px" />
 *     srcset over cover-120/360/720.jpg; `sizes` is the CSS width it is drawn
 *     at, so the browser picks the right one for the screen density.
 *   <CoverImg url={book.coverUrl} px={34} />
 *     one exact width (any 30px step), for rows and tiles of a known size.
 */
export default function CoverImg({
    book,
    url,
    px,
    sizes,
    className,
    alt = '',
    title,
    draggable,
    loading = 'lazy',
}: {
    book?: HasCover;
    url?: string | null;
    px?: number;
    sizes?: string;
    className?: string;
    alt?: string;
    title?: string;
    draggable?: boolean;
    loading?: 'lazy' | 'eager';
}) {
    const full = url ?? book?.coverUrl ?? null;
    const useSrcset = px == null;
    const initial = () => (full ? (useSrcset ? coverThumb({ coverUrl: full }, 360) : coverAt(full, px)) : null);
    const [src, setSrc] = useState<string | null | undefined>(initial);
    const [fellBack, setFellBack] = useState(false);
    useEffect(() => {
        setSrc(initial());
        setFellBack(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [full, px]);
    if (!full || !src) return null;
    return (
        <img
            src={src}
            srcSet={useSrcset && !fellBack ? coverSrcset({ coverUrl: full }) : undefined}
            sizes={useSrcset && !fellBack ? sizes : undefined}
            alt={alt}
            title={title}
            loading={loading}
            className={className}
            draggable={draggable}
            onError={() => {
                // A missing thumb: drop srcset/sizes and show the original.
                if (src !== full) {
                    setFellBack(true);
                    setSrc(full);
                }
            }}
        />
    );
}
