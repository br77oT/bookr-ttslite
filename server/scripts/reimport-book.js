// Convert a book again, in place, from the source file kept in its own folder.
//
// Why this exists: a converter fix only reaches books imported after it. Where
// the fix changes the *structure* of the stored chapters — listings that used to
// be flattened into prose (see scripts/scan-missed-code.js) — reprocessing the
// stored HTML cannot help, because the structure is no longer in it. The book
// has to go through the converter again.
//
// The book keeps its identity: same folder, same id, same library record, same
// dateAdded/ownerId/collections. Only the converted files and the counts that
// come from them are rewritten.
//
// What it costs: sentence numbering changes. Saved reading position, notes,
// bookmarks, Things to Remember and do-not-read marks are anchored by sentence
// index, so they land in the wrong place afterwards. That is the whole reason
// this is a deliberate command and not part of a fix.
//
// Usage:
//   node scripts/reimport-book.js <bookDir>            dry run (says what it would do)
//   node scripts/reimport-book.js <bookDir> --write    do it
//
// The previous chapters/, chapters.json, toc.json, structure.json and
// content.html are copied to data/reimport-backups/<bookId>-<timestamp>/ first.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const METADATA_FILE = path.join(ROOT, 'library', 'metadata.json');
const BACKUP_ROOT = path.join(ROOT, 'data', 'reimport-backups');

const { convertBook } = require('../utils/convertBook');
const bookStructure = require('../utils/book-structure');
const { topLevelToc } = require('../utils/toc-summary');

const SOURCE_EXTS = ['.epub', '.mobi', '.azw3', '.pdf', '.txt', '.md', '.markdown',
    '.rtf', '.html', '.htm', '.xhtml'];

// The files the converter rewrites — everything worth putting back if the run
// goes wrong. The extracted source tree (EPUB/, META-INF/) is rewritten from the
// source file itself, so it is not copied.
const REWRITTEN = ['chapters', 'chapters.json', 'toc.json', 'structure.json',
    'content.html', 'metadata.json'];

const copyInto = (from, to) => fs.cpSync(from, to, { recursive: true });

/** The source file sitting in the book's own folder. */
function findSource(bookDir, record) {
    const named = record && record.originalFilename
        ? path.join(bookDir, record.originalFilename) : null;
    if (named && fs.existsSync(named)) return named;
    const candidates = fs.readdirSync(bookDir)
        .filter(f => SOURCE_EXTS.includes(path.extname(f).toLowerCase()));
    if (candidates.length === 1) return path.join(bookDir, candidates[0]);
    if (candidates.length === 0) return null;
    // Prefer the one the record names, then the largest — a book folder can
    // also hold a stray .html the converter wrote.
    const byName = candidates.find(f => record && f === record.originalFilename);
    if (byName) return path.join(bookDir, byName);
    return path.join(bookDir, candidates
        .sort((a, b) => fs.statSync(path.join(bookDir, b)).size - fs.statSync(path.join(bookDir, a)).size)[0]);
}

async function main() {
    const args = process.argv.slice(2);
    const write = args.includes('--write');
    const target = args.find(a => !a.startsWith('--'));
    if (!target) {
        console.error('Usage: node scripts/reimport-book.js <bookDir> [--write]');
        process.exit(1);
    }

    const bookPath = path.resolve(target);
    const bookDir = path.basename(bookPath);
    if (!fs.existsSync(path.join(bookPath, 'chapters.json'))) {
        console.error(`Not a converted book folder: ${bookPath}`);
        process.exit(1);
    }

    const metadata = JSON.parse(fs.readFileSync(METADATA_FILE, 'utf-8'));
    const record = metadata.books.find(b => b.id === bookDir);
    if (!record) {
        console.error(`No library record with id "${bookDir}" — refusing to convert an unlisted folder.`);
        process.exit(1);
    }

    const source = findSource(bookPath, record);
    if (!source) {
        console.error('No source file in the book folder — nothing to convert from.');
        process.exit(1);
    }

    const before = {
        sentences: record.totalSentences || 0,
        words: record.totalWords || 0,
        chapters: JSON.parse(fs.readFileSync(path.join(bookPath, 'chapters.json'), 'utf-8')).length
    };

    console.log(`Book:    ${record.title || bookDir}`);
    console.log(`Folder:  ${bookPath}`);
    console.log(`Source:  ${path.basename(source)}`);
    console.log(`Now:     ${before.chapters} chapters, ${before.sentences} sentences, ${before.words} words`);

    if (!write) {
        console.log('\nDRY RUN — pass --write to convert. Sentence indices will change, so saved\n'
            + 'position, notes, bookmarks and do-not-read marks for this book will drift.');
        return;
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = path.join(BACKUP_ROOT, `${bookDir}-${stamp}`);
    fs.mkdirSync(backup, { recursive: true });
    for (const name of REWRITTEN) {
        const from = path.join(bookPath, name);
        if (fs.existsSync(from)) copyInto(from, path.join(backup, name));
    }
    console.log(`\nBacked up to ${backup}`);

    // The converter writes chapter_N.html per spine item and never deletes
    // stale ones, so a book that comes out with fewer chapters would keep the
    // extra files (and chapters.json would disagree with the folder). Start clean.
    fs.rmSync(path.join(bookPath, 'chapters'), { recursive: true, force: true });

    const result = await convertBook({
        filePath: source,
        originalName: record.originalFilename || path.basename(source),
        bookPath,
        pdfConverterChoice: record.converter || 'pdf2htmlex'
    });

    // Keep identity and history; refresh what the conversion decides.
    // (Mirrors registerConvertedBook's existing-record branch in server.js.)
    record.totalSentences = result.totalSentences || 0;
    record.totalWords = result.totalWords || 0;
    record.pageCount = result.pageCount || 0;
    record.tocAvailable = !!(result.toc && result.toc.length);
    record.tocTop = topLevelToc(result.toc);
    record.structure = bookStructure.summarize(result.structure);
    fs.writeFileSync(METADATA_FILE, JSON.stringify(metadata, null, 2));

    const after = {
        sentences: record.totalSentences,
        words: record.totalWords,
        chapters: (result.chapters || []).length
    };
    console.log(`\nDone:    ${after.chapters} chapters, ${after.sentences} sentences, ${after.words} words`);
    console.log(`         sentences ${before.sentences} => ${after.sentences}`
        + ` (${after.sentences - before.sentences >= 0 ? '+' : ''}${after.sentences - before.sentences})`);
    console.log('Library metadata updated. Reload the reader tab for this book.');
}

main().catch((e) => { console.error(e); process.exit(1); });
