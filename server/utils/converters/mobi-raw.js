const mobiConverter = require('./mobi');
const epubRawConverter = require('./epub-raw');

// Raw variant for the unified converter pipeline (utils/convert.js):
// MOBI/AZW3 → EPUB via Calibre, then extract with the raw EPUB converter.
async function convert(inputPath, outputDir) {
    const epubPath = await mobiConverter.toEpub(inputPath, outputDir);
    return epubRawConverter.convert(epubPath, outputDir);
}

module.exports = { convert };
