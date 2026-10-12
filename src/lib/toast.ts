// One small pill at the bottom of the page, reused by every call. Port of
// appToast in public/js/api.js. Carries its own style so it works on any page
// — it is plain DOM rather than a component because the callers (link-click
// handlers, the bottom-shelf pin) run outside React's tree.

let toastEl: HTMLDivElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function appToast(msg: string) {
    if (typeof document === 'undefined') return;
    if (!toastEl) {
        const st = document.createElement('style');
        st.textContent = `
.app-toast { position: fixed; bottom: 1.2rem; left: 50%; transform: translate(-50%, 10px);
  background: var(--fill-strong, #1f2937); color: var(--fill-strong-tx, #fff); font: 0.82rem system-ui, sans-serif;
  padding: 0.5rem 0.9rem; border-radius: 999px; box-shadow: 0 4px 18px rgba(0,0,0,.2);
  opacity: 0; pointer-events: none; transition: opacity .15s, transform .15s; z-index: 1400; max-width: min(90vw, 480px);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.app-toast.show { opacity: 1; transform: translate(-50%, 0); }`;
        document.head.appendChild(st);
        toastEl = document.createElement('div');
        toastEl.className = 'app-toast';
        toastEl.setAttribute('role', 'status');
        document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl?.classList.remove('show'), 2400);
}
