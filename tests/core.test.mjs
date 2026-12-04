import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/load-core.mjs';

const C = globalThis.PensumCore;
const programs = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));
const ctx = C.buildContext(programs);
const prog = (id) => programs.find((p) => p.id === id);
const codesOf = (rows) => rows.map((r) => r.code);
const entries = (codes, grade) => codes.map((code) => (grade == null ? { code } : { code, grade }));

// ---- equivalence -----------------------------------------------------

test('equivalence is symmetric: A lists B => both satisfy each other', () => {
  assert.ok(ctx.equivalent('DOP1000', 'OSI0310'));
  assert.ok(ctx.equivalent('OSI0310', 'DOP1000'));
  assert.ok(!ctx.equivalent('DOP1000', 'FIL0110'));
});

test('equivalence is not transitive: hub code LET0130 does not merge LET0110 and LET0120', () => {
  assert.ok(ctx.equivalent('LET0110', 'LET0130'));
  assert.ok(ctx.equivalent('LET0120', 'LET0130'));
  assert.ok(!ctx.equivalent('LET0110', 'LET0120'));
  const only110 = C.programStatus(ctx, 'P-LEMI', ['LET0110']);
  assert.equal(only110.rows.find((r) => r.code === 'LET0120').status, 'available'); // not passed
  const hub = C.programStatus(ctx, 'P-LEMI', ['LET0130']);
  assert.equal(hub.rows.find((r) => r.code === 'LET0110').status, 'passed');
  assert.equal(hub.rows.find((r) => r.code === 'LET0120').status, 'passed');
});

test('an equivalent code satisfies a course and prerequisite tokens', () => {
  // OSI0310 is listed as equivalent of DOP1000
  const st = C.programStatus(ctx, 'P-LEMI', ['OSI0310']);
  assert.equal(st.rows.find((r) => r.code === 'DOP1000').status, 'passed');
  // synthetic: prerequisite satisfied through an equivalent
  const mini = C.buildContext([{ id: 'X', courses: [
    { code: 'AAA0001', credits: 3, kind: 'required', semester: 1, equivalents: ['ZZZ0001'], prereq: { groups: [], all: false } },
    { code: 'AAA0002', credits: 3, kind: 'required', semester: 2, equivalents: [], prereq: { groups: [['AAA0001']], all: false } },
  ] }]);
  const s = C.programStatus(mini, 'X', ['ZZZ0001']);
  assert.equal(s.rows.find((r) => r.code === 'AAA0002').status, 'available');
});

// ---- passed / grades ---------------------------------------------------

test('grade handling: none = passed, below passing = not passed, threshold configurable', () => {
  const e = [{ code: 'A', grade: 69 }, { code: 'IDI-0230', grade: 70 }, { code: 'idi0240' }, { code: 'FIL0110', grade: 55 }];
  assert.deepEqual([...C.passedCodes(e, 70)].sort(), ['A', 'IDI0230', 'IDI0240'].filter((x) => x !== 'A').sort());
  assert.ok(C.passedCodes(e, 50).has('FIL0110'));
  assert.ok(!C.passedCodes(e, 71).has('IDI0230'));
});

// ---- availability ------------------------------------------------------

test('fresh LEMI student: first-semester and no-prereq courses available, others blocked', () => {
  const st = C.programStatus(ctx, 'P-LEMI', []);
  const lemi = prog('P-LEMI');
  const avail = new Set(codesOf(st.available));
  for (const c of lemi.courses.filter((x) => x.semester === 1 && x.kind === 'required')) {
    assert.ok(avail.has(c.code), c.code + ' should be available');
  }
  for (const c of lemi.courses.filter((x) => x.kind !== 'elective-slot' && x.prereq.groups.length === 0 && !x.prereq.all)) {
    assert.ok(avail.has(c.code), c.code + ' (no prereq) should be available');
  }
  assert.ok(!avail.has('IDI0240'));
  const blocked = st.blocked.find((r) => r.code === 'IDI0240');
  assert.ok(blocked.missingGroups.length > 0);
  assert.equal(st.passed.length, 0);
});

test('passing IDI0230 makes IDI0240 available', () => {
  const lemi = prog('P-LEMI');
  const c = lemi.courses.find((x) => x.code === 'IDI0240');
  assert.deepEqual(c.prereq.groups.flat().filter((t) => t === 'IDI0230').length, 1);
  const st = C.programStatus(ctx, 'P-LEMI', ['IDI0230']);
  assert.ok(codesOf(st.available).includes('IDI0240'));
  assert.ok(!codesOf(st.available).includes('IDI0230'));
});

test('OR groups: any token satisfies, AND groups all required', () => {
  const mini = C.buildContext([{ id: 'X', courses: ['A', 'B', 'C', 'D'].map((l, i) => ({
    code: 'AAA000' + (i + 1), credits: 3, kind: 'required', semester: 1, equivalents: [],
    prereq: i < 3 ? { groups: [], all: false } : { groups: [['AAA0001', 'AAA0002'], ['AAA0003']], all: false },
  })) }]);
  const code = (s) => s.rows.find((r) => r.code === 'AAA0004');
  assert.equal(code(C.programStatus(mini, 'X', ['AAA0002'])).status, 'blocked');
  assert.deepEqual(code(C.programStatus(mini, 'X', ['AAA0002'])).missingGroups, [['AAA0003']]);
  assert.equal(code(C.programStatus(mini, 'X', ['AAA0002', 'AAA0003'])).status, 'available');
  assert.equal(code(C.programStatus(mini, 'X', ['AAA0001', 'AAA0003'])).status, 'available');
});

test('formatMissing renders groups human-readable', () => {
  assert.equal(C.formatMissing([['IDI0240'], ['IDI1250', 'IDI1210']], false), 'requiere IDI0240 y (IDI1250 o IDI1210)');
  assert.match(C.formatMissing([], true), /todas las materias obligatorias/);
});

// ---- importance --------------------------------------------------------

test('importance: IDI0230 is among the top scores in LEMI, and ranking invariants hold', () => {
  const imp = C.computeImportance(ctx, 'P-LEMI');
  const ranked = [...imp.scores].sort((a, b) => b[1].score - a[1].score);
  assert.ok(ranked.slice(0, 3).map((x) => x[0]).includes('IDI0230'));
  const max = ranked[0][1].score;
  assert.equal(imp.scores.get(ranked[0][0]).tier, 'critical');
  const order = { terminal: 0, medium: 1, high: 2, critical: 3 };
  for (const [, a] of imp.scores) {
    assert.equal(a.tier === 'terminal', a.score === 0);
    for (const [, b] of imp.scores) if (a.score >= b.score) assert.ok(order[a.tier] >= order[b.tier]);
    assert.ok(a.children <= a.score);
    assert.ok(a.score <= max);
  }
  assert.ok([...imp.scores.values()].some((s) => s.tier === 'terminal'));
});

test('importance counts DISTINCT transitive descendants and ignores the thesis all-rule', () => {
  const mini = C.buildContext([{ id: 'X', courses: [
    { code: 'AAA0001', credits: 3, kind: 'required', semester: 1, equivalents: [], prereq: { groups: [], all: false } },
    { code: 'AAA0002', credits: 3, kind: 'required', semester: 2, equivalents: [], prereq: { groups: [['AAA0001']], all: false } },
    { code: 'AAA0003', credits: 3, kind: 'required', semester: 2, equivalents: [], prereq: { groups: [['AAA0001']], all: false } },
    { code: 'AAA0004', credits: 3, kind: 'required', semester: 3, equivalents: [], prereq: { groups: [['AAA0002', 'AAA0003']], all: false } },
    { code: 'AAA6000', credits: 3, kind: 'thesis', semester: 'thesis', equivalents: [], prereq: { groups: [], all: true } },
  ] }]);
  const s = C.computeImportance(mini, 'X').scores;
  assert.equal(s.get('AAA0001').score, 3); // 0002, 0003, 0004 (0004 counted once)
  assert.equal(s.get('AAA0001').children, 2);
  assert.equal(s.get('AAA0004').score, 0);
  assert.equal(s.get('AAA6000').score, 0);
  assert.deepEqual(C.descendantsOf(mini, 'X', 'AAA0001').sort(), ['AAA0002', 'AAA0003', 'AAA0004']);
});

test('available list is sorted by score desc, semester asc, code', () => {
  const st = C.programStatus(ctx, 'P-LEMI', []);
  for (let i = 1; i < st.available.length; i++) {
    const a = st.available[i - 1], b = st.available[i];
    const sa = typeof a.course.semester === 'number' ? a.course.semester : 99;
    const sb = typeof b.course.semester === 'number' ? b.course.semester : 99;
    assert.ok(a.score > b.score || (a.score === b.score && (sa < sb || (sa === sb && a.code <= b.code))));
  }
});

// ---- thesis rule and elective slots -----------------------------------

function lemiAllRequired() {
  return prog('P-LEMI').courses.filter((c) => c.kind === 'required').map((c) => c.code);
}
function lemiElectives(creditsNeeded) {
  const out = [];
  let sum = 0;
  for (const c of prog('P-LEMI').courses.filter((x) => x.kind === 'elective')) {
    if (sum >= creditsNeeded) break;
    if (out.some((o) => ctx.equivalent(o, c.code))) continue; // equivalent electives count once
    out.push(c.code); sum += c.credits;
  }
  return out;
}
function outsideCourses(n) {
  const lemiCodes = new Set(prog('P-LEMI').courses.map((c) => c.code));
  return prog('P-PSIC').courses.filter((c) => c.kind === 'required' && !lemiCodes.has(c.code) && !C.buildContext(programs).anyIn(c.code, lemiCodes)).slice(0, n).map((c) => c.code);
}

test('thesis (all rule): blocked until all required courses and elective slots are done', () => {
  const required = lemiAllRequired();
  let st = C.programStatus(ctx, 'P-LEMI', required);
  const th = () => st.rows.find((r) => r.code === 'IDI6000');
  assert.equal(th().status, 'blocked');
  assert.equal(th().missingAll, true);
  assert.deepEqual(th().missingGroups, []);
  assert.deepEqual(th().allDetail.slotsPending.sort(), ['IDIZ120', 'IDIZZ90']);

  st = C.programStatus(ctx, 'P-LEMI', [...required, ...lemiElectives(12), ...outsideCourses(2)]);
  assert.equal(st.allMet, true);
  assert.equal(th().status, 'available');

  st = C.programStatus(ctx, 'P-LEMI', [...required.slice(1), ...lemiElectives(12), ...outsideCourses(2)]);
  assert.equal(th().status, 'blocked');
  assert.deepEqual(th().allDetail.requiredPending, [required[0]]);
});

test('elective slots: language filled by passed electives, other-department by outside courses, capped', () => {
  const lang = lemiElectives(12);
  const outside = outsideCourses(3);
  const st = C.programStatus(ctx, 'P-LEMI', [...lang, ...outside]);
  const slot = (code) => st.slots.find((s) => s.code === code);
  assert.equal(slot('IDIZ120').slotType, 'language');
  assert.equal(slot('IDIZ120').filled, 12);
  assert.equal(slot('IDIZ120').total, 12);
  assert.equal(slot('IDIZZ90').filled, 6); // 3 outside courses x 3 credits, capped at 6
  const partial = C.programStatus(ctx, 'P-LEMI', lemiElectives(3).slice(0, 1));
  assert.equal(partial.slots.find((s) => s.code === 'IDIZ120').filled, 3);
  assert.equal(partial.slots.find((s) => s.code === 'IDIZZ90').filled, 0);
  // electives do not fill the other-department slot; outside courses do not fill language
  const only = C.programStatus(ctx, 'P-LEMI', outside);
  assert.equal(only.slots.find((s) => s.code === 'IDIZ120').filled, 0);
});

test('passed outside course with unknown credits is flagged as assumed', () => {
  const st = C.programStatus(ctx, 'P-LEMI', ['ZZZ9999']);
  assert.deepEqual(st.assumedCredits, ['ZZZ9999']);
  assert.equal(st.slots.find((s) => s.code === 'IDIZZ90').filled, C.ASSUMED_OTHER_CREDITS);
  const explicit = C.programStatus(ctx, 'P-LEMI', ['ZZZ9999'], { creditsByCode: { ZZZ9999: 2 } });
  assert.equal(explicit.slots.find((s) => s.code === 'IDIZZ90').filled, 2);
  assert.deepEqual(explicit.assumedCredits, []);
});

test('credits summary counts required, thesis and filled slot credits', () => {
  const st = C.programStatus(ctx, 'P-LEMI', ['DOP1000', ...lemiElectives(3).slice(0, 1)]);
  assert.equal(st.credits.total, 169 + 5 + 12 + 6);
  assert.equal(st.credits.passed, 1 + 3);
  assert.equal(st.credits.requiredPassed, 1);
});

// ---- convalidation -----------------------------------------------------

const SHARED = 'DOP1000 EFS0110 FIL0110 LET0110 SOC0110 BIO0140 FIS0140 HIS0110 LET0120 MAT0140 QUI0140 FIL1240 PSI2350'.split(' ');

test('convalidation LEMI -> PSIC credits the 13 shared codes', () => {
  const r = C.convalidate(ctx, { completed: entries(SHARED, 80) }, { sourceProgramId: 'P-LEMI', targetProgramId: 'P-PSIC' });
  assert.deepEqual(r.convalidated.map((x) => x.target.code).sort(), [...SHARED].sort());
  const dop = r.convalidated.find((x) => x.target.code === 'DOP1000');
  assert.equal(dop.source.grade, 80);
  assert.equal(dop.source.name, 'Orientación Institucional');
  assert.equal(r.totalRequiredCredits, 163);
  assert.equal(r.convalidatedCredits, r.convalidated.reduce((a, x) => a + x.target.credits, 0));
  assert.equal(r.percentage, Math.round((r.convalidatedCredits / 163) * 1000) / 10);
  assert.equal(r.pending.length, prog('P-PSIC').courses.filter((c) => c.kind === 'required' || c.kind === 'thesis').length - 13);
  assert.deepEqual(r.nonTransferring, []);
  assert.ok(r.available.length > 0);
  assert.ok(codesOf(r.available).every((c) => !SHARED.includes(c)));
});

test('convalidation: failing grades are excluded; non-transferring go to other-department slot', () => {
  const rec = { completed: [...entries(SHARED.slice(0, 5).filter((c) => c !== 'FIL0110'), 80), { code: 'FIL0110', grade: 60 }, ...entries(['IDI0230'], 90)] };
  const r = C.convalidate(ctx, rec, { sourceProgramId: 'P-LEMI', targetProgramId: 'P-PSIC', passingGrade: 70 });
  assert.ok(!r.convalidated.some((x) => x.target.code === 'FIL0110'));
  assert.deepEqual(r.failed.map((f) => f.code), ['FIL0110']);
  assert.ok(r.convalidated.some((x) => x.target.code === 'DOP1000'));
  assert.deepEqual(r.nonTransferring.map((x) => x.code), ['IDI0230']);
  // lowering the passing grade changes the result
  const r2 = C.convalidate(ctx, rec, { targetProgramId: 'P-PSIC', passingGrade: 55 });
  assert.ok(r2.convalidated.some((x) => x.target.code === 'FIL0110'));
});

test('convalidation LEMI -> LEMF fills language slot with electives and reports slots', () => {
  const r = C.convalidate(ctx, { completed: entries(['HIS1130', 'ART1130', 'DOP1000'], 90) }, { targetProgramId: 'P-LEMF' });
  assert.ok(r.convalidated.some((x) => x.target.kind === 'elective'));
  const lang = r.slots.find((s) => s.slotType === 'language');
  assert.ok(lang.filled > 0);
});

test('convalidation matches via equivalents', () => {
  const r = C.convalidate(ctx, { completed: entries(['OSI0310'], 88) }, { targetProgramId: 'P-PSIC' });
  const dop = r.convalidated.find((x) => x.target.code === 'DOP1000');
  assert.ok(dop);
  assert.equal(dop.exact, false);
  assert.equal(dop.source.code, 'OSI0310');
});

// ---- sections ----------------------------------------------------------

const goodSection = (over) => ({
  courseCode: 'IDI-0230', section: '01', nrc: '12345', professor: 'X', campus: 'Sede Central', modality: 'presencial', capacity: 30,
  meetings: [{ day: 'LU', start: '08:00', end: '10:00', room: 'A1' }], ...over,
});

test('normalizeSections: valid file normalizes codes; bad rows reported without throwing', () => {
  const doc = {
    schema: 'pensum-comparator/sections@1', university: 'UASD', term: '2027-1',
    sections: [
      goodSection(),
      goodSection({ courseCode: 'bad' }),
      goodSection({ section: '02', meetings: [{ day: 'XX', start: '08:00', end: '09:00' }] }),
      goodSection({ section: '03', meetings: [{ day: 'MA', start: '10:00', end: '09:00' }] }),
      goodSection({ section: '04', meetings: [{ day: 'MA', start: '8am', end: '9:00' }] }),
      goodSection({ section: '05', capacity: -1 }),
      goodSection({ section: '06', meetings: 'nope' }),
      goodSection(), // duplicate id
      null,
      goodSection({ section: '07', meetings: [{ day: 'ma', start: '9:00', end: '10:30' }] }),
    ],
  };
  const r = C.normalizeSections(doc);
  assert.deepEqual(r.sections.map((s) => s.id), ['IDI0230-01', 'IDI0230-07']);
  assert.equal(r.sections[1].meetings[0].start, '09:00');
  assert.equal(r.sections[1].meetings[0].day, 'MA');
  assert.deepEqual(r.errors.map((e) => e.row), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(r.term, '2027-1');
});

test('normalizeSections: invalid JSON and wrong shape never throw', () => {
  assert.equal(C.normalizeSections('{nope').errors.length, 1);
  assert.equal(C.normalizeSections({ foo: 1 }).errors.length, 1);
  assert.equal(C.normalizeSections(JSON.stringify({ schema: 'x', sections: [] })).warnings.length, 1);
});

test('detectConflicts: overlap flagged, back-to-back and different days are not', () => {
  const n = (code, sec, day, start, end) => C.normalizeSections({ sections: [goodSection({ courseCode: code, section: sec, meetings: [{ day, start, end }] })] }).sections[0];
  const a = n('IDI0230', '01', 'LU', '08:00', '10:00');
  const overlap = n('IDI0240', '01', 'LU', '09:30', '10:00');
  const adjacent = n('FIL0110', '01', 'LU', '10:00', '12:00');
  const otherDay = n('SOC0110', '01', 'MA', '08:00', '10:00');
  const c = C.detectConflicts([a, overlap, adjacent, otherDay]);
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].courseA, c[0].courseB, c[0].day, c[0].start, c[0].end], ['IDI0230', 'IDI0240', 'LU', '09:30', '10:00']);
  assert.deepEqual(C.detectConflicts([a, adjacent, otherDay]), []);
});

test('planCredits sums credits once per course and reports unknown courses', () => {
  const s = (code) => ({ courseCode: code });
  const r = C.planCredits(ctx, [s('IDI0230'), s('IDI0240'), s('DOP1000'), s('ZZZ9999')]);
  const credit = (c) => prog('P-LEMI').courses.find((x) => x.code === c).credits;
  assert.equal(r.credits, credit('IDI0230') + credit('IDI0240') + credit('DOP1000'));
  assert.deepEqual(r.unknown, ['ZZZ9999']);
  assert.equal(C.planCredits(ctx, [s('DOP1000'), s('OSI0310')]).credits, credit('DOP1000'));
});

// ---- progress import ---------------------------------------------------

test('parseProgress tolerates unknown fields and reports unknown codes (kept)', () => {
  const doc = {
    schema: 'pensum-comparator/progress@1', university: 'UASD', programId: 'P-LEMI', passingGrade: 65, futureField: { a: 1 },
    completed: [{ code: 'IDI-0230', grade: 85, term: '2025-1', extra: true }, { code: 'ZZZ9999' }, 'FIL0110', { code: '??' }, { code: 'MAT0140', grade: 'abc' }, { code: 'IDI0230', grade: 90 }],
    plan: { term: '2027-1', sections: [{ courseCode: 'idi-0240', section: 1 }, { nope: 1 }] },
    interested: ['idi0240', 'IDI-0240'],
  };
  const r = C.parseProgress(JSON.stringify(doc), ctx);
  assert.equal(r.ok, true);
  assert.equal(r.progress.passingGrade, 65);
  assert.deepEqual(r.progress.completed.map((e) => e.code).sort(), ['FIL0110', 'IDI0230', 'MAT0140', 'ZZZ9999']);
  assert.equal(r.progress.completed.find((e) => e.code === 'IDI0230').grade, 90); // best grade kept
  // invalid grade: entry kept but flagged, never counted as passed (fail closed), warning surfaced
  const mat = r.progress.completed.find((e) => e.code === 'MAT0140');
  assert.equal(mat.grade, undefined);
  assert.equal(mat.invalid, true);
  assert.equal(mat.rawGrade, 'abc');
  assert.ok(!C.passedCodes(r.progress.completed, 70).has('MAT0140'));
  assert.ok(r.warnings.some((w) => /MAT0140/.test(w) && /no cuenta como aprobada/.test(w)));
  assert.deepEqual(r.unknownCodes, ['ZZZ9999']);
  assert.deepEqual(r.progress.plan, { term: '2027-1', sections: [{ courseCode: 'IDI0240', section: '1' }] });
  assert.deepEqual(r.progress.interested, ['IDI0240']);
  assert.ok(r.warnings.length >= 2);
  assert.equal('futureField' in r.progress, false);
});

test('parseProgress: invalid input never throws; empty doc gets defaults', () => {
  assert.equal(C.parseProgress('{').ok, false);
  assert.equal(C.parseProgress('[]').ok, false);
  const r = C.parseProgress({});
  assert.equal(r.ok, true);
  assert.equal(r.progress.passingGrade, 70);
  assert.deepEqual(r.progress.completed, []);
});

test('progress round-trips through JSON', () => {
  const p = C.emptyProgress('P-LEMI');
  p.completed.push({ code: 'IDI0230', grade: 85, term: '2025-1' });
  p.interested.push('IDI0240');
  const back = C.parseProgress(JSON.stringify(p), ctx);
  assert.deepEqual(back.progress, p);
  assert.deepEqual(back.warnings, []);
});

test('parsePaste: CODE [grade] with mixed separators, blanks and comments', () => {
  const text = 'IDI0230 85\nidi-0240\tx\n\n# comment\nFIL0110,90\nMAT0140;70\nSOC0110\nbad 10\nQUI0140 150\n';
  const r = C.parsePaste(text);
  assert.deepEqual(r.entries, [
    { code: 'IDI0230', grade: 85 }, { code: 'FIL0110', grade: 90 }, { code: 'MAT0140', grade: 70 }, { code: 'SOC0110' },
  ]);
  assert.deepEqual(r.errors.map((e) => e.line), [2, 8, 9]);
});

test('formatDate: valid dates render in es-DO; out-of-range months and days come back unchanged', () => {
  assert.equal(C.formatDate('2026-12-03'), '3 de diciembre de 2026');
  for (const bad of ['2026-13-01', '2026-00-10', '2026-02-30', 'not a date']) assert.equal(C.formatDate(bad), bad, bad);
});
