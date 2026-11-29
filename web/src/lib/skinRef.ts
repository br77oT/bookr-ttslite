// The reference picture each skin was modelled on, floated over the app so the
// skin can be compared against its source. Open/large/side are remembered per
// browser (not synced: a comparison aid, not a preference).

import { useSyncExternalStore } from 'react';
import { store } from './storage';

export interface SkinRefState {
    open: boolean;
    large: boolean;
    side: 'right' | 'left';
}

const KEY = 'skin-ref';
let state: SkinRefState = read();
const listeners = new Set<() => void>();

function read(): SkinRefState {
    try {
        const v = JSON.parse(store.get(KEY) || '{}') as Partial<SkinRefState>;
        return { open: v.open === true, large: v.large === true, side: v.side === 'left' ? 'left' : 'right' };
    } catch {
        return { open: false, large: false, side: 'right' };
    }
}

export function setSkinRef(patch: Partial<SkinRefState>) {
    state = { ...state, ...patch };
    store.set(KEY, JSON.stringify(state));
    listeners.forEach((fn) => fn());
}

export function useSkinRef(): SkinRefState {
    return useSyncExternalStore(
        (cb) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        () => state,
        () => state,
    );
}
