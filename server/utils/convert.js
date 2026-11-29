#!/usr/bin/env node

/**
 * Unified Document Converter
 *
 * Pipeline: Input File → Format Converter (to HTML) → Sentence Processor → Output
 *
 * This provides a single entry point for converting any supported document format
 * to sentence-processed HTML ready for TTS.
 */

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

// Import converters (for raw HTML extraction)
const txtConverter = require('./converters/txt-raw');
const pdfConverter = require('./converters/pdf-raw');
const epubConverter = require('./converters/epub-raw');
const rtfConverter = require('./converters/rtf-raw');
const mobiConverter = require('./converters/mobi-raw');
const mdConverter = require('./converters/md-raw');
const htmlConverter = require('./converters/html');

// Import sentence processor
const sentenceProcessor = require('./post-processing/sentenceProcessor');

/**
 * Detect file type from extension
 */
function detectFileType(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    const typeMap = {
        '.txt': 'txt',
        '.pdf': 'pdf',
        '.epub': 'epub',
        '.mobi': 'mobi',
        '.azw3': 'mobi',
        '.rtf': 'rtf',
        '.md': 'md',
        '.markdown': 'md',
        '.html': 'html',
        '.htm': 'html',
        '.xhtml': 'html'
    };
    return typeMap[ext] || null;
}

/**
 * Get appropriate converter for file type
 */
function getConverter(fileType) {
    const converters = {
        txt: txtConverter,
        pdf: pdfConverter,
        epub: epubConverter,
        mobi: mobiConverter,
        rtf: rtfConverter,
        md: mdConverter
    };
    return converters[fileType] || null;
}

/**
 * Process HTML content through sentence processor
 */
function processSentences(html, options = {}) {
    const { markAttributions = false, startIndex = 0 } = options;
    return sentenceProcessor.processContent(html, startIndex, { markAttributions });
}

/**
 * Process all chapter HTML files in a directory
 */
function processChapters(chaptersDir, options = {}) {
    const { markAttributions = false } = options;

    const chapterFiles = fs.readdirSync(chaptersDir)
        .filter(f => f.endsWith('.html'))
        .sort((a, b) => {
            const aNum = parseInt(a.match(/\d+/)?.[0] || '0');
            const bNum = parseInt(b.match(/\d+/)?.[0] || '0');
            return aNum - bNum;
        });

    let sentenceIndex = 0;
    const allSentences = [];
    const chapterSentenceRanges = [];

    for (let i = 0; i < chapterFiles.length; i++) {
        const file = chapterFiles[i];
        const filePath = path.join(chaptersDir, file);
        const html = fs.readFileSync(filePath, 'utf-8');

        const chapterStartIndex = sentenceIndex;

        const result = processSentences(html, {
            markAttributions,
            startIndex: sentenceIndex
        });

        // Write processed chapter back
        fs.writeFileSync(filePath, result.html);

        // Save per-chapter sentences JSON (for audio generation)
        const chapterSentencesFile = path.join(chaptersDir, `sentences_${i}.json`);
        fs.writeFileSync(chapterSentencesFile, JSON.stringify(result.sentences, null, 2));

        // Track sentence ranges for each chapter
        chapterSentenceRanges.push({
            chapterIndex: i,
            startSentence: chapterStartIndex,
            endSentence: result.nextIndex - 1,
            sentenceCount: result.sentences.length
        });

        allSentences.push(...result.sentences);
        sentenceIndex = result.nextIndex;
    }

    return {
        sentences: allSentences,
        count: allSentences.length,
        chapterRanges: chapterSentenceRanges
    };
}

/**
 * Convert a document file to sentence-processed HTML
 *
 * @param {string} inputPath - Path to input file
 * @param {string} outputDir - Directory to write output
 * @param {Object} options - Conversion options
 * @param {boolean} options.markAttributions - Mark attributions for TTS skipping (default: true)
 * @param {boolean} options.skipSentenceProcessing - Only convert to HTML, skip sentence processing
 * @returns {Promise<Object>} Conversion result
 */
async function convert(inputPath, outputDir, options = {}) {
    const { markAttributions = true, skipSentenceProcessing = false } = options;

    const fileType = detectFileType(inputPath);
    if (!fileType) {
        throw new Error(`Unsupported file type: ${path.extname(inputPath)}`);
    }

    console.log(`Converting: ${path.basename(inputPath)} (${fileType})`);

    // Ensure output directory exists
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
    }

    let result;

    if (fileType === 'html') {
        // A saved web page is a whole page — <head>, scripts, navigation, share
        // bars. Keep the article, drop the furniture; the sentence processing
        // below then runs on reading matter instead of on the site's chrome.
        const article = htmlConverter.extractArticle(htmlConverter.readHtml(inputPath));
        const basename = path.basename(inputPath, path.extname(inputPath));
        const title = article.title || basename;

        const chaptersDir = path.join(outputDir, 'chapters');
        fs.mkdirSync(chaptersDir, { recursive: true });

        const chapterHtml = htmlConverter.chapterDocument(article.html);
        fs.writeFileSync(path.join(chaptersDir, 'chapter_0.html'), chapterHtml);
        fs.writeFileSync(path.join(outputDir, 'content.html'), chapterHtml);

        result = {
            title,
            author: article.author || undefined,
            publishDate: article.publishDate || undefined,
            description: article.description || undefined,
            chapters: [{ index: 0, file: 'chapter_0.html', href: '', title }],
            toc: [],
            pageCount: 1
        };

        fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(result.chapters, null, 2));
        fs.writeFileSync(path.join(outputDir, 'toc.json'), JSON.stringify(result.toc, null, 2));
    } else {
        // Use format-specific converter
        const converter = getConverter(fileType);
        if (!converter) {
            throw new Error(`No converter available for: ${fileType}`);
        }

        result = await converter.convert(inputPath, outputDir);
    }

    // Process sentences unless skipped
    if (!skipSentenceProcessing) {
        console.log('  Processing sentences...');

        const chaptersDir = path.join(outputDir, 'chapters');
        if (fs.existsSync(chaptersDir)) {
            const sentenceResult = processChapters(chaptersDir, { markAttributions });
            result.sentences = sentenceResult.sentences;
            result.sentenceCount = sentenceResult.count;

            // Save sentences.json
            fs.writeFileSync(
                path.join(outputDir, 'sentences.json'),
                JSON.stringify(sentenceResult.sentences, null, 2)
            );

            // Update content.html with first chapter
            const chapters = JSON.parse(fs.readFileSync(path.join(outputDir, 'chapters.json'), 'utf-8'));
            if (chapters.length > 0) {
                fs.copyFileSync(
                    path.join(chaptersDir, chapters[0].file),
                    path.join(outputDir, 'content.html')
                );
            }

            console.log(`  ✓ ${sentenceResult.count} sentences processed`);

            if (markAttributions) {
                const withAttrs = sentenceResult.sentences.filter(s => s.textForSpeech !== s.text).length;
                console.log(`    ${withAttrs} sentences with attributions`);
            }
        }
    }

    return result;
}

/**
 * CLI entry point
 */
async function main() {
    const args = process.argv.slice(2);

    if (args.includes('--help') || args.includes('-h') || args.length === 0) {
        console.log(`
Unified Document Converter

Usage: node convert.js <input-file> [output-dir] [options]

Arguments:
  input-file    Path to document (txt, pdf, epub, rtf, html)
  output-dir    Output directory (default: ./output/<filename>)

Options:
  --skip-sentences  Only convert to HTML, skip sentence processing
  -h, --help        Show this help message

Examples:
  node convert.js book.pdf
  node convert.js book.epub ./my-output
  node convert.js doc.txt --skip-sentences
`);
        process.exit(0);
    }

    const inputPath = args.find(a => !a.startsWith('-'));
    if (!inputPath || !fs.existsSync(inputPath)) {
        console.error(`Error: File not found: ${inputPath}`);
        process.exit(1);
    }

    // Find output dir (second non-flag argument)
    const nonFlags = args.filter(a => !a.startsWith('-'));
    const outputDir = nonFlags[1] || path.join(
        path.dirname(inputPath),
        'output',
        path.basename(inputPath, path.extname(inputPath))
    );

    const options = {
        skipSentenceProcessing: args.includes('--skip-sentences')
    };

    try {
        const result = await convert(inputPath, outputDir, options);
        console.log(`\n✓ Conversion complete: ${result.title}`);
        console.log(`  Output: ${outputDir}`);
        if (result.sentenceCount) {
            console.log(`  Sentences: ${result.sentenceCount}`);
        }
    } catch (err) {
        console.error(`\n✗ Conversion failed: ${err.message}`);
        process.exit(1);
    }
}

// Run CLI if executed directly
if (require.main === module) {
    main();
}

module.exports = {
    convert,
    detectFileType,
    processSentences,
    processChapters
};
