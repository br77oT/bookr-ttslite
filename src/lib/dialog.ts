// In-page replacements for window.alert / confirm / prompt. One native
// <dialog> element, styled with the app's tokens, so it sits inside the page
// instead of the browser's chrome and never blocks the tab. Plain DOM (like
// toast.ts) so hooks and libs outside React's tree can call it too.
//
//   if (!(await confirmDialog('Move "x" to trash?'))) return;
//   const name = await promptDialog('New tag name:');       // null = cancelled
//   await alertDialog('Done.');
//
// Esc, the backdrop and the Cancel button all count as cancel. Requests made
// while one is open queue up and show one after another.

export interface DialogOptions {
    /** Short heading above the message. */
    title?: string;
    /** Label of the confirming button. Default "OK". */
    okLabel?: string;
    /** Label of the cancelling button. Default "Cancel". */
    cancelLabel?: string;
    /** Paint the confirming button red. Defaults to true when the message
     *  reads like a destructive action (delete, remove, trash, …). */
    danger?: boolean;
    /** prompt only: placeholder for the input. */
    placeholder?: string;
}

type Kind = 'alert' | 'confirm' | 'prompt';

interface Request {
    kind: Kind;
    message: string;
    initial: string;
    opts: DialogOptions;
    resolve: (value: unknown) => void;
}

const DESTRUCTIVE = /(\b(delete|remove|for good|permanently|cannot be undone|log out|clear|cancel importing|stops working)\b|_?trash\b)/i;

let el: HTMLDialogElement | null = null;
let titleEl: HTMLElement;
let msgEl: HTMLElement;
let inputEl: HTMLInputElement;
let okBtn: HTMLButtonElement;
let cancelBtn: HTMLButtonElement;
let current: Request | null = null;
const queue: Request[] = [];

function supported() {
    return typeof document !== 'undefined' && typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function';
}

function build() {
    el = document.createElement('dialog');
    el.className = 'app-dialog';
    el.innerHTML =
        '<form class="app-dialog-form" method="dialog">' +
        '<h3 class="app-dialog-title"></h3>' +
        '<p class="app-dialog-msg"></p>' +
        '<input class="app-dialog-input" type="text" autocomplete="off" spellcheck="false">' +
        '<div class="app-dialog-actions">' +
        '<button type="button" class="app-dialog-btn app-dialog-cancel"></button>' +
        '<button type="submit" class="app-dialog-btn app-dialog-ok"></button>' +
        '</div></form>';
    document.body.appendChild(el);
    const form = el.querySelector('form')!;
    titleEl = el.querySelector('.app-dialog-title')!;
    msgEl = el.querySelector('.app-dialog-msg')!;
    inputEl = el.querySelector('.app-dialog-input')!;
    okBtn = el.querySelector('.app-dialog-ok')!;
    cancelBtn = el.querySelector('.app-dialog-cancel')!;

    // Enter in the input, or the OK button, submits the form: that is the
    // only path that confirms. Everything else (Esc, backdrop, Cancel) closes
    // with an empty returnValue.
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        el!.close('ok');
    });
    cancelBtn.addEventListener('click', () => el!.close(''));
    el.addEventListener('click', (e) => {
        if (e.target === el) el!.close(''); // backdrop (the dialog box itself swallows clicks)
    });
    el.addEventListener('cancel', (e) => {
        e.preventDefault(); // Esc: close by hand so returnValue is set consistently
        el!.close('');
    });
    el.addEventListener('close', () => {
        const req = current;
        current = null;
        if (req) {
            const ok = el!.returnValue === 'ok';
            if (req.kind === 'alert') req.resolve(undefined);
            else if (req.kind === 'confirm') req.resolve(ok);
            else req.resolve(ok ? inputEl.value : null);
        }
        if (queue.length) show(queue.shift()!);
    });
}

function show(req: Request) {
    if (!el) build();
    current = req;
    const { opts } = req;
    titleEl.textContent = opts.title || '';
    titleEl.hidden = !opts.title;
    msgEl.textContent = req.message;
    msgEl.hidden = !req.message;
    inputEl.hidden = req.kind !== 'prompt';
    inputEl.value = req.kind === 'prompt' ? req.initial : '';
    inputEl.placeholder = opts.placeholder || '';
    cancelBtn.hidden = req.kind === 'alert';
    cancelBtn.textContent = opts.cancelLabel || 'Cancel';
    okBtn.textContent = opts.okLabel || 'OK';
    const danger = opts.danger ?? (req.kind === 'confirm' && DESTRUCTIVE.test(req.message));
    okBtn.classList.toggle('danger', danger);
    el!.returnValue = '';
    el!.showModal();
    if (req.kind === 'prompt') {
        inputEl.focus();
        inputEl.select();
    } else {
        okBtn.focus();
    }
}

function ask<T>(kind: Kind, message: string, initial: string, opts: DialogOptions): Promise<T> {
    if (!supported()) {
        // Test runners and very old browsers: fall back to the native ones.
        if (kind === 'alert') {
            window.alert(message);
            return Promise.resolve(undefined as T);
        }
        if (kind === 'confirm') return Promise.resolve(window.confirm(message) as T);
        return Promise.resolve(window.prompt(message, initial) as T);
    }
    return new Promise<T>((resolve) => {
        const req: Request = { kind, message, initial, opts, resolve: resolve as (v: unknown) => void };
        if (current) queue.push(req);
        else show(req);
    });
}

/** Resolves true when the user confirms; false on Cancel, Esc or backdrop. */
export function confirmDialog(message: string, opts: DialogOptions = {}): Promise<boolean> {
    return ask<boolean>('confirm', message, '', opts);
}

/** Resolves when dismissed. For messages too long or too important for a toast. */
export function alertDialog(message: string, opts: DialogOptions = {}): Promise<void> {
    return ask<void>('alert', message, '', opts);
}

/** Resolves with the typed text, or null when cancelled. */
export function promptDialog(message: string, initial = '', opts: DialogOptions = {}): Promise<string | null> {
    return ask<string | null>('prompt', message, initial, opts);
}
