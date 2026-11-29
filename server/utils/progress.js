// Step reporting from inside an import worker.
//
// Converters call step('Doing X') at each stage boundary. When running inside
// the forked import worker (utils/import-worker.js) the step is IPC'd up to
// the queue, which exposes it on the job record — that is what the front-end
// jobs panel shows so the user knows what an import is doing rather than
// staring at an indefinite spinner. When run in-process (import-books.js and
// friends) there is no IPC channel and it degrades to a log line.

function step(name) {
    console.log(`[step] ${name}`);
    if (typeof process.send === 'function' && process.connected) {
        try { process.send({ type: 'progress', step: String(name) }); } catch {}
    }
}

module.exports = { step };
