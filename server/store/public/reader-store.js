// Reader enhancement for store mode. When the storeMode cookie is set it
// rebrands the reader rail (Store / My Library / Cart, authoring tools hidden)
// and shows a "RENTED / OWNED" badge for the open book. Does nothing otherwise,
// so it's safe to load on every reader page.
(function () {
    const inStoreMode = document.cookie.split(';').map(s => s.trim()).includes('storeMode=1');

    const CART_KEY = 'store-cart-v1';
    const cartCount = () => { try { return (JSON.parse(localStorage.getItem(CART_KEY)) || []).length; } catch { return 0; } };

    // Storefront icon, shared by the rail entry button and the in-store Store link.
    const STORE_SVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l1-5h16l1 5"/><path d="M4 9v11h16V9"/><path d="M9 22V12h6v10"/></svg>`;

    // Current book id: the /reader/<seg> segment resolves via /api/books.
    function currentSeg() {
        const m = location.pathname.match(/\/reader\/([^/?#]+)/);
        if (m) return decodeURIComponent(m[1]);
        return new URLSearchParams(location.search).get('id');
    }

    function railBtn(href, title, svg, id) {
        const a = document.createElement('a');
        a.href = href; a.className = 'rail-btn'; a.title = title;
        if (id) a.id = id;
        a.innerHTML = svg;
        return a;
    }

    async function apply() {
        const cfg = await fetch('/api/store/config').then(r => r.json()).catch(() => null);
        const rail = document.querySelector('.side-rail');
        if (!rail) return;

        // Favicon → store logo.
        if (cfg && cfg.logoPath) {
            let link = document.querySelector('link[rel="icon"]');
            if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
            link.href = cfg.logoPath;
        }

        // Point the logo + Library at the storefront; hide authoring tools.
        const logo = rail.querySelector('.rail-logo');
        if (logo) { logo.href = '/store'; logo.title = (cfg && cfg.storeName) || 'Store'; }
        ['/upload', '/browse', '/paste'].forEach(h => {
            const el = rail.querySelector(`a[href="${h}"]`); if (el) el.style.display = 'none';
        });
        const lib = document.getElementById('railLibraryBtn');
        if (lib) { lib.href = '/store/shelf'; lib.title = 'My Library'; }

        // Add a Store button (top) and a Cart button (with count) to the rail.
        const cartSvg = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>`;
        const storeBtn = railBtn('/store', 'Store', STORE_SVG);
        const cart = railBtn('/store/cart', 'Cart', cartSvg);
        const badge = document.createElement('span');
        badge.textContent = cartCount();
        badge.style.cssText = 'position:absolute;top:2px;right:4px;background:#0f6e5c;color:#fff;border-radius:9px;min-width:16px;height:16px;font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center;padding:0 3px;' + (cartCount() ? '' : 'display:none;');
        cart.style.position = 'relative';
        cart.appendChild(badge);
        if (lib && lib.parentNode) {
            lib.parentNode.insertBefore(storeBtn, lib);
            lib.parentNode.insertBefore(cart, lib.nextSibling);
        }

        // Entitlement badge in the header.
        const seg = currentSeg();
        if (!seg) return;
        const book = await fetch(`/api/books/${encodeURIComponent(seg)}`).then(r => r.ok ? r.json() : null).catch(() => null);
        if (!book) return;
        const status = await fetch(`/api/store/status?book_id=${encodeURIComponent(book.id)}`).then(r => r.json()).catch(() => null);
        if (!status || !status.entitlement) return;
        showBadge(status.entitlement);
    }

    function showBadge(ent) {
        const title = document.getElementById('bookTitle');
        if (!title) return;
        const rented = ent.kind === 'rent';
        const b = document.createElement('span');
        b.textContent = rented ? `RENTED · ${ent.daysLeft}d left` : 'OWNED';
        b.title = rented ? 'This is a library rental' : 'You own this book';
        b.style.cssText = [
            'display:inline-flex', 'align-items:center', 'margin-left:10px',
            'padding:2px 9px', 'border-radius:20px', 'font-size:11px', 'font-weight:700',
            'letter-spacing:.04em', 'vertical-align:middle',
            rented ? 'background:#fbf3e0;color:#b8860b' : 'background:#eaf5f1;color:#0b5548',
        ].join(';');
        title.insertAdjacentElement('afterend', b);
    }

    // When NOT already in store mode, drop a single "Store" button into the
    // reader rail so the storefront is always one click away (the link carries
    // ?store=1, which switches on store mode).
    function addEnterStoreButton() {
        const rail = document.querySelector('.side-rail');
        if (!rail || rail.querySelector('.rail-store-enter')) return;
        const btn = railBtn('/store?store=1', 'Open the store', STORE_SVG);
        btn.classList.add('rail-store-enter');
        btn.style.color = '#12a389'; // tinted so it stands out from the mono icons
        const settings = document.getElementById('railSettingsBtn');
        if (settings && settings.parentNode) settings.parentNode.insertBefore(btn, settings);
        else rail.appendChild(btn);
    }

    function run() { if (inStoreMode) apply(); else addEnterStoreButton(); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
})();
