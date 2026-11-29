// Cart page: resolves the localStorage cart against the live catalog, shows a
// total, and posts the checkout. Rentals are $0 (borrows); buys use their price.
Store.ready(async () => {
    const rowsEl = document.getElementById('rows');
    const emptyEl = document.getElementById('empty');
    const footEl = document.getElementById('foot');
    const totalEl = document.getElementById('total');
    const noteEl = document.getElementById('rentNote');

    // Pull catalog so we can show titles/covers/prices for cart entries.
    const { items: catalog } = await (await fetch('/api/store/catalog')).json();
    const byId = Object.fromEntries(catalog.map(b => [b.id, b]));

    function render() {
        const cart = Store.getCart().filter(i => byId[i.book_id]); // drop stale
        Store.setCart(cart);
        rowsEl.innerHTML = '';
        if (!cart.length) {
            emptyEl.hidden = false; footEl.hidden = true; rowsEl.hidden = true; noteEl.textContent = '';
            return;
        }
        emptyEl.hidden = true; rowsEl.hidden = false; footEl.hidden = false;

        let total = 0, rentCount = 0;
        for (const item of cart) {
            const b = byId[item.book_id];
            const price = item.kind === 'rent' ? 0 : (b.isFree ? 0 : b.priceCents);
            total += price;
            if (item.kind === 'rent') rentCount++;
            rowsEl.appendChild(row(b, item.kind, price));
        }
        totalEl.textContent = Store.money(total);
        const limit = (Store.config && Store.config.rentalLimit) || 5;
        noteEl.textContent = rentCount
            ? `${rentCount} rental${rentCount > 1 ? 's' : ''} in cart · up to ${limit} active rentals allowed.`
            : '';
    }

    function row(b, kind, price) {
        const el = document.createElement('div');
        el.className = 'row';
        el.innerHTML = `
            <div class="mini" style="background-image:url('${b.cover || ''}')"></div>
            <div class="info"><div class="t">${esc(b.title)}</div><div class="a">${esc(b.author)}</div></div>
            <span class="kind ${kind}">${kind === 'rent' ? 'Rent' : (b.isFree ? 'Free' : 'Buy')}</span>
            <div class="price">${price ? Store.money(price) : '—'}</div>
            <button class="btn danger" style="flex:none" title="Remove">Remove</button>`;
        el.querySelector('button').addEventListener('click', () => { Store.removeFromCart(b.id); render(); });
        return el;
    }

    document.getElementById('checkout').addEventListener('click', async () => {
        const cart = Store.getCart();
        if (!cart.length) return;
        const btn = document.getElementById('checkout');
        btn.disabled = true; btn.textContent = 'Processing…';
        let res;
        try { res = await (await fetch('/api/store/checkout', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: cart }),
        })).json(); } catch { res = { error: 'Network error' }; }

        if (res.error) { Store.toast(res.error); btn.disabled = false; btn.textContent = 'Checkout'; return; }

        // Keep any rejected items in the cart; clear the rest.
        const failedIds = new Set((res.errors || []).map(e => e.book_id));
        Store.setCart(cart.filter(i => failedIds.has(i.book_id)));

        if ((res.acquired || []).length) {
            Store.toast(`${res.acquired.length} book${res.acquired.length > 1 ? 's' : ''} added to your library`);
            setTimeout(() => location.href = '/store/shelf', 900);
        } else {
            btn.disabled = false; btn.textContent = 'Checkout';
        }
        if ((res.errors || []).length) {
            Store.toast(res.errors[0].error);
            render();
        }
    });

    const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    render();
});
