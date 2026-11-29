#!/usr/bin/env node

// Batch process all HTML files in the examples folder

const fs = require('fs');
const path = require('path');
const sentenceProcessor = require('../../utils/post-processing/sentenceProcessor');

const EXAMPLES_PATH = path.join(__dirname, 'examples');
const OUTPUT_PATH = path.join(__dirname, 'output');

// Ensure output directory exists
if (!fs.existsSync(OUTPUT_PATH)) {
    fs.mkdirSync(OUTPUT_PATH, { recursive: true });
}

function processFile(filePath, options = {}) {
    const filename = path.basename(filePath);
    const baseName = filename.replace('.html', '');

    console.log(`Processing: ${filename}`);

    try {
        const html = fs.readFileSync(filePath, 'utf-8');
        const result = sentenceProcessor.processContent(html, 0, options);

        // Add color classes to the HTML for visualization
        const coloredHtml = result.html.replace(
            /(<span[^>]*class="sentence"[^>]*data-sentence=")(\d+)(")/g,
            (match, prefix, idx, suffix) => {
                const colorClass = `sentence-color-${parseInt(idx) % 4}`;
                return prefix.replace('class="sentence"', `class="sentence ${colorClass}"`) + idx + suffix;
            }
        );

        // Save processed HTML
        fs.writeFileSync(
            path.join(OUTPUT_PATH, `${baseName}_processed.html`),
            coloredHtml
        );

        // Save sentences JSON
        fs.writeFileSync(
            path.join(OUTPUT_PATH, `${baseName}_sentences.json`),
            JSON.stringify(result.sentences, null, 2)
        );

        console.log(`  ✓ ${result.sentences.length} sentences`);

        if (options.markAttributions) {
            const withAttributions = result.sentences.filter(s => s.textForSpeech !== s.text).length;
            console.log(`    ${withAttributions} sentences with attributions`);
        }

        return result;

    } catch (err) {
        console.error(`  ✗ Error: ${err.message}`);
        return null;
    }
}

function processAll(options = { markAttributions: true }) {
    console.log('Sentence Processing - Batch Process\n');
    console.log(`Examples: ${EXAMPLES_PATH}`);
    console.log(`Output:   ${OUTPUT_PATH}\n`);

    if (!fs.existsSync(EXAMPLES_PATH)) {
        console.error('Examples directory not found!');
        process.exit(1);
    }

    const files = fs.readdirSync(EXAMPLES_PATH)
        .filter(f => f.endsWith('.html') || f.endsWith('.htm'))
        .map(f => path.join(EXAMPLES_PATH, f));

    if (files.length === 0) {
        console.log('No HTML files found in examples directory.');
        return;
    }

    console.log(`Found ${files.length} file(s) to process:\n`);

    let processed = 0;
    let totalSentences = 0;

    for (const filePath of files) {
        const result = processFile(filePath, options);
        if (result) {
            processed++;
            totalSentences += result.sentences.length;
        }
    }

    console.log(`\n✓ Done! Processed ${processed} file(s), ${totalSentences} total sentences.`);
}

// Parse command line arguments
const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: node process-all.js

Processes all HTML files in the examples folder with sentence
processing and attribution marking.
`);
    process.exit(0);
}

processAll({ markAttributions: true });
