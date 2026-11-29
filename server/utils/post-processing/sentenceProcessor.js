// Sentence Processor
// Breaks HTML content into sentences and wraps them in spans for TTS tracking

const cheerio = require('cheerio');

// Tags that can sit inside a run of a container's own text (see
// unmixMixedContainers). <img> counts as inline too: a run keeps its images
// in place (IMG_MARK), so a formula mid-sentence stays mid-sentence.
const RUN_INLINE_TAGS = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn',
    'em', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time',
    'u', 'var', 'wbr', 'st', 'img']);

// A paragraph is rebuilt from its text, so an inline <img> (a finance book's
// formula, mid-sentence) would vanish with the rest of its markup. Each image
// stands in that text as this private-use character while it is split into
// sentences, and goes back in at the same spot in its sentence's HTML.
const IMG_MARK = '\uE000';
const IMG_MARK_RE = /\uE000/g;

/** A sentence's text as read and stored, without image marks (and the gap one leaves before punctuation). */
function withoutImageMarks(text) {
    if (!text.includes(IMG_MARK)) return text;
    return text.replace(/\s*\uE000\s*/g, ' ').replace(/ ([.,;:!?)\]])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}
const fs = require('fs');
const path = require('path');

// Optional processing settings, kept in pojo/processing-config.json so
// behavior can be toggled without touching code. Read fresh on each
// processContent call — toggling doesn't need a server restart.
const CONFIG_PATH = path.join(__dirname, '..', '..', 'processing-config.json');
const CONFIG_DEFAULTS = {
    // Split runs of ALL-CAPS words into their own sentence, and keep
    // heading-styled lines (small caps etc.) out of neighbor sentences.
    splitUppercaseRuns: true,
    // Minimum consecutive ALL-CAPS words that count as a heading run.
    uppercaseRunMinWords: 4,
    // Start a new sentence at bullet glyphs (pdf2htmlEX renders list bullets
    // as ¡/• in a symbol font, which otherwise glue list items together).
    splitBulletItems: true,
    // Rejoin words hyphenated across PDF line breaks ("ref- erencing" ->
    // "referencing") in the TTS text. Real compounds split at their own
    // hyphen ("acid- free") keep it when the book's vocabulary says both
    // halves are standalone words. Display HTML keeps the original lines.
    dehyphenateWrappedWords: true,
    // A line starting with a number begins a new sentence ("1.6.1 What are
    // the limitations" won't glue onto the previous paragraph). Citation
    // fragments like "2006)." still merge as before.
    splitNumberedLines: true
};

// Bullet glyphs as pdf2htmlEX extracts them, plus the private-use-area
// characters some fonts pair with them (e.g. "¡" in Manning books).
const BULLET_CHARS = '¡•‣▪●○◦';
const LEADING_BULLETS_RE = new RegExp(`^[\\s${BULLET_CHARS}\\uE000-\\uF8FF]+`);

// Test for a capital/quote sentence start, looking through bullet glyphs
// ("¡Autoregressive models..." counts as starting with 'A').
function startsCapitalOrQuote(text) {
    return /^[A-Z"'“”‘’]/.test(text.replace(LEADING_BULLETS_RE, ''));
}

/**
 * Build a word-frequency vocabulary from raw HTML/text strings (the whole
 * book), used to decide whether a line-break hyphen is a soft split
 * ("includ- ing") or a real compound ("acid- free").
 * @param {string[]} texts
 * @returns {Map<string, number>}
 */
function buildVocabulary(texts) {
    const vocab = new Map();
    for (const t of texts) {
        const plain = t.replace(/<[^>]*>/g, ' ').toLowerCase();
        for (const w of plain.split(/[^a-z]+/)) {
            if (w.length >= 3) vocab.set(w, (vocab.get(w) || 0) + 1);
        }
    }
    return vocab;
}

/**
 * Rejoin words hyphenated across line breaks: "ref- erencing" -> "referencing".
 * With a vocabulary: if the joined form is a known word, drop the hyphen; if
 * both halves are common standalone words (a compound like "acid-free" that
 * broke at its own hyphen), keep the hyphen but close the gap. Without a
 * vocabulary, default to dropping the hyphen — for speech, a wrongly joined
 * compound ("acidfree") sounds far better than a split word ("includ ing").
 */
function dehyphenateText(text, vocab = null) {
    return text.replace(/([A-Za-z]+)-\s+([A-Za-z]+(?:-[A-Za-z]+)*)/g, (match, pre, next) => {
        // "state-of- the-art": continuation carries its own hyphens — keep structure
        if (next.includes('-')) return `${pre}-${next}`;
        if (vocab) {
            const joined = (pre + next).toLowerCase();
            if (vocab.has(joined)) return pre + next;
            const count = (w) => vocab.get(w.toLowerCase()) || 0;
            if (pre.length >= 3 && next.length >= 3 &&
                count(pre) >= 3 && count(next) >= 3) {
                return `${pre}-${next}`;
            }
        }
        return pre + next;
    });
}

function loadProcessingConfig() {
    try {
        return { ...CONFIG_DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')) };
    } catch {
        return { ...CONFIG_DEFAULTS };
    }
}

// Regex to split text into sentences
// Matches: period/exclamation/question followed by space or end,
// but not abbreviations like "Mr." "Dr." "etc."
const SENTENCE_REGEX = /(?<=[.!?])\s+(?=[A-Z])|(?<=[.!?])$/g;

// Common abbreviations to avoid splitting on
const ABBREVIATIONS = /\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|Inc|Ltd|Corp|vs|etc|e\.g|i\.e|vol|no|pp|fig|al)\.\s*/gi;

// Name initials — "J. P. Morgan", "W. E. B. Du Bois", "J. Morgan" — must not end
// a sentence. A single capital letter + period is an initial when it is
//   (a) followed by another initial ("J." in "J. P." / "J.P.", "U." in "U.S."), or
//   (b) not itself part of a dotted acronym (nothing but a non-letter before it)
//       and followed by a space and a Capitalised word ("P." in "P. Morgan").
// (b) deliberately leaves "U.S. He said…" alone: the "S." follows a period, so
// that boundary still splits. The unspaced "J.P. Morgan" form shares that
// shape and still splits before the surname; only the spaced form is fixed.
//
// A lone capital is also how a sentence ends ("services B and D. Assume…",
// "Plan B. The…"), and the two read alike. What follows tells them apart: a
// surname after an initial, a sentence opener after a sentence. So (b) does
// not apply before one of these words. Not names in practice — "Will" and
// "May" are left out because they are.
const SENTENCE_OPENERS = ['The', 'This', 'That', 'These', 'Those', 'It', 'Its', 'In', 'On', 'At', 'For',
    'From', 'By', 'With', 'Without', 'Within', 'To', 'Of', 'If', 'When', 'Where', 'While', 'Whereas', 'As',
    'Since', 'Because', 'Although', 'Though', 'However', 'Thus', 'Therefore', 'Hence', 'Also', 'Then', 'Now',
    'So', 'But', 'And', 'Or', 'Nor', 'Yet', 'We', 'You', 'I', 'He', 'She', 'They', 'There', 'Here', 'Our',
    'Your', 'My', 'His', 'Her', 'Their', 'A', 'An', 'Each', 'Every', 'All', 'Some', 'Many', 'Most', 'Both',
    'No', 'Not', 'Once', 'After', 'Before', 'During', 'Unlike', 'Like', 'What', 'Which', 'Who', 'Why', 'How',
    'Note', 'Use', 'Using', 'Open', 'Enable', 'Enabling', 'Create', 'Add', 'Upload', 'Run', 'Click', 'Select',
    'Choose', 'Set', 'Make', 'Let', 'Consider', 'Assume', 'Suppose', 'See', 'Remember', 'Finally', 'Next',
    'First', 'Second', 'Third', 'Instead', 'Otherwise', 'Similarly', 'Moreover', 'Furthermore', 'Meanwhile',
    'Today', 'Is', 'Are', 'Was', 'Were', 'Do', 'Does', 'Did', 'Can', 'Could', 'Should', 'Would', 'Might', 'Must'];
const INITIALS = new RegExp(
    `(?<![A-Za-z.])[A-Z]\\.(?=\\s?[A-Z]\\.|\\s(?!(?:${SENTENCE_OPENERS.join('|')})\\b)[A-Z][a-z])\\s*`, 'g');

// Cap how long a sentence may grow through merging. The merge heuristics
// (rejoin non-capital continuations, unclosed brackets, attribution fragments)
// are meant for short wrapped-line/citation fixups. Code listings and command
// output — lines starting with `$`, `>>`, lowercase identifiers, URLs, or with
// unbalanced brackets — otherwise chain-merge without end, collapsing whole
// pages into a single giant sentence. Once a merged sentence reaches this many
// characters, stop absorbing more.
const MAX_MERGE_CHARS = 400;

/**
 * Process HTML content to wrap sentences in spans
 * @param {string} html - The HTML content to process
 * @param {number} startIndex - Starting sentence index (for multi-chapter books)
 * @param {Object} options - Processing options
 * @param {boolean} options.markAttributions - Whether to wrap attributions in spans (default: false)
 * @returns {{ html: string, sentences: Array<{index: number, text: string, textForSpeech?: string}> }}
 */
function processContent(html, startIndex = 0, options = {}) {
    const config = { ...loadProcessingConfig(), ...options };
    const { markAttributions = false } = options;
    const splitCapsRuns = config.splitUppercaseRuns;
    const capsRunMinWords = config.uppercaseRunMinWords;
    const $ = cheerio.load(html, { decodeEntities: false });
    const sentences = [];
    let sentenceIndex = startIndex;

    // Elements that typically contain readable text. `pre` is here so code
    // listings become sentences too: without it their text was never wrapped,
    // so the player never saw a code line and "Skip code" had nothing to skip
    // — code was silently unreadable whether the toggle was on or off.
    // dt / dd / caption: definition terms and table captions are text a book
    // means to be read like any other.
    // Containers that can hold their own text beside nested blocks (see
    // unmixMixedContainers). Not span: a span holding a block is malformed,
    // and splitting it apart would only spread the damage.
    const MIXED_CONTAINERS = 'p, div, li, dt, dd, td, th, caption, blockquote, figcaption, figure, aside, section, article';
    // List item / table cell → ordinal, for the item boundary in the merge pass.
    const itemIds = new Map();
    const textContainers = 'p, div, span, h1, h2, h3, h4, h5, h6, li, dt, dd, td, th, caption, blockquote, figcaption, pre';
    // The same set minus span: the block-level ones, whose structure must
    // survive when an ancestor is wrapped (see the inline-text check below).
    const blockContainers = 'p, div, h1, h2, h3, h4, h5, h6, li, dt, dd, td, th, caption, blockquote, figcaption, pre';
    // Characters of text reachable from `node` without crossing a block
    // container — text in the element itself or in its inline descendants.
    const inlineText = (node) => {
        let n = 0;
        for (const child of node.children || []) {
            if (child.type === 'text') n += child.data.trim().length;
            else if (child.type === 'tag' && !$(child).is(blockContainers)) n += inlineText(child);
        }
        return n;
    };

    // Elements to skip (they contain non-readable content)
    const skipElements = 'script, style, noscript, .page-marker, [data-processed]';

    // pdf2htmlEX list items: the bullet is its own line div, positioned at
    // the same height (the same yN class) as the item's first line and often
    // emitted after all the text lines of the page. So an item's text never
    // starts with the bullet glyph, and without this the items of a list
    // (which rarely end in a period) chain-merge as "wrapped lines". A text
    // line whose page + y class matches a bullet-only div is a list item's
    // first line, and the merge pass treats it as a boundary like an <li>.
    const bulletLineKeys = pdfBulletLineKeys($);

    // A container that was nested inside an already-processed container gets
    // detached when the ancestor's content is replaced — but it's still in
    // this static selection. Its text was already captured through the
    // ancestor's fullText, so processing it again would duplicate sentences
    // (pdf2htmlEX nests spans for bold/italic runs inside text lines).
    const rootNode = $.root()[0];
    const isDetached = (elem) => {
        let node = elem.parent;
        while (node) {
            if (node === rootNode) return false;
            node = node.parent;
        }
        return true;
    };

    /**
     * Wrap each visual line of a code listing as its own sentence.
     *
     * A listing can't go through the ordinary path: its text is whitespace-
     * significant and its markup is the publisher's syntax highlighting
     * (Pygments `<code class>` runs), both of which `$elem.html(...)` would
     * throw away. So instead of rebuilding the element from its plain text,
     * split its child nodes at the newlines and wrap each line's original
     * nodes, leaving markup and indentation exactly as they were.
     *
     * One line = one sentence. That is the unit the reader already treats a
     * listing in — `code-sentence` styling, the Code sidebar's snippet
     * grouping, and the player's skip-the-whole-run jump all work per line.
     */
    const wrapPreLines = ($pre, elemOrd, styleSig) => {
        // Source form of one node (entities re-encoded), for the HTML.
        const rawOf = (node) => $.html(node);
        const openTag = (node) => {
            const attrs = Object.entries(node.attribs || {})
                .map(([k, v]) => ` ${k}="${String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
                .join('');
            return `<${node.name}${attrs}>`;
        };

        // Split a node list at its newlines. Each line is { raw, text }:
        // the source HTML of the line and its decoded spoken text.
        //
        // A child element whose text spans lines (Packt wraps a whole
        // listing in one <code>; O'Reilly nests <span>s that cross lines)
        // is split too: its children are lined up the same way and each
        // line's share is re-wrapped in a copy of the element's tag, so
        // the markup survives per line.
        const lineize = (nodes) => {
            const lines = [{ raw: '', text: '' }];
            const last = () => lines[lines.length - 1];
            for (const node of nodes) {
                if (node.type === 'text') {
                    String(node.data).split('\n').forEach((part, k) => {
                        if (k > 0) lines.push({ raw: '', text: '' });
                        if (part === '') return;
                        last().raw += rawOf({ type: 'text', data: part });
                        last().text += part;
                    });
                } else if (node.type === 'tag' && node.children && $(node).text().includes('\n')) {
                    const open = openTag(node);
                    const close = `</${node.name}>`;
                    lineize(node.children).forEach((inner, k) => {
                        if (k > 0) lines.push({ raw: '', text: '' });
                        if (inner.raw === '') return;
                        last().raw += open + inner.raw + close;
                        last().text += inner.text;
                    });
                } else {
                    last().raw += rawOf(node);
                    last().text += $(node).text();
                }
            }
            return lines;
        };

        const out = [];
        for (const line of lineize($pre.contents().toArray())) {
            const text = line.text.trim();
            if (!text) { out.push(line.raw); continue; }   // blank line inside the listing

            const entry = { index: sentenceIndex, text, styleSig, tag: 'pre', elemOrd };
            if (markAttributions) entry.textForSpeech = getTextForSpeech(text, true);
            sentences.push(entry);

            out.push(`<span class="sentence" data-sentence="${sentenceIndex}">${line.raw}</span>`);
            sentenceIndex++;
        }

        $pre.html(out.join('\n'));
        $pre.attr('data-processed', 'true');
    };

    /**
     * Unmix a container that holds both its own text and a nested block.
     *
     * The loop below rebuilds a container from `$elem.text()`, which replaces
     * every child. Where the container also holds a block — Packt's whole
     * listing inside a bullet, an item's own words before its sub-list, a
     * quote with a paragraph inside, a dd with a paragraph after its first
     * line — that block's markup was gone for good: a listing's lines glued
     * into one blob of prose no code detector can see, a sub-list's items
     * run together ("Apple is red.Pear is green.").
     *
     * So wrap each run of the element's own inline content (text, inline
     * tags, images) in a <div> first. The container is then blocks only: the
     * runs are processed as ordinary text, and every nested block keeps its
     * own path (wrapPreLines for a <pre>, sentence splitting for a <p>/<li>).
     *
     * Runs are joined with wrapAll, not $(nodes[0]).before(wrap): a run nearly
     * always starts with the whitespace text node of indented markup, and
     * cheerio's before() on a text node inserts nothing — the nodes then moved
     * into a wrapper that was never attached, and were gone (AI Engineering
     * ch. 1 lost two figures this way).
     */
    const isRunNode = (node) => node.type !== 'tag' || RUN_INLINE_TAGS.has((node.name || '').toLowerCase());
    const unmixMixedContainers = () => {
        $(MIXED_CONTAINERS).each((i, el) => {
            const $el = $(el);
            if ($el.is('pre') || $el.parents('pre').length) return;
            const kids = $el.contents().toArray();
            // Mixed means: some text of its own, and at least one block beside it.
            if (!kids.some(n => !isRunNode(n))) return;
            if (!kids.some(n => isRunNode(n) && $(n).text().trim().length > 0)) return;

            let run = [];
            const flush = () => {
                const nodes = run;
                run = [];
                // Whitespace between two blocks is not a run of text.
                if (!nodes.length || !nodes.some(n => $(n).text().trim().length > 0)) return;
                $(nodes).wrapAll('<div data-text-run="1"></div>');
            };
            kids.forEach((node) => {
                if (isRunNode(node)) run.push(node);
                else flush();
            });
            flush();
        });
    };
    unmixMixedContainers();

    // Process each text container
    $(textContainers).each((i, elem) => {
        const $elem = $(elem);

        // Skip if already processed or is a skip element
        if ($elem.is(skipElements) || $elem.attr('data-processed')) {
            return;
        }

        // A listing's own lines are wrapped by wrapPreLines; the containers
        // nested inside it must not be wrapped a second time.
        if ($elem.parents('pre').length) {
            return;
        }

        // Skip if detached — an ancestor container already consumed this text
        if (isDetached(elem)) {
            return;
        }

        // A code listing takes the line-wrapping path: its direct children are
        // usually all elements (the publisher's highlight spans) with only the
        // newlines as text, so the direct-text guard below would drop it.
        if ((elem.name || '').toLowerCase() === 'pre') {
            if ($elem.text().trim().length >= 2) wrapPreLines($elem, i, extractStyleSig($elem));
            return;
        }

        // Skip if element only contains other containers (not direct text)
        const directText = $elem.contents().filter(function() {
            return this.type === 'text' && this.data.trim().length > 0;
        });

        // A paragraph can hold no bare text node at all and still plainly be
        // a paragraph: every run wrapped in <em>, <a>, or a publisher's own
        // tag (Packt EPUBs mark each sentence with <st>). Those used to be
        // dropped whole — a chapter of 13,000 words with zero sentences.
        // Accept them when text is reachable through inline elements only,
        // and no nested block holds text (so flattening this element here
        // never swallows a block that should be split on its own).
        if (directText.length === 0) {
            if (inlineText(elem) === 0) return;
            const nestedBlockWithText = $elem.find(blockContainers).filter(function() {
                return $(this).text().trim().length > 0;
            });
            if (nestedBlockWithText.length > 0) return;
        }

        // Get the full text content for sentence splitting — with a mark
        // where each inline image sits (see IMG_MARK).
        const images = [];
        const textWithImages = (node) => {
            let t = '';
            for (const child of node.children || []) {
                if (child.type === 'text') t += child.data;
                else if (child.type === 'tag' && child.name === 'img') { images.push($.html(child)); t += IMG_MARK; }
                else if (child.type === 'tag') t += textWithImages(child);
            }
            return t;
        };
        const fullText = ($elem.find('img').length ? textWithImages(elem) : $elem.text()).trim();
        if (!fullText || withoutImageMarks(fullText).length < 2) {
            return;
        }

        // Capture a style signature (pdf2htmlEX font-family + font-size classes)
        // so the merge step can avoid joining across formatting changes such as
        // a heading followed by body text. Falls back to the nearest ancestor
        // that carries the ff/fs classes (color spans don't). Empty for non-PDF
        // content, in which case the style guard is a no-op.
        const styleSig = extractStyleSig($elem);

        // Source element tag + ordinal, so the merge step can recognize
        // semantic block boundaries (EPUB/HTML headings) that the style
        // signature can't see.
        const tagName = (elem.name || '').toLowerCase();
        // The list item / table cell this text sits in (itself or an ancestor).
        // EPUBs often wrap item text in a <p> — <li><p>…</p></li> — so the tag
        // alone says "p" and the item boundary below would never fire.
        const itemNode = $elem.closest('li, td, th, dt, dd')[0];
        let itemId = null;
        if (itemNode) {
            if (!itemIds.has(itemNode)) itemIds.set(itemNode, itemIds.size + 1);
            itemId = itemIds.get(itemNode);
        }
        // A PDF line that a bullet sits beside (see bulletLineKeys above).
        const lineKey = pdfLineKey($, $elem);
        const listStart = bulletLineKeys.size > 0 && bulletLineKeys.has(lineKey);

        // Split into sentences
        let sentenceTexts = splitIntoSentences(fullText, config);

        // Break out inline ALL-CAPS heading runs (e.g. "RELATED MANNING
        // TITLES") into their own sentences so TTS pauses around them.
        if (splitCapsRuns) {
            sentenceTexts = splitOutUppercaseRuns(sentenceTexts, capsRunMinWords);
        }

        if (sentenceTexts.length === 0) {
            return;
        }

        // Build new HTML with sentence spans
        let newHtml = '';
        let remainingText = fullText;

        const putImagesBack = (html) => html.replace(IMG_MARK_RE, () => images.shift() || '');

        for (const sentenceText of sentenceTexts) {
            if (!sentenceText.trim()) continue;
            const spokenText = withoutImageMarks(sentenceText);
            // Only images, no words: they stay on the page, outside any sentence.
            if (!spokenText.trim()) {
                newHtml += putImagesBack(sentenceText.replace(/[^\uE000]/g, '')) + ' ';
                continue;
            }

            // Either wrap attributions in spans, or just escape HTML
            const innerHtml = putImagesBack(markAttributions
                ? wrapAttributions(sentenceText)
                : escapeHtml(sentenceText));
            const sentenceSpan = `<span class="sentence" data-sentence="${sentenceIndex}">${innerHtml}</span>`;

            const sentenceEntry = {
                index: sentenceIndex,
                text: spokenText.trim(),
                styleSig,
                tag: tagName,
                elemOrd: i,
                itemId,
                lineKey
            };
            // Only the element's first sentence is the item's start; a second
            // sentence on the same line is ordinary text within the item.
            if (listStart && sentenceText === sentenceTexts.find(t => t.trim())) sentenceEntry.listStart = true;

            // If marking attributions, also include the text without attributions for TTS
            if (markAttributions) {
                sentenceEntry.textForSpeech = getTextForSpeech(spokenText.trim(), true);
            }

            sentences.push(sentenceEntry);

            newHtml += sentenceSpan + ' ';
            sentenceIndex++;
        }

        // An image the splitter lost track of still belongs to the paragraph.
        if (images.length) newHtml += images.join('');

        // Replace element content with sentence-wrapped version
        $elem.html(newHtml.trim());
        $elem.attr('data-processed', 'true');
    });

    // Remove the data-processed attributes (cleanup)
    $('[data-processed]').removeAttr('data-processed');

    // Post-process: merge sentences across elements
    // - Merge if current doesn't start with capital or quote
    // - Merge if previous has unclosed parentheses
    // - Merge if previous ends with incomplete attribution (e.g., "see also")
    // - Merge if current is just an attribution fragment
    // - Merge if current has negative paren balance (closes something from previous)
    const mergedSentences = [];
    const mergeMap = new Map(); // maps old index -> new index

    for (let i = 0; i < sentences.length; i++) {
        const sentence = sentences[i];
        const startsWithCapitalOrQuote = startsCapitalOrQuote(sentence.text);

        if (mergedSentences.length > 0) {
            const prev = mergedSentences[mergedSentences.length - 1];
            const prevStartsWithCapitalOrQuote = startsCapitalOrQuote(prev.text);
            const prevHasUnclosedParen = countParenBalance(prev.text) > 0;
            const prevEndsIncomplete = endsWithIncompleteAttribution(prev.text);
            const prevEndsWithDialogue = /[,.!?\u2014]["'\u201D\u2019]$/.test(prev.text);
            const isAttrFragment = isAttributionFragment(sentence.text);
            const currHasNegativeBalance = countParenBalance(sentence.text) < 0;

            // Line-wrap continuation: the PDF broke a line mid-sentence before a
            // capitalized word (e.g. a proper noun like "FastAPI"), so the merge
            // rules above miss it and the reader sounds choppy. If the previous
            // line has no sentence-ending punctuation, this line continues it.
            // Guards against swallowing headings/labels: require prev to be a
            // reasonably long multi-word line, and this line to start with text.
            const prevTrim = prev.text.trim();
            const currTrim = sentence.text.trim();
            const prevEndsTerminal = /[.!?:][)"'“”‘’\]]*$/.test(prevTrim);
            // Unknown styles ('|', e.g. non-PDF content) don't block merging.
            const knownStyle = (s) => s && s !== '|';
            const bothStylesKnown = knownStyle(prev.styleSig) && knownStyle(sentence.styleSig);
            const sameStyle = !bothStylesKnown || prev.styleSig === sentence.styleSig;
            // Two pdf2htmlEX boxes at the same height on the same page are
            // pieces of ONE printed line. Some PDFs (older scans, books with
            // an italic word every few words) come out of pdf2htmlEX as one
            // box per word or phrase, and a box is never a heading relative
            // to the box beside it — whatever its font.
            const sameLine = !!prev.lineKey && prev.lineKey === sentence.lineKey;
            // A line ending in an article, preposition, conjunction or
            // determiner ("unworthy of a", "Man, Thy") is mid-sentence by
            // construction; no heading or caption ends that way.
            const prevEndsOpen = /(?:^|\s)(?:a|an|the|of|to|and|or|nor|but|in|on|at|for|with|by|from|as|into|unto|than|that|which|whose|his|her|its|their|our|my|your|thy|thine|is|are|was|were|be|been|had|has|have|not|so|if|yet|while|when|where|whom|who)$/i.test(prevTrim);
            // A one-word line is a heading until proven otherwise. A short
            // multi-word line is one only where the font changes: in the
            // same style, "Thus it seemed that the" is a wrapped line, not a
            // title. (Across a style change the length guard still holds —
            // ordinary wrapped lines can differ in font class for a bullet
            // glyph etc., and the 25-char floor keeps a bold run-in heading
            // out of the paragraph it introduces.)
            const prevLooksLikeHeading = !/\s/.test(prevTrim) ||
                (prevTrim.length < 25 && !(bothStylesKnown && sameStyle));
            // Don't wrap-merge code/command fragments into prose — they carry
            // symbols/brackets or a high non-letter ratio.
            const looksCodey = (t) => /[{}\[\]=<>|$`]|::|=>|\w\(\)|\/\//.test(t) ||
                (t.replace(/[A-Za-z\s]/g, '').length / Math.max(1, t.length)) > 0.25;
            // Only continue a wrapped line within the SAME formatting — a change
            // in font family/size means a heading/caption boundary, not a wrap —
            // unless the two pieces share a printed line, or the previous
            // piece plainly ends mid-phrase (an italic word in running text
            // changes the font without starting anything).
            // Only across elements: a wrapped line is by definition a new
            // source element (PDF line div). Within one element the splitter
            // already decided the boundary on the full text — rejoining here
            // would undo deliberate splits (e.g. dialogue quote boundaries).
            // A completed quote (punctuation + closing quote) also ends the
            // wrap: what follows is attribution or narration, not the same
            // sentence continuing.
            const isWrapContinuation = (sameStyle || sameLine || prevEndsOpen) &&
                prev.elemOrd !== sentence.elemOrd &&
                !prevEndsTerminal && !prevEndsWithDialogue &&
                (!prevLooksLikeHeading || sameLine || prevEndsOpen) &&
                !looksCodey(prevTrim) && !looksCodey(currTrim) &&
                /^[A-Za-z"'“‘(]/.test(currTrim);

            // With splitUppercaseRuns on, ALL-CAPS heading runs stay their own
            // sentence (never merge into or out of them). Small-caps headings
            // extract as lowercase (visually "USE CASE: ..." is "use case: ..."
            // in the text layer), so they'd glue onto the previous sentence via
            // the lowercase-continuation merge — block that only when the line
            // also LOOKS like a heading: different font style, short, and no
            // sentence punctuation. Ordinary wrapped lines routinely differ in
            // font class too (bullet glyphs etc.), so style change alone must
            // not block merging.
            // A trailing letter+hyphen is a word split at a line break —
            // "ref- / erencing", but also camelCase identifiers split at an
            // internal capital ("continue- / Conversation"). Always rejoin;
            // no sentence ends mid-word. The dehyphenation pass then fuses
            // the halves (using the book vocabulary to decide the hyphen).
            const prevEndsWithSplitHyphen = config.dehyphenateWrappedWords &&
                /[A-Za-z]-$/.test(prev.text.trim()) &&
                /^[A-Za-z]/.test(sentence.text.trim());

            // Number-led lines are section headings ("1.6.1 What are the
            // limitations") — keep them out of the previous sentence. Not
            // applied to citation fragments ("2006).") or lines that close
            // a bracket from the previous line.
            const numberedBlocked = config.splitNumberedLines &&
                /^\d/.test(sentence.text.trim()) &&
                !isAttrFragment &&
                countParenBalance(sentence.text) >= 0;

            // Never merge across a heading boundary: an h1–h6 is a standalone
            // sentence even without terminal punctuation. Otherwise a heading
            // like "Question-Answering Systems" glues onto the paragraph that
            // follows it, and its span highlights (and reads aloud) together
            // with that paragraph's first sentence. Only applies across
            // different elements — a multi-sentence heading still merges
            // within itself. prev.tag/elemOrd track its LAST absorbed
            // fragment, so the comparison is against the nearest neighbor.
            const isHeadingTag = (t) => /^h[1-6]$/.test(t || '');
            const headingBoundary = prev.elemOrd !== sentence.elemOrd &&
                (isHeadingTag(prev.tag) || isHeadingTag(sentence.tag));

            // The same goes for list items and table cells: each one is its
            // own utterance even without terminal punctuation. Without this, a
            // bulleted list (whose items rarely end in a period) chain-merges
            // item by item — and then swallows the paragraph after the list —
            // into one giant "sentence". A PDF import has no li elements; its
            // items are line divs, and the one a bullet sits beside is marked
            // listStart (see bulletLineKeys). That line never joins what came
            // before it, while the lines that wrap under it still join it.
            const isItemTag = (t) => /^(li|td|th|dt|dd)$/.test(t || '');
            const itemBoundary = prev.elemOrd !== sentence.elemOrd &&
                (isItemTag(prev.tag) || isItemTag(sentence.tag) || sentence.listStart ||
                 ((prev.itemId != null || sentence.itemId != null) && prev.itemId !== sentence.itemId));

            // A code listing's lines are already the right unit — and they are
            // exactly what the merge heuristics were never meant for: no
            // capitals, unbalanced brackets, no terminal punctuation. Left
            // alone they chain-merge into 400-character blobs and take the
            // prose after the listing with them. Lines of one listing share an
            // elemOrd, so this boundary is not conditioned on it.
            const preBoundary = prev.tag === 'pre' || sentence.tag === 'pre';

            const capsBlocked = splitCapsRuns &&
                (isUppercaseRun(prev.text, capsRunMinWords) ||
                 isUppercaseRun(sentence.text, capsRunMinWords));
            const currIsHeadingish = !sameStyle && !sameLine &&
                currTrim.length <= 70 && !/[.!?]/.test(currTrim);
            // A small-caps heading follows a finished sentence; a lowercase
            // line after one that stops mid-phrase ("That God" / "hath made
            // of one") is that phrase continuing, whatever the font did.
            const lowercaseContinuation = !startsWithCapitalOrQuote &&
                prevStartsWithCapitalOrQuote && !prevEndsWithDialogue &&
                !(splitCapsRuns && currIsHeadingish && prevEndsTerminal);

            // Merge if: doesn't start with capital/quote (but NOT if prev ends with dialogue),
            // OR prev has unclosed parens, OR prev ends with incomplete attribution,
            // OR is attribution fragment, OR current has negative paren balance,
            // OR this is a line-wrap continuation.
            // Never merge once prev has grown past MAX_MERGE_CHARS — that's the
            // backstop against runaway code/command-output merge chains.
            // The split-hyphen rejoin may exceed MAX_MERGE_CHARS: it adds one
            // bounded fragment to complete a word, it can't chain unbounded.
            if (!capsBlocked && !numberedBlocked && !headingBoundary && !itemBoundary && !preBoundary &&
                (prevEndsWithSplitHyphen ||
                prev.text.length < MAX_MERGE_CHARS) &&
                (prevEndsWithSplitHyphen ||
                lowercaseContinuation ||
                prevHasUnclosedParen ||
                prevEndsIncomplete ||
                isAttrFragment ||
                (currHasNegativeBalance && sentence.text.length < 80) ||
                isWrapContinuation)) {
                // Merge with previous sentence
                prev.text += ' ' + sentence.text;
                prev.tag = sentence.tag;
                prev.elemOrd = sentence.elemOrd;
                prev.itemId = sentence.itemId;
                prev.lineKey = sentence.lineKey;
                mergeMap.set(sentence.index, prev.index);
                continue;
            }
        }
        mergedSentences.push({ ...sentence });
        mergeMap.set(sentence.index, sentence.index);
    }

    // Update HTML to reflect merged sentences - give merged spans the same data-sentence index
    let outputHtml = $.html();
    for (const [oldIndex, newIndex] of mergeMap) {
        if (oldIndex !== newIndex) {
            // Update the span's data-sentence to match the sentence it was merged into
            const oldSpanRegex = new RegExp(
                `<span class="sentence" data-sentence="${oldIndex}">`,
                'g'
            );
            outputHtml = outputHtml.replace(oldSpanRegex, `<span class="sentence" data-sentence="${newIndex}">`);
        }
    }

    // Renumber sentences to be sequential
    const finalSentences = mergedSentences.map((s, idx) => {
        // Rejoin words hyphenated across line breaks in the TTS text only —
        // the display HTML keeps the original hyphenated lines.
        const text = config.dehyphenateWrappedWords
            ? dehyphenateText(s.text, config.vocab || null)
            : s.text;
        const entry = {
            index: startIndex + idx,
            text
        };
        // If marking attributions, include text without attributions for TTS
        if (markAttributions) {
            entry.textForSpeech = getTextForSpeech(text, true);
        }
        return entry;
    });

    // Update data-sentence attributes to new sequential indices
    let renumberIdx = 0;
    const seenIndices = new Set();
    for (const s of mergedSentences) {
        if (!seenIndices.has(s.index)) {
            const oldSpanRegex = new RegExp(
                `data-sentence="${s.index}"`,
                'g'
            );
            outputHtml = outputHtml.replace(oldSpanRegex, `data-sentence="${startIndex + renumberIdx}"`);
            seenIndices.add(s.index);
            renumberIdx++;
        }
    }

    return {
        html: outputHtml,
        sentences: finalSentences,
        nextIndex: startIndex + finalSentences.length
    };
}

/**
 * Split text into sentences
 * @param {string} text - Text to split
 * @returns {string[]} Array of sentences
 */
function splitIntoSentences(text, config = null) {
    if (!text || text.trim().length === 0) {
        return [];
    }
    if (!config) config = loadProcessingConfig();

    // Normalize whitespace
    text = text.replace(/\s+/g, ' ').trim();

    // Protect abbreviations by replacing their periods temporarily
    let protected = text;
    const protectedMarkers = [];
    let markerIndex = 0;

    protected = protected.replace(ABBREVIATIONS, (match) => {
        const marker = `__ABBR${markerIndex}__`;
        protectedMarkers.push({ marker, original: match });
        markerIndex++;
        return marker;
    });

    // Protect name initials the same way
    protected = protected.replace(INITIALS, (match) => {
        const marker = `__INIT${markerIndex}__`;
        protectedMarkers.push({ marker, original: match });
        markerIndex++;
        return marker;
    });

    // Also protect decimal numbers
    protected = protected.replace(/(\d)\.(\d)/g, (match, p1, p2) => {
        const marker = `__NUM${markerIndex}__`;
        protectedMarkers.push({ marker, original: match });
        markerIndex++;
        return marker;
    });

    // Split on sentence boundaries:
    // 1. After .!? followed by space
    // 2. Before opening quotes that start dialogue (after space)
    // 3. After comma/period + closing quote (end of dialogue before attribution)
    //    Includes: " ' (straight), curly quotes (U+201C, U+201D, U+2018, U+2019)
    //    Note: In dialogue like "Hello," the order is: comma then closing quote
    let splitRe = /(?<=[.!?])\s+|(?<=\s)(?=["'\u201C\u201D\u2018\u2019])|(?<=[,.!?\u2014]["'\u201C\u201D\u2018\u2019])\s+/;
    if (config.splitBulletItems) {
        // Also break before a bullet glyph \u2014 each list item starts a sentence
        // even though the glyph isn't a capital letter ("video. \u00A1Autoregressive
        // models ..." and "tasks: \u00A1Generative adversarial networks ...").
        splitRe = new RegExp(splitRe.source + `|(?<=\\s)(?=[${BULLET_CHARS}])`);
    }
    const parts = protected.split(splitRe);

    // Restore protected content and clean up
    const sentences = parts
        .map(part => {
            let restored = part;
            for (const { marker, original } of protectedMarkers) {
                restored = restored.replace(marker, original);
            }
            return restored.trim();
        })
        .filter(s => s.length > 0);

    // Merge sentences that don't start with a capital letter or opening quote back to previous sentence
    // Exception: Don't merge if previous ends with dialogue closing pattern (punctuation + closing quote)
    const merged = [];
    for (const sentence of sentences) {
        const startsWithCapitalOrQuote = startsCapitalOrQuote(sentence);
        // Number-led piece = section heading, starts its own sentence
        // (citation fragments and bracket-closers still merge below)
        const numberedBlocked = config.splitNumberedLines &&
            /^\d/.test(sentence.trim()) &&
            !isAttributionFragment(sentence) &&
            countParenBalance(sentence) >= 0;
        if (!startsWithCapitalOrQuote && !numberedBlocked && merged.length > 0) {
            const prev = merged[merged.length - 1];
            const prevStartsWithCapitalOrQuote = startsCapitalOrQuote(prev);
            const prevEndsWithDialogue = /[,.!?\u2014]["'\u201D\u2019]$/.test(prev);

            // Don't merge if previous ends with dialogue - the lowercase part is likely attribution
            if (prevStartsWithCapitalOrQuote && !prevEndsWithDialogue && prev.length < MAX_MERGE_CHARS) {
                // Merge with previous sentence
                merged[merged.length - 1] += ' ' + sentence;
                continue;
            }
        }
        merged.push(sentence);
    }

    // Merge sentences when previous has unclosed parentheses or brackets
    const balanceMerged = mergeUnbalancedParentheses(merged);

    // Merge attribution/citation fragments (e.g., "Fennell, 2006)." or "2006).")
    const attrMerged = mergeAttributionFragments(balanceMerged);

    return attrMerged;
}

/**
 * Classify a whitespace token for uppercase-run detection:
 * 'caps'    — 2+ letters, all uppercase (USE, CASE:, GPT-4 counts too)
 * 'neutral' — no letters or a single letter (numbers, "A", "&", punctuation);
 *             continues a run but doesn't count toward its length
 * 'lower'   — contains any lowercase letter; ends a run
 */
function classifyCapsToken(token) {
    const letters = token.replace(/[^A-Za-z]/g, '');
    if (/[a-z]/.test(token)) return 'lower';
    return letters.length >= 2 ? 'caps' : 'neutral';
}

/**
 * Find the first run of >= minWords consecutive ALL-CAPS tokens.
 * @returns {[number, number]|null} start/end token indices (inclusive)
 */
function findCapsRun(tokens, minWords) {
    let runStart = -1, capsCount = 0, lastCaps = -1;
    for (let i = 0; i < tokens.length; i++) {
        const kind = classifyCapsToken(tokens[i]);
        if (kind === 'caps') {
            if (runStart < 0) runStart = i;
            capsCount++;
            lastCaps = i;
        } else if (kind === 'lower') {
            if (capsCount >= minWords) return [runStart, lastCaps];
            runStart = -1;
            capsCount = 0;
        }
        // neutral: neither extends the count nor breaks the run
    }
    return capsCount >= minWords ? [runStart, lastCaps] : null;
}

/**
 * True if the text as a whole is an ALL-CAPS heading run.
 */
function isUppercaseRun(text, minWords) {
    const tokens = text.trim().split(/\s+/);
    const run = findCapsRun(tokens, minWords);
    if (!run) return false;
    // The run must span the entire text (neutral tokens at the edges aside)
    return tokens.every((t, i) =>
        (i >= run[0] && i <= run[1]) || classifyCapsToken(t) === 'neutral');
}

/**
 * Split out runs of >= minWords consecutive ALL-CAPS words (inline headings
 * like "USE CASE: CUSTOMER EXPERIENCE MANAGEMENT") into their own sentences.
 * @param {string[]} texts
 * @param {number} minWords
 * @returns {string[]}
 */
function splitOutUppercaseRuns(texts, minWords) {
    const out = [];
    for (const text of texts) {
        let tokens = text.split(/\s+/).filter(t => t.length > 0);
        while (tokens.length > 0) {
            const run = findCapsRun(tokens, minWords);
            if (!run) {
                out.push(tokens.join(' '));
                break;
            }
            const [start, end] = run;
            if (start > 0) out.push(tokens.slice(0, start).join(' '));
            out.push(tokens.slice(start, end + 1).join(' '));
            tokens = tokens.slice(end + 1);
        }
    }
    return out.filter(t => t.trim().length > 0);
}

/**
 * Count open vs close parentheses/brackets in text
 * @param {string} text
 * @returns {number} Positive if more open than close, negative if more close
 */
function countParenBalance(text) {
    let balance = 0;
    for (const char of text) {
        if (char === '(' || char === '[') balance++;
        else if (char === ')' || char === ']') balance--;
    }
    return balance;
}

/**
 * Build a style signature from a pdf2htmlEX element's font-family (ffN) and
 * font-size (fsN) classes. Used to avoid merging across formatting changes
 * (e.g. a heading in a larger font followed by body text). Returns '|' for
 * content without these classes (e.g. EPUB), which disables the guard.
 * @param {Cheerio} $elem
 * @returns {string}
 */
function extractStyleSig($elem) {
    const pick = (cls) => ({
        ff: (cls.match(/\bff[0-9a-f]+\b/) || [])[0] || '',
        fs: (cls.match(/\bfs\d+\b/) || [])[0] || ''
    });
    let { ff, fs } = pick($elem.attr('class') || '');
    if (!ff || !fs) {
        const t = pick(($elem.closest('.t').attr('class')) || '');
        ff = ff || t.ff;
        fs = fs || t.fs;
    }
    return ff + '|' + fs;
}

/**
 * Identify a pdf2htmlEX text line by its page and vertical position: the
 * index of its .pf page plus its yN class. Two lines on one page with the
 * same key sit at the same height — a bullet and the item beside it.
 * Returns '' for anything that is not a pdf2htmlEX line.
 * @param {CheerioAPI} $
 * @param {Cheerio} $elem
 * @returns {string}
 */
function pdfLineKey($, $elem) {
    const $t = $elem.is('.t') ? $elem : $elem.closest('.t');
    if (!$t.length) return '';
    const y = (($t.attr('class') || '').match(/\by[0-9a-f]+\b/) || [])[0];
    if (!y) return '';
    const $pf = $t.closest('.pf');
    const page = $pf.length ? ($pf.attr('id') || $pf.attr('data-page-no') || $pf.index()) : '';
    return `${page}|${y}`;
}

/**
 * The keys (see pdfLineKey) of every pdf2htmlEX line div that holds nothing
 * but a bullet glyph: the lines those bullets sit beside are list items.
 * @param {CheerioAPI} $
 * @returns {Set<string>}
 */
function pdfBulletLineKeys($) {
    const keys = new Set();
    const bulletOnly = new RegExp(`^[\\s${BULLET_CHARS}\\uE000-\\uF8FF]+$`);
    $('.t').each((i, el) => {
        const text = $(el).text();
        if (!text.trim() || !bulletOnly.test(text)) return;
        const key = pdfLineKey($, $(el));
        if (key) keys.add(key);
    });
    return keys;
}

/**
 * Merge sentences when previous has unclosed parentheses/brackets
 * Also handles "see also" type incomplete attributions
 * @param {string[]} sentences
 * @returns {string[]}
 */
function mergeUnbalancedParentheses(sentences) {
    const result = [];
    for (const sentence of sentences) {
        if (result.length > 0) {
            const prev = result[result.length - 1];
            const prevBalance = countParenBalance(prev);
            const prevEndsIncomplete = endsWithIncompleteAttribution(prev);

            // Merge if: previous has unclosed parens, OR ends with incomplete attribution
            if ((prevBalance > 0 || prevEndsIncomplete) && prev.length < MAX_MERGE_CHARS) {
                result[result.length - 1] += ' ' + sentence;
                continue;
            }

            // Also merge if current sentence has negative paren balance
            // (more closing than opening - it's completing something)
            const currBalance = countParenBalance(sentence);
            if (currBalance < 0 && sentence.length < 80 && prev.length < MAX_MERGE_CHARS) {
                result[result.length - 1] += ' ' + sentence;
                continue;
            }
        }
        result.push(sentence);
    }
    return result;
}

/**
 * Check if a sentence looks like just a citation/attribution fragment
 * Examples: "Fennell, 2006).", "2006).", "Smith & Jones, 2020).", "pp. 123-145)."
 * @param {string} text
 * @returns {boolean}
 */
function isAttributionFragment(text) {
    const trimmed = text.trim();

    // Pattern for citation fragments: optional author name(s), year, closing paren
    // Matches: "Name, 2006).", "2006).", "Name & Name, 2006).", "pp. 45).", "p. 123)."
    const citationPattern = /^[A-Za-z&,.\s]*\d{4}[a-z]?\)?[.;,]?$/;
    const pagePattern = /^p{1,2}\.\s*\d+[-–]\d*\)?[.;,]?$/;

    // Very short fragments ending with ")." are likely attributions. The
    // punctuation after the bracket is required: a short heading such as
    // "Application (top-level)" ends in a bracket too, and is not one. A
    // true fragment closing a bracket opened earlier ("2006)") is still
    // caught by the paren-balance rule in the merge pass.
    if (trimmed.length < 40 && /\)[.;,]\s*$/.test(trimmed)) {
        return true;
    }

    if (citationPattern.test(trimmed)) return true;
    if (pagePattern.test(trimmed)) return true;

    // Fragments that are just closing an attribution like "see also Name, Year)."
    // Covers: "Fennell, 2006).", "Smith, 2020).", "Jones & Brown, 2015)."
    if (trimmed.length < 50 && /^[A-Za-z][a-z]*[,\s]+\d{4}\)?[.;,]?\s*$/.test(trimmed)) {
        return true;
    }

    // Fragments like "Name, Year)." with author names containing capitals
    // Covers: "Fennell, 2006).", "McDonald, 2015)."
    if (trimmed.length < 60 && /^[A-Z][A-Za-z&,.\s]*\d{4}[a-z]?\)[.;,]?\s*$/.test(trimmed)) {
        return true;
    }

    // Fragment that closes a parenthetical and has negative paren balance
    // (more closing parens than opening - indicates it's completing something from previous)
    if (trimmed.length < 80 && countParenBalance(trimmed) < 0) {
        return true;
    }

    return false;
}

/**
 * Check if previous sentence ends with an incomplete attribution pattern
 * Examples: "(see also", "(cf.", "(see", "see also"
 * @param {string} text
 * @returns {boolean}
 */
function endsWithIncompleteAttribution(text) {
    const trimmed = text.trim();

    // Ends with "(see also", "(see", "(cf.", etc.
    if (/\(\s*(see\s+also|see|cf\.?|compare|but\s+see)\s*$/i.test(trimmed)) {
        return true;
    }

    // Ends with "see also" without paren (still incomplete)
    if (/;\s*see\s+also\s*$/i.test(trimmed)) {
        return true;
    }

    return false;
}

/**
 * Merge attribution fragments with previous sentence
 * @param {string[]} sentences
 * @returns {string[]}
 */
function mergeAttributionFragments(sentences) {
    const result = [];
    for (const sentence of sentences) {
        if (result.length > 0 && isAttributionFragment(sentence) &&
            result[result.length - 1].length < MAX_MERGE_CHARS) {
            // Merge attribution fragment with previous sentence
            result[result.length - 1] += ' ' + sentence;
            continue;
        }
        result.push(sentence);
    }
    return result;
}

/**
 * Escape HTML special characters
 */
function escapeHtml(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Regex patterns for detecting attributions/citations in text
 * These match parenthetical references like (Author, Year), (see also Author, Year), etc.
 */
const ATTRIBUTION_PATTERNS = [
    // (Author, Year) or (Author & Author, Year) or (Author et al., Year)
    /\([A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:,\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+)?\)/g,
    // (see Author, Year), (see also Author, Year), (cf. Author, Year), (but see Author, Year)
    /\(\s*(?:see\s+also|see|cf\.?|compare|but\s+see)\s+[A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:,\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+)?\)/gi,
    // Multiple citations: (Author, Year; Author, Year)
    /\([A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?(?:;\s*[A-Z][A-Za-z''\-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z''\-]+)?(?:\s+et\s+al\.?)?,?\s*\d{4}[a-z]?)+\)/g,
    // (pp. 123-145), (p. 42), (ch. 3), (chap. 5)
    /\(\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+\s*\)/gi,
    // (ibid.), (ibid., p. 42)
    /\(\s*ibid\.?(?:,\s*(?:p{1,2}\.|ch\.|chap\.)\s*[\d\-–]+)?\s*\)/gi,
    // (op. cit.)
    /\(\s*op\.?\s*cit\.?\s*\)/gi,
    // (Year) when preceded by author name - handled differently, skip for now
    // Footnote-style numbers: (1), (2), etc. - but only if clearly a reference
    // Skip these as they might be enumeration
];

/**
 * Wrap attributions in a sentence with <span class="attribution"> tags
 * @param {string} text - The sentence text
 * @returns {string} Text with attributions wrapped in spans
 */
function wrapAttributions(text) {
    let result = text;

    // Apply each pattern to wrap matches
    for (const pattern of ATTRIBUTION_PATTERNS) {
        // Reset lastIndex for global patterns
        pattern.lastIndex = 0;
        result = result.replace(pattern, (match) => {
            return `<span class="attribution">${escapeHtml(match)}</span>`;
        });
    }

    return result;
}

/**
 * Extract plain text from a sentence, optionally excluding attributions
 * @param {string} text - The sentence text (may contain attribution spans)
 * @param {boolean} excludeAttributions - Whether to exclude attribution text
 * @returns {string} Plain text for TTS
 */
function getTextForSpeech(text, excludeAttributions = false) {
    if (!excludeAttributions) {
        return text;
    }

    // Remove attribution patterns from the text
    let result = text;
    for (const pattern of ATTRIBUTION_PATTERNS) {
        pattern.lastIndex = 0;
        result = result.replace(pattern, '');
    }

    // Clean up extra whitespace
    result = result.replace(/\s+/g, ' ').trim();
    // Remove orphaned punctuation patterns like ", ." or "( )"
    result = result.replace(/\(\s*\)/g, '');
    result = result.replace(/,\s*\./g, '.');
    result = result.replace(/\s+([.,;:!?])/g, '$1');

    return result;
}

/**
 * Process a chapter file and create sentences.json
 * @param {string} chapterHtml - The chapter HTML content
 * @param {number} chapterIndex - Chapter number
 * @param {number} startSentenceIndex - Starting sentence index
 * @param {Object} options - Processing options
 * @returns {{ html: string, sentences: Array, nextIndex: number }}
 */
function processChapter(chapterHtml, chapterIndex = 0, startSentenceIndex = 0, options = {}) {
    return processContent(chapterHtml, startSentenceIndex, options);
}

module.exports = {
    processContent,
    processChapter,
    splitIntoSentences,
    splitOutUppercaseRuns,
    isUppercaseRun,
    buildVocabulary,
    dehyphenateText,
    wrapAttributions,
    getTextForSpeech,
    ATTRIBUTION_PATTERNS
};
