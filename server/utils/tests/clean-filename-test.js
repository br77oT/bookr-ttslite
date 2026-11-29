#!/usr/bin/env node

// Unit test for stripLibraryTags — removing z-library/1lib download tags from
// book filenames. Run: node utils/tests/clean-filename-test.js
//                 or: npm run test:clean-filename  (from pojo/)

const path = require('path');
const { stripLibraryTags } = require('../clean-filename');

// [input filename, expected cleaned title]. Inputs carry a real extension so the
// test mirrors how callers use path.basename(name, ext) before stripping.
const CASES = [
    ['Altered Carbon (Z-Library).epub', 'Altered Carbon'],
    ['Altered_Carbon_Z-Library.epub', 'Altered_Carbon'],
    ['Altered Carbon - zlibrary.pdf', 'Altered Carbon'],
    ['Neuromancer [Z-Library].epub', 'Neuromancer'],
    ['Foundation_z-lib.org_.epub', 'Foundation'],
    ['Foundation (z-lib.org).epub', 'Foundation'],
    ['Book Title (1lib).epub', 'Book Title'],
    ['Snow Crash - 1library.pdf', 'Snow Crash'],
    ['Dune (Z Library).epub', 'Dune'],
    ['The Expanse {zlibrary}.epub', 'The Expanse'],
    ['Hyperion (Z-Library) (2).pdf', 'Hyperion (2)'],
    // libgen + anna's archive + chained/domain-suffixed tags.
    ['Altered Carbon (2008) - libgen.li.epub', 'Altered Carbon (2008)'],
    ['Some Book - Library Genesis.epub', 'Some Book'],
    ["AI Engineering -- Chip Huyen -- Anna's Archive.epub", 'AI Engineering -- Chip Huyen'],
    ['Gabriels Rebellion (z-library.sk, 1lib.sk, z-lib.sk).pdf', 'Gabriels Rebellion'],
    ['FastAPI-Alireza_Parandeh-z-library-sk-1lib-sk-z-lib-sk.pdf', 'FastAPI-Alireza_Parandeh'],
    // Must NOT touch legitimate titles that merely contain similar substrings.
    ['A Perfectly Normal Title.epub', 'A Perfectly Normal Title'],
    ['My zlibrarian handbook.epub', 'My zlibrarian handbook'],
    // Degenerate: name is ONLY the tag → keep original rather than go empty.
    ['zlibrary.epub', 'zlibrary'],
];

let pass = 0, fail = 0;
for (const [file, expected] of CASES) {
    const base = path.basename(file, path.extname(file));
    const got = stripLibraryTags(base);
    if (got === expected) {
        pass++;
        console.log(`  ok   ${JSON.stringify(file)} -> ${JSON.stringify(got)}`);
    } else {
        fail++;
        console.log(`  FAIL ${JSON.stringify(file)} -> ${JSON.stringify(got)} (expected ${JSON.stringify(expected)})`);
    }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
