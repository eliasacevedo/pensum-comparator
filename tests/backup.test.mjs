// T10 full backup: export envelope, validation, merge / replace planning, snapshots, quota safety, dialog (a11y) and the post-import banner,
// all through the real built page scripts (tests/helpers/app-harness.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, find, textOf } from './helpers/app-harness.mjs';

const plain = (x) => JSON.parse(JSON.stringify(x));
const btn = (root, label) => find(root, (n) => n.tag === 'button' && textOf(n).trim() === label)[0];
const doc = (id, over = {}) => ({ schema: 2, programId: id, university: 'UASD', passingGrade: 70, completed: [], plan: { term: null, sections: [] }, interested: [], exams: [], ...over });
const exam = (over = {}) => ({
  schema: 'pensum-comparator/exam@2', id: 'ex-band', university: 'UASD', programIds: ['P-LEMI'], name: 'Band exam',
  levelRule: { type: 'score-bands', bands: [{ min: 50, max: 79, grants: ['IDI0230'] }, { min: 80, grants: ['IDI0230', 'IDI0240'] }] },
  source: { kind: 'user' }, ...over,
});
const imported = (name) => ({ id: 'IMP-1', name, university: 'X', courses: [] });
const SECTIONS = { schema: 'pensum-comparator/sections@1', sections: [{ courseCode: 'IDI0230' }] };

/** A "browser A" with everything the backup must carry. */
function seeded(over = {}) {
  return {
    'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI', creditCap: 15, onboardingDone: true }),
    'pc/v2/progress/P-LEMI': JSON.stringify(doc('P-LEMI', { completed: [{ code: 'IDI0230', grade: 85 }, { code: 'IDI0240', grade: 60 }], interested: ['IDI0250'], exams: [{ examId: 'ex-band', score: 90 }] })),
    'pc/v2/progress/P-PSIC': JSON.stringify(doc('P-PSIC', { completed: [{ code: 'PSI1000', grade: 90 }] })),
    'pc/v2/programs': JSON.stringify([imported('from A')]),
    'pc/v2/exams': JSON.stringify({ schema: 'pensum-comparator/exams@1', exams: [exam({ name: 'Exam from A' })] }),
    'pc/v2/exams.hidden': JSON.stringify({ 'P-LEMI': ['en-1-2'] }),
    'pensum-comparator/sections@1': JSON.stringify(SECTIONS),
    // never exported / never snapshotted
    'pc/v2/progress/P-LEMI.corrupt-1': '{"junk":true}', 'pc/v2/settings.future-2': '{}', 'pc/v2/exams.invalid-3': '{}',
    'pc/v2/backup.pre-import-4': '{}', 'pc/v2/backup.notice': '{}', 'pc/v2/migration-pending': '1',
    ...over,
  };
}
const managed = (storage) => Object.fromEntries(Object.entries(storage).filter(([k]) => /^(pc\/v2\/(settings|progress\/[^.]+|programs|exams|exams\.hidden)|pensum-comparator\/sections@1)$/.test(k)).sort());
const app = (storage, opts = {}) => {
  const b = boot(storage, { view: null, ...opts });
  b.reloads = 0;
  b.sandbox.PensumUI.backup.configure({ reload: () => { b.reloads++; } });
  b.B = b.sandbox.PensumUI.backup;
  return b;
};
const backupOf = (storage) => { const a = app(storage); return JSON.stringify(a.B.build()); };

// ---- export ----------------------------------------------------------------------------------

test('Export everything: envelope + every managed key, no safety copies; the Data actions follow Export progress', () => {
  const a = app(seeded());
  const file = plain(a.B.build());
  assert.equal(file.schema, 'pensum-comparator/backup@1');
  assert.equal(file.app, 'pensum-comparator');
  assert.match(file.exportedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(Object.keys(file.progress).sort(), ['P-LEMI', 'P-PSIC']);
  assert.equal(file.settings.creditCap, 15);
  assert.equal(file.programs[0].name, 'from A');
  assert.equal(file.exams.exams[0].name, 'Exam from A');
  assert.deepEqual(file.examsHidden, { 'P-LEMI': ['en-1-2'] });
  assert.deepEqual(file.sections, SECTIONS);
  assert.equal(file.progress['P-LEMI'].exams[0].examId, 'ex-band');
  const text = JSON.stringify(file);
  assert.doesNotMatch(text, /corrupt|future|pre-import|migration-pending|junk/);
  const ids = a.sandbox.PensumUI.getDataActions().map((x) => x.id);
  assert.deepEqual(plain(ids.slice(ids.indexOf('export-progress'), ids.indexOf('export-progress') + 3)), ['export-progress', 'export-everything', 'import-everything']);
  let got = null;
  a.sandbox.PensumUI.download = (name, obj) => { got = { name, obj }; };
  a.sandbox.PensumUI.getDataActions().find((x) => x.id === 'export-everything').run(a.ctx);
  assert.match(got.name, /^pensum-comparator-backup-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(got.obj.schema, 'pensum-comparator/backup@1');
});

// ---- validation ------------------------------------------------------------------------------

test('parse: accepts the envelope and a raw exportAll(); rejects anything else with a clear message; unknown keys only warn', () => {
  const a = app(seeded());
  const ok = a.B.parse(JSON.stringify(a.B.build()));
  assert.equal(ok.ok, true);
  assert.deepEqual(plain(ok.warnings), []);
  const raw = a.B.parse(JSON.stringify(a.sandbox.PensumUI.store.exportAll()));
  assert.equal(raw.ok, true, 'raw exportAll object');
  assert.deepEqual(Object.keys(raw.backup.progress).sort(), ['P-LEMI', 'P-PSIC']);
  const extra = a.B.parse(JSON.stringify({ ...plain(a.B.build()), futureThing: 1, other: 2 }));
  assert.equal(extra.ok, true);
  assert.match(extra.warnings[0], /Se ignoraron claves desconocidas: futureThing, other/);
  const bad = (x, re) => { const r = a.B.parse(typeof x === 'string' ? x : JSON.stringify(x)); assert.equal(r.ok, false); assert.match(r.error, re); };
  bad('{nope', /no es un archivo JSON válido/);
  bad('[1,2]', /se esperaba un objeto JSON/);
  bad({ hello: 1 }, /no es una copia de seguridad del Comparador de pensums/);
  bad(doc('P-LEMI'), /archivo de progreso individual/);
  bad({ schema: 'pensum-comparator/progress@1', completed: [] }, /archivo de progreso individual/);
  bad({ schema: 'pensum-comparator/exams@1', exams: [] }, /archivo de definiciones de exámenes/);
  bad({ schema: 'pensum-comparator/backup@2' }, /otra versión de la aplicación/);
  bad({ schema: 'pensum-comparator/backup@1', progress: [] }, /"progress" debe ser un objeto/);
  const partial = a.B.parse(JSON.stringify({ schema: 'pensum-comparator/backup@1', progress: { 'P-LEMI': 'junk', 'P-PSIC': doc('P-PSIC') }, programs: 'x', exams: { exams: [{ id: 'bad' }] } }));
  assert.equal(partial.ok, true);
  assert.deepEqual(Object.keys(partial.backup.progress), ['P-PSIC']);
  assert.ok(partial.warnings.some((w) => /No se pudo leer el progreso de P-LEMI/.test(w)));
  assert.ok(partial.warnings.some((w) => /no eran una lista/.test(w)));
  assert.ok(partial.warnings.some((w) => /definiciones de exámenes no eran válidas/.test(w)));
});

// ---- replace round trip ----------------------------------------------------------------------

test('Replace all: browser B ends up with exactly the data of browser A (incl. settings, exams, pensums, sections) and a safety copy of B', () => {
  const file = backupOf(seeded());
  const before = { 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21 }), 'pc/v2/progress/P-LEMI': JSON.stringify(doc('P-LEMI', { completed: [{ code: 'FIL0110' }] })), 'pc/v2/progress/P-LEMF': JSON.stringify(doc('P-LEMF', { completed: [{ code: 'FIL0110' }] })), 'pensum-comparator/sections@1': JSON.stringify({ old: true }) };
  const b = app(before);
  const res = b.B.apply(file, { mode: 'replace' });
  assert.equal(res.ok, true);
  const got = managed(b.storage);
  assert.deepEqual(Object.keys(got), Object.keys(managed(seeded())));
  assert.equal(JSON.parse(got['pc/v2/settings']).creditCap, 15);
  assert.equal(JSON.parse(got['pc/v2/progress/P-LEMI']).completed.length, 2);
  assert.equal(got['pc/v2/progress/P-LEMF'], undefined, 'progress only in B was removed');
  assert.deepEqual(JSON.parse(got['pensum-comparator/sections@1']), SECTIONS);
  assert.equal(JSON.parse(got['pc/v2/programs'])[0].name, 'from A');
  assert.equal(JSON.parse(got['pc/v2/exams']).exams[0].name, 'Exam from A');
  assert.deepEqual(JSON.parse(got['pc/v2/exams.hidden']), { 'P-LEMI': ['en-1-2'] });
  // the safety copy holds B's previous state, and a notice remembers it
  const snap = JSON.parse(b.storage[res.snapshotKey]);
  assert.deepEqual(snap.keys, before);
  assert.equal(JSON.parse(b.storage['pc/v2/backup.notice']).snapshot, res.snapshotKey);
  assert.equal(b.reloads, 0, 'apply never reloads by itself');
});

// ---- merge -----------------------------------------------------------------------------------

test('Merge: higher grade wins, passing beats failing, interested/exams are unioned, current wins on pensums/exams/settings/sections unless "prefer backup"', () => {
  const file = backupOf(seeded());
  const cur = () => ({
    'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMF', creditCap: 20 }),
    'pc/v2/progress/P-LEMI': JSON.stringify(doc('P-LEMI', { completed: [{ code: 'IDI0230', grade: 70 }, { code: 'IDI0240', grade: 90 }, { code: 'IDI0250' }], interested: ['IDI0260'], exams: [{ examId: 'other', score: 80 }] })),
    'pc/v2/programs': JSON.stringify([imported('from B'), { id: 'ONLY-B', name: 'b', courses: [] }]),
    'pc/v2/exams': JSON.stringify({ schema: 'pensum-comparator/exams@1', exams: [exam({ name: 'Exam from B' })] }),
    'pensum-comparator/sections@1': JSON.stringify({ mine: true }),
  });
  const b = app(cur());
  const plan = b.B.plan(file, { mode: 'merge' });
  assert.equal(plan.conflicts.length, 2);
  assert.ok(plan.conflicts.some((c) => /IDI0230: actual nota 70, copia nota 85 -> se conservó nota 85/.test(c)));
  assert.ok(plan.conflicts.some((c) => /IDI0240: actual nota 90, copia nota 60 -> se conservó nota 90/.test(c)));
  assert.deepEqual(plain(plan.programs.map((p) => [p.id, p.current, p.backup, p.result])), [['P-LEMI', 3, 2, 3], ['P-PSIC', null, 1, 1]]);
  assert.equal(b.B.apply(file, { mode: 'merge' }).ok, true);
  const s = b.storage;
  const lemi = JSON.parse(s['pc/v2/progress/P-LEMI']);
  const byCode = Object.fromEntries(lemi.completed.map((e) => [e.code, e.grade]));
  assert.deepEqual(byCode, { IDI0230: 85, IDI0240: 90, IDI0250: undefined });
  assert.deepEqual([...lemi.interested].sort(), ['IDI0250', 'IDI0260']);
  assert.deepEqual(lemi.exams.map((e) => e.examId).sort(), ['ex-band', 'other']);
  assert.equal(JSON.parse(s['pc/v2/progress/P-PSIC']).completed[0].code, 'PSI1000', 'program only in the backup is added');
  assert.equal(JSON.parse(s['pc/v2/settings']).creditCap, 20, 'settings: current kept');
  assert.equal(JSON.parse(s['pc/v2/settings']).currentProgram, 'P-LEMF');
  assert.deepEqual(JSON.parse(s['pc/v2/programs']).map((p) => p.name), ['from B', 'b']);
  assert.equal(JSON.parse(s['pc/v2/exams']).exams[0].name, 'Exam from B');
  assert.deepEqual(JSON.parse(s['pensum-comparator/sections@1']), { mine: true });
  assert.deepEqual(JSON.parse(s['pc/v2/exams.hidden']), { 'P-LEMI': ['en-1-2'] });

  const c = app(cur());
  assert.equal(c.B.apply(file, { mode: 'merge', preferBackup: true }).ok, true);
  assert.equal(JSON.parse(c.storage['pc/v2/settings']).creditCap, 15, 'prefer backup: settings');
  assert.deepEqual(JSON.parse(c.storage['pc/v2/programs']).map((p) => p.name), ['from A', 'b']);
  assert.equal(JSON.parse(c.storage['pc/v2/exams']).exams[0].name, 'Exam from A');
  assert.deepEqual(JSON.parse(c.storage['pensum-comparator/sections@1']), SECTIONS);
  assert.equal(JSON.parse(c.storage['pc/v2/progress/P-LEMI']).completed.find((e) => e.code === 'IDI0240').grade, 90, 'progress merge semantics do not depend on the checkbox');
});

test('Merge leaves docs it does not change untouched (no updatedAt bump) and never overwrites a newer-schema doc', () => {
  const file = backupOf({ 'pc/v2/progress/P-LEMI': JSON.stringify(doc('P-LEMI', { completed: [{ code: 'IDI0230', grade: 80 }] })), 'pc/v2/progress/P-PSIC': JSON.stringify(doc('P-PSIC', { completed: [{ code: 'PSI1000' }] })) });
  const same = JSON.stringify({ ...doc('P-LEMI', { completed: [{ code: 'IDI0230', grade: 80 }] }), updatedAt: '2020-01-01T00:00:00.000Z' });
  const future = JSON.stringify({ schema: 9, programId: 'P-PSIC', completed: [], stuff: 'newer' });
  const b = app({ 'pc/v2/progress/P-LEMI': same, 'pc/v2/progress/P-PSIC': future });
  const plan = b.B.plan(file, { mode: 'merge' });
  assert.ok(plan.notes.some((n) => /progreso de P-PSIC .* versión más reciente/.test(n)));
  assert.equal(b.B.apply(file, { mode: 'merge' }).ok, true);
  assert.equal(JSON.parse(b.storage['pc/v2/progress/P-LEMI']).updatedAt, '2020-01-01T00:00:00.000Z');
  assert.equal(b.storage['pc/v2/progress/P-PSIC'], future);
});

// ---- snapshots -------------------------------------------------------------------------------

test('Snapshots: only the latest 2 are kept, and they are never part of an export or of a later snapshot', () => {
  const file = backupOf(seeded());
  const b = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21 }) });
  const keys = [];
  for (let i = 0; i < 3; i++) keys.push(b.B.apply(file, { mode: 'replace' }).snapshotKey);
  assert.deepEqual(plain(b.B.snapshots()), keys.slice(1));
  assert.equal(b.storage[keys[0]], undefined);
  assert.doesNotMatch(JSON.stringify(b.B.build()), /pre-import|backup\.notice/);
  const last = JSON.parse(b.storage[keys[2]]);
  assert.ok(Object.keys(last.keys).every((k) => !k.startsWith('pc/v2/backup.')), 'a snapshot holds only managed keys');
});

test('Restore previous data puts back the exact state from before the import (and clears the notice)', () => {
  const file = backupOf(seeded());
  const before = { 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21 }), 'pc/v2/progress/P-LEMF': JSON.stringify(doc('P-LEMF', { completed: [{ code: 'FIL0110', grade: 77 }] })), 'pc/v2/exams.hidden': '{"P-LEMF":["x"]}' };
  const b = app(before);
  const res = b.B.apply(file, { mode: 'replace' });
  assert.notDeepEqual(managed(b.storage), managed(before));
  assert.equal(b.B.restore(res.snapshotKey).ok, true);
  assert.deepEqual(managed(b.storage), managed(before));
  assert.equal(b.storage['pc/v2/backup.notice'], undefined);
  assert.equal(b.B.restore('pc/v2/backup.pre-import-0').ok, false, 'a missing snapshot is reported, not thrown');
});

// ---- quota -----------------------------------------------------------------------------------

const quota = () => { const e = new Error('The quota has been exceeded.'); e.name = 'QuotaExceededError'; return e; };
function failOn(b, test) {
  const ls = b.sandbox.localStorage, set = ls.setItem;
  ls.setItem = (k, v) => { if (test(k)) throw quota(); return set(k, v); };
}

for (const mode of ['merge', 'replace']) {
  test('quota error halfway through the commit (' + mode + '): nothing is applied, the previous data is back, no notice', () => {
    const file = backupOf(seeded());
    const before = { 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21 }), 'pc/v2/progress/P-LEMF': JSON.stringify(doc('P-LEMF', { completed: [{ code: 'FIL0110' }] })), 'pensum-comparator/sections@1': '{"old":1}' };
    const b = app(before);
    failOn(b, (k) => k === 'pc/v2/exams');
    const res = b.B.apply(file, { mode });
    assert.equal(res.ok, false);
    assert.match(res.error, /almacenamiento del navegador está lleno: no se importó nada y tus datos anteriores no cambiaron/);
    assert.deepEqual(managed(b.storage), managed(before));
    assert.equal(b.storage['pc/v2/backup.notice'], undefined);
    assert.deepEqual(plain(b.B.snapshots()), [], 'the unused safety copy is dropped');
  });
}

test('quota error while writing the safety copy: nothing is touched', () => {
  const file = backupOf(seeded());
  const before = { 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21 }) };
  const b = app(before);
  failOn(b, (k) => k.startsWith('pc/v2/backup.pre-import-'));
  const res = b.B.apply(file, { mode: 'replace' });
  assert.equal(res.ok, false);
  assert.match(res.error, /no se pudo guardar una copia de resguardo/);
  assert.deepEqual(managed(b.storage), managed(before));
});

test('apply rejects an invalid file before touching storage', () => {
  const before = { 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21 }) };
  const b = app(before);
  const res = b.B.apply('{"x":1}', { mode: 'replace' });
  assert.equal(res.ok, false);
  assert.deepEqual(plain(b.B.snapshots()), []);
  assert.deepEqual(managed(b.storage), managed(before));
});

// ---- R3 safety fixes: partial wipe, hostile ids, Replace preview ----------------------------

/** Fake quota by size: a write throws when keys+values would exceed `cap` characters. */
function capStorage(b, cap) {
  const ls = b.sandbox.localStorage, set = ls.setItem;
  const total = () => Object.entries(b.storage).reduce((n, [k, v]) => n + k.length + v.length, 0);
  ls.setItem = (k, v) => { if (total() - (k in b.storage ? k.length + b.storage[k].length : 0) + k.length + String(v).length > cap) throw quota(); return set(k, v); };
  return total;
}
const totalOf = (storage) => Object.entries(storage).reduce((n, [k, v]) => n + k.length + v.length, 0);

test('restore: a write failure halfway never leaves data partly wiped (state equals the state before)', () => {
  const a = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21, onboardingDone: true }), 'pc/v2/progress/P-LEMF': JSON.stringify(doc('P-LEMF', { completed: [{ code: 'FIL0110' }] })), 'pensum-comparator/sections@1': '{"old":1}' });
  const res = a.B.apply(backupOf(seeded()), { mode: 'replace' });
  assert.equal(res.ok, true);
  const b = app(a.storage);
  const before = { ...b.storage };
  failOn(b, (k) => k === 'pc/v2/progress/P-LEMF'); // the last-written key of the snapshot refuses
  const r = b.B.restore(res.snapshotKey);
  assert.equal(r.ok, false);
  assert.match(r.error, /no se restauró nada y tus datos actuales no cambiaron/);
  assert.deepEqual(managed(b.storage), managed(before));
  assert.equal(b.storage['pc/v2/backup.notice'], before['pc/v2/backup.notice'], 'the notice stays so the user can retry');
  assert.deepEqual(plain(b.B.snapshots()), [res.snapshotKey], 'the failed attempt leaves no extra copy; the source copy is kept');
});

test('restore: when the safety copy of the current data does not fit, nothing is removed and the banner offers the download', () => {
  const a = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21, onboardingDone: true }), 'pc/v2/progress/P-LEMF': JSON.stringify(doc('P-LEMF', { completed: [{ code: 'FIL0110' }] })) });
  const res = a.B.apply(backupOf(seeded()), { mode: 'replace' });
  const r1 = app(a.storage);
  const before = { ...r1.storage };
  capStorage(r1, totalOf(r1.storage) + 10);
  const out = r1.B.restore(res.snapshotKey);
  assert.equal(out.ok, false);
  assert.equal(out.needsDownload, true);
  assert.match(out.error, /No hay espacio suficiente para guardar una copia de resguardo .* Descarga primero tus datos actuales/);
  assert.deepEqual(r1.storage, before, 'nothing was removed or written');
  // the same through the banner button
  const r2 = app(a.storage);
  capStorage(r2, totalOf(r2.storage) + 10);
  r2.click(btn(r2.app, 'Restaurar datos anteriores'));
  assert.match(textOf(r2.app), /No hay espacio suficiente para guardar una copia de resguardo/);
  assert.ok(btn(r2.app, 'Descargar los datos actuales'), 'the download button is offered');
  assert.equal(r2.reloads, 0);
  assert.deepEqual(managed(r2.storage), managed(before));
});

test('Replace all that does not fit storage (size cap): refused or rolled back, state equals the state before', () => {
  const before = { 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21 }), 'pc/v2/progress/P-LEMF': JSON.stringify(doc('P-LEMF', { completed: [{ code: 'FIL0110' }] })), 'pensum-comparator/sections@1': '{"old":1}' };
  const fat = JSON.parse(backupOf(seeded()));
  fat.programs = [{ ...imported('x'), name: 'N'.repeat(5000) }];
  const b = app(before);
  capStorage(b, totalOf(b.storage) * 2 + 600);
  const snapshotBefore = { ...b.storage };
  const res = b.B.apply(JSON.stringify(fat), { mode: 'replace' });
  assert.equal(res.ok, false);
  assert.match(res.error, /no se importó nada y tus datos anteriores no cambiaron/);
  assert.deepEqual(b.storage, snapshotBefore);
});

const hostile = ['ok-1', 'x.corrupt-5', 'P-A.future-9', 'y.invalid-3', 'z.v1-backup', 'backup.pre-import-1', '../evil', 'a b', '.hidden', 'L'.repeat(65)];

test('progress ids from a backup are validated: reserved suffixes and odd shapes are skipped, listed as rejected, never written', () => {
  const file = JSON.parse(backupOf({}));
  file.progress = Object.fromEntries(hostile.map((id) => [id, doc(id, { completed: [{ code: 'IDI0230' }] })]));
  const b = app({ 'pc/v2/progress/x.corrupt-5': 'keep me', 'pc/v2/settings': JSON.stringify({ schema: 2, onboardingDone: true }) });
  const parsed = b.B.parse(JSON.stringify(file));
  assert.deepEqual(plain(parsed.backup.rejected), hostile.slice(1));
  assert.deepEqual(Object.keys(parsed.backup.progress), ['ok-1']);
  for (const mode of ['merge', 'replace']) {
    const plan = b.B.plan(JSON.stringify(file), { mode });
    assert.deepEqual([...plan.target.keys()].filter((k) => k.startsWith('pc/v2/progress/')), ['pc/v2/progress/ok-1']);
  }
  assert.equal(b.B.apply(JSON.stringify(file), { mode: 'merge' }).ok, true);
  assert.deepEqual(Object.keys(b.storage).filter((k) => k.startsWith('pc/v2/progress/')).sort(), ['pc/v2/progress/ok-1', 'pc/v2/progress/x.corrupt-5']);
  assert.equal(b.storage['pc/v2/progress/x.corrupt-5'], 'keep me');
});

test('dialog preview lists rejected ids', () => {
  const file = JSON.parse(backupOf({}));
  file.progress = { 'ok-1': doc('ok-1'), 'x.corrupt-5': doc('x.corrupt-5') };
  const b = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, onboardingDone: true }) });
  const dlg = open(b);
  preview(dlg, JSON.stringify(file));
  assert.match(textOf(dlg), /Rechazados \(no son ids de carrera válidos; no se importaron\)/);
  assert.match(textOf(dlg), /"x\.corrupt-5"/);
});

test('Replace preview names newer-schema (locked) docs and every other managed key that will be deleted', () => {
  const file = backupOf({ 'pc/v2/progress/P-LEMI': JSON.stringify(doc('P-LEMI')) });
  const future = JSON.stringify({ schema: 9, programId: 'P-NEW', completed: [], stuff: 'newer' });
  const b = app({ 'pc/v2/progress/P-NEW': future, 'pc/v2/progress/P-OLD': JSON.stringify(doc('P-OLD')), 'pensum-comparator/sections@1': '{"old":1}', 'pc/v2/settings': JSON.stringify({ schema: 2, onboardingDone: true }) });
  const merge = b.B.plan(file, { mode: 'merge' });
  assert.deepEqual(plain(merge.removedLocked), []);
  const plan = b.B.plan(file, { mode: 'replace' });
  assert.deepEqual(plain(plan.removed), ['P-OLD']);
  assert.deepEqual(plain(plan.removedLocked), ['P-NEW']);
  assert.ok(plan.removedOther.includes('las secciones guardadas'));
  const dlg = open(b);
  preview(dlg, file);
  pick(radio(dlg, 'replace'));
  assert.match(textOf(dlg), /escrito por una versión más reciente de la aplicación \(se conserva en la copia de resguardo\): P-NEW/);
  assert.match(textOf(dlg), /También se eliminará \(la copia de seguridad no lo incluye\): .*las secciones guardadas/);
  // and it really is kept in the safety copy
  const res = b.B.apply(file, { mode: 'replace' });
  assert.equal(JSON.parse(b.storage[res.snapshotKey]).keys['pc/v2/progress/P-NEW'], future);
});

// ---- dialog ----------------------------------------------------------------------------------

const open = (b) => { b.sandbox.PensumUI.getDataActions().find((x) => x.id === 'import-everything').run(b.ctx); return find(b.body, (n) => n.tag === 'dialog').pop(); };
const preview = (dlg, text) => { find(dlg, (n) => n.tag === 'textarea')[0].value = text; (btn(dlg, 'Vista previa').listeners.click[0])({}); };
const radio = (dlg, value) => find(dlg, (n) => n.tag === 'input' && n.attrs.type === 'radio' && n.value === value)[0];
const pick = (r) => { r.checked = true; r.listeners.change[0]({ target: r }); };

test('dialog: a11y contract (role, label, trap, focus return), named controls, preview text and comparison', () => {
  const file = backupOf(seeded());
  const b = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI', onboardingDone: true }), 'pc/v2/progress/P-LEMI': JSON.stringify(doc('P-LEMI', { completed: [{ code: 'IDI0230' }] })) });
  const opener = find(b.app, (n) => n.tag === 'summary')[0];
  opener.focus();
  const dlg = open(b);
  assert.equal(dlg.attrs.role, 'dialog');
  assert.equal(dlg.attrs['aria-modal'], 'true');
  assert.equal(find(dlg, (n) => n.tag === 'h3')[0].attrs.id, dlg.attrs['aria-labelledby']);
  assert.deepEqual(plain(b.sandbox.PensumUI.a11y.auditNames(dlg)), [], 'empty state');
  preview(dlg, '{"nope":1}');
  assert.match(textOf(dlg), /no es una copia de seguridad del Comparador de pensums/);
  preview(dlg, file);
  const t = textOf(dlg);
  assert.match(t, /Progreso: P-LEMI \(2 materias\), P-PSIC \(1 materia\); Pensums importados: 1; Tus exámenes: 1; Secciones: sí; Configuración: sí/);
  assert.match(t, /P-LEMI: actual 1 materia .* copia 2 materias \(después de combinar: 2 materias\)/);
  assert.match(t, /P-PSIC: actual ninguna .* copia 1 materia/);
  assert.ok(btn(dlg, 'Descargar los datos actuales primero'));
  assert.deepEqual(plain(b.sandbox.PensumUI.a11y.auditNames(dlg)), [], 'preview state');
  pick(radio(dlg, 'replace'));
  assert.match(textOf(dlg), /copia 2 materias(?! \(después)/);
  b.click(btn(dlg, 'Importar'));
  assert.match(textOf(dlg), /¿Reemplazar todos los datos\?/);
  assert.deepEqual(plain(b.sandbox.PensumUI.a11y.auditNames(dlg)), [], 'confirm state');
  assert.equal(b.doc.activeElement, btn(dlg, 'Sí, reemplazar todo'));
  b.click(btn(dlg, 'Volver'));
  assert.ok(btn(dlg, 'Importar'));
  b.click(btn(dlg, 'Cancelar'));
  assert.equal(dlg.open, false);
  assert.equal(b.doc.activeElement, opener, 'focus returns to the opener');
  assert.equal(b.reloads, 0);
  assert.equal(b.storage['pc/v2/progress/P-PSIC'], undefined, 'cancel changed nothing');
});

test('dialog: Download current data first exports the current backup; Replace needs the confirm step; success reloads', () => {
  const file = backupOf(seeded());
  const b = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21, onboardingDone: true }) });
  const dlg = open(b);
  preview(dlg, file);
  let got = null;
  b.sandbox.PensumUI.download = (name, obj) => { got = obj; };
  b.click(btn(dlg, 'Descargar los datos actuales primero'));
  assert.equal(got.settings.creditCap, 21);
  pick(radio(dlg, 'replace'));
  b.click(btn(dlg, 'Importar'));
  assert.equal(b.storage['pc/v2/progress/P-PSIC'], undefined, 'nothing happens before the confirmation');
  b.click(btn(dlg, 'Sí, reemplazar todo'));
  assert.deepEqual(Object.keys(managed(b.storage)), Object.keys(managed(seeded())));
  assert.equal(JSON.parse(b.storage['pc/v2/settings']).creditCap, 15);
  assert.equal(b.reloads, 1);
  assert.equal(dlg.open, false);
});

test('dialog: a failed import (storage full) stays open with the message and does not reload', () => {
  const b = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, onboardingDone: true }) });
  const dlg = open(b);
  preview(dlg, backupOf(seeded()));
  failOn(b, (k) => k.startsWith('pc/v2/backup.pre-import-'));
  b.click(btn(dlg, 'Importar'));
  assert.match(textOf(dlg), /no se pudo guardar una copia de resguardo/);
  assert.ok(btn(dlg, 'Importar'), 'buttons are still there');
  assert.equal(b.reloads, 0);
  assert.equal(dlg.open, true);
});

// ---- banner after the reload -----------------------------------------------------------------

test('after the reload: "Imported backup from <date>" banner with Restore previous data; restoring reloads again; Dismiss clears the notice', () => {
  const file = backupOf(seeded());
  const before = { 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21, onboardingDone: true }), 'pc/v2/progress/P-LEMF': JSON.stringify(doc('P-LEMF', { completed: [{ code: 'FIL0110' }] })) };
  const a = app(before);
  assert.equal(a.B.apply(file, { mode: 'replace' }).ok, true);
  // "reload": a fresh page on the same storage. Per-program undo history is memory only, so it starts clean.
  const r = app(a.storage);
  assert.equal(r.sandbox.PensumUI.marker.canUndo(), false);
  assert.match(textOf(r.app), /Se importó la copia de seguridad del \d{1,2} de \w+ de \d{4}\./);
  assert.deepEqual(plain(r.sandbox.PensumUI.a11y.auditNames(r.app)), []);
  const restoreBtn = btn(r.app, 'Restaurar datos anteriores');
  assert.ok(restoreBtn);
  r.click(restoreBtn);
  assert.ok(r.sandbox.confirms.some((m) => /Restaurar los datos de antes de la importación/.test(m)));
  assert.equal(r.reloads, 1);
  assert.deepEqual(managed(r.storage), managed(before));
  assert.equal(r.storage['pc/v2/backup.notice'], undefined);
});

test('Dismiss on the import banner clears the notice', () => {
  const d = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, onboardingDone: true }), 'pc/v2/backup.notice': JSON.stringify({ at: '2026-12-03T10:00:00.000Z', backupExportedAt: '2026-12-01T00:00:00.000Z', snapshot: 'pc/v2/backup.pre-import-1' }) });
  assert.match(textOf(d.app), /Se importó la copia de seguridad del 1 de diciembre de 2026\./);
  const box = find(d.app, (n) => n.tag === 'div' && /Se importó la copia de seguridad del/.test(textOf(n)) && btn(n, 'Descartar')).pop();
  d.click(btn(box, 'Descartar'));
  assert.equal(d.storage['pc/v2/backup.notice'], undefined);
  assert.doesNotMatch(textOf(d.app), /Se importó la copia de seguridad del/);
});

test('restore declined at the confirm leaves everything as it is; a vanished safety copy removes the Restore button', () => {
  const file = backupOf(seeded());
  const a = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21, onboardingDone: true }) });
  a.B.apply(file, { mode: 'replace' });
  const r = app(a.storage, { confirm: false });
  const after = managed(r.storage);
  r.click(btn(r.app, 'Restaurar datos anteriores'));
  assert.equal(r.reloads, 0);
  assert.deepEqual(managed(r.storage), after);
  const gone = { ...a.storage };
  for (const k of Object.keys(gone)) if (k.startsWith('pc/v2/backup.pre-import-')) delete gone[k];
  const g = app(gone);
  assert.match(textOf(g.app), /copia de resguardo de tus datos anteriores ya no está disponible/);
  assert.equal(btn(g.app, 'Restaurar datos anteriores'), undefined);
});

test('shell banners: extra action buttons and onDismiss', () => {
  const b = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, onboardingDone: true }) });
  let ran = 0, dismissed = 0;
  b.ctx.addBanner({ id: 't', kind: 'ok', text: 'hello', actions: [{ label: 'Do it', run: () => { ran++; } }], onDismiss: () => { dismissed++; } });
  b.ctx.render();
  b.click(btn(b.app, 'Do it'));
  assert.equal(ran, 1);
  b.click(find(b.app, (n) => n.tag === 'div' && n.className === 'msg ok').map((m) => btn(m, 'Descartar'))[0]);
  assert.equal(dismissed, 1);
  assert.doesNotMatch(textOf(b.app), /hello/);
});
