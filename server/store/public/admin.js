// Admin panel: branding form (+ logo upload) and an auto-saving catalog editor.
Store.ready(async () => {
    // ---- Branding ----
    const fields = ['storeName', 'pageTitle', 'tagline', 'currency', 'loanDays', 'rentalLimit'];
    const cfg = Store.config;
    fields.forEach(f => { const el = document.getElementById(f); if (el && cfg[f] != null) el.value = cfg[f]; });
    document.getElementById('logoPreview').src = cfg.logoPath;

    document.getElementById('saveBranding').addEventListener('click', async () => {
        const patch = {};
        fields.forEach(f => patch[f] = document.getElementById(f).value);
        await fetch('/api/store/admin/config', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
        });
        const pill = document.getElementById('brandingSaved');
        pill.classList.add('show'); setTimeout(() => pill.classList.remove('show'), 1500);
        Store.toast('Branding saved');
    });

    document.getElementById('logoFile').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const fd = new FormData(); fd.append('logo', file);
        const res = await (await fetch('/api/store/admin/logo', { method: 'POST', body: fd })).json();
        if (res.error) { Store.toast(res.error); return; }
        document.getElementById('logoPreview').src = res.config.logoPath;
        document.querySelector('.store-rail .brand img').src = res.config.logoPath;
        Store.toast('Logo updated');
    });

    // ---- Catalog editor ----
    const body = document.getElementById('catalogBody');
    let books;
    try { ({ items: books } = await (await fetch('/api/store/admin/books')).json()); }
    catch { body.innerHTML = '<tr><td colspan="6">Admin access required.</td></tr>'; return; }

    for (const b of books) body.appendChild(rowFor(b));

    function rowFor(b) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><div class="bk"><div class="mini" style="background-image:url('${b.cover || ''}')"></div>
                <div><div style="font-weight:600">${esc(b.title)}</div>
                <div style="color:#6b7785;font-size:.82rem">${esc(b.author)}</div></div></div></td>
            <td class="center"><input type="checkbox" data-k="listed" ${b.listed ? 'checked' : ''}></td>
            <td class="center"><input type="checkbox" data-k="rentable" ${b.rentable ? 'checked' : ''}></td>
            <td class="center"><input type="checkbox" data-k="purchasable" ${b.purchasable ? 'checked' : ''}></td>
            <td class="center"><input type="checkbox" data-k="isFree" ${b.isFree ? 'checked' : ''}></td>
            <td class="center"><input type="number" data-k="priceCents" min="0" step="0.01" value="${(b.priceCents / 100).toFixed(2)}"></td>`;

        const read = () => ({
            book_id: b.id,
            listed: tr.querySelector('[data-k=listed]').checked,
            rentable: tr.querySelector('[data-k=rentable]').checked,
            purchasable: tr.querySelector('[data-k=purchasable]').checked,
            isFree: tr.querySelector('[data-k=isFree]').checked,
            priceCents: Math.round(parseFloat(tr.querySelector('[data-k=priceCents]').value || '0') * 100),
        });
        const save = async () => {
            await fetch('/api/store/admin/catalog', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(read()),
            });
            Store.toast(`Saved “${b.title}”`);
        };
        tr.querySelectorAll('input').forEach(inp => {
            inp.addEventListener('change', save);
        });
        return tr;
    }

    // ---- Reader reports ----
    // What readers sent from the thumbs-down in the reader's foot bar. Triage
    // is three states and a delete; there is nothing to reply to from here,
    // because the reader is not waiting on an answer.
    const reportsBody = document.getElementById('reportsBody');
    const reportFilter = document.getElementById('reportFilter');
    const reportsNew = document.getElementById('reportsNew');

    async function loadReports() {
        const status = reportFilter.value;
        reportsBody.innerHTML = '<tr><td colspan="6">Loading…</td></tr>';
        let data;
        try { data = await (await fetch(`/api/store/admin/reports${status ? `?status=${status}` : ''}`)).json(); }
        catch { reportsBody.innerHTML = '<tr><td colspan="6">Could not load reports.</td></tr>'; return; }

        reportsNew.textContent = data.newCount ? `${data.newCount} new` : '';
        reportsNew.classList.toggle('show', !!data.newCount);

        if (!data.items || !data.items.length) {
            reportsBody.innerHTML = '<tr><td colspan="6">Nothing here.</td></tr>';
            return;
        }
        reportsBody.innerHTML = '';
        for (const r of data.items) reportsBody.appendChild(reportRow(r));
    }

    function reportRow(r) {
        const tr = document.createElement('tr');
        const when = new Date(r.created_at);
        const where = [r.book_title || r.book_id, r.chapter_title].filter(Boolean).join(' · ');
        tr.innerHTML = `
            <td style="white-space:nowrap">${esc(when.toLocaleDateString())}<br>
                <span style="color:#6b7785;font-size:.8rem">${esc(when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</span></td>
            <td><div style="font-weight:600">${esc(where)}</div>
                ${r.excerpt ? `<div class="excerpt">“${esc(r.excerpt)}”</div>` : ''}</td>
            <td class="msg">${esc(r.message)}</td>
            <td>${esc(r.username || r.user_id)}</td>
            <td class="center"><select data-k="status">
                ${['new', 'read', 'resolved'].map(s =>
                    `<option value="${s}"${s === r.status ? ' selected' : ''}>${s}</option>`).join('')}
            </select></td>
            <td class="center"><button class="btn danger" data-k="del">Delete</button></td>`;

        tr.querySelector('[data-k=status]').addEventListener('change', async (e) => {
            await fetch(`/api/store/admin/reports/${r.id}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: e.target.value }),
            });
            Store.toast('Report updated');
            loadReports();
        });
        tr.querySelector('[data-k=del]').addEventListener('click', async () => {
            if (!confirm('Delete this report?')) return;
            await fetch(`/api/store/admin/reports/${r.id}`, { method: 'DELETE' });
            loadReports();
        });
        return tr;
    }

    reportFilter.addEventListener('change', loadReports);
    document.getElementById('reportsRefresh').addEventListener('click', loadReports);
    loadReports();

    // Function declaration (hoisted) so rowFor() can use it during the initial
    // render loop above, before this point is reached.
    function esc(s) {
        return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    }
});
