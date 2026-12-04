import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { decode, toProgramList, validateRawProgram, normalizeProgram, upsertPrograms, run } from '../scripts/normalize.mjs';
import '../scripts/load-core.mjs';

const C = globalThis.PensumCore;
const uasd = C.getAdapter('UASD');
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
  assert.match(bad((p) => { delete p.id; })[0], /falta "id"/);
  assert.match(bad((p) => { p.courses = []; })[0], /no vacío/);
  assert.match(bad((p) => { p.courses[0].code = 'BAD'; })[0], /código no válido/);
  assert.match(bad((p) => { p.courses[1].code = 'ABC0100'; }).join('\n'), /código de materia repetido ABC0100/);
  assert.match(bad((p) => { p.courses[0].kind = 'weird'; })[0], /kind no válido/);
  assert.match(bad((p) => { p.courses[0].credits = 'x'; })[0], /créditos/);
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
  assert.ok(r.ok, r.errors.join('; '));
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).map((p) => p.id), ['P-A', 'P-B']);
  const first = readFileSync(out, 'utf8');
  for (let i = 0; i < 2; i++) { const again = run({ inputs: [f1, f2], out }); assert.ok(again.ok, again.errors.join('; ')); }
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

test('CLI: an option without a value exits 2 with a clear message (no stack trace)', () => {
  for (const args of [[good(), '--out'], [good(), '--university'], [good(), '--out', '--university', 'UASD']]) {
    const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /requires a value/);
    assert.doesNotMatch(r.stderr, /TypeError|\n\s+at /);
  }
  function good() { return write('opt.json', JSON.stringify([synthetic('P-OPT')])); }
});

test('run: existing output of the wrong shape is rejected, not crashed on', () => {
  const f = write('shape.json', JSON.stringify(synthetic('P-SHAPE')));
  for (const [i, content] of ['{"a":1}', '"just a string"', '[1,2]', '[{"name":"no id"}]'].entries()) {
    const out = write('badout' + i + '.json', content);
    const r = run({ inputs: [f], out });
    assert.equal(r.ok, false, content);
    assert.match(r.errors[0], /existing output (must be a JSON array of programs|is not valid JSON)/);
    assert.equal(readFileSync(out, 'utf8'), content); // untouched
  }
});

test('run: the same program id twice in one run is an error', () => {
  const f1 = write('dup1.json', JSON.stringify(synthetic('P-DUP')));
  const f2 = write('dup2.json', JSON.stringify(synthetic('P-DUP', { name: 'Licenciatura Otra' })));
  const out = join(dir, 'dup-out.json');
  const r = run({ inputs: [f1, f2], out });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /duplicate program id "P-DUP"/);
  assert.equal(existsSync(out), false);
});

test('normalize() is pure: importing the module has no side effects and the field mapping is tested on an inline fixture', async () => {
  // Importing the CLI module again (fresh URL, so it really re-executes) must not run it or touch the committed data.
  const dataFiles = ['../data/uasd/programs.json', '../data/uasd/raw-extract.json'].map((f) => fileURLToPath(new URL(f, import.meta.url)));
  const snap = () => dataFiles.map((f) => ({ f, text: readFileSync(f, 'utf8'), mtimeMs: statSync(f).mtimeMs }));
  const before = snap();
  await import('../scripts/normalize.mjs?side-effect-check=' + Date.now());
  assert.deepEqual(snap(), before, 'data files changed (content or mtime) by importing the module');
  const np = normalizeProgram(synthetic('P-PURE'), uasd);
  assert.equal(np.id, 'P-PURE');
  assert.equal(np.university, 'UASD');
  assert.equal(np.courses.find((c) => c.code === 'XYZ1000').slotType, undefined);
  assert.equal(np.courses.find((c) => c.code === 'XYZZ300').slotType, 'generic');
  assert.deepEqual(np.courses.find((c) => c.code === 'ABC0200').prereq, { groups: [['ABC0100', 'QQQ0100']], all: false });
  assert.equal(np.courses.find((c) => c.code === 'ABC0100').displayCode, 'ABC-0100');
  assert.deepEqual(np.courses.find((c) => c.code === 'XYZ9000').prereq, { groups: [], all: true });
});

test('adapter registry: UASD is registered by src/core/adapters/uasd.js; custom adapters can be added', () => {
  assert.equal(uasd.id, 'UASD');
  assert.ok(C.adapterIds().includes('UASD'));
  assert.equal(C.getAdapter('uasd'), uasd);
  assert.equal(C.getAdapter('NOPE'), null);
  assert.throws(() => C.registerAdapter({}), /Invalid adapter/);
  const custom = { ...uasd, id: 'TESTU', codeShape: /^[A-Z]{2}\d{3}$/, normalizeCode: C.normCode };
  C.registerAdapter(custom);
  assert.equal(C.getAdapter('testu'), custom);
});

test('real extract normalizes to the committed programs.json (reproducible)', () => {
  const raw = fileURLToPath(new URL('../data/uasd/raw-extract.json', import.meta.url));
  const r = run({ inputs: [raw], out: join(dir, 'real.json'), write: false });
  assert.ok(r.ok, r.errors.join('; '));
  const committed = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));
  assert.deepEqual(r.programs, committed);
});

test('extractor module: semester headers and exports', async () => {
  const ex = createRequire(import.meta.url)('../scripts/extractors/uasd-pensum.js');
  assert.equal(ex.semesterFromHeader('Primer Semestre'), 1);
  assert.equal(ex.semesterFromHeader('Décimo Semestre'), 10);
  assert.equal(ex.semesterFromHeader('Tesis de Grado'), 'thesis');
  assert.equal(ex.semesterFromHeader('Asignaturas Optativas'), null);
  assert.equal(typeof ex.extractUasdPensums, 'function');
});

// ---- extractor: pure row/table parsing ------------------------------------

const ex = createRequire(import.meta.url)('../scripts/extractors/uasd-pensum.js');
const row = (clave, name, ht, hp, cr, pre, eq) => [clave, name, ht, hp, cr, pre, eq];

test('extractor parseCourseRow: kinds, slots, numbers, equivalents; junk rows are skipped', () => {
  const c = ex.parseCourseRow(row('IDI-0230', ' Inglés   II ', '2', '2', '3', 'IDI0210 / IDI0230', 'OSI-0310, X-1'), 2, 'pensum');
  assert.deepEqual(c, { code: 'IDI0230', displayCode: 'IDI-0230', name: 'Inglés II', ht: 2, hp: 2, credits: 3, semester: 2, prereqRaw: 'IDI0210 / IDI0230', equivalents: ['OSI0310', 'X1'], kind: 'required' });
  assert.equal(ex.parseCourseRow(row('IDI-Z120', 'Optativas', '0', '0', '12', '', ''), 9, 'pensum').kind, 'elective-slot');
  assert.equal(ex.parseCourseRow(row('IDI-6000', 'Tesis', '0', '0', '5', 'IDI-0000', ''), 'thesis', 'pensum').kind, 'thesis');
  assert.equal(ex.parseCourseRow(row('ART-1130', 'Arte', '2', '0', '2', '', ''), null, 'elective').kind, 'elective');
  assert.equal(ex.parseCourseRow(row('IDI-0230', 'x', '1', '1', 'n/a', '', ''), 1, 'pensum').credits, 0);
  assert.equal(ex.parseCourseRow(['Clave', 'Nombre', 'HT', 'HP', 'CR', 'Prereq', 'Equiv'], 1, 'pensum'), null); // header row
  assert.equal(ex.parseCourseRow(['IDI-0230', 'short'], 1, 'pensum'), null);
  assert.equal(ex.parseCourseRow([], 1, 'pensum'), null);
  assert.equal(ex.parseCourseRow(undefined, 1, 'pensum'), null);
});

test('extractor parseTables: semester headers, empty rows, optional table, extra tables', () => {
  const tables = [
    [
      ['Primer Semestre'],
      row('IDI-0100', 'Uno', '2', '0', '3', '', ''),
      [], // row with no cells must not crash
      row('IDI-0110', 'Dos', '2', '0', '3', 'IDI0100', ''),
      ['Segundo Semestre'],
      row('IDI-Z120', 'Optativas de Idiomas', '0', '0', '6', '', ''),
      ['Tesis de Grado'],
      row('IDI-6000', 'Tesis', '0', '0', '5', 'IDI-0000', ''),
    ],
    [row('ART-1130', 'Arte', '2', '0', '3', '', ''), ['Total', '3']],
    [row('JUN-0001', 'Ignored third table', '1', '0', '1', '', '')],
  ];
  const courses = ex.parseTables(tables);
  assert.deepEqual(courses.map((c) => [c.code, c.kind, c.semester]), [
    ['IDI0100', 'required', 1], ['IDI0110', 'required', 1], ['IDIZ120', 'elective-slot', 2], ['IDI6000', 'thesis', 'thesis'], ['ART1130', 'elective', 2],
  ]);
  assert.deepEqual(ex.parseTables([]), []);
  // without a slot, electives go to the last numeric semester; without any semester, to 1
  assert.equal(ex.parseTables([[['Tercer Semestre'], row('IDI-0100', 'Uno', '1', '0', '3', '', '')], [row('ART-1130', 'Arte', '2', '0', '3', '', '')]])[1].semester, 3);
  assert.equal(ex.parseTables([[], [row('ART-1130', 'Arte', '2', '0', '3', '', '')]])[0].semester, 1);
});

test('extractor pickMeta: number skips the plan value; name from headings first', () => {
  const m = ex.pickMeta(['Plan', '000012', '30701', 'Escuela de Idiomas'], ['Pensum', 'Licenciatura en Lenguas'], '000012');
  assert.deepEqual(m, { name: 'Licenciatura en Lenguas', school: 'Escuela de Idiomas', number: '30701' });
  assert.deepEqual(ex.pickMeta([], [], '1'), { name: null, school: null, number: null });
});

test('extractor parsePensumDocument works on a minimal fake DOM (empty rows included)', () => {
  const el = (textContent, children = []) => ({ textContent, children });
  const tr = (...cells) => ({ querySelectorAll: () => cells.map((t) => el(t)) });
  const table = (...rows) => ({ querySelectorAll: () => rows });
  const t0 = table(tr('Primer Semestre'), tr(), tr(...row('IDI-0100', 'Uno', '2', '0', '3', '', '')));
  const leaves = [el('Licenciatura en X'), el('Escuela Y'), el('000012'), el('30701')];
  const doc = { querySelectorAll: (sel) => (sel === 'table' ? [t0] : sel === 'body *' ? leaves : sel.startsWith('h1') ? [] : []) };
  const p = ex.parsePensumDocument(doc, { code: 'P-X', plan: '000012', url: 'u' });
  assert.equal(p.id, 'P-X');
  assert.equal(p.name, 'Licenciatura en X');
  assert.equal(p.school, 'Escuela Y');
  assert.equal(p.number, '30701');
  assert.equal(p.courses.length, 1);
  assert.equal(p.courses[0].semester, 1);
});

// --- unsatisfiable prerequisite groups (legacy alternative split off with a comma) ---
const withPrereqs = (prereqs) => ({
  id: 'P-UNSAT', number: '1', university: 'UASD', name: 'Sintética', school: 'E', plan: '1', sourceUrl: 'u', extractedAt: '2026-01-01',
  courses: [
    course('ABC0100'), course('ABC0110'), course('ABC0120', { equivalents: ['LEG0120'] }),
    ...prereqs.map((raw, i) => course('XYZ' + (1000 + i), { semester: 2, prereqRaw: raw })),
  ],
});
const groupsOf = (np, code) => np.courses.find((c) => c.code === code).prereq.groups;
const warnsOf = (np, code) => np.courses.find((c) => c.code === code).warnings;

test('unsatisfiable AND group is merged into the previous OR group with a warning (PSI1130 shape)', () => {
  const np = normalizeProgram(withPrereqs(['ABC0100 / ABC0110 / ABC0120, LEG0999']), uasd);
  assert.deepEqual(groupsOf(np, 'XYZ1000'), [['ABC0100', 'ABC0110', 'ABC0120', 'LEG0999']]);
  assert.equal(warnsOf(np, 'XYZ1000').length, 1);
  assert.match(warnsOf(np, 'XYZ1000')[0], /"LEG0999" no tiene ninguna materia en esta carrera; se trata como alternativa del grupo anterior/);
  assert.equal(np.courses.find((c) => c.code === 'XYZ1000').prereqRaw, 'ABC0100 / ABC0110 / ABC0120, LEG0999');
  const ctx = C.buildContext([np]);
  assert.equal(C.programStatus(ctx, 'P-UNSAT', ['ABC0110']).rows.find((r) => r.code === 'XYZ1000').status, 'available');
  assert.equal(C.programStatus(ctx, 'P-UNSAT', []).rows.find((r) => r.code === 'XYZ1000').status, 'blocked');
});

test('unsatisfiable first group merges into the next group; a lone group is kept with a warning', () => {
  const np = normalizeProgram(withPrereqs(['LEG0999, ABC0100 / ABC0110', 'LEG0999 / LEG0998']), uasd);
  assert.deepEqual(groupsOf(np, 'XYZ1000'), [['ABC0100', 'ABC0110', 'LEG0999']]);
  assert.match(warnsOf(np, 'XYZ1000')[0], /grupo siguiente/);
  assert.deepEqual(groupsOf(np, 'XYZ1001'), [['LEG0999', 'LEG0998']]);
  assert.match(warnsOf(np, 'XYZ1001')[0], /se conserva tal cual/);
});

test('a group with an in-program token or an equivalent is not merged; duplicates are not repeated', () => {
  const np = normalizeProgram(withPrereqs(['ABC0100, LEG0120 / LEG0999', 'ABC0100 / ABC0110, ABC0110 / LEG0999, LEG0999']), uasd);
  assert.deepEqual(groupsOf(np, 'XYZ1000'), [['ABC0100'], ['LEG0120', 'LEG0999']]);
  assert.deepEqual(warnsOf(np, 'XYZ1000'), []);
  // second string: groups [[ABC0100,ABC0110],[ABC0110,LEG0999],[LEG0999]]; only the last is dead
  assert.deepEqual(groupsOf(np, 'XYZ1001'), [['ABC0100', 'ABC0110'], ['ABC0110', 'LEG0999']]);
  assert.equal(warnsOf(np, 'XYZ1001').length, 1);
});

test('consecutive unsatisfiable groups all merge into the nearest live group before them', () => {
  const np = normalizeProgram(withPrereqs(['ABC0100, LEG0998, LEG0999']), uasd);
  assert.deepEqual(groupsOf(np, 'XYZ1000'), [['ABC0100', 'LEG0998', 'LEG0999']]);
  assert.equal(warnsOf(np, 'XYZ1000').length, 2);
});

test('the all rule and ordinary warnings are unchanged; an adapter can disable the repair', () => {
  const np = normalizeProgram(withPrereqs(['ABC0100, XYZ0000', 'ABC0100, ABC0110 / bpFOO-1']), uasd);
  assert.deepEqual(np.courses.find((c) => c.code === 'XYZ1000').prereq, { groups: [['ABC0100']], all: true });
  assert.deepEqual(warnsOf(np, 'XYZ1000'), []);
  assert.equal(warnsOf(np, 'XYZ1001').length, 1);
  assert.match(warnsOf(np, 'XYZ1001')[0], /bpFOO-1/);
  const off = normalizeProgram(withPrereqs(['ABC0100, LEG0999']), { ...uasd, mergeUnsatisfiableGroups: false });
  assert.deepEqual(groupsOf(off, 'XYZ1000'), [['ABC0100'], ['LEG0999']]);
  assert.deepEqual(warnsOf(off, 'XYZ1000'), []);
});

test('the in-app importer applies the same repair', () => {
  const r = C.parseProgramsInput(JSON.stringify(withPrereqs(['ABC0100 / ABC0110, LEG0999'])));
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.deepEqual(groupsOf(r.programs[0], 'XYZ1000'), [['ABC0100', 'ABC0110', 'LEG0999']]);
});
