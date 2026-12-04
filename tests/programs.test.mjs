import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import '../scripts/load-core.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const f of ['dom.js', 'registry.js', 'programs.js']) await import(pathToFileURL(join(root, 'src/ui', f)).href);

const C = globalThis.PensumCore;
const UI = globalThis.PensumUI;
const P = UI.programs;

const course = (code, over) => ({ code, name: 'Course ' + code, ht: 3, hp: 0, credits: 3, semester: 1, prereqRaw: '', equivalents: [], kind: 'required', ...over });
const raw = (id = 'P-ONE', over = {}) => ({
  id, number: '1', university: 'UASD', name: 'Licenciatura Uno', school: 'Escuela', plan: '000012', sourceUrl: 'https://x', extractedAt: '2026-12-03T10:00:00Z',
  courses: [course('ABC0100'), course('ABC0200', { semester: 2, prereqRaw: 'ABC0100' }), course('ABC0300', { semester: 2 })],
  ...over,
});
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const normalized = (p) => C.normalizeProgram(p, C.getAdapter('UASD'));

test('detects the four raw input shapes (plain/double-encoded x single/array)', () => {
  const one = raw();
  const cases = [
    ['plain single', JSON.stringify(one), 'plain', false],
    ['plain array', JSON.stringify([one, raw('P-TWO')]), 'plain', true],
    ['double single', JSON.stringify(JSON.stringify(one)), 'double', false],
    ['double array', JSON.stringify(JSON.stringify([one, raw('P-TWO')])), 'double', true],
  ];
  for (const [label, text, encoding, multiple] of cases) {
    const d = C.detectInput(text);
    assert.ok(d.ok, label);
    assert.equal(d.encoding, encoding, label);
    assert.equal(d.multiple, multiple, label);
    assert.equal(d.format, 'raw', label);
    const r = C.parseProgramsInput(text);
    assert.ok(r.ok, label + ': ' + r.errors);
    assert.equal(r.programs.length, multiple ? 2 : 1, label);
    assert.equal(r.programs[0].source.kind, 'imported');
    assert.equal(r.programs[0].source.plan, '000012');
    assert.equal(r.programs[0].source.extractedAt, '2026-12-03T10:00:00Z');
    assert.deepEqual(r.programs[0].courses[1].prereq.groups, [['ABC0100']]);
  }
});

test('detects a normalized program and round-trips it (export -> import)', () => {
  const np = C.withSource(normalized(raw()), 'imported');
  const d = C.detectInput(JSON.stringify(np));
  assert.equal(d.format, 'normalized');
  const r = C.parseProgramsInput(JSON.stringify([np]));
  assert.ok(r.ok);
  assert.deepEqual(r.programs[0].courses, np.courses);
});

test('real data: raw extract and normalized programs.json both import identically', () => {
  const rawText = readFileSync(join(root, 'data/uasd/raw-extract.json'), 'utf8');
  const normText = readFileSync(join(root, 'data/uasd/programs.json'), 'utf8');
  const a = C.parseProgramsInput(rawText), b = C.parseProgramsInput(normText);
  assert.ok(a.ok, a.errors.join('\n')); assert.ok(b.ok, b.errors.join('\n'));
  assert.equal(b.format, 'normalized');
  const strip = ({ source, ...p }) => p;
  for (const p of a.programs) assert.deepEqual(strip(p), strip(b.programs.find((x) => x.id === p.id)), p.id);
});

test('surfaces every validation error and refuses partial imports', () => {
  const bad = raw('P-BAD', { name: '', courses: [course('ABC0100'), course('ABC0100'), course('not-a-code'), course('ABC0400', { credits: -1, kind: 'weird' })] });
  const r = C.parseProgramsInput(JSON.stringify([raw('P-OK'), bad]));
  assert.equal(r.ok, false);
  assert.deepEqual(r.programs, []);
  const text = r.errors.join('\n');
  for (const frag of ['falta "name"', 'código de materia repetido ABC0100', 'código no válido "not-a-code"', 'créditos no válidos', 'kind no válido "weird"']) assert.match(text, new RegExp(frag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(C.parseProgramsInput('{nope').errors[0], /JSON no válido/);
  assert.match(C.parseProgramsInput('   ').errors[0], /No hay nada que importar/);
  assert.match(C.parseProgramsInput('[1,2]').errors[0], /Se esperaba un objeto de carrera/);
  assert.match(C.parseProgramsInput(JSON.stringify(raw('P-X', { university: 'MIT' }))).errors[0], /no hay adaptador para la universidad "MIT"/);
  assert.match(C.parseProgramsInput(JSON.stringify([raw('P-D'), raw('P-D')])).errors.join(), /id de carrera repetido "P-D"/);
});

test('preview summary: courses by kind, semesters, credits, warnings', () => {
  const p = normalized(raw('P-S', { courses: [course('ABC0100'), course('ABC0200', { semester: 2, prereqRaw: 'ABC0100' }), course('XYZZ300', { kind: 'elective-slot', semester: 2 }), course('ABC0900', { kind: 'thesis', semester: 'thesis', credits: 6 })] }));
  const s = C.previewSummary(p);
  assert.deepEqual(s.byKind, { required: 2, 'elective-slot': 1, thesis: 1 });
  assert.equal(s.semesters, 2);
  assert.equal(s.thesis, true);
  assert.equal(s.credits.total, 15);
  assert.equal(s.credits.thesis, 6);
  assert.ok(Array.isArray(s.warnings));
});

test('conflict diff: added / removed / changed course codes', () => {
  const oldP = normalized(raw());
  const newP = normalized(raw('P-ONE', { courses: [course('ABC0100'), course('ABC0200', { semester: 2, prereqRaw: '' }), course('ABC0400')] }));
  assert.deepEqual(C.diffPrograms(oldP, newP), { added: ['ABC0400'], removed: ['ABC0300'], changed: ['ABC0200'] });
  assert.deepEqual(C.diffPrograms(oldP, oldP), { added: [], removed: [], changed: [] });
});

test('orphaned codes: saved progress the new program no longer lists', () => {
  const doc = { completed: [{ code: 'ABC0100' }, { code: 'ABC0300' }, { code: 'ZZZ9999' }], interested: ['ABC0300', 'ABC0200'] };
  const newP = normalized(raw('P-ONE', { courses: [course('ABC0100'), course('ABC0200', { equivalents: ['ZZZ9999'] })] }));
  assert.deepEqual(C.orphanedCodes(doc, newP), ['ABC0300']);
  assert.deepEqual(C.orphanedCodes(undefined, newP), []);
});

test('keep-both ids use the next free suffix', () => {
  assert.equal(C.uniqueId('P-ONE', ['P-ONE']), 'P-ONE~2');
  assert.equal(C.uniqueId('P-ONE', ['P-ONE', 'P-ONE~2', 'P-ONE~3']), 'P-ONE~4');
  assert.equal(C.uniqueId('P-ONE~2', ['P-ONE', 'P-ONE~2']), 'P-ONE~3');
  P.configure({ builtins: [normalized(raw())], storage: memStore() });
  const inc = C.parseProgramsInput(JSON.stringify(raw())).programs;
  let r = P.applyImport([], inc, { 'P-ONE': 'keep-both' });
  assert.deepEqual(r.applied, [{ from: 'P-ONE', id: 'P-ONE~2', mode: 'keep-both' }]);
  r = P.applyImport(r.imported, inc, { 'P-ONE': 'keep-both' });
  assert.equal(r.applied[0].id, 'P-ONE~3');
  // ids that still have saved progress are avoided too
  assert.equal(P.applyImport([], inc, {}, ['P-ONE~2']).applied[0].id, 'P-ONE~3');
  // default for a conflict without a decision is keep-both (never overwrite silently)
  assert.equal(P.applyImport([], inc, {}).applied[0].mode, 'keep-both');
});

test('skip, add and replace decisions', () => {
  P.configure({ builtins: [normalized(raw())], storage: memStore() });
  const inc = C.parseProgramsInput(JSON.stringify([raw(), raw('P-NEW')])).programs;
  const r = P.applyImport([], inc, { 'P-ONE': 'skip' });
  assert.deepEqual(r.applied, [{ from: 'P-NEW', id: 'P-NEW', mode: 'add' }]);
  const rep = P.applyImport(r.imported, C.parseProgramsInput(JSON.stringify(raw('P-NEW', { name: 'Renamed' }))).programs, { 'P-NEW': 'replace' });
  assert.equal(rep.imported.length, 1);
  assert.equal(rep.imported[0].name, 'Renamed');
});

test('imported programs persist, override built-ins, and can be restored/removed', () => {
  const builtin = normalized(raw());
  const storage = memStore();
  P.configure({ builtins: [builtin], storage });
  assert.deepEqual(P.merged().map((p) => p.id), ['P-ONE']);
  assert.equal(C.sourceOf(P.merged()[0]).kind, 'builtin');

  const inc = C.parseProgramsInput(JSON.stringify([raw('P-ONE', { name: 'Overridden' }), raw('P-TWO')])).programs;
  const { imported } = P.applyImport([], inc, { 'P-ONE': 'replace' });
  assert.equal(P.saveImported(imported), true);
  assert.ok(storage.m.has(P.KEY));

  const loaded = P.loadImported();
  assert.deepEqual(loaded.problems, []);
  assert.deepEqual(loaded.programs.map((p) => p.id).sort(), ['P-ONE', 'P-TWO']);
  assert.equal(loaded.programs[0].source.kind, 'imported');
  const m = P.merged();
  assert.deepEqual(m.map((p) => p.id), ['P-ONE', 'P-TWO']);
  assert.equal(m[0].name, 'Overridden');

  // restore built-in = drop the imported override
  let next = P.removeImported(loaded.programs, 'P-ONE');
  P.saveImported(next);
  assert.equal(P.merged().find((p) => p.id === 'P-ONE').name, builtin.name);
  assert.equal(C.sourceOf(P.merged().find((p) => p.id === 'P-ONE')).kind, 'builtin');

  // remove the imported-only program; storage key is cleaned when the list is empty
  next = P.removeImported(next, 'P-TWO');
  assert.equal(P.saveImported(next), true);
  assert.equal(storage.m.has(P.KEY), false);
  assert.deepEqual(P.merged().map((p) => p.id), ['P-ONE']);
});

test('corrupt or unavailable storage never throws', () => {
  const storage = memStore();
  P.configure({ builtins: [normalized(raw())], storage });
  storage.setItem(P.KEY, '{broken');
  const r = P.loadImported();
  assert.deepEqual(r.programs, []);
  assert.equal(r.problems.length, 1);
  assert.deepEqual(P.merged().map((p) => p.id), ['P-ONE']);
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('x'); } };
  P.configure({ storage: throwing });
  assert.equal(P.loadImported().programs.length, 0);
  assert.equal(P.saveImported([normalized(raw())]), false);
  P.configure({ storage: null });
});

test('source description and export file name', () => {
  const p = C.withSource(normalized(raw()), 'imported');
  assert.equal(C.describeSource(p), 'UASD · plan 000012 · extraído el 3 de diciembre de 2026 · importado');
  assert.equal(C.describeSource(normalized(raw())), 'UASD · plan 000012 · extraído el 3 de diciembre de 2026 · incluido');
  assert.equal(P.fileName(p), 'P-ONE-plan000012.json');
  assert.equal(P.fileName({ id: 'P-X', plan: null }), 'P-X.json');
});

test('registers the Data actions without touching the shell', () => {
  const ids = UI.getDataActions().map((a) => a.id);
  assert.ok(ids.includes('import-pensum'));
  assert.ok(ids.includes('manage-programs'));
  assert.equal(typeof UI.programPicker, 'function');
});

// ---- extractor snippet ----
const extractorText = readFileSync(join(root, 'scripts/extractors/uasd-pensum.js'), 'utf8');

test('snippet embeds scripts/extractors/uasd-pensum.js verbatim (keep in sync)', () => {
  assert.ok(UI.extractorSnippet.startsWith(extractorText.trimEnd()), 'src/ui/programs.js EXTRACTOR_LINES is out of date: re-embed scripts/extractors/uasd-pensum.js');
  assert.match(UI.extractorSnippet, /copyUasdPensums\(\);\s*$/);
});

test('snippet runs in a console-like context, defines the extractor and copies the JSON result', async () => {
  const copied = [];
  const sandbox = { console: { log() {}, warn() {} }, prompt: () => null, copy: (s) => copied.push(s), document: { querySelectorAll: () => [] }, setTimeout };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(UI.extractorSnippet, sandbox); // prompt() -> null cancels the auto-run
  assert.equal(typeof sandbox.extractUasdPensums, 'function');
  assert.equal(typeof sandbox.listUasdPrograms, 'function');
  assert.equal(copied.length, 0);
  sandbox.extractUasdPensums = async (codes) => codes.map((c) => ({ id: c }));
  const out = await vm.runInContext('copyUasdPensums(["P-A", "P-B"])', sandbox);
  assert.equal(JSON.stringify(out), JSON.stringify([{ id: 'P-A' }, { id: 'P-B' }]));
  assert.deepEqual(JSON.parse(copied[0]), [{ id: 'P-A' }, { id: 'P-B' }]);
  assert.deepEqual(await vm.runInContext('copyUasdPensums([])', sandbox), null);
});

// ---- advisory fixes (F2) ----------------------------------------------------------------

test('keep-both ids (<id>~N) survive a save/reload round trip, with their source metadata', () => {
  const storage = memStore();
  P.configure({ builtins: [normalized(raw())], storage });
  const inc = C.parseProgramsInput(JSON.stringify([raw(), raw('P-TWO', { extractedAt: '2020-01-01' })])).programs;
  const r = P.applyImport([], inc, { 'P-ONE': 'keep-both' });
  assert.equal(r.applied[0].id, 'P-ONE~2');
  assert.equal(P.saveImported(r.imported), true);
  const loaded = P.loadImported();
  assert.deepEqual(loaded.problems, []);
  assert.deepEqual(loaded.programs.map((p) => p.id), ['P-ONE~2', 'P-TWO']);
  assert.equal(loaded.programs[1].source.extractedAt, '2020-01-01'); // metadata follows the program, not the index
  assert.equal(loaded.programs[0].source.kind, 'imported');
});

test('one invalid saved program no longer drops the others, and a raw copy is kept before it can be overwritten', () => {
  const storage = memStore();
  P.configure({ builtins: [normalized(raw())], storage });
  const good = C.withSource(normalized(raw('P-GOOD')), 'imported');
  const bad = { ...C.withSource(normalized(raw('P-BAD')), 'imported'), courses: [] };
  const text = JSON.stringify([good, bad]);
  storage.setItem(P.KEY, text);
  const loaded = P.loadImported();
  assert.deepEqual(loaded.programs.map((p) => p.id), ['P-GOOD']);
  assert.equal(loaded.invalid, 1);
  assert.equal(loaded.problems.length, 1);
  // an import/remove cycle rebuilt from loadImported() would overwrite the key: the raw text is copied aside first
  const inc = C.parseProgramsInput(JSON.stringify(raw('P-NEW'))).programs;
  const next = P.applyImport(loaded.programs, inc, {});
  assert.equal(P.saveImported(next.imported), true);
  assert.deepEqual(P.loadImported().programs.map((p) => p.id), ['P-GOOD', 'P-NEW']);
  const kept = [...storage.m.keys()].find((k) => k.startsWith(P.KEY + '.invalid-'));
  assert.ok(kept);
  assert.equal(storage.m.get(kept), text);
  // a fully valid set creates no extra copy
  const before = [...storage.m.keys()].filter((k) => k.includes('.invalid-')).length;
  P.saveImported(P.loadImported().programs);
  assert.equal([...storage.m.keys()].filter((k) => k.includes('.invalid-')).length, before);
  // unparsable text is also preserved
  storage.setItem(P.KEY, '{broken');
  assert.equal(P.loadImported().invalid, 1);
  P.saveImported([]);
  assert.ok([...storage.m.values()].includes('{broken'));
});
