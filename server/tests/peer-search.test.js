#!/usr/bin/env node
// Integration test for peer sharing: boots two bookr instances on their own
// ports with their own library/data/cache (code symlinked from this repo,
// server.js copied so __dirname lands in the instance dir), gives each three
// books, peers them both ways with real peer keys, and verifies that search
// on one instance finds the other instance's books.
//
// Run: node tests/peer-search.test.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const POJO = path.resolve(__dirname, '..');
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'bookr-peer-test-'));
const PORT_A = 4061;
const PORT_B = 4062;

const A_BOOKS = ['Aurora Novel One', 'Borealis Novel Two', 'Cascade Novel Three'];
const B_BOOKS = ['Delta Story One', 'Epsilon Story Two', 'Zephyr Story Three'];

let failures = 0;
function assert(cond, label) {
    console.log(`  ${cond ? 'ok ' : 'FAIL'} - ${label}`);
    if (!cond) failures++;
}

function makeInstance(name, books) {
    const dir = path.join(BASE, name);
    fs.mkdirSync(dir, { recursive: true });
    for (const link of ['node_modules', 'utils', 'store']) {
        fs.symlinkSync(path.join(POJO, link), path.join(dir, link));
    }
    fs.copyFileSync(path.join(POJO, 'server.js'), path.join(dir, 'server.js'));

    const lib = path.join(dir, 'library');
    fs.mkdirSync(lib, { recursive: true });
    const metadata = { books: [] };
    for (const title of books) {
        const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const fileName = `${title}.txt`;
        fs.mkdirSync(path.join(lib, id));
        fs.writeFileSync(path.join(lib, id, fileName),
            `This is the book called ${title}. It exists only for the peer test. The end.`);
        metadata.books.push({
            id,
            title,
            originalFilename: fileName,
            dateAdded: new Date().toISOString(),
            chapters: []
        });
    }
    // First book gets a cover, so the peer cover scan has one hit and two misses
    fs.writeFileSync(path.join(lib, metadata.books[0].id, 'cover.jpg'), 'FAKEJPGBYTES');
    fs.writeFileSync(path.join(lib, 'metadata.json'), JSON.stringify(metadata, null, 2));
    return dir;
}

function startInstance(dir, port) {
    const log = fs.openSync(path.join(dir, 'server.log'), 'w');
    const child = spawn(process.execPath, ['server.js'], {
        cwd: dir,
        env: { ...process.env, PORT: String(port) },
        stdio: ['ignore', log, log],
        detached: true
    });
    child.unref();
    return child;
}

async function waitForUp(port, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const resp = await fetch(`http://127.0.0.1:${port}/api/fs/list`);
            if (resp.ok) return;
        } catch { /* not up yet */ }
        await new Promise(r => setTimeout(r, 300));
    }
    throw new Error(`Instance on port ${port} did not come up (see server.log in its dir)`);
}

async function peerKeyOf(dir, port) {
    // Any request with a wrong key makes the instance mint its key file
    await fetch(`http://127.0.0.1:${port}/api/peer/library`, { headers: { 'X-Peer-Key': 'trigger' } });
    return JSON.parse(fs.readFileSync(path.join(dir, 'data', 'peers.json'), 'utf-8')).key;
}

async function api(port, route, opts) {
    const resp = await fetch(`http://127.0.0.1:${port}${route}`, opts);
    const data = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, data };
}

async function main() {
    console.log(`Scratch dir: ${BASE}`);
    const dirA = makeInstance('instance-a', A_BOOKS);
    const dirB = makeInstance('instance-b', B_BOOKS);

    const procs = [startInstance(dirA, PORT_A), startInstance(dirB, PORT_B)];
    try {
        await Promise.all([waitForUp(PORT_A), waitForUp(PORT_B)]);
        console.log('Both instances up');

        const keyA = await peerKeyOf(dirA, PORT_A);
        const keyB = await peerKeyOf(dirB, PORT_B);
        assert(keyA && keyB && keyA !== keyB, 'each instance minted its own peer key');

        // Wrong key is rejected
        const bad = await api(PORT_A, '/api/peer/library');
        assert(bad.status === 401, 'peer library without key is rejected (401)');

        // B indexes A, A indexes B
        const addA = await api(PORT_B, '/api/fs/indexes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: `remote:http://127.0.0.1:${PORT_A}`, peerKey: keyA })
        });
        assert(addA.ok && addA.data.files === 3, `B indexed A's library (3 books, got ${addA.data.files})`);

        const addB = await api(PORT_A, '/api/fs/indexes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: `remote:http://127.0.0.1:${PORT_B}`, peerKey: keyB })
        });
        assert(addB.ok && addB.data.files === 3, `A indexed B's library (3 books, got ${addB.data.files})`);

        // Search on B finds a specific book that only exists on A
        const one = await api(PORT_B, '/api/fs/search?q=aurora');
        assert(one.data.files.length === 1, `B search "aurora" finds exactly A's book (got ${one.data.files.length})`);
        assert(one.data.files[0]?.rootName === `127.0.0.1:${PORT_A}`,
            `hit is attributed to the A instance (rootName ${one.data.files[0]?.rootName})`);
        assert(one.data.files[0]?.imported === null, 'hit is offered for import (not "in library")');

        // A shared word matches all three of the peer's books
        const all = await api(PORT_B, '/api/fs/search?q=novel');
        assert(all.data.files.length === 3, `B search "novel" finds all 3 of A's books (got ${all.data.files.length})`);

        // ...and B's own books are NOT in B's results (B only indexed A)
        const own = await api(PORT_B, '/api/fs/search?q=zephyr');
        assert(own.data.files.length === 0, "B search doesn't see B's own (unindexed) books");

        // The reverse direction works too
        const rev = await api(PORT_A, '/api/fs/search?q=zephyr');
        assert(rev.data.files.length === 1 && rev.data.files[0].rootName === `127.0.0.1:${PORT_B}`,
            `A search "zephyr" finds B's book via the peer index`);

        // Title search matches even when the query targets the title field
        const title = await api(PORT_A, '/api/fs/search?q=epsilon story');
        assert(title.data.files.length === 1, 'multi-word title search finds the peer book');

        // Peer covers: gated by key, and B's cover scan pulls A's cover over
        const noKey = await api(PORT_A, '/api/peer/cover/aurora_novel_one');
        assert(noKey.status === 401, 'peer cover without key is rejected (401)');

        const scan = await api(PORT_B, '/api/fs/scan-covers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: `remote:http://127.0.0.1:${PORT_A}` })
        });
        const coverPaths = Object.keys(scan.data.covers || {});
        assert(scan.ok && coverPaths.length === 1 && coverPaths[0].endsWith('#aurora_novel_one'),
            `B scan of A's root caches the one cover (got ${coverPaths.length})`);
        assert(scan.data.failed === 2, `coverless peer books count as failed (got ${scan.data.failed})`);

        // The cached cover is served, and search now returns its URL
        const coverResp = await fetch(`http://127.0.0.1:${PORT_B}${scan.data.covers[coverPaths[0]]}`);
        assert(coverResp.ok && (await coverResp.text()) === 'FAKEJPGBYTES', 'cached peer cover is served by B');
        const withCover = await api(PORT_B, '/api/fs/search?q=aurora');
        assert(withCover.data.files[0]?.coverUrl === scan.data.covers[coverPaths[0]],
            'search result carries the cached peer cover URL');
    } finally {
        for (const p of procs) { try { process.kill(p.pid); } catch {} }
        // Give them a moment to die before removing their dirs
        await new Promise(r => setTimeout(r, 500));
        try { fs.rmSync(BASE, { recursive: true, force: true }); } catch {}
    }

    console.log(failures ? `\n${failures} FAILURE(S)` : '\nAll assertions passed');
    process.exit(failures ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
