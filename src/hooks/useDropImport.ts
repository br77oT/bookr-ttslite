// Reader drag-and-drop import. Port of public/js/reader-dropimport.js.
//
// Dropping a book file anywhere on the header bar or the bottom
// transport/playback area uploads it and opens the new book in a NEW tab,
// so the reader you're currently in keeps its place. Only reacts to dropped
// files (not text selections or dragged library cards).
//
// Listeners are delegated from document and filtered by the zone selectors,
// so the hook does not care when the header and bottom bar mount.

import { useEffect, useState } from 'react';
import { API } from '../lib/api';
import { appToast } from '../lib/toast';

const ZONES = '.reader-header, .reader-bottom';

/** A drag is only a file import if the drag actually carries files. */
const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');

const zoneOf = (e: DragEvent) => (e.target as Element | null)?.closest?.(ZONES) ?? null;

/**
 * Upload one dropped file and open it in a tab that was opened synchronously
 * inside the drop gesture (so the popup blocker allows it). The tab shows
 * "Importing <name>…" until the job finishes, then goes to the reader — or
 * shows the error.
 */
export async function importInNewTab(file: File, pdfConverter: string) {
    const tab = window.open('', '_blank');
    if (tab) {
        tab.document.title = 'Importing…';
        tab.document.body.style.cssText = 'font:1rem system-ui,sans-serif;color:#333;display:grid;place-items:center;height:100vh;margin:0';
        tab.document.body.innerHTML = '<div>Importing <b></b>…</div>';
        tab.document.querySelector('b')!.textContent = file.name;
    }
    const status = (text: string) => {
        const b = tab?.document.querySelector('b');
        if (b && b.parentElement) b.parentElement.lastChild!.textContent = text;
    };

    try {
        const ack = await API.upload(file, { pdfConverter });
        const result = await API.waitForImport(ack.jobId, (job) => {
            if (job.status === 'queued' && job.queuePosition && job.queuePosition > 1) status(` — queued, #${job.queuePosition} in line`);
            else if (job.step) status(` — ${job.step}`);
        });
        const dest = `/reader/${result.book.slug || encodeURIComponent(result.book.id)}`;
        if (tab) tab.location.href = dest;
        else window.open(dest, '_blank'); // fallback if the tab was blocked
    } catch (err) {
        console.error('Drop import failed:', err);
        const msg = (err as Error).message || 'unknown error';
        if (tab) {
            tab.document.body.innerHTML = '<div style="color:#b00">Import failed: </div>';
            tab.document.querySelector('div')!.append(msg);
        } else {
            appToast('Import failed: ' + msg);
        }
    }
}

/**
 * Installs the drop zones for as long as the component is mounted and
 * returns whether a file is currently hovering one (for the overlay).
 */
export function useDropImport(): boolean {
    const [hovering, setHovering] = useState(false);

    useEffect(() => {
        // The converter dropped PDFs are imported with: the account's
        // preference, defaulting to the reflow converter so dropped PDFs get
        // selectable, reflowing text.
        let importConverter = 'pdftohtml';
        void API.getPreferences()
            .then((prefs) => {
                const c = (prefs as { importConverter?: string }).importConverter;
                if (c) importConverter = c;
            })
            .catch(() => undefined);

        // dragenter/dragleave fire per child element, so count depth to know
        // when the pointer has genuinely left every zone.
        let dragDepth = 0;

        const onEnter = (e: DragEvent) => {
            if (!zoneOf(e) || !isFileDrag(e)) return;
            e.preventDefault();
            dragDepth++;
            setHovering(true);
        };
        const onOver = (e: DragEvent) => {
            if (!zoneOf(e) || !isFileDrag(e)) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        };
        const onLeave = (e: DragEvent) => {
            if (!zoneOf(e) || !isFileDrag(e)) return;
            dragDepth = Math.max(0, dragDepth - 1);
            if (dragDepth === 0) setHovering(false);
        };
        const onDrop = (e: DragEvent) => {
            if (!zoneOf(e) || !isFileDrag(e)) return;
            e.preventDefault();
            dragDepth = 0;
            setHovering(false);
            const files = Array.from(e.dataTransfer?.files || []);
            // Open each tab NOW, synchronously inside the drop gesture.
            files.forEach((file) => void importInNewTab(file, importConverter));
        };

        document.addEventListener('dragenter', onEnter);
        document.addEventListener('dragover', onOver);
        document.addEventListener('dragleave', onLeave);
        document.addEventListener('drop', onDrop);
        return () => {
            document.removeEventListener('dragenter', onEnter);
            document.removeEventListener('dragover', onOver);
            document.removeEventListener('dragleave', onLeave);
            document.removeEventListener('drop', onDrop);
        };
    }, []);

    return hovering;
}
