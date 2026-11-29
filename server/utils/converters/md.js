/**
 * Markdown to HTML Converter (with sentence processing)
 *
 * Splits the document into chapters on top-level headings via md-raw's
 * buildChapterData, then wraps sentences for TTS highlighting like the
 * epub converter does.
 */

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');
const { buildChapterData, buildToc, wrapChapterHtml } = require('./md-raw');
const sentenceProcessor = require('../post-processing/sentenceProcessor');

function countWords(text) {
    if (!text) return 0;
    return text
        .replace(/[^\w\s'-]/g, ' ')
        .split(/\s+/)
        .filter(word => word.length > 0)
        .length;
}

async function convert(inputPath, outputDir) {
    const stats = fs.statSync(inputPath);
    const fileCreated = stats.birthtime.toISOString().split('T')[0];
    const fileModified = stats.mtime.toISOString().split('T')[0];

    const { title, author, chapters: chapterData } = buildChapterData(inputPath);

    const chaptersDir = path.join(outputDir, 'chapters');
    fs.mkdirSync(chaptersDir, { recursive: true });

    const chapters = [];
    let totalWordCount = 0;
    let totalSentenceCount = 0;
    let globalSentenceIndex = 0;

    for (let i = 0; i < chapterData.length; i++) {
        const ch = chapterData[i];
        const rawChapterHtml = wrapChapterHtml(ch.bodyHtml);

        const processed = sentenceProcessor.processChapter(rawChapterHtml, i, globalSentenceIndex);
        const chapterSentences = processed.sentences;

        const chapterWordCount = countWords(cheerio.load(ch.bodyHtml).text());
        totalWordCount += chapterWordCount;
        totalSentenceCount += chapterSentences.length;
        globalSentenceIndex += chapterSentences.length;

        const chapterFile = `chapter_${i}.html`;
        const sentencesFile = `sentences_${i}.json`;

        fs.writeFileSync(path.join(chaptersDir, chapterFile), processed.html);
        fs.writeFileSync(path.join(chaptersDir, sentencesFile), JSON.stringify(chapterSentences, null, 2));

        chapters.push({
            index: i,
            file: chapterFile,
            sentencesFile: sentencesFile,
            href: chapterFile,
            title: ch.title,
            sentenceCount: chapterSentences.length,
            wordCount: chapterWordCount
        });
    }

    fs.copyFileSync(path.join(chaptersDir, chapters[0].file), path.join(outputDir, 'content.html'));

    const toc = buildToc(chapters);
    fs.writeFileSync(path.join(outputDir, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(outputDir, 'toc.json'), JSON.stringify(toc, null, 2));

    const metadata = {
        title,
        author: author || null,
        isbn: null,
        publishDate: null,
        fileCreated,
        fileModified
    };
    fs.writeFileSync(path.join(outputDir, 'metadata.json'), JSON.stringify(metadata, null, 2));

    return {
        title,
        author: author || '',
        fileCreated,
        fileModified,
        toc,
        chapters,
        pageCount: chapters.length,
        totalSentences: totalSentenceCount,
        totalWords: totalWordCount
    };
}

module.exports = { convert };
