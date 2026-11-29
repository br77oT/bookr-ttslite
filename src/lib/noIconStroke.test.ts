// Icons draw with the SVG default line: no stroke-width anywhere on them.
// Fractional widths (1.7, 2.1…) blurred on 1x screens, and the user asked for
// them gone for good (2026-11-22). Lines that are drawings rather than icons
// keep theirs: the logo's sound-wave arcs, the notes-board pen and links,
// the margin/notes leader lines and the play-button progress rings.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');

function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p, out);
        else out.push(p);
    }
    return out;
}

const ALLOWED: RegExp[] = [
    /strokeWidth="3\.4"[^>]*d="M(48\.7|51\.5)/, // logo sound waves
    /strokeWidth=\{(s\.width|penWidth)\}/, // notes-board pen
];

describe('icons', () => {
    it('set no stroke width in components', () => {
        const files = walk(join(ROOT, 'src')).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts') && !f.endsWith('designSystemHtml.ts'));
        const hits: string[] = [];
        for (const f of files) {
            readFileSync(f, 'utf8')
                .split('\n')
                .forEach((ln, i) => {
                    if (/strokeWidth|stroke-width/.test(ln) && !ALLOWED.some((re) => re.test(ln))) hits.push(`${f.slice(ROOT.length + 1)}:${i + 1}`);
                });
        }
        expect(hits).toEqual([]);
    });

    it('set no stroke width in CSS data-URI icons', () => {
        const hits: string[] = [];
        for (const f of walk(join(ROOT, 'public', 'css')).filter((p) => p.endsWith('.css'))) {
            readFileSync(f, 'utf8')
                .split('\n')
                .forEach((ln, i) => {
                    if (ln.includes('data:image/svg') && /stroke-width/.test(ln)) hits.push(`${f.slice(ROOT.length + 1)}:${i + 1}`);
                });
        }
        expect(hits).toEqual([]);
    });
});
