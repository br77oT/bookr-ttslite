#!/usr/bin/env node
// Builds the Read Aloud extension four ways from this folder (the one source):
//
//   ../chrome-builds/selection/  only "Read selection aloud"   (Ctrl+Shift+S)
//   ../chrome-builds/page/       only "Read whole page aloud"  (Ctrl+Shift+D, Ctrl+Shift+E)
//   ../chrome-builds/here/       only "Start reading from here" (Ctrl+Shift+click)
//   ../chrome-builds/full/       everything, as before — the backup
//
// Chrome folds an extension's context-menu items into a submenu once there are
// two or more; an extension with one item shows it at the top level. So load the
// three single-item builds side by side to get three top-level menu items.
// Each build gets a fresh dev-reload.txt, so loaded builds reload themselves
// within ~3 s. Run after every edit: ./build-variants.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(SRC, '..', 'chrome-builds');
const SKIP = new Set(['build-variants.mjs', 'reload.sh', 'README.md', 'dev-reload.txt', 'variant.js']);

const VARIANTS = {
  selection: { name: 'Read Aloud — Selection', title: 'Read selection aloud', commands: ['read-selection'], ctx: false },
  page:      { name: 'Read Aloud — Page',      title: 'Read whole page aloud', commands: ['read-page', 'open-reader'], ctx: false },
  here:      { name: 'Read Aloud — From here', title: 'Start reading from here', commands: [], ctx: true },
  full:      { name: 'Read Aloud — Full (backup)', title: 'Read selection aloud', commands: null, ctx: true }
};

const base = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
const only = process.argv.slice(2);
const stamp = String(Date.now());

for (const [key, v] of Object.entries(VARIANTS)) {
  if (only.length && !only.includes(key)) continue;
  const dir = path.join(OUT, key);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(SRC, dir, { recursive: true, filter: (p) => !SKIP.has(path.basename(p)) || p === SRC });

  const m = structuredClone(base);
  m.name = v.name;
  m.action.default_title = v.title;
  if (v.commands) {
    m.commands = Object.fromEntries(Object.entries(base.commands).filter(([k]) => v.commands.includes(k)));
    if (!Object.keys(m.commands).length) delete m.commands;
  }
  // ctx.js remembers the right-click point and owns Ctrl+Shift+click — only the
  // "from here" reader needs it; in every build it would start several readers.
  if (!v.ctx) delete m.content_scripts;
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'variant.js'), `self.READ_ALOUD_VARIANT = '${key}';\n`);
  fs.writeFileSync(path.join(dir, 'dev-reload.txt'), stamp + '\n');
  console.log(`${key.padEnd(9)} → ${dir}`);
}
