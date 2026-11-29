// Serialised, out-of-process book imports.
//
// Before this existed, /api/upload ran the whole conversion inline on the
// event loop. A large scanned PDF therefore took the server down: pdf2htmlEX
// via rasterize-bg.js calls execSync('pdftoppm ...') to render every page, and
// execSync parks the main thread in waitpid for the duration. The listen
// socket stayed bound, so the process looked alive while the accept queue grew
// and every request timed out. Two concurrent imports of the same 470MB book
// is what finally wedged it.
//
// So: one forked worker per job (utils/import-worker.js), at most
// IMPORT_CONCURRENCY at a time, each with a wall-clock timeout and a heap cap.
//
// Three details that matter:
//
//  * Workers are forked `detached: true` so each becomes a process-group
//    leader. On timeout or cancel we signal the *group* (-pid), which reaps
//    the converter grandchildren too. This is the bug that let a 7-minute-old
//    pdf2htmlEX survive its own 5-minute exec timeout: that timeout kills the
//    `/bin/sh -c`, not the AppImage and its FUSE helper underneath it.
//  * `finalize` runs in the parent, not the worker. Only the server touches
//    metadata.json, so two imports finishing at once cannot interleave a
//    read-modify-write and lose a book.
//  * stdout/stderr are captured into a bounded log per job, so a failure can
//    be explained without going to look at the server's terminal.

const path = require('path');
const { fork } = require('child_process');

const WORKER = path.join(__dirname, 'import-worker.js');

const CONCURRENCY = Math.max(1, Number(process.env.IMPORT_CONCURRENCY) || 1);
// Poor scans are genuinely slow — a few hundred pages through pdf2htmlEX plus
// a full pdftoppm re-render runs into the tens of minutes. Long, but finite.
const TIMEOUT_MS = Number(process.env.IMPORT_TIMEOUT_MS) || 30 * 60 * 1000;
// Keep a runaway converter from eating the box. The old in-process import was
// sitting at 843MB RSS inside the server itself.
const MAX_HEAP_MB = Number(process.env.IMPORT_MAX_HEAP_MB) || 2048;
const LOG_LINES = 200;      // per job, tail only
const KEEP_FINISHED = 50;   // finished jobs retained for polling

const jobs = new Map();     // id -> job
const waiting = [];         // queued job ids, FIFO
let running = 0;
let seq = 0;

function now() { return Date.now(); }

// ---- public ----------------------------------------------------------------

// spec: {
//   label,        human-readable, shown in the jobs list
//   payload,      passed to convertBook() in the worker
//   dedupeKey,    optional; refuses a second live job with the same key
//   finalize,     async (result) => value   — runs in the PARENT on success
//   cleanup,      async (err) => void       — runs in the PARENT on failure
//   onPartial,    optional async (result) => value — runs in the PARENT when
//                 the worker reports the book readable before it is finished
//                 ("fast open"); its value is exposed as job.result early
//   timeoutMs
// }
// Returns the job record immediately; the caller either responds 202 with
// job.id, or awaits job.promise.
function enqueue(spec) {
    if (spec.dedupeKey) {
        const live = [...jobs.values()].find(j =>
            j.dedupeKey === spec.dedupeKey && (j.status === 'queued' || j.status === 'running'));
        if (live) {
            const err = new Error(`Already importing this file (job ${live.id})`);
            err.code = 'DUPLICATE_IMPORT';
            err.jobId = live.id;
            throw err;
        }
    }

    const id = `imp_${now().toString(36)}_${(++seq).toString(36)}`;
    const job = {
        id,
        label: spec.label || 'import',
        dedupeKey: spec.dedupeKey || null,
        status: 'queued',
        error: null,
        result: null,
        step: null,        // last progress step reported by the worker
        partial: false,    // book registered early, tail still processing
        log: [],
        queuedAt: now(),
        startedAt: null,
        finishedAt: null,
        timeoutMs: spec.timeoutMs || TIMEOUT_MS,
        _spec: spec,
        _child: null,
        _timer: null
    };
    job.promise = new Promise((resolve, reject) => {
        job._resolve = resolve;
        job._reject = reject;
    });
    // Nothing may await this lazily — an enqueue whose caller responds 202 and
    // walks away would otherwise be an unhandled rejection on failure.
    job.promise.catch(() => {});

    jobs.set(id, job);
    waiting.push(id);
    pump();
    return job;
}

function get(id) { return jobs.get(id); }

function list() {
    return [...jobs.values()]
        .sort((a, b) => b.queuedAt - a.queuedAt)
        .map(publicView);
}

// Serialisable view — drops the child handle, the promise and the callbacks.
function publicView(job) {
    return {
        id: job.id,
        label: job.label,
        status: job.status,
        step: job.step,
        partial: job.partial,
        error: job.error,
        book: job.result?.book || null,
        toc: job.result?.toc || null,
        queuedAt: job.queuedAt,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        queuePosition: job.status === 'queued' ? waiting.indexOf(job.id) + 1 : null,
        elapsedMs: job.startedAt ? (job.finishedAt || now()) - job.startedAt : null,
        log: job.log.slice(-40)
    };
}

function cancel(id) {
    const job = jobs.get(id);
    if (!job) return false;
    if (job.status === 'queued') {
        const i = waiting.indexOf(id);
        if (i >= 0) waiting.splice(i, 1);
        settle(job, 'cancelled', new Error('Cancelled before it started'));
        return true;
    }
    if (job.status === 'running') {
        job._cancelled = true;
        killGroup(job);
        return true;
    }
    return false;
}

// Called on server shutdown so a handoff does not leave orphaned converters
// chewing CPU with nothing to report back to.
function shutdown() {
    for (const job of jobs.values()) {
        if (job.status === 'running') killGroup(job);
    }
}

// ---- internals -------------------------------------------------------------

function pump() {
    while (running < CONCURRENCY && waiting.length) {
        const job = jobs.get(waiting.shift());
        if (job && job.status === 'queued') start(job);
    }
}

function start(job) {
    running++;
    job.status = 'running';
    job.startedAt = now();

    let child;
    try {
        child = fork(WORKER, [], {
            // Own process group, so killGroup() reaches the converters this
            // worker spawns — not just the worker itself.
            detached: true,
            silent: true,
            execArgv: [`--max-old-space-size=${MAX_HEAP_MB}`],
            env: { ...process.env }
        });
    } catch (err) {
        running--;
        return finish(job, 'failed', err);
    }
    job._child = child;

    captureOutput(job, child);

    child.on('message', (msg) => {
        if (!msg) return;
        if (msg.type === 'done') {
            job._workerResult = msg.result;
        } else if (msg.type === 'error') {
            job._workerError = Object.assign(new Error(msg.error?.message || 'Conversion failed'),
                                             { stack: msg.error?.stack });
        } else if (msg.type === 'progress') {
            job.step = String(msg.step || '').slice(0, 200) || null;
        } else if (msg.type === 'partial') {
            handlePartial(job, msg.result);
        }
    });

    child.on('error', (err) => { job._workerError = job._workerError || err; });

    child.on('exit', (code, signal) => {
        clearTimeout(job._timer);
        running--;
        // pump() before finalize: finalize is async (metadata + cover thumb)
        // and must not hold the next import behind it.
        pump();

        if (job._cancelled) return finish(job, 'cancelled', new Error('Cancelled'));
        if (job._timedOut) {
            return finish(job, 'timeout',
                new Error(`Timed out after ${Math.round(job.timeoutMs / 60000)} min`));
        }
        if (job._workerResult) return finish(job, 'done', null, job._workerResult);
        if (job._workerError) return finish(job, 'failed', job._workerError);
        // Died without saying why — OOM kill, a converter segfault, a hard
        // process.exit somewhere. The captured log is the only evidence.
        const how = signal ? `killed by ${signal}` : `exit code ${code}`;
        finish(job, 'failed', new Error(`Import worker died (${how}). ${lastLogLine(job)}`.trim()));
    });

    job._timer = setTimeout(() => {
        job._timedOut = true;
        log(job, `[queue] timeout after ${job.timeoutMs}ms — killing worker group`);
        killGroup(job);
    }, job.timeoutMs);

    child.send({ type: 'convert', payload: job._spec.payload });
}

// The worker says the book is readable before the conversion has fully
// finished. Run the caller's onPartial (registers the book, in the parent —
// same single-writer rule as finalize) and expose its value as the job result,
// so pollers see `book` while status is still 'running'. Kept as a promise so
// finish() can serialise the final metadata write behind it.
function handlePartial(job, result) {
    if (job._partialPromise || typeof job._spec?.onPartial !== 'function') return;
    job._partialPromise = (async () => {
        try {
            job.result = await job._spec.onPartial(result);
            job.partial = true;
            log(job, '[queue] book registered early — readable while processing continues');
        } catch (e) {
            log(job, `! early registration failed: ${e.message}`);
        }
    })();
}

// Mirror the worker's output into the server log (prefixed, so interleaved
// imports stay tellable apart) and keep a bounded tail on the job.
function captureOutput(job, child) {
    const tag = `[import ${job.id}]`;
    for (const [stream, name] of [[child.stdout, 'out'], [child.stderr, 'err']]) {
        if (!stream) continue;
        let buf = '';
        stream.setEncoding('utf-8');
        stream.on('data', (chunk) => {
            buf += chunk;
            const lines = buf.split('\n');
            buf = lines.pop();
            for (const line of lines) {
                if (!line.trim()) continue;
                log(job, name === 'err' ? `! ${line}` : line);
                console.log(`${tag} ${line}`);
            }
        });
        stream.on('end', () => { if (buf.trim()) log(job, buf); });
    }
}

function log(job, line) {
    job.log.push(line);
    if (job.log.length > LOG_LINES) job.log.splice(0, job.log.length - LOG_LINES);
}

function lastLogLine(job) {
    for (let i = job.log.length - 1; i >= 0; i--) {
        if (job.log[i].trim()) return job.log[i].slice(0, 300);
    }
    return '';
}

// SIGKILL the worker's whole process group. SIGTERM first would be politer,
// but the thing we are usually killing is a wedged execSync whose child
// ignores it, and the caller has already waited out the timeout.
function killGroup(job) {
    const child = job._child;
    if (!child || child.killed || child.exitCode !== null) return;
    try {
        process.kill(-child.pid, 'SIGKILL');   // negative pid = process group
    } catch {
        try { child.kill('SIGKILL'); } catch {}
    }
}

async function finish(job, status, err, workerResult) {
    // An in-flight early registration must land (or fail) before the final
    // finalize/cleanup touches the same book record.
    if (job._partialPromise) { try { await job._partialPromise; } catch {} }

    if (status === 'done') {
        job.step = null;
        try {
            job.result = job._spec.finalize ? await job._spec.finalize(workerResult) : workerResult;
        } catch (e) {
            return finish(job, 'failed', e);   // registration failed — treat as a failed import
        }
        job.partial = false;   // fully registered now
        return settle(job, 'done', null);
    }

    if (job._spec.cleanup) {
        try { await job._spec.cleanup(err); } catch (e) {
            log(job, `! cleanup failed: ${e.message}`);
        }
    }
    settle(job, status, err);
}

function settle(job, status, err) {
    if (job.finishedAt) return;
    job.status = status;
    job.finishedAt = now();
    job._child = null;
    job._spec = { payload: job._spec?.payload };   // drop callback closures
    if (err) {
        job.error = err.message;
        job._reject(err);
    } else {
        job._resolve(job.result);
    }
    prune();
}

// Keep the last N finished jobs so a client that polls late still gets an
// answer; drop the rest so a long-lived server does not accumulate them.
function prune() {
    const finished = [...jobs.values()]
        .filter(j => j.finishedAt)
        .sort((a, b) => a.finishedAt - b.finishedAt);
    while (finished.length > KEEP_FINISHED) jobs.delete(finished.shift().id);
}

module.exports = { enqueue, get, list, cancel, shutdown, publicView, CONCURRENCY, TIMEOUT_MS };
