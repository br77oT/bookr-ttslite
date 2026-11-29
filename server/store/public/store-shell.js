// Shared storefront shell: applies publisher branding, builds the rail, and owns
// the cart (kept in localStorage so no cart table is needed). Every store page
// includes this; call Store.ready(fn) to run once config has loaded.
(function () {
    const CART_KEY = 'store-cart-v1';

    const Store = {
        config: null,

        // --- cart (array of {book_id, kind:'rent'|'buy'}) ---
        getCart() {
            try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; } catch { return []; }
        },
        setCart(items) {
            localStorage.setItem(CART_KEY, JSON.stringify(items));
            this.updateCartBadge();
        },
        inCart(bookId) { return this.getCart().some(i => i.book_id === bookId); },
        addToCart(book_id, kind) {
            const cart = this.getCart();
            if (cart.some(i => i.book_id === book_id)) return false; // one entry per book
            cart.push({ book_id, kind });
            this.setCart(cart);
            return true;
        },
        removeFromCart(book_id) {
            this.setCart(this.getCart().filter(i => i.book_id !== book_id));
        },
        clearCart() { this.setCart([]); },
        cartCount() { return this.getCart().length; },

        money(cents) {
            const c = (this.config && this.config.currency) || '$';
            return c + (cents / 100).toFixed(2);
        },

        toast(msg) {
            let t = document.getElementById('toast');
            if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
            t.textContent = msg;
            t.classList.add('show');
            clearTimeout(this._toast);
            this._toast = setTimeout(() => t.classList.remove('show'), 2200);
        },

        updateCartBadge() {
            const b = document.querySelector('.store-rail .cart-badge');
            if (!b) return;
            const n = this.cartCount();
            b.textContent = n;
            b.classList.toggle('show', n > 0);
        },

        ready(fn) { this._readyFns = this._readyFns || []; this._readyFns.push(fn); },
    };

    // `ico` names an icon in /js/icons.js — flat line art, so the rail matches
    // the reader's controls instead of the system emoji font.
    function railLink(href, ico, label, opts = {}) {
        const active = location.pathname === href;
        const badge = opts.badge
            ? `<span class="badge cart-badge">0</span>` : '';
        return `<a class="item${active ? ' active' : ''}" href="${href}">
            <span class="ico-slot">${icon(ico, 18)}</span><span>${label}</span>${badge}</a>`;
    }

    function buildRail(cfg) {
        const rail = document.createElement('nav');
        rail.className = 'store-rail';
        const admin = cfg.isAdmin
            ? railLink('/store/admin', 'gear', 'Admin') : '';
        const who = cfg.user ? `Signed in as <span class="u">${cfg.user.username}</span>` : 'Not signed in';
        rail.innerHTML = `
            <a class="brand" href="/store">
                <img src="${cfg.logoPath}" alt="">
                <span class="name">${cfg.storeName || 'Store'}</span>
            </a>
            <nav>
                ${railLink('/store', 'store', 'Store')}
                ${railLink('/store/shelf', 'books', 'My Library')}
                ${railLink('/store/cart', 'cart', 'Cart', { badge: true })}
                ${admin}
            </nav>
            <span class="spacer"></span>
            <a class="item" href="/?store=0" title="Leave the store">← Exit store</a>
            <div class="rail-foot">${who}</div>`;
        document.body.insertBefore(rail, document.body.firstChild);
    }

    function applyBranding(cfg) {
        document.title = cfg.pageTitle || cfg.storeName || 'Store';
        let link = document.querySelector('link[rel="icon"]');
        if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
        link.href = cfg.logoPath;
    }

    async function init() {
        let cfg;
        try { cfg = await (await fetch('/api/store/config')).json(); }
        catch { cfg = { storeName: 'Store', logoPath: '/store-static/logo-placeholder.svg' }; }
        Store.config = cfg;
        applyBranding(cfg);
        buildRail(cfg);
        Store.updateCartBadge();
        (Store._readyFns || []).forEach(fn => { try { fn(cfg); } catch (e) { console.error(e); } });
    }

    window.Store = Store;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
