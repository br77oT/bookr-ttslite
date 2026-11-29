// Storefront grid: shows the catalog and lets a user add rent/buy to the cart.
Store.ready(async (cfg) => {
    document.getElementById('storeTitle').textContent = cfg.storeName || 'Store';
    document.getElementById('storeTagline').textContent = cfg.tagline || '';

    const grid = document.getElementById('grid');
    const { items } = await (await fetch('/api/store/catalog')).json();

    if (!items.length) {
        grid.hidden = true;
        document.getElementById('empty').hidden = false;
        return;
    }

    for (const b of items) grid.appendChild(card(b));

    function card(b) {
        const el = document.createElement('div');
        el.className = 'card';
        const cover = b.cover
            ? `<div class="cover" style="background-image:url('${b.cover}')"></div>`
            : `<div class="cover">${escape(b.title)}</div>`;

        let footer;
        if (b.entitlement) {
            // Already owned or renting → link straight into the reader.
            const rented = b.entitlement.kind === 'rent';
            const label = rented
                ? `Rented · ${b.entitlement.daysLeft}d left`
                : 'Owned';
            footer = `<a class="owned-tag ${rented ? 'rented' : ''}" href="/reader/${encodeURIComponent(b.id)}?store=1"
                        style="text-decoration:none">${icon('check', 14)} ${label} — Read</a>`;
        } else {
            footer = `<div class="price">${priceLabel(b)}</div><div class="actions">${buttons(b)}</div>`;
        }

        el.innerHTML = `${cover}
            <div class="body">
                <div class="title">${escape(b.title)}</div>
                <div class="author">${escape(b.author || '')}</div>
                ${footer}
            </div>`;

        el.querySelectorAll('[data-add]').forEach(btn => {
            btn.addEventListener('click', () => addToCart(b, btn.dataset.add, btn));
        });
        return el;
    }

    function priceLabel(b) {
        if (b.isFree) return '<span class="free">Free</span>';
        if (b.purchasable) return Store.money(b.priceCents);
        if (b.rentable) return '<span class="free">Rent only</span>';
        return '';
    }

    function buttons(b) {
        const out = [];
        if (b.isFree) {
            out.push(`<button class="btn" data-add="buy">Get free</button>`);
        } else if (b.purchasable) {
            out.push(`<button class="btn" data-add="buy">Buy</button>`);
        }
        if (b.rentable) {
            const cls = (b.purchasable || b.isFree) ? 'btn ghost' : 'btn';
            out.push(`<button class="${cls}" data-add="rent">Rent</button>`);
        }
        return out.join('') || '<span class="note">Not available</span>';
    }

    function addToCart(b, kind, btn) {
        if (Store.inCart(b.id)) { Store.toast('Already in your cart'); return; }
        Store.addToCart(b.id, kind);
        Store.toast(`Added “${b.title}” to cart (${kind})`);
        btn.closest('.actions').innerHTML = `<a class="btn grey" href="/store/cart">In cart — view</a>`;
    }

    function escape(s) {
        return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    }
});
