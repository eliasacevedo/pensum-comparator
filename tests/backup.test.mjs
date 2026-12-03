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
  assert.match(extra.warnings[0], /Unknown keys were ignored: futureThing, other/);
  const bad = (x, re) => { const r = a.B.parse(typeof x === 'string' ? x : JSON.stringify(x)); assert.equal(r.ok, false); assert.match(r.error, re); };
  bad('{nope', /not a valid JSON/);
  bad('[1,2]', /expected a JSON object/);
  bad({ hello: 1 }, /not a Pensum Comparator backup/);
  bad(doc('P-LEMI'), /single progress file/);
  bad({ schema: 'pensum-comparator/progress@1', completed: [] }, /single progress file/);
  bad({ schema: 'pensum-comparator/exams@1', exams: [] }, /exam definitions file/);
  bad({ schema: 'pensum-comparator/backup@2' }, /different version/);
  bad({ schema: 'pensum-comparator/backup@1', progress: [] }, /"progress" must be an object/);
  const partial = a.B.parse(JSON.stringify({ schema: 'pensum-comparator/backup@1', progress: { 'P-LEMI': 'junk', 'P-PSIC': doc('P-PSIC') }, programs: 'x', exams: { exams: [{ id: 'bad' }] } }));
  assert.equal(partial.ok, true);
  assert.deepEqual(Object.keys(partial.backup.progress), ['P-PSIC']);
  assert.ok(partial.warnings.some((w) => /P-LEMI was unreadable/.test(w)));
  assert.ok(partial.warnings.some((w) => /not a list/.test(w)));
  assert.ok(partial.warnings.some((w) => /exam definitions were invalid/.test(w)));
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
  assert.ok(plan.conflicts.some((c) => /IDI0230: current grade 70, backup grade 85 -> kept grade 85/.test(c)));
  assert.ok(plan.conflicts.some((c) => /IDI0240: current grade 90, backup grade 60 -> kept grade 90/.test(c)));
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
  assert.ok(plan.notes.some((n) => /P-PSIC .* newer version/.test(n)));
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
    assert.match(res.error, /storage is full: nothing was imported and your previous data is unchanged/);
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
  assert.match(res.error, /safety copy .* could not be saved/);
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

// ---- dialog ----------------------------------------------------------------------------------

const open = (b) => { b.sandbox.PensumUI.getDataActions().find((x) => x.id === 'import-everything').run(b.ctx); return find(b.body, (n) => n.tag === 'dialog').pop(); };
const preview = (dlg, text) => { find(dlg, (n) => n.tag === 'textarea')[0].value = text; (btn(dlg, 'Preview').listeners.click[0])({}); };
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
  assert.match(textOf(dlg), /not a Pensum Comparator backup/);
  preview(dlg, file);
  const t = textOf(dlg);
  assert.match(t, /Progress: P-LEMI \(2 courses\), P-PSIC \(1 course\); Imported pensums: 1; Your exams: 1; Sections: yes; Settings: yes/);
  assert.match(t, /P-LEMI: current 1 course .* backup 2 courses \(after merge: 2 courses\)/);
  assert.match(t, /P-PSIC: current none .* backup 1 course/);
  assert.ok(btn(dlg, 'Download current data first'));
  assert.deepEqual(plain(b.sandbox.PensumUI.a11y.auditNames(dlg)), [], 'preview state');
  pick(radio(dlg, 'replace'));
  assert.match(textOf(dlg), /backup 2 courses(?! \(after)/);
  b.click(btn(dlg, 'Import'));
  assert.match(textOf(dlg), /Replace all data\?/);
  assert.deepEqual(plain(b.sandbox.PensumUI.a11y.auditNames(dlg)), [], 'confirm state');
  assert.equal(b.doc.activeElement, btn(dlg, 'Yes, replace everything'));
  b.click(btn(dlg, 'Back'));
  assert.ok(btn(dlg, 'Import'));
  b.click(btn(dlg, 'Cancel'));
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
  b.click(btn(dlg, 'Download current data first'));
  assert.equal(got.settings.creditCap, 21);
  pick(radio(dlg, 'replace'));
  b.click(btn(dlg, 'Import'));
  assert.equal(b.storage['pc/v2/progress/P-PSIC'], undefined, 'nothing happens before the confirmation');
  b.click(btn(dlg, 'Yes, replace everything'));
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
  b.click(btn(dlg, 'Import'));
  assert.match(textOf(dlg), /safety copy .* could not be saved/);
  assert.ok(btn(dlg, 'Import'), 'buttons are still there');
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
  assert.match(textOf(r.app), /Imported backup from \d{4}-\d{2}-\d{2}\./);
  assert.deepEqual(plain(r.sandbox.PensumUI.a11y.auditNames(r.app)), []);
  const restoreBtn = btn(r.app, 'Restore previous data');
  assert.ok(restoreBtn);
  r.click(restoreBtn);
  assert.ok(r.sandbox.confirms.some((m) => /Restore the data from before the import/.test(m)));
  assert.equal(r.reloads, 1);
  assert.deepEqual(managed(r.storage), managed(before));
  assert.equal(r.storage['pc/v2/backup.notice'], undefined);
});

test('Dismiss on the import banner clears the notice', () => {
  const d = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, onboardingDone: true }), 'pc/v2/backup.notice': JSON.stringify({ at: '2026-12-03T10:00:00.000Z', backupExportedAt: '2026-12-01T00:00:00.000Z', snapshot: 'pc/v2/backup.pre-import-1' }) });
  assert.match(textOf(d.app), /Imported backup from 2026-12-01\./);
  const box = find(d.app, (n) => n.tag === 'div' && /Imported backup from/.test(textOf(n)) && btn(n, 'Dismiss')).pop();
  d.click(btn(box, 'Dismiss'));
  assert.equal(d.storage['pc/v2/backup.notice'], undefined);
  assert.doesNotMatch(textOf(d.app), /Imported backup from/);
});

test('restore declined at the confirm leaves everything as it is; a vanished safety copy removes the Restore button', () => {
  const file = backupOf(seeded());
  const a = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, creditCap: 21, onboardingDone: true }) });
  a.B.apply(file, { mode: 'replace' });
  const r = app(a.storage, { confirm: false });
  const after = managed(r.storage);
  r.click(btn(r.app, 'Restore previous data'));
  assert.equal(r.reloads, 0);
  assert.deepEqual(managed(r.storage), after);
  const gone = { ...a.storage };
  for (const k of Object.keys(gone)) if (k.startsWith('pc/v2/backup.pre-import-')) delete gone[k];
  const g = app(gone);
  assert.match(textOf(g.app), /safety copy of your previous data is no longer available/);
  assert.equal(btn(g.app, 'Restore previous data'), undefined);
});

test('shell banners: extra action buttons and onDismiss', () => {
  const b = app({ 'pc/v2/settings': JSON.stringify({ schema: 2, onboardingDone: true }) });
  let ran = 0, dismissed = 0;
  b.ctx.addBanner({ id: 't', kind: 'ok', text: 'hello', actions: [{ label: 'Do it', run: () => { ran++; } }], onDismiss: () => { dismissed++; } });
  b.ctx.render();
  b.click(btn(b.app, 'Do it'));
  assert.equal(ran, 1);
  b.click(find(b.app, (n) => n.tag === 'div' && n.className === 'msg ok').map((m) => btn(m, 'Dismiss'))[0]);
  assert.equal(dismissed, 1);
  assert.doesNotMatch(textOf(b.app), /hello/);
});
