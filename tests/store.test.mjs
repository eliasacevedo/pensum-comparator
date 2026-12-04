import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import '../scripts/load-core.mjs';
import { root } from '../scripts/sources.mjs';

const C = globalThis.PensumCore;

// ---- fake localStorage -----------------------------------------------------------------
function fakeStorage() {
  const m = new Map();
  const s = {
    failWrites: null, // set to an Error to make setItem throw
    failKey: null, // (key) => Error|null: fail only some keys
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) { if (s.failWrites) throw s.failWrites; const e = s.failKey && s.failKey(k); if (e) throw e; m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    keys: () => [...m.keys()],
  };
  return s;
}
function quotaError() { const e = new Error('The quota has been exceeded.'); e.name = 'QuotaExceededError'; return e; }

let LS;
function reset() { LS = fakeStorage(); globalThis.localStorage = LS; globalThis.PensumUI = globalThis.PensumUI || {}; }
await import(pathToFileURL(join(root, 'src/ui/store.js')).href);
const store = () => globalThis.PensumUI.store;

const course = (code) => ({ code, name: code, credits: 3, kind: 'required', semester: 1, equivalents: [], prereq: { groups: [], all: false } });
const core = C.buildContext([
  { id: 'P1', university: 'UASD', courses: [course('AAA0001'), course('BBB0001'), course('CCC0001')] },
  { id: 'P2', university: 'UASD', courses: [course('DDD0001')] },
]);
const V1 = 'pensum-comparator/progress@1';
const v1Doc = (over = {}) => ({
  schema: V1, university: 'UASD', programId: 'P1', passingGrade: 70,
  completed: [{ code: 'AAA0001', grade: 85, term: '2024-1' }, { code: 'BBB0001' }, { code: 'CCC0001', grade: 150 }],
  plan: { term: '2025-1', sections: [{ courseCode: 'AAA0001', section: '01' }] },
  interested: ['CCC0001'], ...over,
});
const v1Store = () => ({ current: 'P2', docs: { P1: v1Doc(), P2: v1Doc({ programId: 'P2', completed: [{ code: 'DDD0001', grade: 90 }], plan: { term: null, sections: [] }, interested: [] }) } });

// ---- migrate (pure) --------------------------------------------------------------------

test('migrate: v1 progress doc -> v2, defaults via to passed, keeps invalid-grade entries as data', () => {
  const m = C.migrate(v1Doc({ completed: [{ code: 'AAA0001', grade: 85 }, { code: 'CCC0001', grade: 150 }, { code: 'BBB0001', via: 'exam', source: 'exam' }, { code: 'DDD0001', via: 'bogus', source: 'bogus' }] }));
  assert.equal(m.schema, 2);
  assert.equal(m.programId, 'P1');
  assert.deepEqual(m.exams, []);
  assert.deepEqual(m.completed.map((e) => e.via), ['passed', 'passed', 'exam', 'passed']);
  assert.equal(m.completed[2].source, 'exam');
  assert.ok(!('source' in m.completed[3]));
  assert.equal(m.completed[1].grade, 150); // pure migration never destroys data
  assert.equal(m.updatedAt, null);
  assert.equal(C.migrate(v1Doc(), { now: '2026-01-01T00:00:00.000Z' }).updatedAt, '2026-01-01T00:00:00.000Z');
});

test('migrate: idempotent on v2 and does not mutate its input', () => {
  const input = v1Doc();
  const frozen = JSON.stringify(input);
  const once = C.migrate(input);
  assert.equal(JSON.stringify(input), frozen);
  const twice = C.migrate(once);
  assert.equal(twice, once);
  assert.deepEqual(C.migrate(JSON.parse(JSON.stringify(once))), once);
  const bundle = C.migrate(v1Store());
  assert.deepEqual(C.migrate(bundle), bundle);
});

test('migrate: v1 store becomes a v2 bundle with settings', () => {
  const info = C.migrateInfo(v1Store());
  assert.equal(info.kind, 'store');
  assert.equal(info.doc.settings.currentProgram, 'P2');
  assert.deepEqual(Object.keys(info.doc.progress), ['P1', 'P2']);
  assert.equal(info.doc.progress.P2.programId, 'P2');
});

test('migrate: future or unknown schema is returned untouched with a warning', () => {
  const future = { schema: 3, completed: [{ code: 'AAA0001' }], extra: true };
  const info = C.migrateInfo(future);
  assert.equal(info.doc, future);
  assert.equal(info.kind, 'unsupported');
  assert.match(info.warning, /más reciente/);
  assert.equal(C.migrate(future), future);
  assert.equal(C.migrateInfo({ schema: 'something/else@9' }).kind, 'unsupported');
  assert.equal(C.migrateInfo(null).kind, 'unsupported');
  assert.equal(C.migrateInfo([]).kind, 'unsupported');
});

// ---- load: v1 -> v2 one-time migration -------------------------------------------------

test('load migrates the v1 store once: v2 keys written, old key kept as .v1-backup, migratedAt set', () => {
  reset();
  const raw = JSON.stringify(v1Store());
  LS.setItem(C.SCHEMA_V1, raw);
  const r = store().load(core, 'P1');
  assert.equal(r.store.current, 'P2');
  assert.deepEqual(Object.keys(r.store.docs).sort(), ['P1', 'P2']);
  const p1 = r.store.docs.P1;
  assert.equal(p1.completed.find((e) => e.code === 'AAA0001').grade, 85);
  const bad = p1.completed.find((e) => e.code === 'CCC0001');
  assert.equal(bad.invalid, true); // invalid grade fails closed
  assert.equal(bad.rawGrade, '150');
  assert.ok(r.problems.some((p) => /Nota no válida/.test(p)));
  assert.ok(p1.completed.every((e) => e.via === 'passed'));
  // storage layout
  assert.equal(LS.getItem(C.SCHEMA_V1), null);
  assert.equal(LS.getItem(C.SCHEMA_V1 + '.v1-backup'), raw);
  assert.deepEqual(store().listProgressIds().sort(), ['P1', 'P2']);
  const settings = JSON.parse(LS.getItem('pc/v2/settings'));
  assert.equal(settings.schema, 2);
  assert.equal(settings.currentProgram, 'P2');
  assert.equal(settings.creditCap, 18);
  assert.equal(typeof settings.migratedAt, 'string');
  const stored = JSON.parse(LS.getItem('pc/v2/progress/P1'));
  assert.equal(stored.schema, 2);
  assert.equal(stored.programId, 'P1');
  assert.deepEqual(stored.exams, []);
  assert.deepEqual(stored.interested, ['CCC0001']);
  assert.equal(stored.plan.sections[0].courseCode, 'AAA0001');
  // second load: no migration, no problems from the repaired invalid entry, backup untouched
  const again = store().load(core, 'P1');
  assert.deepEqual(again.problems, []);
  assert.equal(again.store.current, 'P2');
  assert.equal(LS.getItem(C.SCHEMA_V1 + '.v1-backup'), raw);
});

test('load keeps imported-program docs in storage (no banner, no data loss) when the program is not loaded yet', () => {
  reset();
  LS.setItem('pc/v2/progress/IMPORTED', JSON.stringify({ schema: 2, programId: 'IMPORTED', completed: [{ code: 'ZZZ0001', via: 'passed' }], plan: { term: null, sections: [] }, interested: [], exams: [], updatedAt: 'x' }));
  const r = store().load(core, 'P1');
  assert.deepEqual(r.problems, []);
  assert.deepEqual(Object.keys(r.store.docs), []);
  assert.equal(store().loadProgress('IMPORTED').completed[0].code, 'ZZZ0001');
  store().save(r.store);
  assert.ok(LS.getItem('pc/v2/progress/IMPORTED'));
});

test('v1 migration with unknown programs keeps their docs', () => {
  reset();
  LS.setItem(C.SCHEMA_V1, JSON.stringify({ current: 'GONE', docs: { GONE: v1Doc({ programId: 'GONE' }) } }));
  const r = store().load(core, 'P1');
  assert.equal(r.store.current, 'P1');
  assert.deepEqual(store().listProgressIds(), ['GONE']);
});

test('load does not re-migrate when v2 data already exists, and leaves the v1 key alone', () => {
  reset();
  store().saveSettings({ theme: 'dark' });
  LS.setItem(C.SCHEMA_V1, JSON.stringify(v1Store()));
  store().load(core, 'P1');
  assert.ok(LS.getItem(C.SCHEMA_V1));
  assert.deepEqual(store().listProgressIds(), []);
});

// ---- corrupt storage -------------------------------------------------------------------

test('corrupt v1 JSON: raw kept under .corrupt-<ts>, defaults used, problem reported, never throws', () => {
  reset();
  LS.setItem(C.SCHEMA_V1, '{not json');
  const r = store().load(core, 'P1');
  assert.deepEqual(r.store, { current: 'P1', docs: {} });
  assert.ok(r.problems.length >= 1);
  const k = LS.keys().find((x) => x.startsWith(C.SCHEMA_V1 + '.corrupt-'));
  assert.ok(k);
  assert.equal(LS.getItem(k), '{not json');
  assert.equal(LS.getItem(C.SCHEMA_V1), null);
});

test('corrupt v2 progress doc and settings: raw copies kept, defaults used, others unaffected', () => {
  reset();
  LS.setItem('pc/v2/settings', 'oops');
  LS.setItem('pc/v2/progress/P1', '[1,2,3]');
  LS.setItem('pc/v2/progress/P2', JSON.stringify({ schema: 2, programId: 'P2', completed: [{ code: 'DDD0001', grade: 88, via: 'exam' }], plan: { term: null, sections: [] }, interested: [], exams: [] }));
  const r = store().load(core, 'P1');
  assert.equal(r.store.current, 'P1');
  assert.deepEqual(Object.keys(r.store.docs), ['P2']);
  assert.equal(r.store.docs.P2.completed[0].via, 'exam');
  assert.ok(r.problems.length >= 2);
  assert.ok(LS.keys().some((k) => k.startsWith('pc/v2/settings.corrupt-')));
  assert.ok(LS.keys().some((k) => k.startsWith('pc/v2/progress/P1.corrupt-')));
  assert.deepEqual(store().listProgressIds(), ['P2']); // corrupt copies are not listed as programs
  assert.deepEqual(store().loadSettings(), { schema: 2, passingGrade: 70, creditCap: 18, theme: 'auto', currentProgram: null, lastView: null, onboardingDone: false });
});

test('onboardingDone is a strict boolean setting that persists', () => {
  reset();
  assert.equal(store().loadSettings().onboardingDone, false);
  store().saveSettings({ onboardingDone: true });
  assert.equal(store().loadSettings().onboardingDone, true);
  store().saveSettings({ onboardingDone: 'yes' });
  assert.equal(store().loadSettings().onboardingDone, false); // anything but true falls back to the default
  store().saveSettings({ onboardingDone: true, lastView: 'map' });
  assert.deepEqual([store().loadSettings().onboardingDone, store().loadSettings().lastView], [true, 'map']);
});

test('settings are sanitized field by field', () => {
  reset();
  LS.setItem('pc/v2/settings', JSON.stringify({ schema: 2, passingGrade: 'abc', creditCap: 99, theme: 'neon', currentProgram: 5 }));
  assert.deepEqual(store().loadSettings(), { schema: 2, passingGrade: 70, creditCap: 18, theme: 'auto', currentProgram: null, lastView: null, onboardingDone: false });
  store().saveSettings({ passingGrade: 60, creditCap: 21, theme: 'dark', currentProgram: 'P2' });
  store().saveSettings({ lastView: 'map' });
  assert.equal(store().loadSettings().lastView, 'map');
  store().saveSettings({ lastView: '../bad key' });
  assert.equal(store().loadSettings().lastView, null); // invalid values fall back to the default, like every other field
  assert.deepEqual(store().loadSettings(), { schema: 2, passingGrade: 60, creditCap: 21, theme: 'dark', currentProgram: 'P2', lastView: null, onboardingDone: false });
});

test('a newer-schema doc is never destroyed: it is copied aside before being overwritten', () => {
  reset();
  const future = JSON.stringify({ schema: 7, programId: 'P1', secret: 'keep' });
  LS.setItem('pc/v2/progress/P1', future);
  const r = store().load(core, 'P1');
  assert.deepEqual(r.store.docs, {});
  assert.ok(r.problems.some((p) => /versión más reciente/.test(p)));
  assert.equal(LS.getItem('pc/v2/progress/P1'), future); // load never touches it
  const doc = C.emptyProgress('P1', 'UASD');
  doc.completed.push({ code: 'AAA0001' });
  assert.equal(store().saveProgress(doc), true);
  const k = LS.keys().find((x) => x.startsWith('pc/v2/progress/P1.future-'));
  assert.equal(LS.getItem(k), future);
});

test('storage unavailable: load returns defaults and a problem, save returns false', () => {
  reset();
  globalThis.localStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {}, key() { return null; }, length: 0 };
  const r = store().load(core, 'P1');
  assert.deepEqual(r.store, { current: 'P1', docs: {} });
  assert.match(r.problems[0], /no está disponible/);
  assert.equal(store().save({ current: 'P1', docs: { P1: C.emptyProgress('P1') } }), false);
});

// ---- quota -----------------------------------------------------------------------------

test('quota error on write: no throw, returns false, "Almacenamiento lleno" banner via the notifier', () => {
  reset();
  const banners = [];
  store().setNotifier((b) => banners.push(b));
  LS.failWrites = quotaError();
  const st = { current: 'P1', docs: { P1: C.emptyProgress('P1', 'UASD') } };
  assert.equal(store().save(st), false);
  assert.equal(store().saveSettings({ theme: 'dark' }), false);
  assert.equal(store().saveSections({ a: 1 }), false);
  assert.ok(banners.length >= 1);
  assert.equal(banners[0].id, 'storage-full');
  assert.match(banners[0].text, /Almacenamiento lleno/);
  assert.match(banners[0].text, /exporta tu progreso/);
  // after space frees up the same doc saves (the failed write was not cached as written)
  LS.failWrites = null;
  assert.equal(store().save(st), true);
  assert.ok(LS.getItem('pc/v2/progress/P1'));
  store().setNotifier(null);
});

test('a non-quota write failure returns false without the full banner', () => {
  reset();
  const banners = [];
  store().setNotifier((b) => banners.push(b));
  LS.failWrites = new Error('SecurityError');
  assert.equal(store().saveProgress(C.emptyProgress('P1')), false);
  assert.deepEqual(banners, []);
  store().setNotifier(null);
});

// ---- round-trips -----------------------------------------------------------------------

test('exams[] and entry via/source round-trip through saveProgress/loadProgress and the shell load/save', () => {
  reset();
  const doc = C.emptyProgress('P1', 'UASD');
  doc.completed.push({ code: 'AAA0001', grade: 91, via: 'exam', source: 'exam' }, { code: 'BBB0001', via: 'convalidated', source: 'record', term: '2023-2' });
  doc.exams = [{ examId: 'EX-1', passedAt: '2025-03-01', score: 88 }, { examId: 'EX-2' }, { bogus: true }];
  assert.equal(store().saveProgress(doc), true);
  const back = store().loadProgress('P1');
  assert.deepEqual(back.exams, [{ examId: 'EX-1', passedAt: '2025-03-01', score: 88 }, { examId: 'EX-2' }]);
  assert.deepEqual(back.completed.map((e) => [e.code, e.via, e.source]), [['AAA0001', 'exam', 'exam'], ['BBB0001', 'convalidated', 'record']]);
  assert.equal(back.schema, 2);
  assert.equal(typeof back.updatedAt, 'string');
  const loaded = store().load(core, 'P1');
  assert.deepEqual(loaded.problems, []);
  const d = loaded.store.docs.P1;
  assert.equal(d.exams.length, 2);
  assert.equal(d.completed[0].via, 'exam');
  assert.equal(d.completed[0].grade, 91);
});

test('shell save(store) does not wipe exams written by another module', () => {
  reset();
  const doc = C.emptyProgress('P1', 'UASD');
  doc.exams = [{ examId: 'EX-1', score: 75 }];
  store().saveProgress(doc);
  const shellDoc = C.emptyProgress('P1', 'UASD'); // has no exams field: shell never sees it
  delete shellDoc.exams;
  shellDoc.completed.push({ code: 'AAA0001' });
  assert.equal(store().save({ current: 'P1', docs: { P1: shellDoc } }), true);
  assert.deepEqual(store().loadProgress('P1').exams, [{ examId: 'EX-1', score: 75 }]);
  assert.equal(store().loadProgress('P1').completed.length, 1);
});

test('multiple program docs are stored under their own keys; current program lives in settings', () => {
  reset();
  const a = C.emptyProgress('P1', 'UASD'); a.completed.push({ code: 'AAA0001' });
  const b = C.emptyProgress('P2', 'UASD'); b.completed.push({ code: 'DDD0001', grade: 80 });
  assert.equal(store().save({ current: 'P2', docs: { P1: a, P2: b } }), true);
  assert.deepEqual(store().listProgressIds().sort(), ['P1', 'P2']);
  assert.equal(store().loadSettings().currentProgram, 'P2');
  const r = store().load(core, 'P1');
  assert.equal(r.store.current, 'P2');
  assert.equal(r.store.docs.P1.completed[0].code, 'AAA0001');
  assert.equal(r.store.docs.P2.completed[0].grade, 80);
  assert.equal(store().loadProgress('NOPE'), null);
});

test('unchanged docs are not rewritten (updatedAt stays stable)', () => {
  reset();
  const doc = C.emptyProgress('P1', 'UASD');
  store().saveProgress(doc);
  const first = LS.getItem('pc/v2/progress/P1');
  store().saveProgress(doc);
  assert.equal(LS.getItem('pc/v2/progress/P1'), first);
});

// ---- backup export / import ------------------------------------------------------------

test('exportAll -> importAll round-trips settings, progress, programs and sections', () => {
  reset();
  const a = C.emptyProgress('P1', 'UASD'); a.completed.push({ code: 'AAA0001', grade: 77, via: 'convalidated' }); a.exams = [{ examId: 'E1' }];
  store().save({ current: 'P1', docs: { P1: a } });
  store().saveSettings({ creditCap: 15, theme: 'light' });
  store().saveSections({ schema: 'x', sections: [] });
  LS.setItem('pc/v2/programs', JSON.stringify([{ id: 'IMP', courses: [] }]));
  const dump = store().exportAll();
  assert.equal(dump.schema, 2);
  assert.equal(dump.settings.creditCap, 15);
  assert.deepEqual(dump.programs, [{ id: 'IMP', courses: [] }]);
  assert.equal(dump.progress.P1.exams[0].examId, 'E1');
  const text = JSON.stringify(dump);
  reset();
  const res = store().importAll(text);
  assert.equal(res.ok, true);
  assert.deepEqual(res.imported, { progress: 1, settings: true, programs: true, exams: false, examsHidden: false, sections: true });
  assert.equal(store().loadSettings().theme, 'light');
  assert.equal(store().loadProgress('P1').completed[0].via, 'convalidated');
  assert.deepEqual(JSON.parse(LS.getItem('pc/v2/programs')), [{ id: 'IMP', courses: [] }]);
  assert.deepEqual(store().loadSections(), { schema: 'x', sections: [] });
});

test('importAll accepts v1 progress docs inside a backup and rejects junk without touching storage', () => {
  reset();
  const res = store().importAll({ schema: 2, progress: { P1: v1Doc() }, settings: { theme: 'dark' } });
  assert.equal(res.ok, true);
  assert.equal(store().loadProgress('P1').completed.find((e) => e.code === 'CCC0001').invalid, true);
  reset();
  for (const bad of ['nope', null, [], { schema: 9, progress: {} }, v1Doc(), { schema: 2 }]) {
    assert.equal(store().importAll(bad).ok, false);
  }
  assert.deepEqual(LS.keys(), []);
});

test('clear removes progress, settings and sections but keeps backups and corrupt copies', () => {
  reset();
  LS.setItem(C.SCHEMA_V1, JSON.stringify(v1Store()));
  store().load(core, 'P1');
  store().saveSections({ a: 1 });
  store().clear();
  assert.deepEqual(LS.keys(), [C.SCHEMA_V1 + '.v1-backup']);
});

// ---- advisory fixes (F2) ----------------------------------------------------------------

test('shell save does not overwrite exams another module persisted after load()', () => {
  reset();
  const seed = C.emptyProgress('P1', 'UASD');
  seed.exams = [{ examId: 'EX-1', score: 70 }];
  store().saveProgress(seed);
  const r = store().load(core, 'P1');
  assert.deepEqual(r.store.docs.P1.exams, [{ examId: 'EX-1', score: 70 }]);
  const other = store().loadProgress('P1');
  other.exams = [{ examId: 'EX-1', score: 70 }, { examId: 'EX-2', score: 90 }];
  assert.equal(store().saveProgress(other), true);
  r.store.docs.P1.completed.push({ code: 'AAA0001' });
  assert.equal(store().save(r.store), true);
  const after = store().loadProgress('P1');
  assert.deepEqual(after.exams.map((e) => e.examId), ['EX-1', 'EX-2']);
  assert.equal(after.completed.length, 1);
  // exams edited through the shell doc are still persisted
  r.store.docs.P1.exams = [{ examId: 'EX-3' }];
  store().save(r.store);
  assert.deepEqual(store().loadProgress('P1').exams.map((e) => e.examId), ['EX-3']);
});

test('a newer-schema doc is backed up even when this session never read it (program not loaded)', () => {
  reset();
  const future = JSON.stringify({ schema: 9, programId: 'P1', secret: 'keep' });
  LS.setItem('pc/v2/progress/P1', future);
  // load() skips ids it cannot place, so P1 is never read; use an unknown program id for the stored doc
  LS.setItem('pc/v2/progress/UNKNOWN', future);
  store().load(core, 'P1');
  const doc = C.emptyProgress('UNKNOWN', 'UASD');
  assert.equal(store().saveProgress(doc), true);
  assert.equal(LS.getItem(LS.keys().find((k) => k.startsWith('pc/v2/progress/UNKNOWN.future-'))), future);
  // importAll and shell save are covered the same way
  const f2 = JSON.stringify({ schema: 9, x: 1 });
  LS.setItem('pc/v2/progress/P2', f2);
  const imp = store().importAll({ schema: 2, kind: 'pensum-comparator/backup', progress: { P2: C.emptyProgress('P2', 'UASD') } });
  assert.equal(imp.ok, true);
  assert.equal(LS.getItem(LS.keys().find((k) => k.startsWith('pc/v2/progress/P2.future-'))), f2);
  const f3 = JSON.stringify({ schema: 9, s: 1 });
  LS.setItem('pc/v2/settings', f3);
  assert.equal(store().saveSettings({ theme: 'dark' }), true);
  assert.equal(LS.getItem(LS.keys().find((k) => k.startsWith('pc/v2/settings.future-'))), f3);
});

test('a partial v1 migration is retried on the next load and never overwrites migrated docs', () => {
  reset();
  const raw = JSON.stringify(v1Store());
  LS.setItem(C.SCHEMA_V1, raw);
  LS.failKey = null;
  LS.failKey = (k) => (k === 'pc/v2/progress/P2' || k === 'pc/v2/settings' ? quotaError() : null);
  const first = store().load(core, 'P1');
  assert.ok(first.problems.some((p) => /No se pudo terminar de migrar/.test(p)));
  assert.equal(LS.getItem(C.SCHEMA_V1), raw); // old data untouched
  assert.deepEqual(store().listProgressIds(), ['P1']);
  // user data written in v2 meanwhile must survive the retry
  const p1 = store().loadProgress('P1');
  p1.completed.push({ code: 'BBB0001', grade: 99 });
  store().saveProgress(p1);
  LS.failKey = null;
  const second = store().load(core, 'P1');
  assert.deepEqual(store().listProgressIds().sort(), ['P1', 'P2']);
  assert.equal(second.store.docs.P2.completed[0].code, 'DDD0001');
  assert.equal(second.store.docs.P1.completed.find((e) => e.code === 'BBB0001').grade, 99);
  assert.equal(LS.getItem(C.SCHEMA_V1), null);
  assert.equal(LS.getItem(C.SCHEMA_V1 + '.v1-backup'), raw);
  assert.equal(typeof JSON.parse(LS.getItem('pc/v2/settings')).migratedAt, 'string');
  assert.equal(LS.getItem('pc/v2/migration-pending'), null);
});

test('save never throws on null or non-object docs', () => {
  reset();
  const good = C.emptyProgress('P1', 'UASD');
  assert.equal(store().save({ current: 'P1', docs: { P1: good, P2: null, X: 5, Y: [] } }), true);
  assert.deepEqual(store().listProgressIds(), ['P1']);
});

test('exportAll/importAll cover user exams and hidden official exams; safety copies and the migration marker stay out', () => {
  reset();
  const exams = { schema: 'pensum-comparator/exams@1', exams: [{ id: 'ex-1' }] };
  const hidden = { 'P1': ['en-1-2'] };
  LS.setItem('pc/v2/exams', JSON.stringify(exams));
  LS.setItem('pc/v2/exams.hidden', JSON.stringify(hidden));
  for (const k of ['pc/v2/exams.invalid-1', 'pc/v2/progress/P1.corrupt-5', 'pc/v2/settings.future-9', 'pc/v2/backup.pre-import-1', 'pc/v2/backup.notice', 'pc/v2/migration-pending', 'pensum-comparator/progress@1.v1-backup']) LS.setItem(k, '"x"');
  const dump = store().exportAll();
  assert.deepEqual(dump.exams, exams);
  assert.deepEqual(dump.examsHidden, hidden);
  assert.deepEqual(Object.keys(dump.progress), []);
  assert.deepEqual(store().managedKeys().sort(), ['pc/v2/exams', 'pc/v2/exams.hidden']);
  const text = JSON.stringify(dump);
  reset();
  const res = store().importAll(text);
  assert.equal(res.imported.exams, true);
  assert.equal(res.imported.examsHidden, true);
  assert.deepEqual(JSON.parse(LS.getItem('pc/v2/exams')), exams);
  assert.deepEqual(JSON.parse(LS.getItem('pc/v2/exams.hidden')), hidden);
});
