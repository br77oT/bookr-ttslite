// Run against a built, running app: CHROMIUM=/usr/bin/chromium node e2e/smoke.cjs
// Needs the playwright package on NODE_PATH or installed locally (not a devDependency
// here, to keep npm install light). Screenshots land in e2e/shots/.
// Smoke test: visit every route, open the reader on three books, poke panels.
// Reports console errors / page errors / failed requests per page.
const { chromium } = require('playwright');
// :4005 is the live app (pojo serves the React build); BASE= overrides it.
const BASE = process.env.BASE || 'http://localhost:4005';
const OUT = process.env.SHOT_DIR || 'e2e/shots';
require('fs').mkdirSync(OUT, { recursive: true });

const PAGES = ['/', '/library', '/upload', '/arrange', '/bookmarks', '/sharing', '/audition', '/help', '/help/sharing', '/settings', '/fix', '/pdf-pages', '/mobile', '/u/test', '/collection/1', '/multivoice?id=Multivoice_Test_Book_1784517417923',
    // Ported at the 2026-10-12 switch-over
    '/browse', '/browse?embed=1', '/browse?q=python', '/login', '/paste', '/status',
    '/test', '/design-system', '/tests/sentenceProcessing', '/pdf-toc-test?id=Multivoice_Test_Book_1784517417923',
    '/import-wait', '/no-such-page'];
const BOOKS = [
    'Multivoice_Test_Book_1784517417923',
    'Advanced_React_deep_dives-investigations-performance_patterns_and_techniques-Nadia_Mak_1791328824866',
    'Fluent_Python-2nd_Edition-Luciano_Ramalho_1784367731526',
];

(async () => {
    const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    const log = [];
    let cur = '';
    page.on('console', (m) => { if (m.type() === 'error') log.push(`[${cur}] console: ${m.text().slice(0, 300)}`); });
    page.on('pageerror', (e) => log.push(`[${cur}] pageerror: ${String(e).slice(0, 300)}`));
    page.on('requestfailed', (r) => log.push(`[${cur}] reqfail: ${r.url().slice(0, 160)} ${r.failure()?.errorText}`));
    page.on('response', (r) => { if (r.status() >= 500) log.push(`[${cur}] http${r.status()}: ${r.url().slice(0, 160)}`); });

    // Some reader modals (Generate offline MP3, like the original) do not close
    // on Escape; a modal left open would swallow every later click, so after
    // each Escape any visible modal is closed through its own Close button.
    async function dismiss() {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
        const open = page.locator('.modal:visible');
        if (await open.count()) {
            const btn = open.locator('button:has-text("Close"), button:has-text("Cancel"), .modal-close, button[aria-label="Close"]').first();
            if (await btn.count()) { await btn.click({ timeout: 1500 }).catch(() => {}); await page.waitForTimeout(150); }
            if (await page.locator('.modal:visible').count()) log.push(`[${cur}] modal stayed open: ${(await open.first().innerText()).slice(0, 60).replace(/\n/g, ' ')}`);
        }
    }

    for (const p of PAGES) {
        cur = p;
        try {
            await page.goto(BASE + p, { waitUntil: p === '/test' ? 'domcontentloaded' : 'networkidle', timeout: 30000 });
            await page.waitForTimeout(800);
            const text = (await page.locator('#root').innerText().catch(() => '')).length;
            console.log(`PAGE ${p.padEnd(40)} rootText=${text}`);
            await page.screenshot({ path: `${OUT}/${p.replace(/[^a-z0-9]+/gi, '_') || 'home'}.png` });
        } catch (e) { log.push(`[${p}] nav: ${String(e).slice(0, 200)}`); }
    }

    for (const id of BOOKS) {
        cur = `/reader/${id}`;
        await page.goto(`${BASE}/reader/${id}`, { waitUntil: 'networkidle', timeout: 45000 }).catch((e) => log.push(`[${cur}] nav: ${e}`));
        await page.waitForTimeout(2500);
        const sentences = await page.locator('.content-viewer [data-sentence]').count();
        const tocItems = await page.locator('#tocList .toc-item').count();
        console.log(`READER ${id.slice(0, 40).padEnd(42)} sentences=${sentences} toc=${tocItems}`);
        await page.screenshot({ path: `${OUT}/reader_${id.slice(0, 30)}.png` });

        // Poke the rail buttons and header toggles.
        const rail = ['#railBooksBtn', '#railBoardBtn', '#railBottomShelfBtn', '#railCollectionsBtn', '#railChaptersBtn', '#railToreadBtn', '#railStatsBtn', '#railSettingsBtn', '#railLibraryBtn'];
        for (const sel of rail) {
            const el = page.locator(sel).first();
            if (!(await el.count())) { log.push(`[${cur}] missing ${sel}`); continue; }
            await el.click({ timeout: 3000 }).catch((e) => log.push(`[${cur}] click ${sel}: ${String(e).slice(0, 120)}`));
            await page.waitForTimeout(400);
            await dismiss();
        }
        // Header tools row + panels
        const more = page.locator('button[title="Show / hide tools"]').first();
        if (await more.count()) await more.click().catch(() => {});
        await page.waitForTimeout(300);
        const toggles = ['.tools-row button'];
        const btns = page.locator('.tools-row button');
        const n = await btns.count();
        console.log(`  tools-row buttons=${n}`);
        for (let i = 0; i < n; i++) {
            const el = btns.nth(i);
            if (!(await el.isVisible())) continue;
            const t = (await el.getAttribute('title')) || (await el.getAttribute('id')) || String(i);
            await el.click({ timeout: 3000 }).catch((e) => log.push(`[${cur}] click tools[${t}]: ${String(e).slice(0, 120)}`));
            await page.waitForTimeout(450);
            await dismiss();
            if (!(await page.locator('.tools-row').first().isVisible())) { await more.click().catch(() => {}); await page.waitForTimeout(200); }
        }
        // Right-edge rail buttons
        for (const sel of ['#railStructureBtn', '#railNoReadBtn', '#railAskBtn', '#railGlanceBtn', '#railMarginBtn', '#railBookInfoBtn']) {
            const el = page.locator(sel).first();
            if (!(await el.count())) { log.push(`[${cur}] missing ${sel}`); continue; }
            await el.click({ timeout: 3000 }).catch((e) => log.push(`[${cur}] click ${sel}: ${String(e).slice(0, 120)}`));
            await page.waitForTimeout(500);
            await el.click({ timeout: 3000 }).catch(() => {});
            await page.waitForTimeout(200);
        }
        // Context menu on a sentence
        const s = page.locator('.content-viewer [data-sentence]').first();
        if (await s.count()) {
            await s.click({ button: 'right' }).catch(() => {});
            await page.waitForTimeout(400);
            const items = await page.locator('.notes-context-menu .context-menu-item').count();
            console.log(`  context menu items=${items}`);
            await page.keyboard.press('Escape');
        }
        // Ctrl+K settings search, letter chord tt, play options
        await page.keyboard.press('Control+k'); await page.waitForTimeout(400);
        const rows = await page.locator('.settings-search-row').count();
        console.log(`  settings search rows=${rows}`);
        await page.keyboard.press('Escape');
        await page.keyboard.press('u'); await page.waitForTimeout(400);
        const playOpts = await page.locator('.playback-group').count();
        console.log(`  playback groups=${playOpts}`);
        await page.screenshot({ path: `${OUT}/reader_${id.slice(0, 30)}_opts.png` });
        await page.keyboard.press('u');
        // Transport: next / back
        await page.locator('button[title^="Next sentence"]').click({ timeout: 5000 }).catch((e) => log.push(`[${cur}] next: ${e}`));
        await page.waitForTimeout(300);
        await page.locator('button[title^="Previous sentence"]').click({ timeout: 5000 }).catch((e) => log.push(`[${cur}] prev: ${e}`));
        await page.waitForTimeout(300);
    }

    console.log('\n=== ISSUES (' + log.length + ') ===');
    const seen = new Set();
    for (const l of log) { const k = l.replace(/\d+/g, '#'); if (seen.has(k)) continue; seen.add(k); console.log(l); }
    await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
