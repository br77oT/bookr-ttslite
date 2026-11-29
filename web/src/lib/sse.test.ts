import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSseStream, SseError, streamSse } from './sse';

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
    const enc = new TextEncoder();
    return new ReadableStream({
        start(controller) {
            for (const c of chunks) controller.enqueue(enc.encode(c));
            controller.close();
        },
    });
}

async function collect<T>(gen: AsyncGenerator<T>) {
    const out: T[] = [];
    for await (const v of gen) out.push(v);
    return out;
}

describe('readSseStream', () => {
    it('parses a sample stream into {event, data} frames', async () => {
        const sample =
            'event: status\ndata: {"phase":"reading","chars":12000}\n\n' +
            'event: delta\ndata: {"text":"Hello "}\n\n' +
            'event: delta\ndata: {"text":"world"}\n\n' +
            'event: done\ndata: {"summary":{"text":"Hello world"},"cached":false}\n\n';
        const frames = await collect(readSseStream(streamOf([sample])));
        expect(frames).toEqual([
            { event: 'status', data: { phase: 'reading', chars: 12000 } },
            { event: 'delta', data: { text: 'Hello ' } },
            { event: 'delta', data: { text: 'world' } },
            { event: 'done', data: { summary: { text: 'Hello world' }, cached: false } },
        ]);
    });

    it('reassembles frames split across chunks and defaults the event name', async () => {
        const frames = await collect(readSseStream(streamOf(['data: {"a":', '1}\n', '\ndata: {"b":2}\n\n'])));
        expect(frames).toEqual([
            { event: 'message', data: { a: 1 } },
            { event: 'message', data: { b: 2 } },
        ]);
    });

    it('joins multi-line data and skips malformed frames', async () => {
        const frames = await collect(readSseStream(streamOf(['data: {"x":\ndata: 1}\n\nevent: delta\ndata: not json\n\n: comment only\n\n'])));
        expect(frames).toEqual([{ event: 'message', data: { x: 1 } }]);
    });
});

describe('streamSse', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('dispatches events to handlers and throws on an unhandled error event', async () => {
        const body = streamOf(['event: delta\ndata: {"text":"hi"}\n\nevent: error\ndata: {"error":"boom","code":"socket-down"}\n\n']);
        vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200 })));
        const deltas: string[] = [];
        await expect(streamSse('/api/x', { q: 1 }, { delta: (d: { text: string }) => deltas.push(d.text) })).rejects.toMatchObject({
            message: 'boom',
            code: 'socket-down',
        });
        expect(deltas).toEqual(['hi']);
    });

    it('surfaces a pre-stream JSON failure as an SseError', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Bad chapter index' }), { status: 400 })));
        await expect(streamSse('/api/x', {}, {})).rejects.toBeInstanceOf(SseError);
        await expect(streamSse('/api/x', {}, {})).rejects.toThrow('Bad chapter index');
    });
});
