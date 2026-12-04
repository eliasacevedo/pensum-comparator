// Weighted importance: electives count less than required courses (T13).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/load-core.mjs';
import { boot, find, textOf } from './helpers/app-harness.mjs';

const C = globalThis.PensumCore;
const data = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));
const programs = Array.isArray(data) ? data : data.programs;
const dataCtx = C.buildContext(programs);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' != ' + b);

// ---- synthetic program -----------------------------------------------------------------------
const mk = (code, kind, prereq, credits = 3) => ({ code, name: code, credits, kind, semester: kind === 'elective' ? 8 : 1, equivalents: [], prereq: { groups: (prereq ? [[prereq]] : []), all: false } });
const synth = () => ({ id: 'W', courses: [
  mk('ROT0001', 'required'), mk('AAA0001', 'required', 'ROT0001'), mk('BBB0001', 'required', 'ROT0001'),
  mk('EEE0001', 'elective', 'ROT0001'), mk('EEE0002', 'elective', 'AAA0001'), mk('EEE0003', 'elective'), mk('EEE0004', 'elective'),
  { code: 'SLT0001', name: 'Idiomas', credits: 6, kind: 'elective-slot', slotType: 'language', equivalents: [], prereq: { groups: [], all: false } },
  { code: 'SLT0002', name: 'Otro', credits: 9, kind: 'elective-slot', slotType: 'other-department', equivalents: [], prereq: { groups: [], all: false } },
] });
const wstatus = (passed = [], interested = []) => {
  const p = synth();
  return C.programStatus(C.buildContext([p]), 'W', new Set(passed), { interested });
};
const row = (st, code) => st.rows.find((r) => r.code === code);

test('score = required + w x plain electives + 1 x starred electives, each descendant by its own kind', () => {
  const st = wstatus();
  // remaining = 6 (language slot), available = 4 electives x 3 = 12 -> w = 0.5; the other-department slot never counts
  assert.deepEqual(st.weight, { w: 0.5, remaining: 6, available: 12 });
  const root = row(st, 'ROT0001');
  assert.deepEqual(root.unlocks, { required: 2, electives: 2, starred: 0 });
  near(root.score, 2 + 0.5 * 2);
  near(row(st, 'AAA0001').score, 0.5); // only EEE0002 below it
  assert.equal(row(st, 'EEE0001').score, 0);
});

test('a starred elective counts fully and re-ranks immediately', () => {
  const plain = row(wstatus(), 'ROT0001');
  const starred = row(wstatus([], ['EEE0001']), 'ROT0001');
  near(starred.score - plain.score, 1 - 0.5);
  assert.deepEqual(starred.unlocks, { required: 2, electives: 1, starred: 1 });
  near(row(wstatus([], ['EEE0002']), 'AAA0001').score, 1);
});

test('w follows the elective slots as electives are passed, clamps to [0, 1] and is 0 without work left', () => {
  // EEE0003 passed fills 3 of 6 slot credits: remaining 3, available 9 (EEE0003 no longer counts)
  const st = wstatus(['EEE0003']);
  assert.deepEqual(st.weight, { w: 3 / 9, remaining: 3, available: 9 });
  near(row(st, 'ROT0001').score, 2 + (3 / 9) * 2);
  // slot full: remaining 0 -> w = 0, electives add nothing
  const full = wstatus(['EEE0003', 'EEE0004']);
  assert.equal(full.weight.w, 0);
  assert.equal(row(full, 'ROT0001').score, 2);
  // starred electives still count when w = 0
  assert.equal(row(wstatus(['EEE0003', 'EEE0004'], ['EEE0001']), 'ROT0001').score, 3);
  // remaining larger than available clamps to 1
  const p = { id: 'W', courses: [mk('ROT0001', 'required'), mk('EEE0001', 'elective', 'ROT0001', 3), { ...synth().courses[7], credits: 30 }] };
  assert.equal(C.programStatus(C.buildContext([p]), 'W', new Set()).weight.w, 1);
  // a program without slots has w = 0
  const noSlots = { id: 'W', courses: [mk('ROT0001', 'required'), mk('EEE0001', 'elective', 'ROT0001')] };
  const ns = C.programStatus(C.buildContext([noSlots]), 'W', new Set());
  assert.equal(ns.weight.w, 0);
  assert.equal(ns.rows.find((r) => r.code === 'ROT0001').tier, 'terminal');
});

test('tiers are computed on the weighted scores; terminal means score 0', () => {
  const st = wstatus();
  assert.equal(row(st, 'ROT0001').tier, 'critical');
  assert.equal(row(st, 'AAA0001').tier, 'high'); // 0.5 only exists because of the weighted elective
  assert.equal(row(st, 'BBB0001').tier, 'terminal');
  const none = wstatus(['EEE0003', 'EEE0004']);
  assert.equal(row(none, 'AAA0001').tier, 'terminal');
});

test('available order is deterministic: score desc, then semester, then code', () => {
  const a = wstatus([], ['EEE0002']).available.map((r) => r.code);
  const b = wstatus([], ['EEE0002']).available.map((r) => r.code);
  assert.deepEqual(a, b);
  const st = wstatus();
  for (let i = 1; i < st.available.length; i++) {
    const x = st.available[i - 1], y = st.available[i];
    assert.ok(x.score > y.score || (x.score === y.score && (x.course.semester < y.course.semester || (x.course.semester === y.course.semester && x.code < y.code))));
  }
});

test('recommendNextTerm ranks with the weighted score and the starred set it is given', () => {
  const p = { id: 'W', courses: [mk('AAA0001', 'required'), mk('BBB0001', 'required'), mk('EEE0001', 'elective', 'AAA0001'), mk('EEE0002', 'elective', 'BBB0001'),
    { code: 'SLT0001', name: 'Idiomas', credits: 3, kind: 'elective-slot', slotType: 'language', equivalents: [], prereq: { groups: [], all: false } }] };
  const st = C.programStatus(C.buildContext([p]), 'W', new Set());
  const plain = C.recommendNextTerm(p, st, { creditCap: 100 }).items.filter((i) => !i.placeholder);
  assert.deepEqual(plain.map((i) => i.code), ['AAA0001', 'BBB0001']);
  const starred = C.recommendNextTerm(p, st, { creditCap: 100, interested: ['EEE0002'] }).items.filter((i) => !i.placeholder);
  assert.deepEqual(starred.map((i) => i.code), ['BBB0001', 'AAA0001']); // BBB now unlocks a full-weight elective
  assert.match(starred[0].reason, /desbloquea 0 materias \+ 1 optativa|desbloquea 1 optativa/);
});

test('criticalPath ignores electives (required progress only)', () => {
  const st = wstatus();
  const cp = C.criticalPath(synth(), st, { ctx: C.buildContext([synth()]) });
  assert.deepEqual(cp.courses.filter((c) => c.startsWith('EEE')), []);
});

test('describeUnlocks: omits zero electives, handles singular and plural', () => {
  assert.equal(C.describeUnlocks({ required: 5, electives: 0, starred: 0 }, false), '5');
  assert.equal(C.describeUnlocks({ required: 5, electives: 2, starred: 1 }, false), '5 + 3 optativas');
  assert.equal(C.describeUnlocks({ required: 1, electives: 0, starred: 1 }, true), '1 materia + 1 optativa');
  assert.equal(C.describeUnlocks({ required: 0, electives: 2, starred: 0 }, false), '2 optativas');
});

// ---- real data -------------------------------------------------------------------------------

test('LEMI: IDI1350 unlocks 5 required + 3 electives, score 5 + 3w with w = 12 / available', () => {
  const lemi = programs.find((p) => p.id === 'P-LEMI');
  const st = C.programStatus(dataCtx, 'P-LEMI', new Set());
  // 109 raw elective credits, 100 once equivalent electives (same course under two codes) count once
  const raw = lemi.courses.filter((c) => c.kind === 'elective').reduce((a, c) => a + c.credits, 0);
  assert.ok(raw > 100);
  assert.equal(st.weight.available, 100);
  const w = 12 / 100;
  near(st.weight.w, w);
  assert.equal(st.weight.remaining, 12);
  const r = row(st, 'IDI1350');
  assert.deepEqual(r.unlocks, { required: 5, electives: 3, starred: 0 });
  near(r.score, 5 + 3 * w);
  const starred = row(C.programStatus(dataCtx, 'P-LEMI', new Set(), { interested: ['IDI3410'] }), 'IDI1350');
  near(starred.score - r.score, 1 - w);
});

test('every program derives w from its own slots and electives (no hardcoded codes)', () => {
  for (const p of programs) {
    const st = C.programStatus(dataCtx, p.id, new Set());
    assert.ok(st.weight.w >= 0 && st.weight.w <= 1, p.id);
    const remaining = st.slots.filter((s) => s.slotType === 'language' || s.slotType === 'generic').reduce((a, s) => a + s.total - s.filled, 0);
    assert.equal(st.weight.remaining, remaining, p.id);
    if (!remaining || !st.weight.available) assert.equal(st.weight.w, 0, p.id);
  }
});

// ---- UI --------------------------------------------------------------------------------------

// IDI1350 needs IDI1260; mark every earlier required semester as passed so it shows up in "Disponibles ahora".
function bootWithIdi1350() {
  const b = boot();
  b.store.current = 'P-LEMI';
  const lemi = b.ctx.core.byId.get('P-LEMI');
  const sem = lemi.courses.find((c) => c.code === 'IDI1350').semester;
  b.ctx.doc().completed.push(...lemi.courses.filter((c) => c.kind === 'required' && c.semester < sem).map((c) => ({ code: c.code })));
  b.ctx.navigate('progress');
  return b;
}
const planRow = (b, code) => find(b.app, (n) => n.tag === 'tr' && /clickable/.test(n.className) && textOf(n).includes(code))[0];

test('Plan: row shows "desbloquea 5 + 3 optativas", explanatory line, grouped unlock list and starred marker', () => {
  const b = bootWithIdi1350();
  const r = planRow(b, 'IDI-1350');
  assert.match(textOf(r), /desbloquea 5\s+\+ 3 optativas/);
  // Two stacked lines so the narrow column never overflows into "N directas".
  const cell = find(r, (n) => n.tag === 'td' && /\bunlocks\b/.test(n.className))[0];
  assert.ok(cell, 'the unlocks cell is marked');
  assert.deepEqual(find(cell, (n) => n.tag === 'span').map((s) => [s.className, textOf(s)]), [['ul-main', 'desbloquea 5'], ['ul-opt', '+ 3 optativas']]);
  const w = b.ctx.status().weight; // passing the earlier semesters also credits some equivalent electives
  const pct = (Math.round(w.w * 1000) / 10).toLocaleString('es');
  assert.equal(w.remaining, 12);
  assert.ok(textOf(b.app).includes('Las optativas cuentan ' + pct + ' % de una obligatoria (te faltan 12 de ' + w.available + ' créditos optativos disponibles); las que marcas con ★ cuentan completas.'));
  b.click(r);
  const list = () => find(b.app, (n) => n.attrs && n.attrs['data-role'] === 'unlock-list')[0];
  assert.match(textOf(list()), /IDI1350 desbloquea 8 materias:/);
  assert.match(textOf(list()), /Obligatorias \(5\)/);
  assert.match(textOf(list()), /Optativas \(3\)/);
  assert.doesNotMatch(textOf(list()), /cuenta completa/);
  b.ctx.update(() => b.ctx.C.toggleInterest(b.ctx.doc(), 'IDI3410'));
  assert.match(textOf(list()), /IDI-3410[^★]*★ cuenta completa/);
});

test('Plan: explanatory line handles w = 0 once the elective credits are done', () => {
  const b = boot();
  b.store.current = 'P-LEMI';
  const lemi = b.ctx.core.byId.get('P-LEMI');
  const langs = [];
  let credits = 0;
  for (const c of lemi.courses.filter((x) => x.kind === 'elective')) if (credits < 12 && !langs.some((l) => b.ctx.core.equivalent(l.code, c.code))) { langs.push(c); credits += c.credits; }
  b.ctx.doc().completed.push(...langs.map((c) => ({ code: c.code })));
  assert.equal(b.ctx.status().weight.remaining, 0);
  b.ctx.navigate('progress');
  assert.match(textOf(b.app), /ya completaste los créditos optativos/);
});

test('"Optativa" badge with accessible text on elective rows, which show "optativa" instead of a semester', () => {
  const b = boot();
  b.store.current = 'P-LEMI';
  b.ctx.navigate('progress');
  const art = planRow(b, 'ART-1130');
  assert.ok(art, 'an elective is available on a fresh doc');
  assert.ok(find(art, (n) => /\bbadge elective\b/.test(n.className || '') && textOf(n) === 'Optativa').length === 1);
  assert.doesNotMatch(textOf(art), /sem\. 8/);
  assert.match(textOf(art), /optativa/);
});

test('Map: passed electives carry the Optativa tag and the side panel splits unlocks', () => {
  const b = boot();
  b.store.current = 'P-LEMI';
  b.ctx.doc().completed.push({ code: 'ART1130' });
  b.ctx.navigate('map');
  const tags = find(b.app, (n) => /\bpm-tag\b/.test(n.className || '') && textOf(n) === 'Optativa');
  assert.ok(tags.length >= 1);
  const UI = b.sandbox.PensumUI;
  const C2 = b.sandbox.PensumCore;
  const core = b.ctx.core;
  const program = core.byId.get('P-LEMI');
  const status = C2.programStatus(core, 'P-LEMI', new Set());
  const model = UI.map.buildModel({ C: C2, coreCtx: core, program, status, entries: [], passingGrade: 70 });
  const info = UI.map.panelInfo(model, 'IDI1350', { C: C2, coreCtx: core, passed: new Set() });
  assert.equal(info.unlocksTotal, 8);
  assert.equal(info.unlocksElective, 3);
  assert.ok(info.unlocks.every((u) => typeof u.elective === 'boolean'));
});
