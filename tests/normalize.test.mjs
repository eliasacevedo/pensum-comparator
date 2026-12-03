import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decode, toProgramList, validateRawProgram, normalizeProgram, upsertPrograms, run } from '../scripts/normalize.mjs';
import uasd from '../scripts/adapters/uasd.mjs';
import '../src/core.js';

const C = globalThis.PensumCore;
const CLI = fileURLToPath(new URL('../scripts/normalize.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'pensum-norm-'));

// Synthetic, non-UASD-prefix program: course prefix ABC/XYZ, generic slot name, XYZ0000 all-rule.
const course = (code, over) => ({
  code, displayCode: code.slice(0, 3) + '-' + code.slice(3), name: 'Course ' + code, ht: 3, hp: 0, credits: 3,
  semester: 1, prereqRaw: '', equivalents: [], kind: 'required', ...over,
});
const synthetic = (id = 'P-TEST', over = {}) => ({
  id, number: '1', university: 'UASD', name: 'Licenciatura Sintética', school: 'Escuela X', plan: '1', sourceUrl: 'u', extractedAt: '2026-01-01',
  courses: [
    course('ABC0100'),
    course('ABC0200', { semester: 2, prereqRaw: 'ABC0100 / (QQQ0100), bpFOO-1' }),
    course('XYZZ300', { kind: 'elective-slot', name: 'Optativa de Departamento', credits: 3, semester: 2 }),
    course('XYZZ900', { kind: 'elective-slot', name: 'Optativa de Otro Departamento', credits: 3, semester: 2 }),
    course('XYZZ100', { kind: 'elective-slot', name: 'Asignatura Optativa de Idiomas', credits: 3, semester: 2 }),
    course('XYZ1000', { kind: 'elective', semester: 2 }),
    course('XYZ1100', { kind: 'elective', semester: 2 }),
    course('XYZ9000', { kind: 'thesis', semester: 'thesis', prereqRaw: 'XYZ0000' }),
  ],
  ...over,
});
const write = (name, content) => { const f = join(dir, name); writeFileSync(f, content); return f; };

test('decode accepts plain and double-encoded JSON; toProgramList wraps a single object', () => {
  const p = synthetic();
  assert.deepEqual(decode(JSON.stringify(p)), p);
  assert.deepEqual(decode(JSON.stringify(JSON.stringify(p))), p);
  assert.equal(toProgramList(p).length, 1);
  assert.equal(toProgramList([p, p]).length, 2);
});

test('generic slot types and XXX0000 rule work for non-UASD prefixes', () => {
  const np = normalizeProgram(synthetic(), uasd);
  const slot = (c) => np.courses.find((x) => x.code === c).slotType;
  assert.equal(slot('XYZZ300'), 'generic');
  assert.equal(slot('XYZZ900'), 'other-department');
  assert.equal(slot('XYZZ100'), 'language');
  const thesis = np.courses.find((c) => c.code === 'XYZ9000');
  assert.deepEqual(thesis.prereq, { groups: [], all: true });
  const abc = np.courses.find((c) => c.code === 'ABC0200');
  assert.deepEqual(abc.prereq.groups, [['ABC0100', 'QQQ0100']]);
  assert.equal(abc.warnings.length, 1);
});

test('core: generic slots are filled by program electives, and the thesis all-rule works', () => {
  const ctx = C.buildContext([normalizeProgram(synthetic(), uasd)]);
  let st = C.programStatus(ctx, 'P-TEST', ['ABC0100', 'ABC0200']);
  assert.equal(st.slots.find((s) => s.slotType === 'generic').filled, 0);
  assert.equal(st.rows.find((r) => r.code === 'XYZ9000').status, 'blocked');
  st = C.programStatus(ctx, 'P-TEST', ['ABC0100', 'ABC0200', 'XYZ1000', 'XYZ1100', 'OUT0001']);
  // 6 elective credits: the generic slot (listed first) and the language slot take 3 each
  assert.equal(st.slots.reduce((a, s) => a + s.filled, 0), 3 + 3 + 3);
  assert.equal(st.rows.find((r) => r.code === 'XYZ9000').status, 'available');
});

test('validation rejects bad programs', () => {
  const bad = (mut) => { const p = synthetic(); mut(p); return validateRawProgram(p, uasd); };
  assert.deepEqual(validateRawProgram(synthetic(), uasd), []);
  assert.match(bad((p) => { delete p.id; })[0], /missing "id"/);
  assert.match(bad((p) => { p.courses = []; })[0], /non-empty/);
  assert.match(bad((p) => { p.courses[0].code = 'BAD'; })[0], /invalid code/);
  assert.match(bad((p) => { p.courses[1].code = 'ABC0100'; }).join('\n'), /duplicate course code ABC0100/);
  assert.match(bad((p) => { p.courses[0].kind = 'weird'; })[0], /invalid kind/);
  assert.match(bad((p) => { p.courses[0].credits = 'x'; })[0], /credits/);
});

test('upsert replaces by id, keeps others, sorts by id', () => {
  const a = normalizeProgram(synthetic('P-B'), uasd);
  const c = normalizeProgram(synthetic('P-C'), uasd);
  const a2 = { ...a, name: 'changed' };
  const out = upsertPrograms([c, a], [a2]);
  assert.deepEqual(out.map((p) => p.id), ['P-B', 'P-C']);
  assert.equal(out[0].name, 'changed');
});

test('run: upsert into existing output, idempotent, accepts mixed inputs', () => {
  const out = join(dir, 'out', 'programs.json');
  const f1 = write('a.json', JSON.stringify(JSON.stringify([synthetic('P-B')]))); // double-encoded array
  const f2 = write('b.json', JSON.stringify(synthetic('P-A'))); // plain single object
  let r = run({ inputs: [f1], out });
  assert.ok(r.ok, r.errors.join('; '));
  r = run({ inputs: [f2], out });
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).map((p) => p.id), ['P-A', 'P-B']);
  const first = readFileSync(out, 'utf8');
  run({ inputs: [f1, f2], out });
  run({ inputs: [f1, f2], out });
  assert.equal(readFileSync(out, 'utf8'), first);
});

test('run: invalid input is rejected and nothing is written', () => {
  const out = join(dir, 'never.json');
  const bad = synthetic('P-BAD'); bad.courses[0].code = 'nope';
  const f = write('bad.json', JSON.stringify(bad));
  const r = run({ inputs: [f, write('broken.json', '{not json')], out });
  assert.equal(r.ok, false);
  assert.ok(r.errors.length >= 2);
  assert.equal(existsSync(out), false);
  assert.equal(run({ inputs: [], out }).ok, false);
  assert.equal(run({ inputs: [write('p.json', JSON.stringify(synthetic('P-Z', { university: 'NOPE' })))], out }).ok, false);
  assert.equal(run({ inputs: [write('p2.json', JSON.stringify(synthetic('P-Z', { university: 'NOPE' })))], out, university: 'UASD' }).ok, true);
});

test('CLI: summary output, exit 0 on success and non-zero on invalid input', () => {
  const out = join(dir, 'cli.json');
  const good = write('good.json', JSON.stringify([synthetic('P-CLI')]));
  const ok = spawnSync(process.execPath, [CLI, good, '--out', out, '--university', 'UASD'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /P-CLI \(UASD\).*required=2.*elective-slot=3.*warnings=1/);
  const bad = spawnSync(process.execPath, [CLI, write('x.json', '[{"id":"X"}]'), '--out', join(dir, 'bad.json')], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /ERROR/);
  assert.equal(spawnSync(process.execPath, [CLI, '--nope'], { encoding: 'utf8' }).status, 2);
});

test('real extract normalizes to the committed programs.json (reproducible)', () => {
  const raw = fileURLToPath(new URL('../data/uasd/raw-extract.json', import.meta.url));
  const r = run({ inputs: [raw], out: join(dir, 'real.json'), write: false });
  assert.ok(r.ok, r.errors.join('; '));
  const committed = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));
  assert.deepEqual(r.programs, committed);
});

test('extractor module: semester headers and exports', async () => {
  const { createRequire } = await import('node:module');
  const ex = createRequire(import.meta.url)('../scripts/extractors/uasd-pensum.js');
  assert.equal(ex.semesterFromHeader('Primer Semestre'), 1);
  assert.equal(ex.semesterFromHeader('Décimo Semestre'), 10);
  assert.equal(ex.semesterFromHeader('Tesis de Grado'), 'thesis');
  assert.equal(ex.semesterFromHeader('Asignaturas Optativas'), null);
  assert.equal(typeof ex.extractUasdPensums, 'function');
});
