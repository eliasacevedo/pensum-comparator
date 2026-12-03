// Deterministic source lists shared by the build, the Node loader and the tests.
//
// core : src/core/base.js first, then every other file under src/core/ (including
//        subfolders) ordered by folder depth, then path. So src/core/normalize.js loads
//        before src/core/adapters/uasd.js.
// ui   : src/ui/dom.js, registry.js, store.js first, then every other file under src/ui/
//        (depth, then path), and src/app.js (the shell) last.
// Adding a file under these folders needs NO edit here or in build.mjs.
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, prefix = '') {
  const out = [];
  for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? prefix + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...walk(dir, rel));
    else if (e.name.endsWith('.js')) out.push(rel);
  }
  return out;
}

export function order(files, head = []) {
  const depth = (f) => f.split('/').length;
  const rest = files.filter((f) => !head.includes(f)).sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0));
  return [...head.filter((f) => files.includes(f)), ...rest];
}

export const coreFiles = () => order(walk(join(root, 'src/core')), ['base.js']).map((f) => 'src/core/' + f);
export const uiFiles = () => [...order(walk(join(root, 'src/ui')), ['dom.js', 'registry.js', 'store.js']).map((f) => 'src/ui/' + f), 'src/app.js'];
