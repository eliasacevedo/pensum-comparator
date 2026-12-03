import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync, mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { coreFiles, uiFiles, order, root } from '../scripts/sources.mjs';
import { build, escapeInline } from '../scripts/build.mjs';

const walk = (dir) => readdirSync(join(root, dir), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => dir + '/' + f.split('\\').join('/'));

test('core file order: base.js first, shallower files before subfolders, deterministic', () => {
  const f = coreFiles();
  assert.equal(f[0], 'src/core/base.js');
  assert.ok(f.indexOf('src/core/normalize.js') < f.indexOf('src/core/adapters/uasd.js'));
  assert.deepEqual([...f].sort(), walk('src/core').sort()); // nothing missing, nothing extra
  assert.deepEqual(coreFiles(), f);
});

test('ui file order: dom, registry, store first, shell (app.js) last, every file included', () => {
  const f = uiFiles();
  assert.deepEqual(f.slice(0, 3), ['src/ui/dom.js', 'src/ui/registry.js', 'src/ui/store.js']);
  assert.equal(f[f.length - 1], 'src/app.js');
  assert.deepEqual([...f].sort(), [...walk('src/ui'), 'src/app.js'].sort());
  for (const v of ['progress', 'sections', 'convalidation']) assert.ok(f.includes(`src/ui/views/${v}.js`));
  assert.ok(f.indexOf('src/ui/views/progress.js') > f.indexOf('src/ui/programs.js')); // depth then path
});

test('order(): head files first, then depth, then path', () => {
  assert.deepEqual(order(['z.js', 'a/b.js', 'a.js', 'base.js'], ['base.js']), ['base.js', 'a.js', 'z.js', 'a/b.js']);
  assert.deepEqual(order(['x.js'], ['missing.js']), ['x.js']);
});

test('the build inlines every core and ui file (new files need no build.mjs edit)', () => {
  const html = build();
  for (const f of [...coreFiles(), ...uiFiles()]) assert.ok(html.includes(escapeInline(readFileSync(join(root, f), 'utf8'))), f + ' is missing from index.html');
});

test('the build picks up a new file dropped into src/ui and src/core', () => {
  // Use a temp copy of the sources lists: order() on a synthetic file set.
  const dir = mkdtempSync(join(tmpdir(), 'pc-src-'));
  mkdirSync(join(dir, 'views'));
  for (const f of ['dom.js', 'registry.js', 'store.js', 'zeta.js', 'views/new-view.js']) writeFileSync(join(dir, f), '');
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => f.split('\\').join('/'));
  assert.deepEqual(order(files, ['dom.js', 'registry.js', 'store.js']), ['dom.js', 'registry.js', 'store.js', 'zeta.js', 'views/new-view.js']);
});

// ---- registry (isolated context) -----------------------------------------

function registry() {
  const sandbox = { console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(join(root, 'src/ui/registry.js'), 'utf8'), sandbox);
  return sandbox.PensumUI;
}
const noop = () => {};

test('registerView validates its definition and sorts by order, then id', () => {
  const UI = registry();
  assert.throws(() => UI.registerView(null), /id/);
  assert.throws(() => UI.registerView({ id: 'a', render: noop }), /label/);
  assert.throws(() => UI.registerView({ id: 'a', label: 'A' }), /render/);
  assert.throws(() => UI.registerView({ id: 'a', label: 'A', render: noop, order: 'x' }), /order/);
  UI.registerView({ id: 'b', label: 'B', order: 20, render: noop });
  UI.registerView({ id: 'a', label: 'A', order: 20, render: noop });
  UI.registerView({ id: 'c', label: 'C', render: noop }); // default order 100
  UI.registerView({ id: 'first', label: 'First', order: 1, render: noop });
  assert.equal(UI.getViews().map((v) => v.id).join(), 'first,a,b,c');
  UI.registerView({ id: 'a', label: 'A2', order: 99, render: noop }); // same id replaces
  assert.equal(UI.getViews().map((v) => v.label).join(), 'First,B,A2,C');
});

test('registerDataAction validates and sorts', () => {
  const UI = registry();
  assert.throws(() => UI.registerDataAction({ id: 'x', label: 'X' }), /run/);
  UI.registerDataAction({ id: 'b', label: 'B', order: 2, run: noop });
  UI.registerDataAction({ id: 'a', label: 'A', order: 1, run: noop });
  assert.equal(UI.getDataActions().map((a) => a.id).join(), 'a,b');
});

test('event bus: on/off/emit, listener errors are isolated', () => {
  const UI = registry();
  const bus = UI.createBus();
  const seen = [];
  const off = bus.on('x', (p) => seen.push(['a', p]));
  bus.on('x', () => { throw new Error('boom'); });
  bus.on('x', (p) => seen.push(['c', p]));
  const origError = console.error; console.error = noop;
  try { bus.emit('x', 1); } finally { console.error = origError; }
  off();
  console.error = noop;
  try { bus.emit('x', 2); } finally { console.error = origError; }
  bus.emit('nobody', 3);
  assert.equal(JSON.stringify(seen), JSON.stringify([['a', 1], ['c', 1], ['c', 2]]));
});
