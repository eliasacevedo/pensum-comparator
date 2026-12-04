// Official exams (data/uasd/exams.json), exam@2 fields, chain / minScore gating, sessions, built-ins in the UI and the build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import '../scripts/load-core.mjs';
import { build, builtinExams } from '../scripts/build.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const C = globalThis.PensumCore;
const programs = JSON.parse(readFileSync(join(root, 'data/uasd/programs.json'), 'utf8'));
const ctx = C.buildContext(programs);
const file = JSON.parse(readFileSync(join(root, 'data/uasd/exams.json'), 'utf8'));
const official = C.validateExams(file.exams, ctx);
const defs = official.exams;
const ids = (...levels) => levels.map((l) => 'uasd-lm-' + l);
const docWith = (passed, score = 90, programId = 'P-LEMI') => ({
  ...C.emptyProgress(programId, 'UASD'),
  exams: passed.map((examId) => (score === null ? { examId } : { examId, score })),
});
const sim = (doc, programId = 'P-LEMI') => C.statusWithExams(ctx, programId, doc, defs);
const codes = (r) => r.entries.map((e) => e.code);
const TRUST = { trustedIds: new Set(defs.map((e) => e.id)) }; // what the UI registers for the unmodified built-ins

// ---- data file --------------------------------------------------------------

test('data/uasd/exams.json validates: six official exams, no errors or warnings', () => {
  assert.equal(file.schema, 'pensum-comparator/exams@1');
  assert.equal(defs.length, 6);
  assert.deepEqual(official.errors, []);
  assert.deepEqual(official.warnings, []);
  assert.deepEqual(defs.map((e) => e.id), ids('en-1-2', 'en-3-4', 'en-5-6', 'fr-1-2', 'fr-3-4', 'fr-5-6'));
  for (const e of defs) {
    assert.equal(e.schema, C.EXAM_SCHEMA);
    assert.deepEqual(e.programIds, ['P-LEMI', 'P-LEMF']);
    assert.equal(e.minScore, 85);
    assert.deepEqual(e.fee, { amount: 200, currency: 'DOP', per: 'exam' });
    assert.equal(e.contact.email, 'escidiomas@uasd.edu.do');
    assert.equal(e.mappingConfidence, 'inferred');
    assert.match(e.mappingNote, /Confirma con la Escuela de Idiomas/);
    assert.equal(e.source.kind, 'official');
    assert.equal(e.source.verifiedAt, '2026-12-03');
    assert.ok(existsSync(join(root, e.source.file)), 'source image is in the repo');
    assert.deepEqual(e.deadlines.map((d) => [d.kind, d.date]), [['payment-authorization', '2026-10-02']]);
    assert.equal(e.sessions[0].time, '10:00');
    assert.equal(e.sessions[0].place, 'Facultad de Humanidades');
  }
  assert.deepEqual(defs.map((e) => e.sessions[0].date), ['2026-10-06', '2026-10-07', '2026-10-08', '2026-10-13', '2026-10-14', '2026-10-15']);
  assert.deepEqual(defs.map((e) => e.requiresExams || null), [null, ids('en-1-2'), ids('en-3-4'), null, ids('fr-1-2'), ids('fr-3-4')]);
});

// ---- schema -----------------------------------------------------------------

const base = (over = {}) => ({ id: 'x', name: 'X', programIds: ['P-LEMI'], grants: [{ code: 'IDI0230' }], source: { kind: 'user' }, ...over });

test('exam@1 definitions still validate and normalize to exam@2; unknown schema is rejected', () => {
  const r = C.validateExam(base({ schema: 'pensum-comparator/exam@1' }), ctx);
  assert.ok(r.ok);
  assert.equal(r.exam.schema, 'pensum-comparator/exam@2');
  assert.equal(r.exam.minScore, undefined);
  assert.match(C.validateExam(base({ schema: 'pensum-comparator/exam@9' })).errors.join(), /esquema no compatible/);
  // both file containers parse
  for (const schema of ['pensum-comparator/exams@1', 'pensum-comparator/exams@2']) {
    assert.ok(C.parseExamsFile(JSON.stringify({ schema, exams: [base()] }), ctx).ok);
  }
});

test('exam@2 field validation', () => {
  const errs = (over) => C.validateExam(base(over)).errors.join('\n');
  assert.match(errs({ minScore: -1 }), /minScore/);
  assert.match(errs({ minScore: 'abc' }), /minScore/);
  assert.match(errs({ requiresExams: 'a' }), /requiresExams debe ser una lista/);
  assert.match(errs({ requiresExams: ['x'] }), /no puede incluir el propio examen/);
  assert.match(errs({ eligibility: { blockedIfEnrolledIn: ['nope'] } }), /blockedIfEnrolledIn/);
  assert.match(errs({ sessions: [{ date: '2026-13-40' }] }), /sesión 1: date/);
  assert.match(errs({ sessions: [{ date: '2026-10-06', time: '25:00' }] }), /time debe tener el formato HH:MM/);
  assert.match(errs({ fee: { amount: -5 } }), /fee.amount/);
  assert.match(errs({ deadlines: [{ kind: '', date: '2026-10-02' }] }), /kind es obligatorio/);
  assert.match(errs({ deadlines: [{ kind: 'pay', date: 'soon' }] }), /fecha límite 1: date/);
  assert.match(errs({ contact: { email: 'not-an-email' } }), /contact.email/);
  const ok = C.validateExam(base({ minScore: '85', sessions: [{ date: '2026-10-07', time: '10:00' }, { date: '2026-10-06' }], mappingConfidence: 'guess', contact: { email: 'a@b.do' } }));
  assert.ok(ok.ok);
  assert.equal(ok.exam.minScore, 85);
  assert.deepEqual(ok.exam.sessions.map((s) => s.date), ['2026-10-06', '2026-10-07'], 'sessions sorted');
  assert.equal(ok.exam.mappingConfidence, undefined);
  assert.match(ok.warnings.join(), /mappingConfidence desconocido/);
});

test('validateExams warns on unknown required exams and cycles', () => {
  const r = C.validateExams([base({ id: 'a', requiresExams: ['zzz'] }), base({ id: 'b', requiresExams: ['c'] }), base({ id: 'c', requiresExams: ['b'] })]);
  const w = r.warnings.join('\n');
  assert.match(w, /requiere un examen desconocido "zzz"/);
  assert.match(w, /"b" forma parte de un ciclo de requiresExams/);
  // cyclic exams never grant (and never loop)
  const d = { ...C.emptyProgress('P-LEMI', 'UASD'), exams: [{ examId: 'b' }, { examId: 'c' }] };
  assert.deepEqual(C.examEntries(ctx.byId.get('P-LEMI'), d, r.exams, ctx), []);
});

// ---- gating -----------------------------------------------------------------

test('chain gating: 3-4 without 1-2 grants nothing and warns; with 1-2 both grant and IDI2230 becomes available', () => {
  const lemi = ctx.byId.get('P-LEMI');
  const locked = docWith(ids('en-3-4'));
  assert.deepEqual(codes(sim(locked)), []);
  const warn = C.examLimits(lemi, locked, defs, [], ctx).map((w) => w.message).join('\n');
  assert.match(warn, /requiere "Examen de ubicación de inglés, niveles 1-2 \(Lenguas Modernas\)" primero/);
  assert.equal(C.examState(defs[1], locked, defs).state, 'locked');

  const r = sim(docWith(ids('en-1-2', 'en-3-4')));
  assert.deepEqual(codes(r), ['IDI0230', 'IDI0240', 'IDI1250', 'IDI1260']);
  assert.ok(r.newlyAvailable.some((x) => x.code === 'IDI2230'), 'IDI2230 available after 3-4');
  // the 5-6 exam is locked until 3-4 passed (transitively 1-2)
  assert.equal(C.examState(defs[2], docWith(ids('en-1-2', 'en-5-6')), defs).state, 'locked');
  assert.deepEqual(codes(sim(docWith(ids('en-1-2', 'en-5-6')))), ['IDI0230', 'IDI0240']);
  // chains are per language
  assert.deepEqual(codes(sim(docWith(ids('en-1-2', 'fr-3-4')))), ['IDI0230', 'IDI0240']);
});

test('minScore gating: 84 is attempted (grants nothing, blocks the chain), 85 grants, no score grants with a warning', () => {
  const lemi = ctx.byId.get('P-LEMI');
  const low = docWith(ids('en-1-2'), 84);
  assert.equal(C.examState(defs[0], low, defs).state, 'attempted');
  assert.deepEqual(codes(sim(low)), []);
  assert.match(C.examLimits(lemi, low, defs, [], ctx).map((w) => w.message).join(), /el puntaje 84 está por debajo del mínimo de 85/);
  // a failed 1-2 keeps 3-4 locked even with a high 3-4 score
  const mixed = { ...docWith(ids('en-3-4'), 95), exams: [{ examId: ids('en-1-2')[0], score: 70 }, { examId: ids('en-3-4')[0], score: 95 }] };
  assert.deepEqual(codes(sim(mixed)), []);

  assert.deepEqual(codes(sim(docWith(ids('en-1-2'), 85))), ['IDI0230', 'IDI0240']);
  assert.deepEqual(codes(sim(docWith(ids('en-1-2'), 100))), ['IDI0230', 'IDI0240']);

  const none = docWith(ids('en-1-2'), null);
  assert.deepEqual(codes(sim(none)), ['IDI0230', 'IDI0240']);
  assert.equal(C.examState(defs[0], none, defs).scoreMissing, true);
  const w = C.examLimits(lemi, none, defs, undefined, ctx).filter((x) => x.kind === 'score-not-recorded');
  assert.equal(w.length, 1);
  assert.match(w[0].message, /sin puntaje registrado/);
});

test('exams without minScore / requiresExams behave as before (exam@1 compatibility)', () => {
  const legacy = C.validateExams([base({ id: 'old', grants: [{ code: 'IDI0240' }] })]).exams;
  const d = { ...C.emptyProgress('P-LEMI', 'UASD'), exams: [{ examId: 'old', score: 1 }] };
  assert.deepEqual(C.examEntries(ctx.byId.get('P-LEMI'), d, legacy, ctx).map((e) => e.code), ['IDI0240']);
});

// ---- grants on the real programs --------------------------------------------

test('LEMF: French chain grants the French sequence and unlocks the next level', () => {
  const r = sim(docWith(ids('fr-1-2', 'fr-3-4'), 88, 'P-LEMF'), 'P-LEMF');
  assert.deepEqual(codes(r), ['IDI0510', 'IDI0520', 'IDI1510', 'IDI1520']);
  assert.ok(r.status.passed.length >= 4);
});

test('LEMI: fr-5-6 grants IDI2510/IDI2520, which are electives and fill the language slot', () => {
  const none = sim(docWith([]));
  const slot0 = none.status.slots.find((s) => s.slotType === 'language');
  assert.equal(slot0.filled, 0);
  const r = sim(docWith(ids('fr-1-2', 'fr-3-4', 'fr-5-6')));
  assert.deepEqual(codes(r), ['IDI0510', 'IDI0520', 'IDI1510', 'IDI1520', 'IDI2510', 'IDI2520']);
  const slot = r.status.slots.find((s) => s.slotType === 'language');
  assert.deepEqual(slot.courses, ['IDI2510', 'IDI2520']);
  assert.equal(slot.filled, 10);
  assert.equal(r.status.credits.passed - none.status.credits.passed, 30);
});

test('LEMI en-5-6 grants IDI2230 and IDI2240 (required)', () => {
  const r = sim(docWith(ids('en-1-2', 'en-3-4', 'en-5-6')));
  assert.ok(codes(r).includes('IDI2230') && codes(r).includes('IDI2240'));
});

test('enrollmentConflicts is advisory and reads the plan and the interest list', () => {
  const d = docWith([]);
  assert.deepEqual(C.enrollmentConflicts(defs[0], d), []);
  d.interested = ['IDI0230'];
  d.plan.sections = [{ courseCode: 'IDI0240' }];
  assert.deepEqual(C.enrollmentConflicts(defs[0], d), ['IDI0230', 'IDI0240']);
  assert.deepEqual(C.enrollmentConflicts(defs[3], d), []);
});

// ---- sessions ---------------------------------------------------------------

test('isPast / upcomingSessions use an injectable today (day granularity)', () => {
  const s = defs[0].sessions[0]; // 2026-10-06
  assert.equal(C.isPast(s, '2026-10-05'), false);
  assert.equal(C.isPast(s, '2026-10-06'), false, 'the day itself is not past');
  assert.equal(C.isPast(s, '2026-10-07'), true);
  assert.equal(C.isPast(s, new Date(2026, 11, 3)), true);
  assert.equal(C.isPast(s, new Date(2026, 9, 6, 23, 59)), false);
  assert.deepEqual(C.upcomingSessions(defs, '2026-12-03'), []);
  const mid = C.upcomingSessions(defs, '2026-10-08');
  assert.deepEqual(mid.map((u) => u.exam.id), ids('en-5-6', 'fr-1-2', 'fr-3-4', 'fr-5-6'), 'sorted by date');
  assert.equal(mid[0].session.date, '2026-10-08');
  assert.equal(C.upcomingSessions(defs, '2026-01-01').length, 6);
  assert.deepEqual(C.upcomingSessions([], '2026-01-01'), []);
  // a new convocatoria is just another session
  const next = C.validateExams([{ ...file.exams[0], sessions: [...file.exams[0].sessions, { date: '2027-03-02', time: '10:00' }] }]).exams;
  assert.deepEqual(C.upcomingSessions(next, '2026-12-03').map((u) => u.session.date), ['2027-03-02']);
});

// ---- built-ins in the UI module ---------------------------------------------

function fakeStorage() {
  const m = new Map();
  const s = { fail: false, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem(k, v) { if (s.fail) throw new Error('quota'); m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, keys: () => [...m.keys()] };
  return s;
}
globalThis.localStorage = fakeStorage();
globalThis.PENSUM_EXAMS = file.exams; // what the build inlines
for (const f of ['dom.js', 'registry.js', 'exams.js']) await import(pathToFileURL(join(root, 'src/ui', f)).href);
const X = globalThis.PensumUI.exams;

test('built-ins come from window.PENSUM_EXAMS and register with the core; user list stays separate', () => {
  globalThis.localStorage = fakeStorage();
  X.configure({ builtins: file.exams });
  X.load();
  assert.equal(X.builtins().length, 6);
  assert.deepEqual(X.list(), []);
  assert.equal(X.all().length, 6);
  assert.equal(C.getExamDefs().length, 6);
  assert.ok(X.isBuiltinId('uasd-lm-en-1-2'));
  assert.deepEqual(X.problems, []);
  // user-only definitions are added after the built-ins
  const mine = { ...base({ id: 'mine', name: 'Mine' }), schema: C.EXAM_SCHEMA };
  assert.equal(X.save([mine]), true);
  assert.deepEqual(X.all().map((e) => e.id).slice(-1), ['mine']);
  assert.equal(C.getExamDefs().length, 7);
  assert.deepEqual(JSON.parse(localStorage.getItem(X.KEY)).exams.map((e) => e.id), ['mine'], 'built-ins are never persisted');
});

test('a user definition with the same id overrides the built-in; restore brings the official one back', () => {
  globalThis.localStorage = fakeStorage();
  X.configure({ builtins: file.exams });
  X.load();
  const copy = { ...file.exams[0], name: 'My edit', source: { kind: 'user' } };
  assert.equal(X.save([copy]), true);
  assert.equal(X.all().length, 6, 'override, not a duplicate');
  assert.equal(X.all()[0].name, 'My edit');
  assert.equal(C.getExamDefs()[0].name, 'My edit');
  assert.equal(X.restore('uasd-lm-en-1-2'), true);
  assert.equal(X.all()[0].source.kind, 'official');
  assert.deepEqual(X.list(), []);
  assert.equal(X.restore('mine'), false, 'only built-ins can be restored');
});

test('hiding is per program, only for built-ins, and keeps granting for recorded passes', () => {
  globalThis.localStorage = fakeStorage();
  X.configure({ builtins: file.exams });
  X.load();
  assert.equal(X.setHidden('P-LEMI', 'uasd-lm-fr-5-6', true), true);
  assert.deepEqual(X.hidden('P-LEMI'), ['uasd-lm-fr-5-6']);
  assert.deepEqual(X.hidden('P-LEMF'), []);
  assert.equal(X.setHidden('P-LEMI', 'not-builtin', true), false);
  assert.equal(X.all().length, 6, 'hidden exams stay in the registry');
  const d = docWith(ids('fr-1-2', 'fr-3-4', 'fr-5-6'));
  assert.ok(codes({ entries: C.examEntries(ctx.byId.get('P-LEMI'), d, C.getExamDefs(), ctx) }).includes('IDI2520'));
  assert.equal(X.setHidden('P-LEMI', 'uasd-lm-fr-5-6', false), true);
  assert.deepEqual(X.hidden('P-LEMI'), []);
  assert.equal(JSON.parse(localStorage.getItem(X.HIDDEN_KEY)).constructor, Object);
  localStorage.setItem(X.HIDDEN_KEY, '{nope');
  assert.deepEqual(X.hidden('P-LEMI'), [], 'corrupt hidden state is ignored');
  localStorage.fail = true;
  assert.equal(X.setHidden('P-LEMI', 'uasd-lm-fr-5-6', true), false);
});

test('invalid built-ins are dropped, never thrown', () => {
  globalThis.localStorage = fakeStorage();
  X.configure({ builtins: [{ id: 'bad' }, file.exams[0]] });
  assert.deepEqual(X.builtins().map((e) => e.id), ['uasd-lm-en-1-2']);
  X.configure({ builtins: file.exams });
});

// ---- build ------------------------------------------------------------------

test('build inlines data/*/exams.json as window.PENSUM_EXAMS', () => {
  assert.deepEqual(builtinExams().map((e) => e.id), file.exams.map((e) => e.id));
  const html = build();
  const m = /window\.PENSUM_EXAMS = (\[.*?\]);\n/s.exec(html);
  assert.ok(m, 'PENSUM_EXAMS is inlined');
  const inlined = JSON.parse(m[1]);
  assert.equal(inlined.length, 6);
  assert.deepEqual(inlined.map((e) => e.id), file.exams.map((e) => e.id));
  assert.ok(html.indexOf('window.PENSUM_EXAMS') < html.indexOf('PensumUI.exams ='), 'data comes before the UI module');
  assert.ok(!/<\/script/i.test(m[1]), 'cannot close the script element');
  assert.ok(html.length < 1_500_000, 'the source image is not inlined');
});

// ---- 49% rule exemption for internal (official, same-university) exams ------

test('limits: official internal exams skip the 49% cap and show only the info note', () => {
  const lemi = ctx.byId.get('P-LEMI');
  const w = C.examLimits(lemi, docWith(ids('en-1-2'), 90), defs, undefined, ctx, TRUST);
  assert.ok(!w.some((x) => x.kind === 'cap' || x.kind === 'cap-usage'), JSON.stringify(w));
  const note = w.filter((x) => x.kind === 'internal-exempt');
  assert.equal(note.length, 1);
  assert.equal(note[0].level, 'info');
  assert.match(note[0].message, /Exámenes internos de UASD; no se aplica el tope de 49% de convalidación externa/);
});

test('limits: internal exams never trip the cap warning even with every official exam passed', () => {
  const lemi = ctx.byId.get('P-LEMI');
  const w = C.examLimits(lemi, docWith(ids('en-1-2', 'en-3-4', 'en-5-6', 'fr-1-2', 'fr-3-4', 'fr-5-6'), 95), defs, undefined, ctx, TRUST);
  assert.ok(!w.some((x) => x.kind === 'cap'));
});

test('limits: a user-defined exam still counts toward the 49% cap, and mixed lists keep both messages', () => {
  const lemi = ctx.byId.get('P-LEMI');
  const user = C.validateExams([{ schema: C.EXAM_SCHEMA, id: 'mine', university: 'UASD', programIds: ['P-LEMI'], name: 'Mine', grants: [{ code: 'FIL0110' }], source: { kind: 'user' } }]).exams;
  const doc = { ...docWith(ids('en-1-2'), 90), exams: [{ examId: 'uasd-lm-en-1-2', score: 90 }, { examId: 'mine' }] };
  const w = C.examLimits(lemi, doc, [...defs, ...user], undefined, ctx, TRUST);
  assert.ok(w.some((x) => x.kind === 'internal-exempt'));
  assert.match(w.find((x) => x.kind === 'cap-usage').message, /^3 de /); // only the user exam's 3 credits count
  assert.ok(C.isInternalExam(defs[0], lemi, TRUST.trustedIds));
  assert.ok(!C.isInternalExam(user[0], lemi, TRUST.trustedIds));
  assert.ok(!C.isInternalExam({ ...defs[0], university: 'PUCMM' }, lemi, TRUST.trustedIds), 'an official exam of another university is external');
});

test('maxScore: defaults to 100, validates, and must not be below minScore', () => {
  const base = { schema: C.EXAM_SCHEMA, id: 'x', programIds: ['P-LEMI'], name: 'X', grants: [{ code: 'FIL0110' }], source: { kind: 'user' } };
  assert.equal(C.examMaxScore(C.validateExam(base).exam), 100);
  const ok = C.validateExam({ ...base, maxScore: 20, minScore: 14 });
  assert.ok(ok.ok);
  assert.equal(ok.exam.maxScore, 20);
  assert.equal(C.examMaxScore(ok.exam), 20);
  assert.ok(!C.validateExam({ ...base, maxScore: 10, minScore: 14 }).ok);
  assert.ok(!C.validateExam({ ...base, maxScore: 0 }).ok);
  assert.ok(!C.validateExam({ ...base, maxScore: 'abc' }).ok);
  assert.equal(C.validateExam(base).exam.maxScore, undefined);
});

test('R3-001: a definition that merely labels itself official is NOT an internal exam (only vouched built-in ids are)', () => {
  const lemi = ctx.byId.get('P-LEMI');
  const fake = C.validateExams([{ schema: C.EXAM_SCHEMA, id: 'fake-official', university: 'UASD', programIds: ['P-LEMI'], name: 'Fake official', grants: [{ code: 'FIL0110' }, { code: 'MAT0140' }], source: { kind: 'official', url: 'https://example.test/x' } }]).exams;
  assert.equal(fake[0].source.kind, 'official');
  assert.equal(fake[0].university, 'UASD', 'validateExam keeps the university field');
  assert.equal(C.isInternalExam(fake[0], lemi, TRUST.trustedIds), false);
  assert.equal(C.isInternalExam(fake[0], lemi), false, 'also with the registered default (nothing vouched for it)');
  const doc = { ...C.emptyProgress('P-LEMI', 'UASD'), exams: [{ examId: 'fake-official' }] };
  const w = C.examLimits(lemi, doc, [...defs, ...fake], undefined, ctx, TRUST);
  assert.ok(!w.some((x) => x.kind === 'internal-exempt'), 'no exemption note for the self-labelled exam');
  assert.ok(w.some((x) => x.kind === 'cap-usage' && /^7 de /.test(x.message)), 'its credits count toward the cap: ' + JSON.stringify(w.map((x) => x.message)));
  // registering through setExamDefs: built-in ids vouched for, the same id replaced by a user definition is not
  C.setExamDefs([...defs], { trustedIds: ['uasd-lm-en-1-2'] });
  assert.equal(C.isInternalExam(defs[0], lemi), true, 'the registered built-in id is vouched for');
  C.setExamDefs([...defs]);
  assert.equal(C.isInternalExam(defs[0], lemi), false, 'without a voucher nothing is internal');
  C.setExamDefs([]);
});

test('R3-002: the internal-exempt note names the program\'s own university, not a hardcoded one', () => {
  const lemi = programs.find((p) => p.id === 'P-LEMI');
  const other = { ...lemi, id: 'P-X', university: 'PUCMM' };
  const octx = C.buildContext([other]);
  const exam = C.validateExams([{ schema: C.EXAM_SCHEMA, id: 'pucmm-own', university: 'PUCMM', programIds: ['P-X'], name: 'PUCMM placement', grants: [{ code: 'FIL0110' }], source: { kind: 'official', url: 'https://example.test/p' } }]).exams;
  const doc = { ...C.emptyProgress('P-X', 'PUCMM'), exams: [{ examId: 'pucmm-own' }] };
  const w = C.examLimits(octx.byId.get('P-X'), doc, exam, undefined, octx, { trustedIds: new Set(['pucmm-own']) });
  const note = w.find((x) => x.kind === 'internal-exempt');
  assert.ok(note, JSON.stringify(w));
  assert.match(note.message, /^Exámenes internos de PUCMM; no se aplica el tope de 49% de convalidación externa\.$/);
  assert.doesNotMatch(note.message, /UASD/);
  assert.equal(C.internalExemptNote('UASD'), 'Exámenes internos de UASD; no se aplica el tope de 49% de convalidación externa.');
});
