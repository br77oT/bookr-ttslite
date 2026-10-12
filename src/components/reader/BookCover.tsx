/**
 * The book's cover in the chrome: beside the title in the header
 * (#headerCover) and at the left of the transport bar where a media player
 * puts its album art (#transportCover). One preference covers both (Settings ▸
 * Appearance ▸ Show book cover, body.covers-hidden); books with no cover on
 * disk simply never show one, and a cover recorded in the library but since
 * deleted hides itself rather than leaving a broken-image box.
 */

import { useEffect, useState } from 'react';
import { searchBookOnWeb } from '../../hooks/useCovers';
import type { Book } from '../../lib/types';

interface Props {
    id: 'headerCover' | 'transportCover';
    className: string;
    book: Book | null;
}

export default function BookCover({ id, className, book }: Props) {
    const url = book?.coverUrl || null;
    const [broken, setBroken] = useState<string | null>(null);
    useEffect(() => setBroken(null), [url]);
    const shown = !!url && broken !== url;
    return (
        <img
            id={id}
            className={`${className}${shown ? '' : ' hidden'}`}
            src={shown ? url! : undefined}
            alt=""
            aria-hidden="true"
            title={book?.title ? `${book.title} — look this book up on DuckDuckGo` : ''}
            onError={() => setBroken(url)}
            onClick={() => searchBookOnWeb(book)}
        />
    );
}
