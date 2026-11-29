#!/usr/bin/env node

// Batch process all HTML files for dialogue tagging

const fs = require('fs');
const path = require('path');
const dialogueProcessor = require('../../utils/post-processing/dialogueProcessor');

const EXAMPLES_PATH = path.join(__dirname, 'examples');
const OUTPUT_PATH = path.join(__dirname, 'output');

// Ensure output directory exists
if (!fs.existsSync(OUTPUT_PATH)) {
    fs.mkdirSync(OUTPUT_PATH, { recursive: true });
}

// Speaker colors for visualization
const SPEAKER_COLORS = [
    '#3b82f6', // blue
    '#22c55e', // green
    '#f59e0b', // amber
    '#ef4444', // red
    '#8b5cf6', // violet
    '#ec4899', // pink
    '#06b6d4', // cyan
    '#84cc16', // lime
    '#f97316', // orange
    '#6366f1'  // indigo
];

function processFile(filePath) {
    const filename = path.basename(filePath);
    const baseName = filename.replace(/\.(html|htm)$/i, '');

    console.log(`Processing: ${filename}`);

    try {
        const html = fs.readFileSync(filePath, 'utf-8');
        const result = dialogueProcessor.processHTML(html);

        // Create a color map for speakers
        const speakerColors = {};
        let colorIndex = 0;
        Object.keys(result.dialogueData.characters).forEach(speaker => {
            speakerColors[speaker] = SPEAKER_COLORS[colorIndex % SPEAKER_COLORS.length];
            colorIndex++;
        });
        speakerColors['Unknown'] = '#94a3b8'; // gray for unknown

        // Add inline styles for speaker colors
        const cheerio = require('cheerio');
        const $ = cheerio.load(result.html);

        $('[data-dialogue="true"]').each((i, el) => {
            const $el = $(el);
            const speaker = $el.attr('data-speaker');
            const color = speakerColors[speaker] || '#94a3b8';
            const confidence = $el.attr('data-speaker-confidence');

            // Add visual styling
            $el.css('border-left', `3px solid ${color}`);
            $el.css('padding-left', '8px');
            $el.css('margin-left', '4px');

            if (confidence === 'inferred' || confidence === 'medium') {
                $el.css('border-left-style', 'dashed');
            }
            if (confidence === 'none') {
                $el.css('opacity', '0.7');
            }
        });

        // Save processed HTML with styling
        fs.writeFileSync(
            path.join(OUTPUT_PATH, `${baseName}_processed.html`),
            $.html()
        );

        // Save dialogue data as JSON
        const dataWithColors = {
            ...result.dialogueData,
            speakerColors
        };
        fs.writeFileSync(
            path.join(OUTPUT_PATH, `${baseName}_dialogue.json`),
            JSON.stringify(dataWithColors, null, 2)
        );

        console.log(`  ✓ ${result.dialogueData.stats.totalQuotes} quotes found`);
        console.log(`    ${result.dialogueData.stats.identifiedSpeakers} with identified speakers`);
        console.log(`    ${result.dialogueData.stats.unknownSpeakers} with unknown speakers`);
        console.log(`    Characters: ${Object.keys(result.dialogueData.characters).join(', ') || 'none detected'}`);

        return result;

    } catch (err) {
        console.error(`  ✗ Error: ${err.message}`);
        return null;
    }
}

function processAll() {
    console.log('Dialogue Tagging - Batch Process\n');
    console.log(`Examples: ${EXAMPLES_PATH}`);
    console.log(`Output:   ${OUTPUT_PATH}\n`);

    if (!fs.existsSync(EXAMPLES_PATH)) {
        console.error('Examples directory not found!');
        console.log('Creating examples directory...');
        fs.mkdirSync(EXAMPLES_PATH, { recursive: true });
        console.log('Please add HTML files to the examples directory and run again.');
        return;
    }

    const files = fs.readdirSync(EXAMPLES_PATH)
        .filter(f => f.endsWith('.html') || f.endsWith('.htm'))
        .map(f => path.join(EXAMPLES_PATH, f));

    if (files.length === 0) {
        console.log('No HTML files found in examples directory.');
        console.log('\nAdd some HTML files with dialogue to test, e.g.:');
        console.log('  <p>"Hello there," said John.</p>');
        console.log('  <p>"Hi!" Mary replied with a smile.</p>');
        return;
    }

    console.log(`Found ${files.length} file(s) to process:\n`);

    let processed = 0;
    let totalQuotes = 0;
    let totalIdentified = 0;

    for (const filePath of files) {
        const result = processFile(filePath);
        if (result) {
            processed++;
            totalQuotes += result.dialogueData.stats.totalQuotes;
            totalIdentified += result.dialogueData.stats.identifiedSpeakers;
        }
        console.log('');
    }

    const identifyRate = totalQuotes > 0 ? Math.round((totalIdentified / totalQuotes) * 100) : 0;
    console.log(`✓ Done! Processed ${processed} file(s)`);
    console.log(`  Total quotes: ${totalQuotes}`);
    console.log(`  Identified speakers: ${totalIdentified} (${identifyRate}%)`);

    // Create manifest of processed files for the web UI
    const manifestFiles = fs.readdirSync(OUTPUT_PATH)
        .filter(f => f.endsWith('_dialogue.json'))
        .map(f => f.replace('_dialogue.json', ''));

    const manifest = {
        files: manifestFiles,
        processedAt: new Date().toISOString(),
        stats: {
            totalFiles: processed,
            totalQuotes,
            identifiedSpeakers: totalIdentified,
            identifyRate
        }
    };

    fs.writeFileSync(
        path.join(OUTPUT_PATH, 'manifest.json'),
        JSON.stringify(manifest, null, 2)
    );
    console.log(`  Manifest: output/manifest.json`);
}

// Parse command line arguments
const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: node process-all.js

Processes all HTML files in the examples folder to identify
speakers in dialogue and tag quotes accordingly.

Output files:
  *_processed.html  - HTML with speaker data attributes
  *_dialogue.json   - JSON with dialogue analysis data
`);
    process.exit(0);
}

processAll();
