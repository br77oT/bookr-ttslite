/**
 * Book exporter — turns a library book into a self-contained static site
 * that reads (and plays its pre-rendered audio) with no server running.
 *
 * Layout of an export:
 *   index.html        reader + the whole text payload inlined
 *   standalone.css    reader styles
 *   standalone.js     reader logic
 *   audio/N.mp3       per-section audio, when it has been generated
 *   README.txt        how to open / host it
 *
 * The text payload is inlined rather than shipped as JSON files because
 * fetch() is blocked on file:// origins — inlining is what lets someone
 * double-click index.html. Audio stays external and is attached with
 * <audio src>, which file:// permits.
 *
 * With a password, the payload is AES-256-GCM ciphertext (base64) and the
 * audio files are encrypted the same way. Decrypting audio needs fetch(), so
 * password-protected exports have to be served over http(s).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PBKDF2_ITERATIONS = 210000;
const TEMPLATE_DIR = path.join(__dirname, '..', 'templates', 'standalone');

function readJson(file, fallback) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
        return fallback;
    }
}

// iv || ciphertext || authTag, matching what WebCrypto's AES-GCM expects
// (WebCrypto appends the tag to the ciphertext; Node keeps it separate).
function encryptBuffer(buf, key) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(buf), cipher.final()]);
    return Buffer.concat([iv, body, cipher.getAuthTag()]);
}

function deriveKey(password, salt) {
    return crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, 'sha256');
}

/**
 * Strip the wrapper document from a stored chapter file, keeping the body.
 * Chapter files are full HTML documents with their own <style>; dropping the
 * wrapper avoids nested <html> and lets the export's stylesheet win.
 */
function chapterBody(html) {
    const m = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    return (m ? m[1] : html).trim();
}

const IMAGE_MIME = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml'
};

/**
 * Index every image in the book by file name. Chapter HTML references images
 * with paths relative to the original EPUB layout (e.g. "../images/cover.jpg")
 * which don't match where they actually sit (OEBPS/images/…), so resolving by
 * base name is what reliably finds them.
 */
function indexImages(bookDir) {
    const byName = new Map();
    const walk = (dir, depth) => {
        if (depth > 4) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) {
                if (e.name === 'chapters' || e.name === 'avatars') continue;
                walk(p, depth + 1);
            } else if (IMAGE_MIME[path.extname(e.name).toLowerCase()] && !byName.has(e.name)) {
                byName.set(e.name, p);
            }
        }
    };
    walk(bookDir, 0);
    return byName;
}

const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const MAX_IMAGE_TOTAL = 24 * 1024 * 1024;

/**
 * Replace <img src="…"> with inlined data URIs. Inlining (rather than copying
 * the files) keeps images working when index.html is opened from file://,
 * where the page cannot fetch siblings. Oversized images are left as broken
 * refs rather than bloating the document past what a browser will parse.
 */
function inlineImages(html, images, budget) {
    return html.replace(/(<img\b[^>]*?\bsrc=")([^"]+)(")/gi, (full, pre, src, post) => {
        if (/^(data:|https?:)/i.test(src)) return full;
        const file = images.get(path.basename(src.split(/[?#]/)[0]));
        if (!file) return full;
        try {
            const stat = fs.statSync(file);
            if (stat.size > MAX_IMAGE_BYTES || budget.used + stat.size > MAX_IMAGE_TOTAL) {
                budget.skipped++;
                return full;
            }
            const mime = IMAGE_MIME[path.extname(file).toLowerCase()];
            if (!mime) return full;
            budget.used += stat.size;
            budget.inlined++;
            return pre + `data:${mime};base64,${fs.readFileSync(file).toString('base64')}` + post;
        } catch {
            return full;
        }
    });
}

/**
 * Build the export into destDir.
 *
 * @param {Object} opts
 * @param {string} opts.bookDir     - library directory for the book
 * @param {Object} opts.book        - book record (id, title, author…)
 * @param {string} opts.destDir     - directory to build into (created)
 * @param {string} [opts.password]  - when set, encrypt payload + audio
 * @param {boolean} [opts.includeAudio=true]
 * @param {boolean} [opts.multivoice=true] - prefer *_multivoice.mp3 when present
 * @returns {Object} summary { chapters, withAudio, bytes, encrypted }
 */
function exportBook(opts) {
    const {
        bookDir, book, destDir,
        password = '', includeAudio = true, multivoice = true
    } = opts;

    const chaptersDir = path.join(bookDir, 'chapters');
    const chaptersMeta = readJson(path.join(bookDir, 'chapters.json'), null);
    const list = Array.isArray(chaptersMeta) ? chaptersMeta
        : (chaptersMeta && chaptersMeta.chapters) || [];
    if (!list.length) {
        throw new Error('This book has no chapters to export');
    }

    fs.mkdirSync(destDir, { recursive: true });
    const audioDir = path.join(destDir, 'audio');

    const salt = crypto.randomBytes(16);
    const key = password ? deriveKey(password, salt) : null;

    const avatarMap = readJson(path.join(bookDir, 'character-avatars.json'), { avatars: {} });
    const avatars = {};
    for (const [name, rel] of Object.entries(avatarMap.avatars || {})) {
        const file = path.join(bookDir, rel);
        if (!fs.existsSync(file)) continue;
        const ext = path.extname(file).toLowerCase();
        const mime = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }[ext];
        if (!mime) continue;
        // Inlined as data URIs: keeps avatars working from file:// too
        avatars[name] = `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
    }

    const images = indexImages(bookDir);
    const imageBudget = { used: 0, inlined: 0, skipped: 0 };

    let withAudio = 0;
    const chapters = list.map((c, i) => {
        const htmlFile = path.join(chaptersDir, `chapter_${i}.html`);
        const html = fs.existsSync(htmlFile)
            ? inlineImages(chapterBody(fs.readFileSync(htmlFile, 'utf-8')), images, imageBudget)
            : '';

        const raw = readJson(path.join(chaptersDir, `sentences_${i}.json`), []);
        const sents = (Array.isArray(raw) ? raw : raw.sentences || [])
            .map(s => ({ index: s.index, speaker: s.speaker || null }))
            .filter(s => s.speaker); // only what the speaker badge needs

        const entry = {
            title: (typeof c === 'string' ? c : c.title) || `Section ${i + 1}`,
            html,
            sentences: sents,
            audio: null,
            timestamps: null,
            multivoice: false
        };

        if (includeAudio) {
            const mvMp3 = path.join(chaptersDir, `audio_${i}_multivoice.mp3`);
            const mvTs = path.join(chaptersDir, `audio_${i}_multivoice_timestamps.json`);
            const plainMp3 = path.join(chaptersDir, `audio_${i}.mp3`);
            const plainTs = path.join(chaptersDir, `audio_${i}_timestamps.json`);

            const useMv = multivoice && fs.existsSync(mvMp3) && fs.existsSync(mvTs);
            const mp3 = useMv ? mvMp3 : plainMp3;
            const tsFile = useMv ? mvTs : plainTs;

            if (fs.existsSync(mp3) && fs.existsSync(tsFile)) {
                const ts = readJson(tsFile, {});
                const marks = (ts.sentences || [])
                    .map(s => ({ index: s.index, start: s.start ?? s.startTime ?? 0 }))
                    .filter(s => Number.isFinite(s.start))
                    .sort((a, b) => a.start - b.start);
                // Audio with no usable timings can't drive highlighting, and a
                // silent player is worse than none — skip it.
                if (marks.length) {
                    fs.mkdirSync(audioDir, { recursive: true });
                    const outName = `${i}.mp3`;
                    const data = fs.readFileSync(mp3);
                    fs.writeFileSync(path.join(audioDir, outName),
                        key ? encryptBuffer(data, key) : data);
                    entry.audio = `audio/${outName}`;
                    entry.timestamps = marks;
                    entry.multivoice = useMv;
                    withAudio++;
                }
            }
        }
        return entry;
    });

    const payload = {
        id: book.id,
        title: book.title || book.id,
        author: book.author || '',
        generatedAt: new Date().toISOString(),
        avatars,
        chapters
    };

    let payloadLiteral;
    if (key) {
        const blob = encryptBuffer(Buffer.from(JSON.stringify(payload), 'utf-8'), key);
        payloadLiteral = JSON.stringify(blob.toString('base64'));
    } else {
        // Inline as a JS literal; </script> inside chapter HTML would end the
        // block early, so escape it.
        payloadLiteral = JSON.stringify(payload).replace(/<\/script/gi, '<\\/script');
    }

    const template = fs.readFileSync(path.join(TEMPLATE_DIR, 'index.template.html'), 'utf-8');
    const title = (book.title || book.id).replace(/[<>&]/g, '');
    const indexHtml = template
        .replace(/__TITLE__/g, title)
        .replace('__ENCRYPTED__', key ? 'true' : 'false')
        .replace('__SALT__', salt.toString('base64'))
        .replace('__ITERATIONS__', String(PBKDF2_ITERATIONS))
        .replace('__PAYLOAD__', payloadLiteral);

    fs.writeFileSync(path.join(destDir, 'index.html'), indexHtml);
    for (const asset of ['standalone.css', 'standalone.js']) {
        fs.copyFileSync(path.join(TEMPLATE_DIR, asset), path.join(destDir, asset));
    }
    fs.writeFileSync(path.join(destDir, 'README.txt'), readme(title, !!key, withAudio));

    return {
        chapters: chapters.length,
        withAudio,
        encrypted: !!key,
        images: imageBudget.inlined,
        imagesSkipped: imageBudget.skipped,
        bytes: dirSize(destDir)
    };
}

function readme(title, encrypted, withAudio) {
    const lines = [
        title,
        '='.repeat(title.length),
        '',
        'A self-contained copy of this book. Nothing needs to be installed.',
        ''
    ];
    if (encrypted) {
        lines.push(
            'PASSWORD PROTECTED',
            'The text and audio are encrypted. Because the browser has to fetch and',
            'decrypt them, this copy must be served over http, not opened straight',
            'off disk. From this folder run one of:',
            '',
            '    python3 -m http.server 8000',
            '    npx serve .',
            '',
            'then open http://localhost:8000 and enter the password.',
            ''
        );
    } else {
        lines.push(
            'TO READ IT',
            'Open index.html in any modern browser (double-clicking works).',
            '',
            'It also works served over http if you would rather host it:',
            '',
            '    python3 -m http.server 8000',
            ''
        );
    }
    lines.push(
        withAudio
            ? `AUDIO: ${withAudio} section(s) include narration. Press Space to play;`
            : 'AUDIO: none was included, so this is a text-only copy.',
        withAudio ? 'the text highlights in time with it.' : '',
        '',
        'Keyboard: Space play/pause, arrows skip sentences, +/- change speed.'
    );
    return lines.filter(l => l !== undefined).join('\n') + '\n';
}

function dirSize(dir) {
    let total = 0;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        total += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
    }
    return total;
}

module.exports = { exportBook, PBKDF2_ITERATIONS };
