// Fold a flat PDF outline into chapters, in place (see utils/toc-nesting.js).
//
// Usage: node scripts/renest-pdf-toc.js <bookDir> [--write]
// Without --write it's a dry run: prints the chapters it would make.

const fs = require('fs');
const path = require('path');
const { nestNumberedChapters } = require('../utils/toc-nesting');

const bookDir = process.argv[2];
const write = process.argv.includes('--write');
if (!bookDir) { console.error('Usage: node scripts/renest-pdf-toc.js <bookDir> [--write]'); process.exit(1); }

const file = path.join(bookDir, 'toc.json');
const toc = JSON.parse(fs.readFileSync(file, 'utf-8'));
const nested = nestNumberedChapters(toc);
const chapters = nested.filter(e => e.number);
console.log(`${toc.length} entries, ${chapters.length} numbered chapters, ` +
    `${nested.filter(e => (e.level || 0) === 0).length} top-level entries after nesting`);
for (const ch of chapters) console.log(`  ${ch.number}  ${ch.title}`);
if (JSON.stringify(nested) === JSON.stringify(toc)) { console.log('No change.'); process.exit(0); }
if (write) { fs.writeFileSync(file, JSON.stringify(nested, null, 2)); console.log('WROTE toc.json'); }
else console.log('DRY RUN — add --write to save');
