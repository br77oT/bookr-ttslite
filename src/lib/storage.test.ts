// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

/**
 * The namespace is read from the bkr_uid cookie at module load, so each case
 * sets the cookie and then imports a fresh copy of the module.
 */
async function loadStore(uid?: string) {
    vi.resetModules();
    document.cookie = uid ? `bkr_uid=${uid}` : 'bkr_uid=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    return (await import('./storage')).store;
}

describe('per-user localStorage namespace', () => {
    it('prefixes keys with the signed-in user id', async () => {
        localStorage.clear();
        const store = await loadStore('7');
        store.set('tts-preload', true);
        expect(localStorage.getItem('u7:tts-preload')).toBe('true');
        expect(localStorage.getItem('tts-preload')).toBeNull();
        expect(store.getBool('tts-preload')).toBe(true);
    });

    it('keeps two accounts apart', async () => {
        localStorage.clear();
        const a = await loadStore('7');
        a.set('tts-voice', 'alba');
        const b = await loadStore('8');
        expect(b.get('tts-voice')).toBeNull();
        b.set('tts-voice', 'ryan');
        expect((await loadStore('7')).get('tts-voice')).toBe('alba');
    });

    it('falls back to legacy unprefixed keys for user 1', async () => {
        localStorage.clear();
        localStorage.setItem('tts-server-speed', '1.5');
        const store = await loadStore('1');
        // Nothing written under u1: yet, so the pre-accounts value still reads.
        expect(store.getNum('tts-server-speed', 1)).toBe(1.5);
        // Once written, the namespaced copy wins.
        store.set('tts-server-speed', 2);
        expect(store.getNum('tts-server-speed', 1)).toBe(2);
    });

    it('does not prefix when no session cookie is present', async () => {
        localStorage.clear();
        const store = await loadStore();
        store.set('tts-muted', true);
        expect(localStorage.getItem('tts-muted')).toBe('true');
    });

    it('returns the fallback for missing or corrupt JSON', async () => {
        localStorage.clear();
        const store = await loadStore('7');
        expect(store.getJSON('nope', { a: 1 })).toEqual({ a: 1 });
        store.set('broken', '{not json');
        expect(store.getJSON('broken', null)).toBeNull();
    });
});

describe('getBookProgress', () => {
    it('prefers the stored percentage, then derives one, then gives up', async () => {
        localStorage.clear();
        vi.resetModules();
        document.cookie = 'bkr_uid=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        const { store, getBookProgress } = await import('./storage');

        store.setJSON('reader-position-a', { progressPercent: 42 });
        expect(getBookProgress('a')).toBe(42);

        store.setJSON('reader-position-b', { absolutePosition: 50, totalSentences: 200 });
        expect(getBookProgress('b')).toBe(25);

        expect(getBookProgress('c')).toBe(0);
    });
});
