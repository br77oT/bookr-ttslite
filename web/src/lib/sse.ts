// Server-Sent Events over fetch, for the library backend's streaming AI
// endpoints (summaries, reports, ask). Port of readSseStream in
// public/js/reader-summary.js plus the fetch-and-dispatch loop every caller
// repeated around it.
//
// The backend answers a pre-stream failure (bad index, missing book) as plain
// JSON with a non-2xx status, and an in-stream failure as an `error` event —
// both surface here as a thrown Error (with `.code` for the event kind).

import { lib } from './config';

export interface SseEvent<T = unknown> {
    event: string;
    data: T;
}

/** Parse an SSE byte stream into {event, data} objects. Frames are blank-line separated. */
export async function* readSseStream(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let split: number;
        while ((split = buf.indexOf('\n\n')) !== -1) {
            const frame = buf.slice(0, split);
            buf = buf.slice(split + 2);
            let event = 'message';
            const dataLines: string[] = [];
            for (const line of frame.split('\n')) {
                if (line.startsWith('event: ')) event = line.slice(7).trim();
                else if (line.startsWith('data: ')) dataLines.push(line.slice(6));
            }
            if (!dataLines.length) continue;
            try {
                yield { event, data: JSON.parse(dataLines.join('\n')) };
            } catch {
                /* partial or malformed frame — skip */
            }
        }
    }
}

export class SseError extends Error {
    code?: string;
    constructor(message: string, code?: string) {
        super(message);
        this.name = 'SseError';
        this.code = code;
    }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SseHandlers = Record<string, ((data: any) => void) | undefined> & {
    /** Called for every event, before the named handler. */
    onEvent?: (evt: SseEvent) => void;
};

/**
 * POST `body` to `path` on the library backend and dispatch each SSE event to
 * `handlers[event]`. Resolves when the stream ends. An `error` event is thrown
 * as SseError(data.error, data.code) unless the caller handles 'error' itself.
 */
export async function streamSse(
    path: string,
    body: unknown,
    handlers: SseHandlers,
    signal?: AbortSignal,
    method = 'POST',
): Promise<void> {
    const res = await fetch(lib(path), {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
    });

    if (!res.ok || !res.body) {
        let msg = `Request failed (${res.status})`;
        try {
            msg = (await res.json()).error || msg;
        } catch {
            /* not JSON */
        }
        throw new SseError(msg);
    }

    for await (const evt of readSseStream(res.body)) {
        handlers.onEvent?.(evt);
        const fn = handlers[evt.event];
        if (fn) {
            fn(evt.data);
        } else if (evt.event === 'error') {
            const d = (evt.data || {}) as { error?: string; code?: string };
            throw new SseError(d.error || 'Stream failed', d.code);
        }
    }
}
