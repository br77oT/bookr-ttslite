// Put a book's saved position and notes back on the right sentences after the
// book has been converted again (scripts/reimport-book.js).
//
// Everything the reader saves for a book is anchored by sentence index, and a
// re-conversion renumbers the sentences — a fixed listing alone adds a line per
// line of code. Notes carry the text they were made on, so they can be found
// again; the saved position carries only a number, so its text has to be read
// out of the *old* chapters before the conversion runs.
//
// Usage:
//   node scripts/reanchor-userdata.js capture <bookDir> [--out <file>]
//   … convert the book …
//   node scripts/reanchor-userdata.js apply <bookDir> --from <file> [--write]
//
// Without --write, apply reports what it would move and changes nothing.
// The userdata file is copied beside itself (.bak-<timestamp>) before a write.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const USERDATA_DIR = path.join(ROOT, 'data', 'userdata');
const DEFAULT_SNAPSHOT = (bookId) => path.join(ROOT, 'data', 'reimport-backups', `${bookId}-anchors.json`);

const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();

/** chapterIndex -> { byText: Map(normalised -> index), texts: Map(index -> text) } */
function readChapters(bookPath) {
    const manifest = JSON.parse(fs.readFileSync(path.join(bookPath, 'chapters.json'), 'utf-8'));
    const out = new Map();
    for (const ch of manifest) {
        const file = ch.sentencesFile && path.join(bookPath, 'chapters', ch.sentencesFile);
        if (!file || !fs.existsSync(file)) continue;
        const sentences = JSON.parse(fs.readFileSync(file, 'utf-8'));
        const byText = new Map();
        const texts = new Map();
        for (const s of sentences) {
            const key = norm(s.text);
            if (key && !byText.has(key)) byText.set(key, s.index);
            texts.set(s.index, s.text);
        }
        out.set(ch.index, { byText, texts });
    }
    return out;
}

/** Every userdata file that has something saved for this book. */
function userdataFiles(bookId) {
    if (!fs.existsSync(USERDATA_DIR)) return [];
    return fs.readdirSync(USERDATA_DIR)
        .filter(f => f.endsWith('.json'))
        .map(f => path.join(USERDATA_DIR, f))
        .filter((file) => {
            try {
                const d = JSON.parse(fs.readFileSync(file, 'utf-8'));
                return (d.positions && d.positions[bookId]) || (d.bookmarks && d.bookmarks[bookId]);
            } catch { return false; }
        });
}

function capture(bookPath, outFile) {
    const bookId = path.basename(bookPath);
    const chapters = readChapters(bookPath);
    const snapshot = { bookId, capturedAt: new Date().toISOString(), positions: {} };

    for (const file of userdataFiles(bookId)) {
        const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
        const pos = data.positions && data.positions[bookId];
        if (!pos) continue;
        const ch = chapters.get(pos.chapterIndex);
        snapshot.positions[path.basename(file)] = {
            chapterIndex: pos.chapterIndex,
            sentenceIndex: pos.sentenceIndex,
            text: ch ? (ch.texts.get(pos.sentenceIndex) || null) : null
        };
    }

    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(snapshot, null, 2));
    console.log(`Captured anchors for ${Object.keys(snapshot.positions).length} saved position(s) -> ${outFile}`);
    for (const [who, p] of Object.entries(snapshot.positions)) {
        console.log(`  ${who}: ch ${p.chapterIndex} #${p.sentenceIndex} — ${(p.text || '(no text)').slice(0, 70)}`);
    }
}

function apply(bookPath, fromFile, write) {
    const bookId = path.basename(bookPath);
    const chapters = readChapters(bookPath);
    const snapshot = fs.existsSync(fromFile)
        ? JSON.parse(fs.readFileSync(fromFile, 'utf-8')) : { positions: {} };

    // The index whose text matches, in the chapter the entry was saved in.
    const findIn = (chapterIndex, text) => {
        const ch = chapters.get(chapterIndex);
        if (!ch || !text) return null;
        const hit = ch.byText.get(norm(text));
        return hit === undefined ? null : hit;
    };

    for (const file of userdataFiles(bookId)) {
        const name = path.basename(file);
        const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
        const moved = { position: 0, notes: 0, bookmarks: 0, remember: 0 };
        const lost = [];

        const pos = data.positions && data.positions[bookId];
        const snapPos = snapshot.positions && snapshot.positions[name];
        if (pos && snapPos && snapPos.text) {
            const found = findIn(snapPos.chapterIndex, snapPos.text);
            if (found === null) lost.push(`position ch ${snapPos.chapterIndex} #${snapPos.sentenceIndex}`);
            else if (found !== pos.sentenceIndex) { pos.sentenceIndex = found; moved.position++; }
        }

        const saved = data.bookmarks && data.bookmarks[bookId];
        for (const kind of ['notes', 'bookmarks', 'remember']) {
            const list = saved && Array.isArray(saved[kind]) ? saved[kind] : [];
            for (const entry of list) {
                const found = findIn(entry.chapterIndex, entry.text);
                if (found === null) { lost.push(`${kind} #${entry.sentenceIndex} — ${(entry.text || '').slice(0, 50)}`); continue; }
                if (found === entry.sentenceIndex) continue;
                // A multi-sentence selection keeps its span: the end moves by
                // as much as the start did.
                const span = (entry.sentenceEndIndex ?? entry.sentenceIndex) - entry.sentenceIndex;
                entry.sentenceIndex = found;
                if (entry.sentenceEndIndex !== undefined) entry.sentenceEndIndex = found + span;
                moved[kind]++;
            }
        }

        console.log(`\n${name}: moved ${moved.position} position, ${moved.notes} notes, `
            + `${moved.bookmarks} bookmarks, ${moved.remember} remember`);
        if (lost.length) {
            console.log(`  ${lost.length} could not be matched (left where they are):`);
            for (const l of lost.slice(0, 10)) console.log(`    ${l}`);
            if (lost.length > 10) console.log(`    … ${lost.length - 10} more`);
        }

        if (write) {
            fs.copyFileSync(file, `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`);
            fs.writeFileSync(file, JSON.stringify(data, null, 2));
            console.log(`  written (backup beside it)`);
        }
    }
    if (!write) console.log('\nDRY RUN — pass --write to save.');
}

function main() {
    const args = process.argv.slice(2);
    const mode = args[0];
    const target = args.find((a, i) => i > 0 && !a.startsWith('--') && args[i - 1] !== '--out' && args[i - 1] !== '--from');
    const val = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1]; };
    if (!['capture', 'apply'].includes(mode) || !target) {
        console.error('Usage: node scripts/reanchor-userdata.js capture|apply <bookDir> [--out|--from <file>] [--write]');
        process.exit(1);
    }
    const bookPath = path.resolve(target);
    const bookId = path.basename(bookPath);
    if (mode === 'capture') capture(bookPath, val('--out') || DEFAULT_SNAPSHOT(bookId));
    else apply(bookPath, val('--from') || DEFAULT_SNAPSHOT(bookId), args.includes('--write'));
}

main();
