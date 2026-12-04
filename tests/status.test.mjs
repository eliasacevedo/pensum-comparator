import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/load-core.mjs';

const C = globalThis.PensumCore;
const data = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));
const programs = Array.isArray(data) ? data : data.programs;
const ctx = C.buildContext(programs);
const lemi = programs.find((p) => p.id === 'P-LEMI');
const statusOf = (codes, p = lemi) => C.programStatus(ctx, p.id, new Set(codes));
const opts = { ctx };

// Independent reference: longest path by memoized recursion over parsed prerequisites.
function referenceLength(p, passedCodes) {
  const passed = new Set(passedCodes);
  const real = p.courses.filter((c) => c.kind !== 'elective-slot' && c.kind !== 'elective');
  const thesis = real.filter((c) => c.kind === 'thesis' || (c.prereq && c.prereq.all));
  const nodes = real.filter((c) => !thesis.includes(c) && ![...ctx.eqOf(c.code)].some((x) => passed.has(x)));
  const names = new Set(nodes.map((c) => c.code));
  const parents = (c) => {
    const out = new Set();
    for (const g of c.prereq.groups) {
      if (g.some((t) => [...ctx.eqOf(t)].some((x) => passed.has(x)))) continue;
      for (const t of g) for (const x of ctx.eqOf(t)) if (names.has(x) && x !== c.code) out.add(x);
    }
    return out;
  };
  const memo = new Map();
  const depth = (code) => {
    if (memo.has(code)) return memo.get(code);
    memo.set(code, 1);
    let best = 0;
    for (const q of parents(nodes.find((n) => n.code === code))) best = Math.max(best, depth(q));
    memo.set(code, best + 1);
    return best + 1;
  };
  let longest = 0;
  for (const c of nodes) longest = Math.max(longest, depth(c.code));
  const thesisLeft = thesis.filter((t) => ![...ctx.eqOf(t.code)].some((x) => passed.has(x))).length;
  return longest + thesisLeft;
}

const edgesOk = (p, codes) => {
  const parentsOf = (c) => p.courses.find((x) => x.code === c).prereq.groups.flat().flatMap((t) => [...ctx.eqOf(t)]);
  for (let i = 1; i < codes.length; i++) {
    const c = p.courses.find((x) => x.code === codes[i]);
    if (c.kind === 'thesis' || (c.prereq && c.prereq.all)) continue;
    assert.ok(parentsOf(codes[i]).includes(codes[i - 1]), codes[i - 1] + ' is a prerequisite of ' + codes[i]);
  }
};

// ---- critical path ---------------------------------------------------------

test('criticalPath on a fresh LEMI student equals the independent longest path', () => {
  const cp = C.criticalPath(lemi, statusOf([]), opts);
  assert.equal(cp.length, referenceLength(lemi, []));
  assert.equal(cp.courses.length, cp.length);
  assert.ok(cp.length > 1);
  edgesOk(lemi, cp.courses);
  assert.equal(new Set(cp.courses).size, cp.courses.length);
});

test('criticalPath ends with the thesis while it is not passed', () => {
  const thesis = lemi.courses.find((c) => c.kind === 'thesis' || (c.prereq && c.prereq.all));
  assert.ok(thesis);
  const cp = C.criticalPath(lemi, [], opts);
  assert.equal(cp.courses[cp.courses.length - 1], thesis.code);
});

test('passing courses along the path never increases length and matches the reference', () => {
  let passed = [];
  let prev = C.criticalPath(lemi, passed, opts);
  for (let i = 0; i < 300 && prev.courses.length; i++) {
    const first = prev.courses[0];
    passed = [...passed, first];
    const next = C.criticalPath(lemi, passed, opts);
    assert.ok(next.length <= prev.length, 'monotonic');
    assert.equal(next.length, referenceLength(lemi, passed));
    assert.ok(!next.courses.includes(first));
    prev = next;
  }
  assert.equal(prev.length, 0);
});

test('accepts a status object or a plain set and gives the same answer', () => {
  const codes = ['DOP1000', 'EFS0110'];
  assert.deepEqual(C.criticalPath(lemi, statusOf(codes), opts), C.criticalPath(lemi, new Set(codes), opts));
  assert.deepEqual(C.criticalPath(lemi, codes), C.criticalPath(lemi, codes, opts));
});

test('criticalPath is deterministic across input permutations and tie-breaks sensibly', () => {
  const codes = lemi.courses.filter((c) => c.semester <= 2 && c.kind === 'required').map((c) => c.code);
  const base = C.criticalPath(lemi, codes, opts);
  const shuffled = [...codes].reverse();
  assert.deepEqual(C.criticalPath(lemi, shuffled, opts), base);
  assert.deepEqual(C.criticalPath(lemi, [...codes.slice(3), ...codes.slice(0, 3)], opts), base);
});

test('synthetic graph: chain length, satisfied OR group and tie-break by importance', () => {
  const mk = (code, sem, groups, over) => ({ code, name: code, credits: 3, kind: 'required', semester: sem, equivalents: [], prereq: { groups, all: false }, ...over });
  const p = {
    id: 'S', courses: [
      mk('AAA0001', 1, []), mk('BBB0001', 2, [['AAA0001']]), mk('CCC0001', 3, [['BBB0001']]),
      mk('DDD0001', 1, []), mk('EEE0001', 2, [['DDD0001']]), mk('FFF0001', 2, [['AAA0001', 'DDD0001']]),
    ],
  };
  const cp = C.criticalPath(p, []);
  assert.deepEqual(cp.courses, ['AAA0001', 'BBB0001', 'CCC0001']);
  const afterA = C.criticalPath(p, ['AAA0001']);
  // tie (2 vs 2): DDD has the higher importance score (EEE, FFF) than BBB (CCC)
  assert.deepEqual(afterA.courses, ['DDD0001', 'EEE0001']);
  // FFF has OR group satisfied by AAA -> no edge from DDD
  assert.equal(C.criticalPath(p, ['AAA0001', 'BBB0001', 'CCC0001']).length, 2); // DDD -> EEE
  // equal chains of 2: AAA(score 3 descendants) wins over DDD
  assert.equal(C.criticalPath(p, ['BBB0001', 'CCC0001']).courses[0], 'AAA0001');
});

test('cycles in bad data do not hang', () => {
  const mk = (code, groups) => ({ code, name: code, credits: 3, kind: 'required', semester: 1, equivalents: [], prereq: { groups, all: false } });
  const p = { id: 'Y', courses: [mk('AAA0001', [['BBB0001']]), mk('BBB0001', [['AAA0001']])] };
  assert.equal(C.criticalPath(p, []).length, 2);
});

// ---- semesters left --------------------------------------------------------

test('semestersLeft combines chain and credits and shrinks with progress', () => {
  const fresh = C.semestersLeft(lemi, statusOf([]), { ...opts, creditCap: 18 });
  const st = statusOf([]);
  assert.equal(fresh.byCredits, Math.ceil((st.credits.total - st.credits.passed) / 18));
  assert.equal(fresh.byChain, referenceLength(lemi, []));
  assert.equal(fresh.estimate, Math.max(fresh.byChain, fresh.byCredits));
  const lowCap = C.semestersLeft(lemi, st, { ...opts, creditCap: 6 });
  assert.ok(lowCap.byCredits > fresh.byCredits);
  const some = C.semestersLeft(lemi, statusOf(lemi.courses.filter((c) => c.semester <= 3 && c.kind === 'required').map((c) => c.code)), opts);
  assert.ok(some.estimate < fresh.estimate);
  const done = lemi.courses.filter((c) => c.kind === 'required' || c.kind === 'thesis').map((c) => c.code);
  assert.ok(C.semestersLeft(lemi, statusOf(done), opts).byChain === 0);
});

// ---- next term -------------------------------------------------------------

test('recommendNextTerm respects availability and the credit cap', () => {
  for (const cap of [6, 12, 18, 21]) {
    const st = statusOf([]);
    const rec = C.recommendNextTerm(lemi, st, { ...opts, creditCap: cap });
    assert.ok(rec.credits <= cap);
    assert.equal(rec.credits, rec.items.reduce((a, i) => a + i.credits, 0));
    const available = new Set(st.available.map((r) => r.code));
    for (const it of rec.items.filter((i) => !i.placeholder)) {
      assert.ok(available.has(it.code), it.code + ' must be available');
      assert.ok(it.reason);
    }
  }
});

test('recommendNextTerm orders by tier then importance and prefers interested among equals', () => {
  const st = statusOf([]);
  const rec = C.recommendNextTerm(lemi, st, { ...opts, creditCap: 200 });
  const real = rec.items.filter((i) => !i.placeholder);
  const rank = { critical: 0, high: 1, medium: 2, terminal: 3 };
  for (let i = 1; i < real.length; i++) {
    assert.ok(rank[real[i - 1].tier] <= rank[real[i].tier]);
    if (real[i - 1].tier === real[i].tier) assert.ok(real[i - 1].score >= real[i].score);
  }
  // pick two available courses with identical tier+score and check interest breaks the tie
  const groups = new Map();
  for (const r of st.available.filter((r) => r.course.kind === 'required')) {
    const k = r.tier + ':' + r.score;
    groups.set(k, [...(groups.get(k) || []), r.code]);
  }
  const pair = [...groups.values()].find((g) => g.length >= 2);
  if (pair) {
    const pick = [...pair].sort().pop();
    const r2 = C.recommendNextTerm(lemi, st, { ...opts, creditCap: 200, interested: [pick] });
    const codes = r2.items.map((i) => i.code);
    for (const other of pair.filter((c) => c !== pick)) {
      assert.ok(codes.indexOf(pick) < codes.indexOf(other));
    }
  }
});

test('recommendNextTerm skips what does not fit and continues; placeholders for open slots', () => {
  const mk = (code, credits, groups = []) => ({ code, name: code, credits, kind: 'required', semester: 1, equivalents: [], prereq: { groups, all: false } });
  const p = {
    id: 'G', courses: [
      mk('AAA0001', 5, []), mk('BBB0001', 5, []), mk('CCC0001', 1, []), mk('DDD0001', 3, [['AAA0001']]),
      { code: 'ZZZ0001', name: 'Free electives', credits: 6, kind: 'elective-slot', slotType: 'other-department', semester: 1, equivalents: [], prereq: { groups: [], all: false } },
    ],
  };
  const rec = C.recommendNextTerm(p, [], { creditCap: 12 });
  assert.deepEqual(rec.items.map((i) => i.code), ['AAA0001', 'BBB0001', 'CCC0001', 'ZZZ0001']);
  assert.equal(rec.items[3].placeholder, true);
  assert.equal(rec.items[3].credits, 1); // only 1 credit of room left
  assert.equal(rec.credits, 12);
  const tight = C.recommendNextTerm(p, [], { creditCap: 6 });
  assert.deepEqual(tight.items.map((i) => i.code), ['AAA0001', 'CCC0001']);
});

test('recommendNextTerm is deterministic across input permutations', () => {
  const codes = lemi.courses.filter((c) => c.semester === 1 && c.kind === 'required').map((c) => c.code).slice(0, 4);
  const a = C.recommendNextTerm(lemi, codes, opts);
  assert.deepEqual(C.recommendNextTerm(lemi, [...codes].reverse(), opts), a);
});

// ---- average grade ---------------------------------------------------------

test('averageGrade: weights by credits, excludes convalidated/exam, keeps final attempt', () => {
  const [a, b, c] = lemi.courses.filter((x) => x.kind === 'required');
  const doc = {
    passingGrade: 70,
    completed: [
      { code: a.code, grade: 90 },
      { code: b.code, grade: 60, term: '2024-1' }, // failed
      { code: b.code, grade: 80, term: '2024-2' }, // passed -> final
      { code: c.code, grade: 100, via: 'convalidated' },
      { code: 'DOP1000', grade: 100, via: 'exam' },
      { code: 'EFS0110', grade: 150 },
      { code: 'EFS0120' },
    ],
  };
  const r = C.averageGrade(lemi, doc, opts);
  const w = (90 * a.credits + 80 * b.credits) / (a.credits + b.credits);
  assert.ok(Math.abs(r.weighted - w) < 1e-9);
  assert.equal(r.simple, 85);
  assert.equal(r.count, 2);
  assert.deepEqual(r.excluded.via, [c.code, 'DOP1000'].sort());
  assert.deepEqual(r.excluded.invalid, ['EFS0110']);
  assert.equal(r.indexPending, true);
});

test('averageGrade: never-passed course uses its latest attempt; null without grades', () => {
  const a = lemi.courses.find((x) => x.kind === 'required');
  const r = C.averageGrade(lemi, { completed: [{ code: a.code, grade: 40, term: '2023-1' }, { code: a.code, grade: 55, term: '2023-2' }] });
  assert.equal(r.weighted, 55);
  assert.equal(C.averageGrade(lemi, { completed: [{ code: a.code }, { code: a.code, via: 'exam', grade: 90 }] }), null);
  assert.equal(C.averageGrade(lemi, { completed: [] }), null);
  assert.equal(C.averageGrade(lemi, null), null);
});

test('averageGrade: outside courses use assumed credits and are reported; order independent', () => {
  const completed = [{ code: 'AAA9999', grade: 80 }, { code: 'DOP1000', grade: 90 }, { code: 'ZZZ0001', grade: 70 }];
  const r = C.averageGrade(lemi, { completed });
  assert.deepEqual(r.assumedCredits, ['AAA9999', 'ZZZ0001']);
  const r2 = C.averageGrade(lemi, { completed: [...completed].reverse() });
  assert.deepEqual(r, r2);
  const r3 = C.averageGrade(lemi, { completed }, { creditsByCode: { AAA9999: 4, ZZZ0001: 4 } });
  assert.deepEqual(r3.assumedCredits, []);
});

test('grade scale hook: index stays pending until a scale is registered', () => {
  assert.equal(C.indexPending, true);
  assert.equal(C.isIndexPending(), true);
  assert.throws(() => C.registerGradeScale({ id: 'x' }));
  try {
    C.registerGradeScale({ id: 'test-scale', toPoints: (g) => g / 25 });
    assert.equal(C.getGradeScale('test-scale').toPoints(100), 4);
    assert.equal(C.isIndexPending(), false);
    assert.equal(C.listGradeScales().length, 1);
  } finally {
    assert.equal(C.unregisterGradeScale('test-scale'), true); // the registry is module-global: never leak into other tests
  }
  assert.equal(C.isIndexPending(), true);
  assert.equal(C.unregisterGradeScale('test-scale'), false);
});

// ---- progress summary ------------------------------------------------------

test('progressSummary aggregates everything for the dashboard', () => {
  const sem1 = lemi.courses.filter((c) => c.semester === 1 && c.kind === 'required');
  const next = lemi.courses.find((c) => c.semester === 2 && c.kind === 'required');
  const doc = {
    passingGrade: 70,
    completed: [...sem1.map((c) => ({ code: c.code, grade: 85 })), { code: 'QQQ9999', grade: 90 }, { code: 'EFS0110', invalid: true, rawGrade: 'x' }],
    plan: { term: 'T', sections: [{ courseCode: next.code, section: '1' }, { courseCode: next.code, section: '2' }, { courseCode: sem1[0].code, section: '1' }] },
    interested: [],
  };
  const st = C.programStatus(ctx, lemi.id, C.passedCodes(doc.completed, 70));
  const s = C.progressSummary(lemi, st, doc, { ctx, parseWarnings: ['w1'] });
  assert.equal(s.credits.total, st.credits.total);
  assert.equal(s.credits.passed, st.credits.passed);
  assert.equal(s.credits.remaining, s.credits.total - s.credits.passed);
  assert.equal(s.credits.inPlan, next.credits); // counted once, passed course excluded
  assert.ok(s.credits.pct > 0 && s.credits.pct < 100);
  assert.ok(s.semesters.completed >= 1 && s.semesters.completed <= s.semesters.total);
  assert.equal(s.semesters.list[0].done, true);
  assert.equal(s.criticalPath.length, referenceLength(lemi, st.passed.map((r) => r.code)));
  assert.equal(s.semestersLeft.byChain, s.criticalPath.length);
  assert.ok(s.nextTerm.credits <= 18);
  assert.ok(s.average && s.average.count === sem1.length + 1);
  assert.deepEqual(s.warnings.orphaned, ['QQQ9999']);
  assert.deepEqual(s.warnings.invalidGrades, ['EFS0110']);
  assert.deepEqual(s.warnings.parse, ['w1']);
  assert.ok(s.warnings.count >= 3);
  assert.equal(s.slots.total, st.slots.reduce((a, x) => a + x.total, 0));
  assert.ok(s.slots.pending.length > 0);
});

test('progressSummary works on an empty document without a settings object', () => {
  const doc = C.emptyProgress(lemi.id);
  const s = C.progressSummary(lemi, new Set(), doc);
  assert.equal(s.credits.passed, 0);
  assert.equal(s.average, null);
  assert.equal(s.semesters.completed, 0);
  assert.equal(s.warnings.count, 0);
});

// ---- advisory fixes (F2) ----------------------------------------------------------------

const mkC = (code, credits, over = {}) => ({ code, name: code, credits, kind: 'required', semester: 1, equivalents: [], prereq: { groups: [], all: false }, ...over });

test('recommendNextTerm: interest breaks ties inside the same tier and score (synthetic, never vacuous)', () => {
  const p = { id: 'T', courses: [mkC('AAA0001', 3), mkC('BBB0001', 3), mkC('CCC0001', 3)] };
  const st = C.programStatus(C.buildContext([p]), 'T', new Set());
  const plain = C.recommendNextTerm(p, st, { creditCap: 100 }).items.map((i) => i.code);
  assert.deepEqual(plain, ['AAA0001', 'BBB0001', 'CCC0001']); // no interest: code order
  const starred = C.recommendNextTerm(p, st, { creditCap: 100, interested: ['CCC0001'] });
  assert.deepEqual(starred.items.map((i) => i.code), ['CCC0001', 'AAA0001', 'BBB0001']);
  assert.match(starred.items[0].reason, /marcada como de interés/);
});

test('recommendNextTerm: malformed credits never break the cap, and an unknown tier has a readable reason', () => {
  const p = { id: 'T', courses: [mkC('AAA0001', undefined), mkC('BBB0001', 'x'), mkC('CCC0001', 5), mkC('DDD0001', 5), mkC('EEE0001', -2)] };
  const st = C.programStatus(C.buildContext([p]), 'T', new Set());
  const r = C.recommendNextTerm(p, st, { creditCap: 6 });
  assert.deepEqual(r.items.map((i) => i.code), ['CCC0001']); // 5 fits, the second 5 does not: the cap still holds
  assert.equal(r.credits, 5);
  assert.ok(Number.isFinite(r.credits));
  assert.deepEqual(r.skipped.sort(), ['AAA0001', 'BBB0001', 'EEE0001']);
  const odd = { ...st, available: st.available.map((x) => ({ ...x, tier: 'mystery' })) };
  const r2 = C.recommendNextTerm(p, odd, { creditCap: 100 });
  assert.ok(r2.items.length > 0);
  assert.ok(r2.items.every((i) => !/^undefined/.test(i.reason) && /^mystery:/.test(i.reason)));
});

test('credit cap falls back to 18 when missing, NaN, zero, negative or not a number', () => {
  const p = { id: 'T', courses: Array.from({ length: 10 }, (_, i) => mkC('AAA000' + i, 3)) };
  const st = C.programStatus(C.buildContext([p]), 'T', new Set());
  for (const creditCap of [undefined, null, NaN, 0, -5, 'abc', Infinity]) {
    const r = C.recommendNextTerm(p, st, { creditCap });
    assert.equal(r.cap, 18, String(creditCap));
    assert.equal(r.credits, 18, String(creditCap));
    const left = C.semestersLeft(p, st, { creditCap });
    assert.equal(left.byCredits, Math.ceil(30 / 18), String(creditCap));
    assert.ok(Number.isFinite(left.estimate));
  }
  assert.equal(C.recommendNextTerm(p, st, { creditCap: 6 }).cap, 6);
  assert.equal(C.recommendNextTerm(p, st).cap, 18);
});

test('averageGrade: a zero-credit program course carries no weight and is not reported as assumed', () => {
  const p = { id: 'T', courses: [mkC('AAA0001', 4), mkC('BBB0001', 0)] };
  const r = C.averageGrade(p, { completed: [{ code: 'AAA0001', grade: 90 }, { code: 'BBB0001', grade: 50 }] });
  assert.equal(r.weighted, 90); // 0 credits: no weight
  assert.equal(r.simple, 70);
  assert.equal(r.count, 2);
  assert.equal(r.credits, 4);
  assert.deepEqual(r.assumedCredits, []);
  // only zero-credit courses: no 0/0
  const only = C.averageGrade(p, { completed: [{ code: 'BBB0001', grade: 60 }] });
  assert.equal(only.weighted, 60);
  assert.ok(Number.isFinite(only.weighted));
  // an explicit 0 from creditsByCode is also a stated value
  const by = C.averageGrade(p, { completed: [{ code: 'ZZZ9999', grade: 80 }] }, { creditsByCode: { ZZZ9999: 0 } });
  assert.deepEqual(by.assumedCredits, []);
});

test('recommendNextTerm: null and empty-string credits are skipped, never recommended as 0-credit items', () => {
  const p = { id: 'T', courses: [mkC('AAA0001', null), mkC('BBB0001', ''), mkC('CCC0001', '  '), mkC('DDD0001', 0), mkC('EEE0001', 4)] };
  const st = C.programStatus(C.buildContext([p]), 'T', new Set());
  const r = C.recommendNextTerm(p, st, { creditCap: 10 });
  assert.deepEqual(r.skipped.sort(), ['AAA0001', 'BBB0001', 'CCC0001']);
  assert.deepEqual(r.items.map((i) => i.code).sort(), ['DDD0001', 'EEE0001']); // a real 0-credit course is still fine
});

test('recommendNextTerm: boolean credits (true/false) are skipped, not coerced to 1 or 0', () => {
  const p = { id: 'T', courses: [mkC('AAA0001', true), mkC('BBB0001', false), mkC('EEE0001', 4)] };
  const st = C.programStatus(C.buildContext([p]), 'T', new Set());
  const r = C.recommendNextTerm(p, st, { creditCap: 10 });
  assert.deepEqual(r.skipped.sort(), ['AAA0001', 'BBB0001']);
  assert.deepEqual(r.items.map((i) => i.code), ['EEE0001']);
  assert.equal(r.credits, 4);
});
