#!/usr/bin/env node

// Unit test for the page-structure detection in utils/book-structure.js —
// reading folios off a page, spotting a contents page, and telling front
// matter from the body. Synthetic pages, so it runs without a PDF.
// Run: node utils/tests/book-structure-test.js
//  or: npm run test:structure  (from pojo/)

const bs = require('../book-structure');

let pass = 0, fail = 0;
function check(name, got, expected) {
    const ok = JSON.stringify(got) === JSON.stringify(expected);
    if (ok) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(`  FAIL ${name} -> ${JSON.stringify(got)} (expected ${JSON.stringify(expected)})`); }
}

// ---- folios: the page number printed on the page ------------------------
check('folio alone on the last line', bs.folioOf('Some body text.\n\n42'), { arabic: 42 });
check('folio beside a running head', bs.folioOf('body\n\n42   Gabriel’s Rebellion'), { arabic: 42 });
check('folio at the end of a running head', bs.folioOf('body\n\nChapter 3. Trees   210'), { arabic: 210 });
check('roman folio (front matter)', bs.folioOf('Preface text\n\nix'), { roman: 9 });
check('no folio on a plain page', bs.folioOf('Just a paragraph that ends in a year 1984.'), null);

// ---- the offset between printed and physical numbering ------------------
// Twenty pages of front matter, then printed 1..8 on physical 21..28.
const folios = [
    ...Array.from({ length: 20 }, () => null),
    ...Array.from({ length: 8 }, (_, i) => ({ arabic: i + 1 }))
];
check('offset found from the body folio run', bs.commonPageOffset(folios), { offset: 20, support: 8 });
check('two stray folios are not an offset',
    bs.commonPageOffset([{ arabic: 1 }, null, { arabic: 7 }]), { offset: null, support: 1 });

// ---- contents pages -----------------------------------------------------
const cover = 'THE LONG WAY ROUND\n\nA Novel';
const contents = 'Contents\n\nPreface . . . . . ix\n1 The Storm . . . . 3\n' +
    '2 An Upright Man . . 18\n3 The Year 1800 . . 34\n4 The Preparation . . 50';
// A contents that runs on: headings in a column, no leaders, no numbers.
const contentsCont = ['5 Nemesis', '6 Arrival', '7 Reaction', '8 Alliance',
    '9 Persuasion', '10 Aftermath', '11 Notes', '12 Index'].join('\n');
const body = 'Chapter 1\n\n' + 'The rain came in sideways off the river and nobody moved. '.repeat(20);
check('contents page and its continuation',
    bs.findTocPages([cover, contents, contentsCont, body]), [2, 3]);
check('no contents page at all', bs.findTocPages([cover, body, body]), []);
check('prose is never a contents continuation',
    bs.findTocPages([cover, contents, body, body]), [2]);

// ---- titles -------------------------------------------------------------
for (const t of ['Copyright', 'Dedication', 'Acknowledgments', 'Acknowledgements',
                 'About the Author', 'Table of Contents', 'Preface to the Second Edition']) {
    check(`front matter: ${t}`, bs.isFrontMatterTitle(t), true);
}
for (const t of ['Introduction', '1. Getting Started', 'PART ONE', 'The Storm']) {
    check(`not front matter: ${t}`, bs.isFrontMatterTitle(t), false);
}
check('scan file list is junk', bs.isJunkTitle('00042___9f3ca6bd18e0.pdf'), true);
check('a real chapter title is not junk', bs.isJunkTitle('3. The Year 1800'), false);

// ---- title normalisation, which is what verifies a chapter page ----------
check('numbering stripped from both forms',
    bs.normalizeTitle('3. The Year 1800') === bs.normalizeTitle('CHAPTER 3 — The Year, 1800'), true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
