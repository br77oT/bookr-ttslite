#!/usr/bin/env node

// Unit test for the hidden-text filter in pageFurniture.js.
//
// PDFs exported from EPUBs (Packt, O'Reilly) draw each index anchor as a
// glyph run at ~0.01pt in a transparent colour. pdftotext drops those,
// pdf2htmlEX keeps them, and they used to reach the spoken text as
// "Authentication idx_baad5ac6 intersects". The filter removes text whose
// effective font-size class is below 1px or whose colour class is
// transparent, and must leave the visible words nested inside such a span
// alone (pdf2htmlEX restores the visible size with an inner span).
//
// Run: node utils/post-processing/tests/page-furniture-test.js
//  or: npm run test:furniture  (from pojo/)

const cheerio = require('cheerio');
const { parseCssMaps, stripHiddenText } = require('../pageFurniture');

let pass = 0, fail = 0;
function check(name, got, expected) {
    const ok = JSON.stringify(got) === JSON.stringify(expected);
    if (ok) { pass++; console.log(`  ok   ${name}`); }
    else {
        fail++;
        console.log(`  FAIL ${name}`);
        console.log(`       got:      ${JSON.stringify(got)}`);
        console.log(`       expected: ${JSON.stringify(expected)}`);
    }
}

const CSS = `.fs0{font-size:42.000000px;}
.fs0{font-size:56.000000pt;}
.fs2{font-size:0.029298px;}
.fs2{font-size:0.039064pt;}
.fc0{color:rgb(0,0,0);}
.fc1{color:transparent;}
.y3{bottom:100.000000px;}
.h2{height:1000.000000px;}`;

const maps = parseCssMaps(CSS);
check('parseCssMaps reads px font sizes', [...maps.fsSize], [['fs0', 42], ['fs2', 0.029298]]);
check('parseCssMaps reads transparent colours', [...maps.fcTransparent], ['fc1']);
check('parseCssMaps keeps the old y/h maps', [maps.yBottom.get('y3'), maps.hHeight.get('h2')], [100, 1000]);

// Real shape from a Packt PDF: the hidden run sits in an fs2 span that also
// wraps the following visible words in a nested fs0 span.
const page = '<div class="pf w0 h2"><div class="t m0 x1 h2 y3 ff1 fs0 fc0 sc0 ls0 ws0">'
    + 'Au<span class="_ _0"></span>the<span class="_ _0"></span>ntication<span class="_ _3"></span> '
    + '<span class="fs2"><span class="fc1 sc0">i</span><span class="fc1 sc0">d</span><span class="fc1 sc0">x</span>'
    + '<span class="_ _0"></span><span class="fc1 sc0">_</span><span class="fc1 sc0">b</span><span class="fc1 sc0">a</span>'
    + '<span class="fc1 sc0">a</span><span class="fc1 sc0">d</span><span class="_ _3"> </span>'
    + '<span class="fs0">int<span class="_ _0"></span>ersects with several other decisions.</span></span>'
    + '</div></div>';

function textAfter(html, m) {
    const $ = cheerio.load(html, { decodeEntities: false });
    const removed = stripHiddenText($, m);
    return { removed, text: $('div.t').text().replace(/\s+/g, ' ').trim() };
}

check('hidden glyphs go, nested visible words stay',
    textAfter(page, maps),
    { removed: 8, text: 'Authentication intersects with several other decisions.' });

check('transparent colour alone hides text',
    textAfter('<div class="t fs0 fc0">keep <span class="fc1">gone</span> keep</div>', maps),
    { removed: 1, text: 'keep keep' });

check('a visible colour class inside a transparent span shows again',
    textAfter('<div class="t fs0 fc1">gone <span class="fc0">back</span></div>', maps),
    { removed: 1, text: 'back' });

check('no maps means nothing is touched',
    textAfter(page, { fsSize: new Map(), fcTransparent: new Set() }).removed, 0);

check('unknown fs class is treated as visible',
    textAfter('<div class="t fs9 fc0">stays</div>', maps),
    { removed: 0, text: 'stays' });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
