#!/usr/bin/env node

// Unit test for sentence splitting around dialogue quotes.
//
// Guards the conventions:
//   - A sentence ends at punctuation + closing quote (,” .” !” ?” —”), so
//     narration after a quote is its own sentence ("...waiting!” Alice felt...").
//   - Dialogue and its attribution are separate sentences (“Hello,” / she said.)
//     for every terminal punctuation, not just the comma.
//   - The line-wrap continuation merge only joins sentences from DIFFERENT
//     source elements (PDF line divs) — it must never undo the splitter's
//     deliberate boundaries within one paragraph.
//   - Each sentence span in the output HTML gets its own data-sentence id
//     (regression: three spans once shared one id in Alice ch. 18).
//
// Run: node utils/post-processing/tests/sentence-split-test.js
//  or: npm run test:sentences  (from pojo/)

const { splitIntoSentences, processContent } = require('../sentenceProcessor');

let pass = 0, fail = 0;

function check(name, got, expected) {
    const ok = JSON.stringify(got) === JSON.stringify(expected);
    if (ok) {
        pass++;
        console.log(`  ok   ${name}`);
    } else {
        fail++;
        console.log(`  FAIL ${name}`);
        console.log(`       got:      ${JSON.stringify(got)}`);
        console.log(`       expected: ${JSON.stringify(expected)}`);
    }
}

// ---- splitIntoSentences: [name, input, expected sentences] ----
const SPLIT_CASES = [
    ['spaced initials stay inside the name (Cotton Capitalists ch. 10)',
        'Trust mitigated some of the risks. J. P. Morgan, for example, often lent money to those whom he trusted. He spoke of it.',
        ['Trust mitigated some of the risks.',
         'J. P. Morgan, for example, often lent money to those whom he trusted.',
         'He spoke of it.']],
    ['three initials and a single initial',
        'W. E. B. Du Bois wrote it. Later J. Morgan read it. Then he left.',
        ['W. E. B. Du Bois wrote it.', 'Later J. Morgan read it.', 'Then he left.']],
    ['a lone capital letter ends a sentence before a sentence opener (97 Things)',
        'Datacenter 2 has services B and D. Assume there is a delay. Plan B. The next step is C. If it fails, try Use case A. We stop.',
        ['Datacenter 2 has services B and D.', 'Assume there is a delay.', 'Plan B.', 'The next step is C.',
         'If it fails, try Use case A.', 'We stop.']],
    ['an initial before a surname still holds, after a lowercase word too',
        'Written by J. Zhao and R. Miller in 2020. Isuru J. Ranawaka agreed.',
        ['Written by J. Zhao and R. Miller in 2020.', 'Isuru J. Ranawaka agreed.']],
    ['a dotted acronym still ends a sentence',
        'He moved to the U.S. He stayed there.',
        ['He moved to the U.S.', 'He stayed there.']],
    ['quote ends at !” before narration (Alice ch. 18)',
        'muttering to himself as he came, “Oh! The Duchess, the Duchess! Oh! Wo’n’t she be savage if I’ve kept her waiting!” Alice felt so desperate.',
        ['muttering to himself as he came,',
         '“Oh!',
         'The Duchess, the Duchess!',
         'Oh!',
         'Wo’n’t she be savage if I’ve kept her waiting!”',
         'Alice felt so desperate.']],
    ['quote ends at —” before narration',
        'she began, in a low, timid voice, “If you please, Sir—” The Rabbit started violently.',
        ['she began, in a low, timid voice,',
         '“If you please, Sir—”',
         'The Rabbit started violently.']],
    ['!” separates dialogue from lowercase attribution',
        '“Oh!” she cried. “What now?”',
        ['“Oh!”', 'she cried.', '“What now?”']],
    ['?” separates dialogue from lowercase attribution',
        '“Stop!” He turned around. “Why?” he asked.',
        ['“Stop!”', 'He turned around.', '“Why?”', 'he asked.']],
    [',” separates dialogue from attribution (pre-existing convention)',
        '“Hello,” she said quietly.',
        ['“Hello,”', 'she said quietly.']],
    ['.” ends the sentence before narration (pre-existing convention)',
        'He said, “Wait here.” Then he left.',
        ['He said,', '“Wait here.”', 'Then he left.']],
    ['abbreviations and decimals still protected',
        'Dr. Smith paid 3.50 dollars. Then he left.',
        ['Dr. Smith paid 3.50 dollars.', 'Then he left.']],
    ['lowercase continuation still merges into previous',
        'The quick brown fox jumps over the lazy dog and keeps on running until nightfall',
        ['The quick brown fox jumps over the lazy dog and keeps on running until nightfall']],
];

console.log('splitIntoSentences:');
for (const [name, input, expected] of SPLIT_CASES) {
    check(name, splitIntoSentences(input), expected);
}

// ---- processContent: merge behavior across vs. within elements ----
console.log('\nprocessContent:');

// Within ONE paragraph, splitter boundaries must survive the merge pass and
// every span must get a distinct sequential data-sentence id.
{
    const html = '<p>she began, in a low, timid voice, “If you please, Sir—” The Rabbit started violently and scurried away into the darkness.</p>';
    const result = processContent(html, 0);
    check('same-element quote boundaries survive (sentence texts)',
        result.sentences.map(s => s.text),
        ['she began, in a low, timid voice,',
         '“If you please, Sir—”',
         'The Rabbit started violently and scurried away into the darkness.']);
    const ids = [...result.html.matchAll(/data-sentence="(\d+)"/g)].map(m => m[1]);
    check('every span has its own sequential id', ids, ['0', '1', '2']);
}

// Across elements (PDF line divs), a genuine wrapped line still rejoins.
{
    const html = '<div>the answer lay in the powerful</div><div>Django framework she loved so much.</div>';
    const result = processContent(html, 0);
    check('cross-element line wrap still merges',
        result.sentences.map(s => s.text),
        ['the answer lay in the powerful Django framework she loved so much.']);
}

// Across elements, a completed quote blocks the wrap merge — what follows
// is narration, not the same sentence continuing.
{
    const html = '<div>“Wo’n’t she be savage if I’ve kept her waiting!”</div><div>Alice felt so desperate about it all.</div>';
    const result = processContent(html, 0);
    check('completed quote blocks cross-element wrap merge',
        result.sentences.map(s => s.text),
        ['“Wo’n’t she be savage if I’ve kept her waiting!”',
         'Alice felt so desperate about it all.']);
}

// List items are their own sentences even without terminal punctuation, and
// the paragraph after the list doesn't get swallowed either.
{
    const html = '<ul><li>Building LLM-powered agents</li>' +
        '<li>Registering and using tools</li></ul>' +
        '<p>In chapter 5, we explored the distinction.</p>';
    const result = processContent(html, 0);
    check('list items stay separate sentences',
        result.sentences.map(s => s.text),
        ['Building LLM-powered agents',
         'Registering and using tools',
         'In chapter 5, we explored the distinction.']);
}

// EPUB lists often wrap each item's text in a <p>: the item boundary still
// holds, and the paragraph after the list stays its own sentence.
{
    const html = '<p>Other changes:</p><ul>' +
        '<li><p>New diagram of the internals of sequences</p></li>' +
        '<li><p>Brief comparison of list versus tuple</p></li></ul>' +
        '<p>I moved coverage of named tuples to</p>';
    check('<li><p> items stay separate sentences',
        processContent(html, 0).sentences.map(s => s.text),
        ['Other changes:',
         'New diagram of the internals of sequences',
         'Brief comparison of list versus tuple',
         'I moved coverage of named tuples to']);
}

// pdf2htmlEX lists: each item is a line div, and the bullet is a separate
// line div at the same height (same yN class), emitted after the text. The
// line beside a bullet starts a sentence; the line that wraps under it does
// not, and a paragraph on another page at the same y is untouched.
{
    const html = '<div class="pf" id="pf1"><div class="pc">' +
        '<div class="t m0 x1 h2 y1 ff1 fs1">Features sit in the middle of the hierarchy</div>' +
        '<div class="t m0 x2 h2 y2 ff1 fs1">They can import from shared utilities (components, hooks)</div>' +
        '<div class="t m0 x2 h2 y3 ff1 fs1">They cannot import from the app directory</div>' +
        '<div class="t m0 x2 h2 y4 ff1 fs1">Example: The ideas feature can import from auth because auth</div>' +
        '<div class="t m0 x2 h2 y5 ff1 fs1">is an allowed dependency.</div>' +
        '<div class="t m0 x3 h2 y2 ff1 fs1">• </div>' +
        '<div class="t m0 x3 h2 y3 ff1 fs1">• </div>' +
        '<div class="t m0 x3 h2 y4 ff1 fs1">• </div>' +
        '</div></div>' +
        '<div class="pf" id="pf2"><div class="pc">' +
        '<div class="t m0 x1 h2 y2 ff1 fs1">A paragraph on the next page at the same height</div>' +
        '<div class="t m0 x1 h2 y3 ff1 fs1">that wraps onto a second line.</div>' +
        '</div></div>';
    const result = processContent(html, 0);
    check('pdf2htmlEX bullet lines start their own sentences',
        result.sentences.map(s => s.text),
        ['Features sit in the middle of the hierarchy',
         'They can import from shared utilities (components, hooks)',
         'They cannot import from the app directory',
         'Example: The ideas feature can import from auth because auth is an allowed dependency.',
         'A paragraph on the next page at the same height that wraps onto a second line.']);
}

// Code listings: one visual line = one sentence, whatever wraps the lines.
// Packt EPUBs put the whole listing in a single <code>; publishers using
// Pygments put the newlines between highlight spans (and a string span can
// cross a line). Markup must survive per line.
{
    const html = '<pre><code>function A() {\n  return &lt;p&gt;hi&lt;/p&gt;;\n\n}</code></pre>' +
        '<pre><span class="k">def</span> f():\n    <span class="s">"multi\nline"</span>\n</pre>';
    const result = processContent(html, 0);
    check('code listing lines are separate sentences',
        result.sentences.map(s => s.text),
        ['function A() {', 'return <p>hi</p>;', '}', 'def f():', '"multi', 'line"']);
    check('single <code> wrapper is re-wrapped per line',
        (result.html.match(/<span class="sentence" data-sentence="\d+"><code>[^\n]*<\/code><\/span>/g) || []).length, 3);
    check('a span crossing a line break is split per line',
        (result.html.match(/<span class="s">[^\n]*<\/span>/g) || []).map(m => m.replace(/<[^>]+>/g, '')),
        ['"multi', 'line"']);
}

// ---- pdf2htmlEX one-box-per-phrase pages (Slave Religion ch. 11) ----
// Some PDFs come out of pdf2htmlEX as a positioned box per word or phrase,
// with an italic (ff4) word every few boxes. Boxes on one printed line share
// a yN class; the font change and the short boxes must not read as headings.
{
    const box = (y, ff, text) => `<div class="t m0 x1 h2 ${y} ${ff} fs18 fc0 sc0 ls0 ws0">${text}</div>`;
    const html = '<div class="pf" id="pf7">' +
        box('ybf9', 'ff1', 'One Table of the Ten Commandments, has this') +
        box('ybfa', 'ff1', 'for the Sum') + box('ybfa', 'ff1', 'of') + box('ybfa', 'ff1', 'it;') +
        box('ybfa', 'ff4', 'Thou Shalt Love') + box('ybfa', 'ff4', 'thy') + box('ybfa', 'ff4', 'Neighbour') +
        box('ybfa', 'ff4', 'as thy') + box('ybfa', 'ff4', 'Self.') +
        box('ybfa', 'ff1', 'Man,') + box('ybfa', 'ff1', 'Thy') +
        box('y282', 'ff4', 'Negro') + box('y282', 'ff1', 'is thy') + box('y282', 'ff4', 'Neighbour.') +
        box('y282', 'ff1', 'Twere') + box('y282', 'ff1', 'an') + box('y282', 'ff1', 'Ignorance,') +
        box('y282', 'ff1', 'unworthy') + box('y282', 'ff1', 'of a') +
        box('ybfb', 'ff1', 'Man to') + box('ybfb', 'ff1', 'imagine') + box('ybfb', 'ff1', 'otherwise.') +
        box('ybfb', 'ff1', 'Yea, if thou dost grant') + box('ybfb', 'ff4', 'That') + box('ybfb', 'ff4', 'God') +
        box('ybfc', 'ff1', 'hath made of one') + box('ybfc', 'ff4', 'Blood,') + box('ybfc', 'ff1', 'all') +
        box('ybfc', 'ff4', 'Nations') + box('ybfc', 'ff1', 'of men;') +
        '</div>';
    check('per-box PDF lines merge into sentences across font changes and short boxes',
        processContent(html, 0).sentences.map(s => s.text),
        ['One Table of the Ten Commandments, has this for the Sum of it; Thou Shalt Love thy Neighbour as thy Self.',
         'Man, Thy Negro is thy Neighbour.',
         'Twere an Ignorance, unworthy of a Man to imagine otherwise.',
         'Yea, if thou dost grant That God hath made of one Blood, all Nations of men;']);
    // A real heading keeps its boundary: one word, or a short line in a
    // different font before the body text.
    const heading = '<div class="pf" id="pf8">' +
        box('y100', 'ff2', 'Chapter Two Title') + box('y101', 'ff1', 'The body text begins here and runs on.') +
        box('y102', 'ff1', 'Introduction') + box('y103', 'ff1', 'More body text follows the heading.') +
        '</div>';
    check('short heading in another font, and a one-word heading, stay separate',
        processContent(heading, 0).sentences.map(s => s.text),
        ['Chapter Two Title', 'The body text begins here and runs on.', 'Introduction', 'More body text follows the heading.']);
}

// ---- Blocks beside a listing survive the unmixing (AI Engineering ch. 1) ----
// A section <div> holding a <pre> has its loose inline text wrapped into runs;
// a <figure>, list, table or lone <img> in the same <div> is a block of its
// own, not part of a run — a run is rebuilt from its text, image and all lost.
{
    const html = '<div class="sect3"><h3>Language models</h3>' +
        '<p>See Figure 1-2.</p>' +
        '\n  <figure><div class="figure"><img alt="x" src="assets/fig.png"/><h6>Figure 1-2. Two models.</h6></div></figure>' +
        '\n  <dl><dt>Masked</dt><dd><p>Predicts gaps.</p></dd></dl>\n' +
        '  <img src="assets/lone.png"/>\n' +
        '  <pre>print("to be")</pre>\n' +
        '  Loose text after the listing.</div>';
    const out = processContent(html, 0);
    check('figure, list and image beside a listing keep their markup',
        ['<figure', 'assets/fig.png', '<dl', '<dt', 'assets/lone.png', '<pre'].map(t => out.html.includes(t)),
        [true, true, true, true, true, true]);
    check('their text is still read', ['Figure 1-2.', 'Predicts gaps.', 'Loose text after the listing.'].map(t => out.sentences.some(x => x.text.includes(t))),
        [true, true, true]);
}

// ---- Inline images survive the paragraph rebuild (Wiley capital markets) ----
// A paragraph is rebuilt from its text, which used to drop every <img> in it —
// the formula images of a finance book, mid-sentence. They stay where they
// were, inside their sentence, and add nothing to what is read aloud.
{
    const out = processContent('<p>The yield is <img src="m1.png" alt="images"/> per year. ' +
        'Price it as <img src="m2.png"/>.</p><p><img src="m3.png"/> Starts with one. And ends. <img src="m4.png"/></p>', 0);
    check('inline images keep their place in the paragraph',
        ['m1.png', 'm2.png', 'm3.png', 'm4.png'].map(t => out.html.includes(t)), [true, true, true, true]);
    check('the image sits inside its sentence',
        /data-sentence="0">The yield is <img[^>]*m1\.png[^>]*> per year\.</.test(out.html), true);
    check('images add nothing to the spoken text', out.sentences.map(s => s.text),
        ['The yield is per year.', 'Price it as.', 'Starts with one.', 'And ends.']);
}

// ---- Mixed containers: own text beside nested blocks ----
// An item with its own words and a nested list (or a quote with a paragraph
// inside) was rebuilt from its plain text: the nested list's markup gone,
// its items glued together ("red.Pear"). Definition terms and table captions
// were never read at all.
{
    const list = processContent('<ul><li>Fruit: <ul><li>Apple is red.</li><li>Pear is green.</li></ul></li></ul>', 0);
    check('a nested list keeps its items', list.sentences.map(s => s.text), ['Fruit:', 'Apple is red.', 'Pear is green.']);
    check('a nested list keeps its markup', (list.html.match(/<li>/g) || []).length, 3);
    const quote = processContent('<blockquote>He said it. <p>Second para.</p></blockquote>', 0);
    check('a paragraph inside a quote keeps its <p>', /<p><span class="sentence"[^>]*>Second para\.<\/span><\/p>/.test(quote.html), true);
    check('definition terms and their text are read',
        processContent('<dl><dt>Masked language model</dt><dd>Predicts gaps.</dd></dl>', 0).sentences.map(s => s.text),
        ['Masked language model', 'Predicts gaps.']);
    check('a table caption is read',
        processContent('<table><caption>Table 1. Costs</caption><tr><td>a cell</td></tr></table>', 0).sentences.map(s => s.text),
        ['Table 1.', 'Costs', 'a cell']);
    check('an image inside an item with text stays inline',
        /Price <img[^>]*m\.png[^>]*> here/.test(processContent('<li>Price <img src="m.png"/> here. <ul><li>Sub.</li></ul></li>', 0).html), true);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
