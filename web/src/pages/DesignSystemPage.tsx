import { useEffect, useRef } from 'react';
import { DESIGN_SYSTEM_HTML } from './designSystemHtml';
import { usePageClass } from '../hooks/usePageClass';

/**
 * The Tempo design-system reference (design-system.html). The page defines
 * its own .card, .btn, .stats and .tab rules, which would fight styles.css,
 * so it renders inside a shadow root with public/css/design-system.css as
 * its only stylesheet. The host mirrors <html data-theme> so the sheet's
 * dark-mode rules (written for :root, rewritten to :host) still apply.
 */
export default function DesignSystemPage() {
    usePageClass('design-system');
    const hostRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        document.title = 'Tempo Design System';
        const host = hostRef.current;
        if (!host) return;
        const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
        root.innerHTML =
            '<link rel="stylesheet" href="/css/design-system.css">' +
            `<div class="ds-root">${DESIGN_SYSTEM_HTML}<div class="copied-toast" id="toast">Copied</div></div>`;

        // Click a swatch to copy its hex (the page's original inline script).
        const toast = root.getElementById('toast')!;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const onClick = (e: Event) => {
            const sw = (e.target as HTMLElement).closest<HTMLElement>('.swatch');
            if (!sw) return;
            const hex = sw.dataset.hex || '';
            (navigator.clipboard ? navigator.clipboard.writeText(hex) : Promise.reject())
                .catch(() => {})
                .finally(() => {
                    toast.textContent = hex + ' copied';
                    toast.classList.add('show');
                    if (timer) clearTimeout(timer);
                    timer = setTimeout(() => toast.classList.remove('show'), 1400);
                });
        };
        root.addEventListener('click', onClick);

        // Mirror the app theme onto the host so :host([data-theme=…]) matches.
        const html = document.documentElement;
        const sync = () => {
            const t = html.getAttribute('data-theme');
            if (t) host.setAttribute('data-theme', t);
            else host.removeAttribute('data-theme');
        };
        sync();
        const mo = new MutationObserver(sync);
        mo.observe(html, { attributes: true, attributeFilter: ['data-theme'] });

        return () => {
            root.removeEventListener('click', onClick);
            mo.disconnect();
            if (timer) clearTimeout(timer);
        };
    }, []);

    return <div ref={hostRef} id="design-system-host" />;
}
