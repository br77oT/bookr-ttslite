const path = require('path');
const fs = require('fs');
const pdf2htmlex = require('../pdf2htmlex');

const TEST_PDF = '/home/user1/Dropbox/projects/NewApps/Mini/TTSLite/examples/The Darker Side of Travel_ The Theory and - Richard Sharpley, Philip R. Stone.pdf';
const OUTPUT_DIR = '/home/user1/Dropbox/projects/NewApps/Mini/TTSLite/pojo/library/The Darker Side of Travel_ The Theory and - Richard Sharpley, Philip R. Stone_1767166549626';

async function run() {
    console.log('Testing pdf2htmlex converter...\n');
    console.log('Input:', TEST_PDF);
    console.log('Output:', OUTPUT_DIR);
    console.log('');

    // Clean and create output directory
    if (fs.existsSync(OUTPUT_DIR)) {
        fs.rmSync(OUTPUT_DIR, { recursive: true });
    }
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });

    try {
        const startTime = Date.now();
        const result = await pdf2htmlex.convert(TEST_PDF, OUTPUT_DIR);
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

        console.log('\n--- Conversion Result ---');
        console.log('Title:', result.title);
        console.log('Author:', result.author);
        console.log('Pages:', result.pageCount);
        console.log('Chapters:', result.chapters?.length);
        console.log('TOC entries:', result.toc?.length);
        console.log('Time:', elapsed + 's');

        console.log('\n--- Output Files ---');
        const files = fs.readdirSync(OUTPUT_DIR);
        files.forEach(f => {
            const stat = fs.statSync(path.join(OUTPUT_DIR, f));
            if (stat.isDirectory()) {
                const subfiles = fs.readdirSync(path.join(OUTPUT_DIR, f));
                console.log(`  ${f}/ (${subfiles.length} files)`);
            } else {
                console.log(`  ${f} (${(stat.size / 1024).toFixed(1)}KB)`);
            }
        });

        console.log('\nDone!');
    } catch (err) {
        console.error('Conversion failed:', err.message);
        console.error(err.stack);
        process.exit(1);
    }
}

run();
