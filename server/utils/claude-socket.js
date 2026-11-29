/**
 * Client for the ClaudeInBrowserSocket server
 * (../../ClaudeInBrowserSocket) — a long-running WebSocket service on the LAN
 * that exposes Claude Code's headless mode.
 *
 * Why this and not @anthropic-ai/sdk (which server.js already uses for
 * /discover/ai-enrich): the socket server drives the local `claude` CLI, so it
 * runs on the machine's existing Claude Code login instead of needing an
 * ANTHROPIC_API_KEY. Summarising a chapter is a large, frequent job, so it
 * belongs on the subscription rather than metered API credits.
 *
 * Protocol (one job per connection):
 *   → {prompt, sessionId, resume}
 *   ← {type:'accepted'} | {type:'queued', position}     server acknowledgement
 *   ← {type:'system'|'assistant'|'user', ...}           Claude's stream-json, raw
 *   ← {type:'result', is_error, result}                 terminal, or
 *   ← {type:'error', reason}                            terminal (crash/watchdog)
 *
 * Node 24's built-in global WebSocket is used, so pojo gains no new dependency.
 */

const net = require('net');
const path = require('path');
const { randomUUID } = require('crypto');
const { spawn } = require('child_process');

const SOCKET_URL = process.env.CLAUDE_SOCKET_URL || 'ws://127.0.0.1:8787';
const SOCKET_PORT = Number(process.env.CLAUDE_SOCKET_PORT || 8787);
const SOCKET_HOST = process.env.CLAUDE_SOCKET_HOST || '127.0.0.1';

// The ClaudeInBrowserSocket checkout, which ships an idempotent
// `ensure_server.py` written to be called exactly this way ("by the backend on
// boot, by hand, or from a health check").
//
// __dirname is pojo/utils, so the sibling-of-TTSLite layout is three levels up.
// The candidates are tried in order and the first that exists wins; set
// CLAUDE_SOCKET_DIR to point somewhere else entirely.
function resolveSocketDir() {
    if (process.env.CLAUDE_SOCKET_DIR) return process.env.CLAUDE_SOCKET_DIR;
    const candidates = [
        path.resolve(__dirname, '..', '..', '..', 'ClaudeInBrowserSocket'), // Mini/ClaudeInBrowserSocket
        path.resolve(__dirname, '..', '..', 'ClaudeInBrowserSocket'),       // TTSLite/ClaudeInBrowserSocket
        path.resolve(__dirname, '..', 'ClaudeInBrowserSocket'),             // pojo/ClaudeInBrowserSocket
    ];
    return candidates.find(d => require('fs').existsSync(path.join(d, 'ensure_server.py')))
        || candidates[0];
}

const SOCKET_DIR = resolveSocketDir();

/** How long a summarisation job may run before we give up on it. */
const JOB_TIMEOUT_MS = Number(process.env.CLAUDE_SOCKET_TIMEOUT_MS || 6 * 60 * 1000);

class ClaudeSocketError extends Error {
    constructor(message, code) {
        super(message);
        this.name = 'ClaudeSocketError';
        this.code = code;   // 'socket-down' | 'claude-error' | 'job-failed' | 'timeout'
    }
}

/** True if something is accepting TCP connections on the socket server's port. */
function portOpen(timeoutMs = 500) {
    return new Promise((resolve) => {
        const sock = new net.Socket();
        const done = (ok) => { sock.destroy(); resolve(ok); };
        sock.setTimeout(timeoutMs);
        sock.once('connect', () => done(true));
        sock.once('timeout', () => done(false));
        sock.once('error', () => done(false));
        sock.connect(SOCKET_PORT, SOCKET_HOST);
    });
}

/**
 * Make sure the socket server is up, starting it via its own ensure_server.py
 * if it is not. That script is idempotent and detaches the server into its own
 * session, so calling it repeatedly is safe and the server outlives us.
 * Resolves true if the port is open by the end.
 */
async function ensureSocketServer() {
    if (await portOpen()) return true;

    const script = path.join(SOCKET_DIR, 'ensure_server.py');
    if (!require('fs').existsSync(script)) return false;

    await new Promise((resolve) => {
        const child = spawn('python3', [script, '--port', String(SOCKET_PORT), '--quiet'], {
            cwd: SOCKET_DIR,
            detached: true,
            stdio: 'ignore',
        });
        child.unref();
        child.once('error', resolve);
        child.once('exit', resolve);
        // Never block the request on a wedged starter.
        setTimeout(resolve, 20_000);
    });

    return portOpen(1000);
}

/**
 * Run one prompt to completion.
 *
 * @param {string} prompt
 * @param {object} [options]
 * @param {(text: string) => void} [options.onText]    Called with each chunk of
 *   assistant text as it arrives. Claude's stream-json carries whole content
 *   blocks rather than token deltas, so these are paragraph-sized, not typed.
 * @param {(info: {position: number}) => void} [options.onQueued]  The job is
 *   waiting behind others (the server runs strictly one job at a time).
 * @returns {Promise<string>} the final result text.
 */
async function runPrompt(prompt, options = {}) {
    const { onText, onQueued } = options;

    if (!(await ensureSocketServer())) {
        throw new ClaudeSocketError(
            `No AI server on ${SOCKET_HOST}:${SOCKET_PORT}. Start it with: ` +
            `cd ${SOCKET_DIR} && node server.js`,
            'socket-down',
        );
    }

    return new Promise((resolve, reject) => {
        let ws;
        try {
            ws = new WebSocket(SOCKET_URL);
        } catch (err) {
            reject(new ClaudeSocketError(`Could not open ${SOCKET_URL}: ${err.message}`, 'socket-down'));
            return;
        }

        let settled = false;
        // Accumulated assistant text, used when the terminal `result` frame
        // carries no text of its own.
        let streamed = '';

        const settle = (err, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { ws.close(); } catch { /* already closing */ }
            err ? reject(err) : resolve(value);
        };

        const timer = setTimeout(() => {
            settle(new ClaudeSocketError(
                `The AI server did not finish within ${Math.round(JOB_TIMEOUT_MS / 1000)}s.`,
                'timeout'));
        }, JOB_TIMEOUT_MS);

        ws.addEventListener('open', () => {
            ws.send(JSON.stringify({ prompt, sessionId: randomUUID(), resume: false }));
        });

        ws.addEventListener('message', (event) => {
            let frame;
            try {
                frame = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
            } catch {
                return;   // non-JSON frame — not part of the protocol
            }

            if (frame.type === 'queued') {
                onQueued?.({ position: frame.position });
            } else if (frame.type === 'assistant') {
                const text = (frame.message?.content || [])
                    .filter((b) => b && b.type === 'text')
                    .map((b) => b.text)
                    .join('');
                if (text) {
                    streamed += text;
                    onText?.(text);
                }
            } else if (frame.type === 'result') {
                if (frame.is_error) {
                    settle(new ClaudeSocketError(
                        `Claude returned an error: ${frame.result ?? 'unknown'}`, 'claude-error'));
                } else {
                    settle(null, String(frame.result ?? streamed ?? '').trim());
                }
            } else if (frame.type === 'error') {
                settle(new ClaudeSocketError(
                    frame.reason === 'watchdog'
                        ? 'The AI server timed out waiting for Claude.'
                        : `The AI job failed (${frame.reason}).`,
                    'job-failed'));
            }
        });

        ws.addEventListener('error', () => {
            settle(new ClaudeSocketError(
                `Lost the connection to the AI server at ${SOCKET_URL}.`, 'socket-down'));
        });

        // A close before any terminal frame means the run died mid-flight.
        ws.addEventListener('close', () => {
            settle(new ClaudeSocketError(
                'The AI server closed the connection before finishing.', 'job-failed'));
        });
    });
}

module.exports = { runPrompt, ensureSocketServer, portOpen, ClaudeSocketError, SOCKET_URL, SOCKET_DIR };
