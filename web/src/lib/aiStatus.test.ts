import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({
    API: {
        getAiStatus: vi.fn(),
        startAi: vi.fn(),
    },
}));

import { API } from './api';
import { _resetAiStatusForTests, describeAiState, getAiState, markAiDown, markAiUp, refreshAiStatus, startAi } from './aiStatus';

const mocked = API as unknown as { getAiStatus: ReturnType<typeof vi.fn>; startAi: ReturnType<typeof vi.fn> };

describe('describeAiState', () => {
    const base = { up: null, canStart: true, url: 'ws://127.0.0.1:8787', dir: '/srv/cib', error: null, starting: false };

    it('says Checking… until first asked', () => {
        expect(describeAiState(base)).toMatchObject({ cls: 'unknown', label: 'Checking…', canStart: false });
    });

    it('offers Start it only when down and startable', () => {
        const down = describeAiState({ ...base, up: false });
        expect(down).toMatchObject({ cls: 'down', label: 'AI offline', canStart: true });
        expect(down.title).toContain('cd /srv/cib && node server.js');
        expect(describeAiState({ ...base, up: false, canStart: false }).canStart).toBe(false);
        expect(describeAiState({ ...base, up: false, starting: true })).toMatchObject({ cls: 'starting', label: 'Starting…', canStart: false });
    });

    it('prefers the recorded error as the tooltip when down', () => {
        expect(describeAiState({ ...base, up: false, error: 'socket refused' }).title).toBe('socket refused');
    });

    it('names the url when up', () => {
        expect(describeAiState({ ...base, up: true })).toMatchObject({ cls: 'up', label: 'AI online', title: 'The AI server is running at ws://127.0.0.1:8787' });
    });
});

describe('the shared store', () => {
    beforeEach(() => {
        _resetAiStatusForTests();
        mocked.getAiStatus.mockReset();
        mocked.startAi.mockReset();
    });
    afterEach(() => vi.useRealTimers());

    it('fetches once and trusts the answer for a while', async () => {
        mocked.getAiStatus.mockResolvedValue({ up: true, url: 'ws://x', dir: '/d', canStart: true });
        await refreshAiStatus();
        await refreshAiStatus();
        expect(mocked.getAiStatus).toHaveBeenCalledTimes(1);
        expect(getAiState()).toMatchObject({ up: true, url: 'ws://x', dir: '/d' });
        await refreshAiStatus(true);
        expect(mocked.getAiStatus).toHaveBeenCalledTimes(2);
    });

    it('says nothing (unknown) when the host itself cannot be reached', async () => {
        mocked.getAiStatus.mockRejectedValue(new Error('offline'));
        await refreshAiStatus();
        expect(getAiState().up).toBeNull();
    });

    it('marks down and up without polling, keeping the error', () => {
        markAiDown('socket-down');
        expect(getAiState()).toMatchObject({ up: false, error: 'socket-down' });
        markAiUp();
        expect(getAiState()).toMatchObject({ up: true, error: null });
    });

    it('records a failed start as down with the message', async () => {
        mocked.startAi.mockRejectedValue(new Error('no starter'));
        await startAi();
        expect(getAiState()).toMatchObject({ up: false, error: 'no starter', starting: false });
    });

    it('takes the server answer after a start', async () => {
        mocked.startAi.mockResolvedValue({ up: true, url: 'ws://y', dir: '/e', canStart: true, error: null });
        await startAi();
        expect(getAiState()).toMatchObject({ up: true, url: 'ws://y', starting: false });
    });
});
