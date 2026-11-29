#!/usr/bin/env node
/**
 * Extract Proper Nouns from a Book
 * Scans all chapters and creates a proper-nouns.json file.
 *
 * The reader builds this file itself the first time the People & Places panel
 * is opened (see utils/post-processing/buildProperNouns.js); this script is
 * for rebuilding one by hand and seeing what the extractor found.
 */

const fs = require('fs');
const path = require('path');
const { writeProperNouns, NOUNS_FILE } = require('./utils/post-processing/buildProperNouns');

const LIBRARY_PATH = path.join(__dirname, 'library');

// Get book ID from command line or use Altered Carbon
let bookId = process.argv[2] || 'Altered Carbon';

// Helper to find book by partial name match
function findBook(searchTerm) {
    const items = fs.readdirSync(LIBRARY_PATH);
    // First try exact match
    if (items.includes(searchTerm)) {
        return searchTerm;
    }
    // Then try partial match (case insensitive)
    const searchLower = searchTerm.toLowerCase().replace(/_/g, ' ');
    const match = items.find(item => {
        const itemLower = item.toLowerCase();
        return itemLower.includes(searchLower) || itemLower.replace(/_/g, ' ').includes(searchLower);
    });
    return match || null;
}

async function main() {
    console.log('\n=== Extract Proper Nouns ===\n');

    // Find the actual book folder
    const actualBookId = findBook(bookId);
    if (!actualBookId) {
        console.error('Book not found matching:', bookId);
        console.log('\nAvailable books:');
        fs.readdirSync(LIBRARY_PATH).filter(f => !f.startsWith('.')).forEach(f => console.log(`  - ${f}`));
        process.exit(1);
    }
    bookId = actualBookId;
    console.log('Book:', bookId);

    const bookPath = path.join(LIBRARY_PATH, bookId);
    if (!fs.existsSync(path.join(bookPath, 'chapters.json'))) {
        console.error('chapters.json not found');
        process.exit(1);
    }

    const output = writeProperNouns(bookPath, { log: (line) => console.log(line) });
    const sortedNouns = output.nouns;

    console.log('\n=== Summary ===');
    console.log(`Total unique proper nouns: ${sortedNouns.length}`);
    console.log('By category:');
    for (const [cat, count] of Object.entries(output.summary.byCategory)) {
        console.log(`  ${cat}: ${count}`);
    }

    console.log('\nTop 20 proper nouns:');
    sortedNouns.slice(0, 20).forEach((n, i) => {
        console.log(`  ${i + 1}. ${n.displayName} (${n.category}) - ${n.totalCount} occurrences`);
    });

    console.log(`\nSaved to: ${path.join(bookPath, NOUNS_FILE)}`);
}

main().catch(err => {
    console.error('Error:', err);
    process.exit(1);
});
