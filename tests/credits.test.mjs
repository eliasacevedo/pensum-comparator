import test from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/load-core.mjs';

const C = globalThis.PensumCore;

const course = (code, over) => ({ code, name: code, credits: 3, kind: 'required', semester: 1, equivalents: [], prereq: { groups: [], all: false }, ...over });
// HUB lists as equivalent of A (3 cr) and B (4 cr); A and B are NOT equivalent to each other.
const hubProgram = (over = {}) => ({
  id: 'T', courses: [
    course('AAA0001', { equivalents: ['HUB0001'], credits: 3 }),
    course('BBB0001', { equivalents: ['HUB0001'], credits: 4 }),
    course('CCC0001', { credits: 5 }),
    ...(over.extra || []),
  ],
});
const ctxOf = (...programs) => C.buildContext(programs);
const permutations = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));

// ---- invalid grades fail closed ----------------------------------------

test('passingEntries: invalid, out-of-range and flagged entries never count as passed', () => {
  const e = [{ code: 'AAA0001', grade: 150 }, { code: 'AAA0002', grade: -5 }, { code: 'AAA0003', grade: 'F' }, { code: 'AAA0004', invalid: true }, { code: 'AAA0005', grade: 100 }];
  assert.deepEqual([...C.passedCodes(e, 70)], ['AAA0005']);
});

test('invalid passingGrade falls back to the default instead of 0/NaN', () => {
  const e = [{ code: 'AAA0001', grade: 10 }];
  assert.equal(C.passedCodes(e, NaN).size, 0);
  assert.equal(C.passedCodes(e, '').size, 0);
  assert.equal(C.passedCodes(e, 5).size, 1);
  assert.equal(C.parsePassingGrade(''), null);
  assert.equal(C.parsePassingGrade('abc'), null);
  assert.equal(C.parsePassingGrade('101'), null);
  assert.equal(C.parsePassingGrade('65,5'), 65.5);
  assert.equal(C.parsePassingGrade('0'), 0);
  assert.equal(C.convalidate(ctxOf(hubProgram()), { completed: e }, { targetProgramId: 'T', passingGrade: NaN }).passingGrade, 70);
});

test('invalid grade entry survives an export/import round trip and stays failed', () => {
  const ctx = ctxOf(hubProgram());
  const r1 = C.parseProgress({ completed: [{ code: 'AAA0001', grade: 'abc' }] }, ctx);
  const r2 = C.parseProgress(JSON.stringify(r1.progress), ctx);
  assert.equal(r2.progress.completed[0].invalid, true);
  assert.ok(!C.passedCodes(r2.progress.completed, 70).has('AAA0001'));
  const cv = C.convalidate(ctx, r2.progress, { targetProgramId: 'T' });
  assert.deepEqual(cv.failed, [{ code: 'AAA0001', grade: null, invalid: true }]);
  assert.equal(cv.convalidated.length, 0);
});

test('parseProgress duplicates: passing beats failing/invalid, higher grade wins', () => {
  const r = C.parseProgress({ completed: [{ code: 'AAA0001', grade: 40 }, { code: 'AAA0001' }, { code: 'BBB0001', grade: 'x' }, { code: 'BBB0001', grade: 80 }, { code: 'BBB0001', grade: 90 }] });
  assert.deepEqual(r.progress.completed.find((e) => e.code === 'AAA0001'), { code: 'AAA0001' });
  assert.equal(r.progress.completed.find((e) => e.code === 'BBB0001').grade, 90);
});

// ---- hub code credits one course ----------------------------------------

test('hub source credits only ONE target: exact match first, then more credits', () => {
  const ctx = ctxOf(hubProgram());
  const r = C.convalidate(ctx, { completed: [{ code: 'HUB0001', grade: 90 }] }, { targetProgramId: 'T' });
  assert.deepEqual(r.convalidated.map((x) => x.target.code), ['BBB0001']); // 4 cr > 3 cr
  assert.equal(r.convalidatedCredits, 4);
  assert.equal(r.totalRequiredCredits, 12);
  assert.equal(r.percentage, Math.round((4 / 12) * 1000) / 10);
  assert.deepEqual(r.pending.map((c) => c.code), ['AAA0001', 'CCC0001']);
  assert.deepEqual(r.matchedElsewhere.map((m) => [m.target.code, m.source, m.creditedTo]), [['AAA0001', 'HUB0001', 'BBB0001']]);
  // exact code match beats credits
  const exact = C.convalidate(ctx, { completed: [{ code: 'AAA0001', grade: 90 }, { code: 'HUB0001', grade: 90 }] }, { targetProgramId: 'T' });
  assert.deepEqual(exact.convalidated.map((x) => [x.target.code, x.source.code]).sort(), [['AAA0001', 'AAA0001'], ['BBB0001', 'HUB0001']]);
  assert.equal(exact.convalidatedCredits, 7);
  assert.equal(exact.matchedElsewhere.length, 0);
});

test('equal credits: tie broken by target code', () => {
  const ctx = ctxOf({ id: 'T', courses: [course('BBB0001', { equivalents: ['HUB0001'] }), course('AAA0001', { equivalents: ['HUB0001'] })] });
  const r = C.convalidate(ctx, { completed: [{ code: 'HUB0001' }] }, { targetProgramId: 'T' });
  assert.deepEqual(r.convalidated.map((x) => x.target.code), ['AAA0001']);
});

test('programStatus: hub code credits one course (totals), both stay passed for prerequisites', () => {
  const ctx = ctxOf(hubProgram());
  const st = C.programStatus(ctx, 'T', ['HUB0001']);
  assert.equal(st.rows.find((r) => r.code === 'AAA0001').status, 'passed');
  assert.equal(st.rows.find((r) => r.code === 'BBB0001').status, 'passed');
  assert.equal(st.credits.passed, 4);
  assert.equal(st.credits.requiredPassed, 4);
  assert.equal(st.credits.total, 12);
  assert.deepEqual(st.matchedElsewhere, [{ code: 'AAA0001', via: ['HUB0001'], creditedTo: ['BBB0001'] }]);
  const both = C.programStatus(ctx, 'T', ['HUB0001', 'AAA0001', 'BBB0001']);
  assert.equal(both.credits.passed, 7);
});

test('real data: LET0130 hub credits one of LET0110/LET0120 in LEMI', async () => {
  const { readFileSync } = await import('node:fs');
  const programs = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));
  const ctx = C.buildContext(programs);
  const st = C.programStatus(ctx, 'P-LEMI', ['LET0130']);
  const credited = st.rows.filter((r) => r.credited).map((r) => r.code);
  assert.equal(credited.length, 1);
  assert.ok(['LET0110', 'LET0120'].includes(credited[0]));
  assert.equal(st.credits.passed, st.rows.find((r) => r.code === credited[0]).course.credits);
});

// ---- order independence -------------------------------------------------

test('planCredits does not depend on input order', () => {
  const ctx = ctxOf({ id: 'T', courses: [course('LET0110', { equivalents: ['LET0130'] }), course('LET0120', { equivalents: ['LET0130'] }), course('LET0130')] });
  const totals = new Set(permutations(['LET0110', 'LET0130', 'LET0120']).map((p) => C.planCredits(ctx, p.map((courseCode) => ({ courseCode }))).credits));
  assert.equal(totals.size, 1);
});

test('programStatus slot pools and credits do not depend on passed order', () => {
  const ctx = ctxOf({ id: 'T', courses: [
    course('EEE0001', { kind: 'elective', equivalents: ['EEE0003'] }), course('EEE0002', { kind: 'elective', equivalents: ['EEE0003'] }), course('EEE0003', { kind: 'elective' }),
    course('SLT0001', { kind: 'elective-slot', slotType: 'language', credits: 9 }), course('SLT0002', { kind: 'elective-slot', slotType: 'other-department', credits: 9 }),
  ] });
  const sigs = new Set(permutations(['EEE0001', 'EEE0003', 'EEE0002', 'OUT0001', 'OUT0002']).map((p) => {
    const st = C.programStatus(ctx, 'T', p);
    return JSON.stringify([st.slots.map((s) => [s.code, s.filled, s.courses]), st.credits]);
  }));
  assert.equal(sigs.size, 1);
});

test('convalidate does not depend on record order', () => {
  const ctx = ctxOf(hubProgram());
  const rec = [{ code: 'HUB0001', grade: 80 }, { code: 'AAA0001', grade: 30 }, { code: 'BBB0001', grade: 75 }, { code: 'CCC0001', grade: 20 }];
  const sigs = new Set(permutations(rec).map((p) => {
    const r = C.convalidate(ctx, { completed: p }, { targetProgramId: 'T' });
    return JSON.stringify([r.convalidated.map((x) => [x.target.code, x.source.code]), r.failed, r.matchedElsewhere.map((m) => [m.target.code, m.source]), r.convalidatedCredits]);
  }));
  assert.equal(sigs.size, 1);
});

// ---- failed duplicates ---------------------------------------------------

test('convalidate: one failed row per code (highest attempt); equivalents convalidated elsewhere are not listed', () => {
  const ctx = ctxOf(hubProgram());
  const r = C.convalidate(ctx, { completed: [{ code: 'CCC0001', grade: 20 }, { code: 'CCC0001', grade: 55 }, { code: 'CCC0001', grade: 30 }, { code: 'ZZZ0001', grade: 'x' }] }, { targetProgramId: 'T' });
  assert.deepEqual(r.failed, [{ code: 'CCC0001', grade: 55, invalid: false }, { code: 'ZZZ0001', grade: null, invalid: true }]);
  // AAA0001 failed but its target is convalidated by the passing hub; BBB0001 failed likewise
  const r2 = C.convalidate(ctx, { completed: [{ code: 'AAA0001', grade: 10 }, { code: 'HUB0001', grade: 90 }] }, { targetProgramId: 'T' });
  assert.deepEqual(r2.failed, []);
});

test('all token inside an OR group is ignored with a warning; alone it sets the all rule', () => {
  const r = C.parsePrereq('IDI0000 / ABC1234');
  assert.equal(r.all, false);
  assert.deepEqual(r.groups, [['ABC1234']]);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /dentro de un grupo de alternativas/);
  const alone = C.parsePrereq('IDI0000');
  assert.equal(alone.all, true);
  assert.deepEqual(alone.warnings, []);
  assert.equal(C.parsePrereq('ABC1234, IDI0000').all, true);
});

// ---- progress editing / merge / store validation --------------------------

test('setPassed(off) clears a pass obtained through an equivalent code', () => {
  const ctx = ctxOf(hubProgram());
  const doc = C.emptyProgress('T');
  C.setPassed(doc, ctx, 'HUB0001', true);
  assert.ok(C.passedCodes(doc.completed).has('HUB0001'));
  C.setPassed(doc, ctx, 'AAA0001', false);
  assert.deepEqual(doc.completed, []);
});

test('setGrade validates, clears and repairs invalid entries', () => {
  const doc = C.emptyProgress('T');
  assert.equal(C.setGrade(doc, 'aaa0001', '150').ok, false);
  assert.equal(C.setGrade(doc, 'aaa0001', 'abc').ok, false);
  assert.deepEqual(doc.completed, []);
  assert.equal(C.setGrade(doc, 'aaa0001', '85,5').ok, true);
  assert.equal(doc.completed[0].grade, 85.5);
  doc.completed[0].invalid = true;
  C.setGrade(doc, 'AAA0001', '70');
  assert.deepEqual(doc.completed, [{ code: 'AAA0001', grade: 70 }]);
  C.setGrade(doc, 'AAA0001', '');
  assert.deepEqual(doc.completed, [{ code: 'AAA0001' }]);
});

test('mergeProgress keeps the higher grade on conflict, unions the rest, never mutates inputs', () => {
  const a = C.emptyProgress('T');
  a.completed = [{ code: 'AAA0001', grade: 90 }, { code: 'BBB0001', grade: 50 }, { code: 'CCC0001' }];
  a.interested = ['AAA0001'];
  a.plan = { term: '2027-1', sections: [{ courseCode: 'AAA0001', section: '01' }] };
  const b = C.emptyProgress('T');
  b.passingGrade = 60;
  b.completed = [{ code: 'AAA0001', grade: 75 }, { code: 'BBB0001', grade: 80 }, { code: 'CCC0001', grade: 20 }, { code: 'DDD0001', grade: 'x', invalid: true }];
  b.interested = ['BBB0001'];
  b.plan = { term: '2027-2', sections: [{ courseCode: 'AAA0001', section: '02' }, { courseCode: 'BBB0001', section: '01' }] };
  const snapshot = JSON.stringify([a, b]);
  const m = C.mergeProgress(a, b);
  assert.equal(JSON.stringify([a, b]), snapshot);
  const g = (c) => m.completed.find((e) => e.code === c);
  assert.equal(g('AAA0001').grade, 90);
  assert.equal(g('BBB0001').grade, 80);
  assert.equal(g('CCC0001').grade, undefined); // passing (no grade) beats failing 20
  assert.equal(g('DDD0001').invalid, true);
  assert.deepEqual(m.interested, ['AAA0001', 'BBB0001']);
  assert.equal(m.passingGrade, 70);
  assert.equal(m.plan.term, '2027-1');
  assert.deepEqual(m.plan.sections, [{ courseCode: 'AAA0001', section: '02' }, { courseCode: 'BBB0001', section: '01' }]);
});

test('sanitizeStore repairs or drops corrupted stores and never throws', () => {
  const ctx = ctxOf(hubProgram(), { id: 'U', courses: [course('XXX0001')] });
  for (const bad of [null, 5, 'x', [], {}, { docs: null }, { docs: [] }]) {
    const r = C.sanitizeStore(bad, ctx);
    assert.deepEqual(r.store, { current: 'T', docs: {} });
    assert.equal(r.problems.length, 1);
  }
  const r = C.sanitizeStore({ current: 'NOPE', docs: {
    T: { completed: 'nope', interested: 5, plan: { sections: 7 } },
    U: { completed: [{ code: 'XXX0001', grade: 'abc' }] },
    GONE: { completed: [] },
    V: null,
  } }, ctx);
  assert.equal(r.store.current, 'T');
  assert.deepEqual(Object.keys(r.store.docs).sort(), ['T', 'U']);
  assert.deepEqual(r.store.docs.T.completed, []);
  assert.deepEqual(r.store.docs.T.interested, []);
  assert.deepEqual(r.store.docs.T.plan, { term: null, sections: [] });
  assert.equal(r.store.docs.U.completed[0].invalid, true);
  assert.ok(r.problems.some((p) => /carrera desconocida \("GONE"\)/.test(p)));
  assert.equal(C.sanitizeStore({ current: 'U', docs: {} }, ctx).store.current, 'U');
});

// ---- assignCredits: maximum matching ------------------------------------

test('assignCredits: maximum matching credits both courses when greedy would credit one (hub = A,B; X = B only)', () => {
  // B (4 cr) outranks A (3 cr), so a greedy pass gives the hub to B and leaves X without a target.
  const p = { id: 'T', courses: [course('AAA0001', { equivalents: ['HUB0001'], credits: 3 }), course('BBB0001', { equivalents: ['HUB0001', 'XXX0001'], credits: 4 })] };
  const ctx = ctxOf(p);
  const targets = p.courses;
  const sources = [{ code: 'HUB0001', grade: 90 }, { code: 'XXX0001', grade: 80 }];
  for (const order of permutations(sources)) {
    const r = C.assignCredits(ctx, targets, order);
    assert.equal(r.byTarget.size, 2);
    assert.equal(r.byTarget.get('AAA0001').code, 'HUB0001');
    assert.equal(r.byTarget.get('BBB0001').code, 'XXX0001');
    assert.equal(r.bySource.get('HUB0001').code, 'AAA0001');
  }
  const st = C.programStatus(ctx, 'T', new Set(['HUB0001', 'XXX0001']));
  assert.equal(st.credits.passed, 7);
});

test('assignCredits: keeps the preference (exact code, credits, code) when matchings are equally large', () => {
  const ctx = ctxOf(hubProgram());
  const targets = hubProgram().courses;
  const r = C.assignCredits(ctx, targets, [{ code: 'HUB0001' }]);
  assert.equal(r.bySource.get('HUB0001').code, 'BBB0001'); // 4 credits beats 3
  const exact = C.assignCredits(ctx, targets, [{ code: 'HUB0001' }, { code: 'BBB0001' }]);
  assert.equal(exact.bySource.get('BBB0001').code, 'BBB0001'); // exact match first
  assert.equal(exact.bySource.get('HUB0001').code, 'AAA0001'); // the hub takes the other one
});

// ---- progress documents keep the v2 entry fields and exams ---------------

test('parseProgress / mergeProgress / emptyProgress keep via, source, credits, recordCode, examId, rawGrade, term and exams[]', () => {
  assert.deepEqual(C.emptyProgress('T').exams, []);
  const raw = {
    programId: 'T', exams: [{ examId: 'e1', score: '80' }, { examId: 'e1' }, { nope: 1 }, { examId: 'e2', passedAt: '2026-01-01' }],
    completed: [
      { code: 'abc-1234', grade: 90, credits: '4', via: 'passed', source: 'record', recordCode: 'ABC-1234', term: '2025-1' },
      { code: 'AAA0001', via: 'exam', source: 'exam', examId: 'e1' },
      { code: 'AAA0002', grade: 'x', via: 'bogus', source: 'bogus', credits: -2 },
    ],
  };
  const r = C.parseProgress(raw, null).progress;
  assert.deepEqual(r.exams, [{ examId: 'e1', score: 80 }, { examId: 'e2', passedAt: '2026-01-01' }]);
  assert.deepEqual(r.completed[0], { code: 'ABC1234', grade: 90, credits: 4, via: 'passed', source: 'record', recordCode: 'ABC-1234', term: '2025-1' });
  assert.deepEqual(r.completed[1], { code: 'AAA0001', via: 'exam', source: 'exam', examId: 'e1' });
  assert.deepEqual(r.completed[2], { code: 'AAA0002', invalid: true, rawGrade: 'x' }); // junk via/source/credits dropped
  const merged = C.mergeProgress({ ...C.emptyProgress('T'), exams: [{ examId: 'e1', score: 70 }] }, r);
  assert.deepEqual(merged.exams, [{ examId: 'e1', score: 70 }, { examId: 'e2', passedAt: '2026-01-01' }]); // base wins per examId
  assert.equal(merged.completed.find((e) => e.code === 'ABC1234').credits, 4);
  assert.deepEqual(C.creditsFromEntries(r.completed), { ABC1234: 4 });
  // a convalidation of an entry that brings its own credits uses them for non-transferring courses
  const res = C.convalidate(ctxOf(hubProgram()), { completed: [{ code: 'QQQ0001', grade: 90, credits: 5 }] }, { targetProgramId: 'T' });
  assert.deepEqual(res.nonTransferring.map((x) => [x.code, x.credits, x.assumed]), [['QQQ0001', 5, false]]);
});
