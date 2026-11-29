// Re-run sentence processing over an already-imported book, in place.
//
// The work itself lives in utils/reprocess-sentences.js, shared with the /fix
// page's endpoints; this is the command-line way in.
//
// Usage:
//   node scripts/reprocess-book-sentences.js <bookDir> [--write] [--only N]
// Without --write it's a dry run (reports counts, changes nothing).

const { inspectBook, reprocessBook, updateTotalSentences } = require('../utils/reprocess-sentences');

const bookDir = process.argv[2];
const write = process.argv.includes('--write');
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg !== -1 ? parseInt(process.argv[onlyArg + 1], 10) : null;

if (!bookDir) {
    console.error('Usage: node scripts/reprocess-book-sentences.js <bookDir> [--write] [--only N]');
    process.exit(1);
}

const seen = inspectBook(bookDir);
if (seen.error) {
    console.error(seen.error);
    process.exit(1);
}
console.log(`Code listings with no sentence wrappers: ${seen.preUnwrapped} of ${seen.preBlocks} <pre> blocks`);

const result = reprocessBook(bookDir, { write, only,
    onChapter: (ch) => console.log(`  chapter ${ch.index} (${ch.title}): ${ch.after} sentences`
        + (ch.after !== ch.before ? `  <-- ${ch.before} => ${ch.after}` : '')) });

for (const ch of result.chapters) {
    if (ch.missing) console.warn(`  chapter ${ch.index}: file missing, skipping`);
}

if (write && only === null) {
    console.log('Updated chapters.json');
    try {
        if (updateTotalSentences(bookDir, result.after)) {
            console.log(`Updated metadata.json totalSentences => ${result.after}`);
        } else {
            console.warn('Book not found in metadata.json — totalSentences not updated');
        }
    } catch (e) {
        console.warn('metadata.json not updated:', e.message);
    }
}

console.log(`\n${write ? 'WROTE' : 'DRY RUN'} — chapters changed: ${result.changed}, ` +
    `total sentences ${result.before} => ${result.after}`);
