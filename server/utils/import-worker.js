// One book import, in its own process. Forked by utils/importQueue.js — never
// run directly from the server.
//
// Why a process and not a worker thread: the conversion pipeline blocks on
// execSync (rasterize-bg.js renders every page through pdftoppm) and on large
// synchronous fs/cheerio work. A thread would move that off the main loop but
// still share the heap, and a wedged thread cannot be killed. A process can be
// SIGKILLed, and its memory is its own.
//
// Protocol (IPC, parent -> child): one { type: 'convert', payload } message.
//          (child -> parent): { type: 'done', result } | { type: 'error', error }
// stdout/stderr are piped, not inherited — the queue captures them into the
// job log so a failed import can be explained after the fact.

const { convertBook } = require('./convertBook');
const { ensureCoverThumbs } = require('./coverThumbs');

process.on('message', async (msg) => {
    if (!msg || msg.type !== 'convert') return;

    try {
        const result = await convertBook(msg.payload, {
            // Early-readable notification: forwarded to the queue so the server
            // can register the book while the slow tail (page-image re-render,
            // screenshots) is still running. Plain process.send, NOT send() —
            // that one exits the process.
            onPartial: (partialResult) => {
                if (process.connected) {
                    try { process.send({ type: 'partial', result: partialResult }); } catch {}
                }
            }
        });
        // Resampled 360/720px covers for the grid/shelf; a failure here must
        // never fail the import (the UI falls back to the full cover).
        if (msg.payload && msg.payload.bookPath) {
            await ensureCoverThumbs(msg.payload.bookPath).catch(() => {});
        }
        send({ type: 'done', result });
    } catch (err) {
        send({
            type: 'error',
            error: { message: err && err.message ? err.message : String(err), stack: err && err.stack }
        });
    }
});

// process.send is async; give it a callback so we only exit once the message
// is actually on the wire, otherwise a fast conversion can exit first and the
// parent sees a bare exit code with no result.
function send(msg) {
    if (!process.connected) { process.exit(1); return; }
    process.send(msg, undefined, undefined, () => process.exit(msg.type === 'done' ? 0 : 1));
}

// A converter that leaves a stray handle open (a timer, an unclosed stream)
// must not keep this process alive forever — the queue's timeout would kill it,
// but that logs a misleading "timed out" for work that actually finished.
process.on('disconnect', () => process.exit(0));
