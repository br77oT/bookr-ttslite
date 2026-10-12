/**
 * Debug readouts for the code detector (reader.html #debugPanel's stats and
 * Re-scan button): unique sentences tagged as code, total sentences, and a
 * button that runs the detector again. Lives in the header's debug row.
 */

import { useEffect, useState } from 'react';
import type { ReaderController } from '../../hooks/useReader';
import { CODE_TAGGED_EVENT, countCodeSentences } from '../../lib/codeDetect';
import { applySentenceColorClasses, tagCodeSentences } from '../../lib/decorations';

export default function CodeDebugStats({ reader }: { reader: ReaderController }) {
    const [counts, setCounts] = useState({ code: 0, total: 0 });

    useEffect(() => {
        const update = () => setCounts(countCodeSentences(reader.contentViewerRef.current));
        update();
        document.addEventListener(CODE_TAGGED_EVENT, update);
        return () => document.removeEventListener(CODE_TAGGED_EVENT, update);
    }, [reader.contentViewerRef, reader.loadingChapter]);

    const rescan = () => {
        const viewer = reader.contentViewerRef.current;
        tagCodeSentences(reader.sentenceElementsRef.current);
        if (viewer) applySentenceColorClasses(viewer);
    };

    return (
        <>
            <span className="debug-stat" title="Unique sentences currently tagged as code — handy for spotting merge problems">
                Code sentences: <span id="debugCodeCount">{counts.code}</span>
            </span>
            <span className="debug-stat" title="Unique sentence ids in this section">
                Sentences: <span id="debugSentenceCount">{counts.total}</span>
            </span>
            <button id="debugRescanBtn" className="toc-toggle" type="button" title="Run the code detector again" onClick={rescan}>
                Re-scan
            </button>
        </>
    );
}
