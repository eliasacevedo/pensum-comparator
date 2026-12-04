import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/load-core.mjs';

const C = globalThis.PensumCore;
const programs = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));
const ctx = C.buildContext(programs);
const lemi = ctx.byId.get('P-LEMI');

const exam = (over = {}) => ({
  schema: 'pensum-comparator/exam@1', id: 'ex-en', university: 'UASD', programIds: ['P-LEMI'], name: 'English placement',
  grants: [{ code: 'idi-0230' }, { code: 'IDI0240' }], requirements: 'Show up', source: { kind: 'user', note: 'mine' }, ...over,
});
const docWith = (over = {}) => ({ ...C.emptyProgress('P-LEMI', 'UASD'), ...over });

// ---- schema validation ------------------------------------------------------

test('built-in list is empty (no verified official source)', () => {
  assert.deepEqual(C.BUILTIN_EXAMS, []);
  assert.deepEqual(C.getExamDefs(), []);
});

test('validateExam normalizes codes and defaults', () => {
  const r = C.validateExam(exam(), ctx);
  assert.ok(r.ok, r.errors.join('; '));
  assert.deepEqual(r.exam.grants.map((g) => g.code), ['IDI0230', 'IDI0240']);
  assert.equal(r.exam.source.kind, 'user');
  assert.equal(r.exam.schema, C.EXAM_SCHEMA);
});

test('validateExam rejects bad shape with clear errors', () => {
  assert.equal(C.validateExam(null).ok, false);
  assert.match(C.validateExam(exam({ id: '' })).errors.join(), /Se requiere el id/);
  assert.match(C.validateExam(exam({ programIds: [] })).errors.join(), /programIds/);
  assert.match(C.validateExam(exam({ grants: [{ code: 'nope' }] })).errors.join(), /código de materia no válido/);
  assert.match(C.validateExam(exam({ grants: [] })).errors.join(), /al menos una materia/);
  assert.match(C.validateExam(exam({ maxAttempts: 0 })).errors.join(), /maxAttempts/);
  assert.match(C.validateExam(exam({ grants: [{ code: 'IDI0230', credits: -1 }] })).errors.join(), /créditos/);
});

test('validateExam reports codes that are not in the program and unknown programs as warnings', () => {
  const r = C.validateExam(exam({ grants: [{ code: 'IDI0230' }, { code: 'ZZZ9999' }, { code: 'EST2250' }], programIds: ['P-LEMI', 'P-NOPE'] }), ctx);
  assert.ok(r.ok);
  const w = r.warnings.join('\n');
  assert.match(w, /ZZZ9999 no es una materia conocida/);
  assert.match(w, /carrera desconocida "P-NOPE"/);
  assert.match(w, /EST2250 no forma parte de P-LEMI/);
});

test('validateExam: unknown source kind falls back to user; official without url warns', () => {
  assert.equal(C.validateExam(exam({ source: { kind: 'rumor' } })).exam.source.kind, 'user');
  const r = C.validateExam(exam({ source: { kind: 'official' } }));
  assert.match(r.warnings.join(), /debe citar una url/);
});

test('validateExams: duplicate ids keep the first and are reported', () => {
  const r = C.validateExams([exam(), exam({ name: 'Other' }), exam({ id: 'ok2' })], ctx);
  assert.deepEqual(r.exams.map((e) => e.id), ['ex-en', 'ok2']);
  assert.equal(r.exams[0].name, 'English placement');
  assert.match(r.errors.join(), /Id de examen duplicado "ex-en"/);
});

test('validateExam: levelRule bands are validated and sorted', () => {
  const bad = C.validateExam(exam({ grants: [], levelRule: { type: 'score-bands', bands: [{ min: 50, max: 40, grants: ['IDI0230'] }] } }));
  assert.match(bad.errors.join(), /max es menor que min/);
  const ok = C.validateExam(exam({ grants: [], levelRule: { type: 'score-bands', bands: [{ min: 80, grants: ['IDI0230', 'IDI0240'] }, { min: 50, max: 79, grants: ['IDI0230'] }] } }));
  assert.ok(ok.ok, ok.errors.join());
  assert.deepEqual(ok.exam.levelRule.bands.map((b) => b.min), [50, 80]);
});

// ---- applicability ----------------------------------------------------------

test('examAppliesTo: specific program ids and wildcard', () => {
  const a = C.validateExam(exam()).exam;
  const star = C.validateExam(exam({ programIds: ['P-LEMF', '*'] })).exam;
  assert.deepEqual(star.programIds, ['*']);
  assert.ok(C.examAppliesTo(a, 'P-LEMI'));
  assert.ok(!C.examAppliesTo(a, 'P-LEMF'));
  assert.ok(C.examAppliesTo(star, 'P-PSIC'));
});

test('exam not applicable to the program grants nothing and warns', () => {
  const defs = C.validateExams([exam({ programIds: ['P-LEMF'] })]).exams;
  const doc = docWith({ exams: [{ examId: 'ex-en' }] });
  assert.deepEqual(C.examEntries(lemi, doc, defs, ctx), []);
  assert.ok(C.examLimits(lemi, doc, defs, [], ctx).some((w) => w.kind === 'not-applicable'));
});

// ---- grants, score bands ----------------------------------------------------

test('examEntries: fixed grants become synthetic exam entries', () => {
  const defs = C.validateExams([exam()]).exams;
  const doc = docWith({ exams: [{ examId: 'ex-en', passedAt: '2026-11-01' }] });
  assert.deepEqual(C.examEntries(lemi, doc, defs, ctx), [
    { code: 'IDI0230', via: 'exam', source: 'exam', examId: 'ex-en' },
    { code: 'IDI0240', via: 'exam', source: 'exam', examId: 'ex-en' },
  ]);
});

test('examEntries: an exam that was not passed grants nothing; unknown examId is ignored', () => {
  const defs = C.validateExams([exam()]).exams;
  assert.deepEqual(C.examEntries(lemi, docWith(), defs, ctx), []);
  assert.deepEqual(C.examEntries(lemi, docWith({ exams: [{ examId: 'ghost' }] }), defs, ctx), []);
  assert.ok(C.examLimits(lemi, docWith({ exams: [{ examId: 'ghost' }] }), defs, [], ctx).some((w) => w.kind === 'unknown-exam'));
});

const banded = () => C.validateExams([exam({ id: 'place', grants: [], levelRule: { type: 'score-bands', bands: [
  { min: 0, max: 49, grants: [] }, { min: 50, max: 79, grants: ['IDI0230'] }, { min: 80, grants: ['IDI0230', 'IDI0240'] },
] } })]).exams;

test('score bands: the score decides how many courses are exempted', () => {
  const codes = (score) => C.examEntries(lemi, docWith({ exams: [{ examId: 'place', score }] }), banded(), ctx).map((e) => e.code);
  assert.deepEqual(codes(30), []);
  assert.deepEqual(codes(50), ['IDI0230']);
  assert.deepEqual(codes(79), ['IDI0230']);
  assert.deepEqual(codes(80), ['IDI0230', 'IDI0240']);
  assert.deepEqual(codes(100), ['IDI0230', 'IDI0240']);
});

test('score bands: without a score nothing is granted and an info note asks for it', () => {
  const doc = docWith({ exams: [{ examId: 'place' }] });
  assert.deepEqual(C.examEntries(lemi, doc, banded(), ctx), []);
  assert.ok(C.examLimits(lemi, doc, banded(), [], ctx).some((w) => w.kind === 'score-missing'));
});

// ---- dedupe and equivalence -------------------------------------------------

test('real passed entry wins over the exam grant', () => {
  const defs = C.validateExams([exam()]).exams;
  const doc = docWith({ completed: [{ code: 'IDI0230', grade: 90 }], exams: [{ examId: 'ex-en' }] });
  assert.deepEqual(C.examEntries(lemi, doc, defs, ctx).map((e) => e.code), ['IDI0240']);
  assert.ok(C.examLimits(lemi, doc, defs, undefined, ctx).some((w) => w.kind === 'already-passed'));
});

test('a failing real grade does not block the exam grant', () => {
  const defs = C.validateExams([exam()]).exams;
  const doc = docWith({ completed: [{ code: 'IDI0230', grade: 40 }], exams: [{ examId: 'ex-en' }] });
  assert.ok(C.examEntries(lemi, doc, defs, ctx).some((e) => e.code === 'IDI0230'));
});

test('two exams granting the same course: first wins, warning is raised', () => {
  const defs = C.validateExams([exam(), exam({ id: 'ex2', name: 'Second', grants: [{ code: 'IDI0240' }, { code: 'IDI1250' }] })]).exams;
  const doc = docWith({ exams: [{ examId: 'ex-en' }, { examId: 'ex2' }] });
  const entries = C.examEntries(lemi, doc, defs, ctx);
  assert.deepEqual(entries.map((e) => [e.code, e.examId]), [['IDI0230', 'ex-en'], ['IDI0240', 'ex-en'], ['IDI1250', 'ex2']]);
  const w = C.examLimits(lemi, doc, defs, entries, ctx).find((x) => x.kind === 'granted-twice');
  assert.match(w.message, /IDI0240/);
});

test('equivalence: a granted code maps to the program course it is equivalent to', () => {
  const program = { id: 'T', courses: [{ code: 'AAA0001', name: 'A', credits: 3, kind: 'required', equivalents: ['HUB0001'], prereq: { groups: [], all: false } }] };
  const cx = C.buildContext([program]);
  const defs = C.validateExams([exam({ programIds: ['T'], grants: [{ code: 'HUB0001' }, { code: 'QQQ0001' }] })]).exams;
  const doc = { ...C.emptyProgress('T'), exams: [{ examId: 'ex-en' }] };
  assert.deepEqual(C.examEntries(program, doc, defs, cx).map((e) => e.code), ['AAA0001']);
  // a real pass of the equivalent hub code also wins
  const doc2 = { ...doc, completed: [{ code: 'HUB0001' }] };
  assert.deepEqual(C.examEntries(program, doc2, defs, cx), []);
});

// ---- limits -----------------------------------------------------------------

test('limits: usage info when under the 49% cap, citing DVET as external-only', () => {
  const defs = C.validateExams([exam()]).exams;
  const w = C.examLimits(lemi, docWith({ exams: [{ examId: 'ex-en' }] }), defs, undefined, ctx);
  const u = w.find((x) => x.kind === 'cap-usage');
  assert.ok(u);
  assert.match(u.message, /puede no aplicar a los exámenes internos/);
  assert.ok(!w.some((x) => x.kind === 'cap'));
});

test('limits: exceeding 49% of the pensum credits warns', () => {
  const required = lemi.courses.filter((c) => c.kind !== 'elective-slot' && c.kind !== 'elective');
  const total = lemi.courses.filter((c) => c.kind !== 'elective').reduce((a, c) => a + c.credits, 0); // pensum credits incl. slots
  const cap = Math.floor(total * 0.49);
  let acc = 0;
  const grants = [];
  for (const c of required) { grants.push({ code: c.code }); acc += c.credits; if (acc > cap) break; }
  const defs = C.validateExams([exam({ grants })]).exams;
  const doc = docWith({ exams: [{ examId: 'ex-en' }] });
  const w = C.examLimits(lemi, doc, defs, undefined, ctx);
  const warn = w.find((x) => x.kind === 'cap');
  assert.ok(warn, JSON.stringify(w));
  assert.match(warn.message, new RegExp(' de ' + total));
  assert.match(warn.message, /DVET/);
});

test('limits: other convalidations count toward the cap together with exams', () => {
  const required = lemi.courses.filter((c) => c.kind === 'required');
  const total = lemi.courses.filter((c) => c.kind !== 'elective').reduce((a, c) => a + c.credits, 0); // pensum credits incl. slots
  const cap = Math.floor(total * 0.49);
  const defs = C.validateExams([exam({ grants: [{ code: 'IDI0230' }] })]).exams; // 6 cr
  const conv = []; let acc = 0;
  for (const c of required.filter((x) => x.code !== 'IDI0230')) { conv.push({ code: c.code, via: 'convalidation' }); acc += c.credits; if (acc + 6 > cap) break; }
  const doc = docWith({ completed: conv, exams: [{ examId: 'ex-en' }] });
  assert.ok(C.examLimits(lemi, doc, defs, undefined, ctx).some((x) => x.kind === 'cap'));
});

// ---- availability -----------------------------------------------------------

test('availability: a user exam granting IDI0230+IDI0240 makes IDI1250 available', () => {
  const defs = C.validateExams([exam()]).exams;
  const doc = docWith({ exams: [{ examId: 'ex-en' }] });
  const before = C.programStatus(ctx, 'P-LEMI', C.passedCodes(doc.completed, doc.passingGrade));
  assert.ok(!before.available.some((r) => r.code === 'IDI1250'));
  const r = C.statusWithExams(ctx, 'P-LEMI', doc, defs);
  assert.ok(r.status.available.some((x) => x.code === 'IDI1250'));
  assert.ok(r.newlyAvailable.some((x) => x.code === 'IDI1250'));
  assert.ok(r.status.passed.some((x) => x.code === 'IDI0230'));
});

test('exam credits count toward credits but exam entries carry no grade', () => {
  const defs = C.validateExams([exam()]).exams;
  const doc = docWith({ exams: [{ examId: 'ex-en' }] });
  const r = C.statusWithExams(ctx, 'P-LEMI', doc, defs);
  assert.equal(r.status.credits.passed - r.base.credits.passed, 12);
  assert.ok(C.examEntries(lemi, doc, defs, ctx).every((e) => e.grade === undefined));
});

test('effectiveCompleted and the active registry (base hook shape)', () => {
  C.setExamDefs([exam()]);
  const doc = docWith({ completed: [{ code: 'MAT0140', grade: 80 }], exams: [{ examId: 'ex-en' }] });
  const eff = C.effectiveCompleted(lemi, doc, undefined, ctx);
  assert.equal(eff.length, 3);
  assert.deepEqual(eff[0], { code: 'MAT0140', grade: 80 });
  C.setExamDefs([]);
  assert.deepEqual(C.examEntries(lemi, doc, undefined, ctx), []);
});

// ---- doc editing ------------------------------------------------------------

test('setExamPassed / clearExamPassed', () => {
  const doc = docWith();
  C.setExamPassed(doc, 'ex-en', { passedAt: '2026-11-01', score: '85' });
  C.setExamPassed(doc, 'ex-en', { score: 90 });
  assert.deepEqual(doc.exams, [{ examId: 'ex-en', score: 90 }]);
  C.setExamPassed(doc, 'x', { score: 'abc' });
  assert.deepEqual(doc.exams[1], { examId: 'x' });
  C.clearExamPassed(doc, 'ex-en');
  assert.deepEqual(doc.exams.map((e) => e.examId), ['x']);
});

// ---- import / export --------------------------------------------------------

test('export/import round-trip', () => {
  const defs = C.validateExams([exam(), exam({ id: 'place', grants: [], levelRule: banded()[0].levelRule, source: { kind: 'student-reported', url: 'https://example.org', note: 'heard' } })]).exams;
  const file = C.serializeExams(defs);
  assert.equal(file.schema, 'pensum-comparator/exams@1');
  const back = C.parseExamsFile(JSON.stringify(file), ctx);
  assert.ok(back.ok);
  assert.deepEqual(back.exams, defs);
  assert.deepEqual(back.errors, []);
});

test('import rejects wrong schema / bad JSON and keeps valid entries of a mixed file', () => {
  assert.equal(C.parseExamsFile('{', ctx).ok, false);
  assert.equal(C.parseExamsFile(JSON.stringify({ schema: 'x', exams: [] }), ctx).ok, false);
  const mixed = C.parseExamsFile(JSON.stringify({ schema: 'pensum-comparator/exams@1', exams: [exam(), { id: 'bad' }] }), ctx);
  assert.equal(mixed.exams.length, 1);
  assert.ok(mixed.errors.length > 0);
});

test('mergeExams: incoming replaces the same id and reports it', () => {
  const a = C.validateExams([exam()]).exams;
  const b = C.validateExams([exam({ name: 'New name' }), exam({ id: 'other' })]).exams;
  const r = C.mergeExams(a, b);
  assert.deepEqual(r.replaced, ['ex-en']);
  assert.equal(r.exams.find((e) => e.id === 'ex-en').name, 'New name');
  assert.equal(r.exams.length, 2);
});

test('band text helpers round-trip', () => {
  const text = '0-49: \n50-79: IDI0230\n80+: IDI0230, IDI0240';
  const r = C.parseBandsText(text);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.bands, [{ min: 0, max: 49, grants: [] }, { min: 50, max: 79, grants: ['IDI0230'] }, { min: 80, grants: ['IDI0230', 'IDI0240'] }]);
  assert.equal(C.formatBandsText({ bands: r.bands }), '0-49: \n50-79: IDI0230\n80+: IDI0230, IDI0240');
  assert.equal(C.parseBandsText('garbage').errors.length, 1);
});
