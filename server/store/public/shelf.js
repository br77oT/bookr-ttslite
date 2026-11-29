// My Library: the user's rentals and purchases, with return + read actions.
Store.ready(async () => {
    const rowsEl = document.getElementById('rows');
    const emptyEl = document.getElementById('empty');
    const infoEl = document.getElementById('rentInfo');

    async function load() {
        let data;
        try { data = await (await fetch('/api/store/shelf')).json(); }
        catch { data = { error: 'network' }; }
        if (data.error) {
            rowsEl.hidden = true; emptyEl.hidden = false;
            emptyEl.innerHTML = 'Please <a href="/login">sign in</a> to see your library.';
            return;
        }
        const items = data.items || [];
        const limit = (data.config && data.config.rentalLimit) || 5;
        infoEl.textContent = `${data.activeRentals} of ${limit} rental slots in use.`;

        rowsEl.innerHTML = '';
        if (!items.length) { rowsEl.hidden = true; emptyEl.hidden = false; return; }
        rowsEl.hidden = false; emptyEl.hidden = true;
        for (const a of items) rowsEl.appendChild(row(a));
    }

    function row(a) {
        const b = a.book;
        const el = document.createElement('div');
        el.className = 'row';
        const status = a.kind === 'rent'
            ? `<span class="kind rent">Rented · ${a.daysLeft}d left</span>`
            : `<span class="kind buy">Owned</span>`;
        el.innerHTML = `
            <div class="mini" style="background-image:url('${b.cover || ''}')"></div>
            <div class="info"><div class="t">${esc(b.title)}</div><div class="a">${esc(b.author)}</div></div>
            ${status}
            <a class="btn" style="flex:none" href="/reader/${encodeURIComponent(b.id)}?store=1">Read</a>
            ${a.kind === 'rent' ? `<button class="btn danger" style="flex:none">Return</button>` : ''}`;
        const ret = el.querySelector('button.danger');
        if (ret) ret.addEventListener('click', async () => {
            if (!confirm(`Return “${b.title}”? This frees a rental slot.`)) return;
            await fetch('/api/store/return', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ book_id: b.id }),
            });
            Store.toast('Returned');
            load();
        });
        return el;
    }

    const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    load();
});
