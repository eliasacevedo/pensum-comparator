import test from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import '../scripts/load-core.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const C = globalThis.PensumCore;

function fakeStorage() {
  const m = new Map();
  const s = {
    fail: false,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) { if (s.fail) throw new Error('quota'); m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    keys: () => [...m.keys()],
  };
  return s;
}
globalThis.localStorage = fakeStorage();
for (const f of ['dom.js', 'registry.js', 'exams.js']) await import(pathToFileURL(join(root, 'src/ui', f)).href);
const X = globalThis.PensumUI.exams;
const KEY = X.KEY;

const def = (over = {}) => ({
  schema: 'pensum-comparator/exam@1', id: 'ex-en', university: 'UASD', programIds: ['P-LEMI'], name: 'English placement',
  grants: [{ code: 'IDI0240' }], requirements: 'x', source: { kind: 'user' }, ...over,
});
const fileText = (...exams) => JSON.stringify({ schema: 'pensum-comparator/exams@1', exams });

test('exams UI persistence: load registers the definitions with the core', () => {
  globalThis.localStorage = fakeStorage();
  localStorage.setItem(KEY, fileText(def()));
  const list = X.load();
  assert.deepEqual(list.map((e) => e.id), ['ex-en']);
  assert.deepEqual(C.getExamDefs().map((e) => e.id), ['ex-en']);
  assert.deepEqual(X.problems, []);
  assert.equal(X.save([def({ id: 'ex-2', name: 'Two' })]), true);
  assert.deepEqual(C.getExamDefs().map((e) => e.id), ['ex-2']);
  assert.deepEqual(JSON.parse(localStorage.getItem(KEY)).exams.map((e) => e.id), ['ex-2']);
});

test('exams UI persistence: save returns false on a storage failure but keeps the definitions active', () => {
  globalThis.localStorage = fakeStorage();
  X.load();
  localStorage.fail = true;
  assert.equal(X.save([def()]), false);
  assert.deepEqual(C.getExamDefs().map((e) => e.id), ['ex-en']);
  assert.deepEqual(X.list().map((e) => e.id), ['ex-en']);
});

test('exams UI persistence: invalid or unreadable stored data is reported and a raw copy is kept before any overwrite', () => {
  globalThis.localStorage = fakeStorage();
  const raw = fileText(def(), def({ id: 'bad', grants: [] }));
  localStorage.setItem(KEY, raw);
  const list = X.load();
  assert.deepEqual(list.map((e) => e.id), ['ex-en']);
  assert.ok(X.problems.length >= 2);
  const copy = localStorage.keys().find((k) => k.startsWith(KEY + '.invalid-'));
  assert.equal(localStorage.getItem(copy), raw);
  // corrupt JSON
  globalThis.localStorage = fakeStorage();
  localStorage.setItem(KEY, '{nope');
  assert.deepEqual(X.load(), []);
  assert.match(X.problems.join(), /No se pudieron leer/);
  assert.equal(localStorage.getItem(localStorage.keys().find((k) => k.startsWith(KEY + '.invalid-'))), '{nope');
  // clean data: no problems, no copy
  globalThis.localStorage = fakeStorage();
  localStorage.setItem(KEY, fileText(def()));
  X.load();
  assert.deepEqual(X.problems, []);
  assert.equal(localStorage.keys().filter((k) => k.includes('.invalid-')).length, 0);
  // missing storage entirely
  globalThis.localStorage = fakeStorage();
  assert.deepEqual(X.load(), []);
  assert.deepEqual(X.problems, []);
});

test('setExamPassed / clearExamPassed match records like the readers do (trimmed ids, null entries)', () => {
  const doc = { exams: [null, { examId: ' ex-en ', score: 50 }, { examId: 'other' }] };
  C.setExamPassed(doc, 'ex-en', { score: 80 });
  assert.deepEqual(doc.exams.map((r) => r.examId).sort(), ['ex-en', 'other']);
  assert.equal(doc.exams.find((r) => r.examId === 'ex-en').score, 80);
  const doc2 = { exams: [null, { examId: ' ex-en ' }, { examId: 'other' }] };
  C.clearExamPassed(doc2, 'ex-en');
  assert.deepEqual(doc2.exams, [{ examId: 'other' }]);
});
