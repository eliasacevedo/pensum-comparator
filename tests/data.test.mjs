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
