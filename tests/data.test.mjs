import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/load-core.mjs';

const programs = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));

test('programs.json is single-encoded and has the three programs', () => {
  assert.ok(Array.isArray(programs));
  assert.deepEqual(programs.map((p) => p.id), ['P-LEMF', 'P-LEMI', 'P-PSIC']);
});

test('every course has a parsed prereq, raw string kept, and valid tokens only', () => {
  for (const p of programs) {
    for (const c of p.courses) {
      assert.equal(typeof c.prereqRaw, 'string');
      assert.ok(Array.isArray(c.prereq.groups));
      assert.ok(Array.isArray(c.warnings));
      for (const g of c.prereq.groups) {
        assert.ok(g.length > 0);
        for (const t of g) assert.match(t, /^[A-Z]{3}\d{4}$/);
      }
    }
  }
});

test('elective slots carry a slotType', () => {
  for (const p of programs) {
    for (const c of p.courses.filter((x) => x.kind === 'elective-slot')) {
      assert.ok(['language', 'other-department', 'generic'].includes(c.slotType), c.code);
    }
  }
  const lemi = programs.find((p) => p.id === 'P-LEMI');
  assert.equal(lemi.courses.find((c) => c.code === 'IDIZ120').slotType, 'language');
  assert.equal(lemi.courses.find((c) => c.code === 'IDIZZ90').slotType, 'other-department');
});

test('thesis in LEMI has the all rule; the bp token warning is kept', () => {
  const lemi = programs.find((p) => p.id === 'P-LEMI');
  assert.equal(lemi.courses.find((c) => c.code === 'IDI6000').prereq.all, true);
  const psi = lemi.courses.find((c) => c.code === 'PSI2350');
  assert.equal(psi.warnings.length, 1);
});

test('no program has an unsatisfiable prerequisite group (legacy alternative split by a comma)', () => {
  const C = globalThis.PensumCore;
  for (const p of programs) {
    const known = new Set(p.courses.flatMap((c) => [c.code, ...c.equivalents]));
    for (const c of p.courses) {
      for (const g of c.prereq.groups) assert.ok(g.some((t) => known.has(t)), `${p.id} ${c.code}: group ${g.join('/')} is unsatisfiable`);
    }
  }
  // Courses that had none are untouched: groups equal the plain parse of prereqRaw, no repair warning.
  const adapter = C.getAdapter('UASD');
  for (const id of ['P-LEMI', 'P-LEMF']) {
    for (const c of programs.find((p) => p.id === id).courses) {
      assert.deepEqual(c.prereq.groups, adapter.parsePrereq(c.prereqRaw).groups, `${id} ${c.code}`);
      assert.ok(!c.warnings.some((w) => /no tiene ninguna materia en esta carrera/.test(w)), `${id} ${c.code}`);
    }
  }
});

test('P-PSIC: PSI1130 and BIO1300 become available once an in-program alternative is passed', () => {
  const C = globalThis.PensumCore;
  const ctx = C.buildContext(programs);
  const status = (passed, code) => C.programStatus(ctx, 'P-PSIC', passed).rows.find((r) => r.code === code).status;
  assert.equal(status([], 'PSI1130'), 'blocked');
  assert.equal(status(['BIO0140'], 'PSI1130'), 'available');
  assert.equal(status(['BIO0140'], 'BIO1300'), 'blocked'); // still needs the QUI group
  assert.equal(status(['BIO0140', 'QUI0140'], 'BIO1300'), 'available');
  const psic = programs.find((p) => p.id === 'P-PSIC');
  const psi1130 = psic.courses.find((c) => c.code === 'PSI1130');
  assert.deepEqual(psi1130.prereq.groups, [['BIO0110', 'BIO0140', 'BIO0170', 'BIO0180']]);
  assert.equal(psi1130.warnings.length, 1);
  assert.equal(psi1130.prereqRaw, 'BIO0110 / BIO0140 / BIO0170, BIO0180');
});
