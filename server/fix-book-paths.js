#!/usr/bin/env node

/**
 * Repair in-file references left dangling by a directory rename.
 *
 * The pdf2htmlEX converter bakes ABSOLUTE resource URLs that embed the book id
 * ("/library/<id>/pdf2htmlex.css", ".../pages/bg1.png") into content.html and
 * every chapter file. When purge-library-tags.js renamed a book directory, those
 * URLs kept pointing at the old id and 404'd — dropping the stylesheet and page
 * background images (i.e. "lost all the formatting").
 *
 * This rewrites every occurrence of each old id → new id in the renamed dirs,
 * using the id map that purge wrote (library/.purge-backup-<stamp>.json).
 * Deterministic string replacement — reversible by swapping the map.
 *
 * Usage:
 *   node fix-book-paths.js            # dry run
 *   node fix-book-paths.js --apply    # rewrite files in place
 */

const fs = require('fs');
const path = require('path');

const LIBRARY_PATH = path.join(__dirname, 'library');
const APPLY = process.argv.includes('--apply');
const TEXT_EXT = /\.(html?|css|json|opf|ncx|xhtml|txt)$/i;

function latestIdMap() {
    const maps = fs.readdirSync(LIBRARY_PATH)
        .filter(f => /^\.purge-backup-\d+\.json$/.test(f))
        .sort();
    return maps.length ? path.join(LIBRARY_PATH, maps[maps.length - 1]) : null;
}

function walk(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (TEXT_EXT.test(e.name)) out.push(p);
    }
    return out;
}

function main() {
    const mapPath = process.argv.find(a => a.endsWith('.json') && !a.startsWith('--'))
        || latestIdMap();
    if (!mapPath || !fs.existsSync(mapPath)) {
        console.error('No purge id-map found (library/.purge-backup-*.json). Pass one explicitly.');
        process.exit(1);
    }
    const idMap = JSON.parse(fs.readFileSync(mapPath, 'utf-8'));
    console.log(`${APPLY ? 'APPLYING' : 'DRY RUN'} using ${path.basename(mapPath)} (${idMap.length} renamed dir(s))\n`);

    let totalFiles = 0, totalHits = 0;
    for (const { from, to } of idMap) {
        const dir = path.join(LIBRARY_PATH, to);
        if (!fs.existsSync(dir)) { console.warn(`  ! missing dir, skipping: ${to}`); continue; }
        let changedFiles = 0, hits = 0;
        for (const file of walk(dir)) {
            const content = fs.readFileSync(file, 'utf-8');
            if (!content.includes(from)) continue;
            const occurrences = content.split(from).length - 1;
            hits += occurrences;
            changedFiles++;
            if (APPLY) fs.writeFileSync(file, content.split(from).join(to));
        }
        totalFiles += changedFiles; totalHits += hits;
        console.log(`  ${changedFiles ? '•' : ' '} ${to.slice(0, 60)}`);
        console.log(`      ${hits} reference(s) in ${changedFiles} file(s)`);
    }

    console.log(`\n${APPLY ? 'Rewrote' : 'Would rewrite'} ${totalHits} reference(s) across ${totalFiles} file(s).`);
    if (!APPLY) console.log('Re-run with --apply to fix.');
}

main();
