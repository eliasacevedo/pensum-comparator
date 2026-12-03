#!/usr/bin/env node
// Builds the single self-contained index.html: inlines CSS, every src/core/*.js file, programs.json
// (as window.PENSUM_DATA), data/*/exams.json (as window.PENSUM_EXAMS) and every src/ui/*.js file plus src/app.js into src/index.template.html.
// File lists and their order come from scripts/sources.mjs (no edit needed to add a file).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { coreFiles, uiFiles } from './sources.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

/** Prevent inlined content from closing its own <script>/<style> element. */
export const escapeInline = (s) => s.replace(/<\/(script|style)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

/** Official exam definitions: every data/<university>/exams.json, flattened into one list. */
export function builtinExams() {
  const out = [];
  for (const e of readdirSync(join(root, 'data'), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const f = 'data/' + e.name + '/exams.json';
    if (!e.isDirectory() || !existsSync(join(root, f))) continue;
    const file = JSON.parse(read(f));
    if (!file || !Array.isArray(file.exams)) throw new Error(f + ': "exams" must be a list');
    out.push(...file.exams);
  }
  return out;
}

export function build() {
  const programs = JSON.parse(read('data/uasd/programs.json'));
  // "<" as < keeps the JSON valid and makes "</script>" impossible in the data.
  const dataJs = 'window.PENSUM_DATA = ' + JSON.stringify(programs).replace(/</g, '\\u003c') + ';';
  const parts = {
    CSS: escapeInline(read('src/styles.css')),
    CORE: escapeInline(coreFiles().map(read).join('\n')),
    DATA: dataJs + '\nwindow.PENSUM_EXAMS = ' + JSON.stringify(builtinExams()).replace(/</g, '\\u003c') + ';',
    APP: escapeInline(uiFiles().map(read).join('\n')),
  };
  let html = read('src/index.template.html');
  for (const [k, v] of Object.entries(parts)) {
    const marker = `/*@@${k}@@*/`;
    if (!html.includes(marker)) throw new Error('Template is missing marker ' + marker);
    html = html.replace(marker, () => v);
  }
  return html;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const html = build();
  writeFileSync(join(root, 'index.html'), html);
  console.log(`Wrote index.html (${(html.length / 1024).toFixed(1)} KiB)`);
}
