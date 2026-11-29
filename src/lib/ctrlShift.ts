// The bare Ctrl+Shift chord belongs to nobody: swallow its keydown before any
// handler sees it. Installed on window in the capture phase, ahead of every
// document listener. Only the chord itself — Ctrl+Shift+O and friends have a
// different e.key and pass — and only keydown, so the keyups that clear held
// state (Ctrl's name picking in the margin, Shift's paint cursor) still arrive.

function onKeyDown(e: KeyboardEvent) {
    if (!e.ctrlKey || !e.shiftKey || (e.key !== 'Control' && e.key !== 'Shift')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
}

let installed = false;
/** Install once per page (App.tsx). */
export function installCtrlShiftGuard() {
    if (installed || typeof window === 'undefined') return;
    installed = true;
    window.addEventListener('keydown', onKeyDown, true);
}
