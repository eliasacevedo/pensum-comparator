import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from '../scripts/build.mjs';

const html = build();
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

function fakeDom() {
  const mk = (tag) => ({
    tag, children: [], style: {}, attrs: {}, listeners: {}, className: '', textContent: '', nodeType: 1,
    appendChild(c) { this.children.push(c); return c; },
    replaceChildren(...c) { this.children = c; },
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    remove() {}, click() {}, closest() { return null; }, showModal() {}, close() {},
  });
  const app = mk('div');
  const head = mk('head');
  const doc = { createElement: mk, createTextNode: (t) => ({ nodeType: 3, text: String(t), children: [] }), getElementById: () => app, body: mk('body'), head };
  return { doc, app, head };
}
const eq = (a, b, m) => assert.equal(JSON.stringify(a), JSON.stringify(b), m);
const textOf = (n) => (n.text !== undefined ? n.text : (n.children || []).map(textOf).join(' '));
const find = (n, pred, out = []) => { if (pred(n)) out.push(n); (n.children || []).forEach((c) => find(c, pred, out)); return out; };

function boot(initial = {}, opts = {}) {
  const { doc, app, head } = fakeDom();
  const storage = { ...initial };
  const sandbox = {
    document: doc, window: null, console,
    localStorage: { getItem: (k) => storage[k] ?? null, setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; }, get length() { return Object.keys(storage).length; }, key: (i) => Object.keys(storage)[i] ?? null },
    scrollTo() {}, scrollY: 0, setTimeout, URL, Blob, FileReader: class {},
    confirm: () => (opts.confirm === undefined ? true : opts.confirm),
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  scripts.forEach((s) => vm.runInContext(s, sandbox));
  const click = (n) => n.listeners.click[0]({ target: n });
  const button = (label) => find(app, (n) => n.tag === 'button' && textOf(n).trim() === label)[0];
  return { sandbox, storage, app, head, ...sandbox.PensumApp, click, button };
}

// ---- pure view-model --------------------------------------------------------------------

const D = boot().sandbox.PensumUI.dashboard;

test('parseCap accepts whole numbers 1-30 and falls back to 18', () => {
  eq({ ...D.parseCap('12') }, { value: 12, valid: true });
  eq({ ...D.parseCap(' 30 ') }, { value: 30, valid: true });
  eq({ ...D.parseCap('1') }, { value: 1, valid: true });
  for (const bad of ['0', '31', '-3', '', 'abc', '2.5', null, undefined, 'NaN']) eq({ ...D.parseCap(bad) }, { value: 18, valid: false }, String(bad));
});

test('barSegments partitions the total and never goes negative', () => {
  const s = D.barSegments({ total: 200, passed: 50, inPlan: 30 });
  eq(s.map((x) => x.credits), [50, 30, 120]);
  eq(s.map((x) => x.pct), [25, 15, 60]);
  assert.equal(s.reduce((a, x) => a + x.credits, 0), 200);
  const over = D.barSegments({ total: 10, passed: 8, inPlan: 9 });
  eq(over.map((x) => x.credits), [8, 2, 0]);
  eq(D.barSegments({ total: 0, passed: 0, inPlan: 0 }).map((x) => x.pct), [0, 0, 0]);
  assert.ok(D.barSegments({ total: 100 }).every((x) => x.label));
});

test('addToInterested de-duplicates and reports what was added', () => {
  const doc = { interested: ['A'] };
  eq(D.addToInterested(doc, ['A', 'B', 'B', 'C']), ['B', 'C']);
  eq(doc.interested, ['A', 'B', 'C']);
  eq(D.addToInterested(doc, ['A', 'B']), []);
  const bare = {};
  D.addToInterested(bare, ['X']);
  eq(bare.interested, ['X']);
});

test('warningGroups groups every source, drops empty groups and non-warn exam limits', () => {
  const sum = { warnings: { parse: ['p1'], assumedCredits: ['A1'], invalidGrades: ['B2'], orphaned: ['Z9'] } };
  const g = D.warningGroups(sum, [{ level: 'warn', message: 'cap exceeded' }, { level: 'info', message: 'fyi' }]);
  eq(g.map((x) => x.id), ['parse', 'assumed', 'invalid', 'orphaned', 'exams']);
  eq(g[4].items, ['cap exceeded']);
  eq(D.warningGroups({ warnings: { parse: [], assumedCredits: [], invalidGrades: [], orphaned: [] } }, []), []);
  eq(D.warningGroups(null, null), []);
});

test('indexValue stays pending without a scale and converts with one', () => {
  eq({ ...D.indexValue({ weighted: 85 }, []) }, { pending: true });
  eq({ ...D.indexValue(null, [{ id: 's', toPoints: () => 3 }]) }, { pending: true });
  eq({ ...D.indexValue({ weighted: 85 }, [{ id: 'uasd-test', toPoints: (g) => g / 25 }]) }, { pending: false, value: 3.4, scaleId: 'uasd-test' });
});

test('sampleCodes returns first-semester required courses only', () => {
  const p = { courses: [{ code: 'A', kind: 'required', semester: 2 }, { code: 'B', kind: 'required', semester: 1 }, { code: 'C', kind: 'elective-slot', semester: 1 }, { code: 'D', kind: 'required', semester: 1 }] };
  eq(D.sampleCodes(p), ['B', 'D']);
  eq(D.sampleCodes(null), []);
});

// ---- rendered view ----------------------------------------------------------------------

test('Overview is the default (first) view and injects its scoped style once', () => {
  const b = boot();
  assert.equal(b.state.view, 'overview');
  assert.match(textOf(b.app), /Créditos/);
  assert.equal(find(b.head, (n) => n.tag === 'style' && n.attrs['data-module'] === 'dashboard').length, 1);
  b.render(); b.render();
  assert.equal(find(b.head, (n) => n.tag === 'style' && n.attrs['data-module'] === 'dashboard').length, 1);
});

test('empty progress shows the friendly card; the sample button needs confirmation and marks semester 1', () => {
  const declined = boot({}, { confirm: false });
  assert.match(textOf(declined.app), /Elige tu carrera y luego marca en el Mapa lo que ya aprobaste/);
  declined.click(declined.button('Probar con progreso de ejemplo'));
  assert.equal(declined.ctx.doc().completed.length, 0);

  const b = boot();
  b.click(b.button('Probar con progreso de ejemplo'));
  const doc = b.ctx.doc();
  assert.ok(doc.completed.length > 0 && doc.completed.every((e) => e.grade === 80));
  assert.doesNotMatch(textOf(b.app), /Aún no has marcado nada/);
  const gradeCard = find(b.app, (n) => n.tag === 'section' && /Promedio/.test(textOf(n)))[0];
  assert.ok(gradeCard, 'the Promedio card is rendered');
  assert.match(textOf(gradeCard), /Promedio[\s\S]*\b80(\.0+)?\b/);
});

test('empty card buttons navigate to the Map (when registered) and run the grade-record import action', () => {
  const b = boot();
  let ran = null;
  b.sandbox.PensumUI.registerDataAction({ id: 'import-grade-record', label: 'Importar récord de notas', order: 15, run: (c) => { ran = c; } });
  b.render();
  // Click the button inside the Overview empty card, not the Data-menu entry with the same label.
  const emptyCard = find(b.app, (n) => n.tag === 'section' && /\bov-empty\b/.test(n.attrs?.class || n.className || ''))[0];
  assert.ok(emptyCard, 'the Overview empty card is rendered');
  const importBtn = find(emptyCard, (n) => n.tag === 'button' && textOf(n).trim() === 'Importar récord de notas')[0];
  assert.ok(importBtn, 'the empty card offers "Importar récord de notas"');
  b.click(importBtn);
  assert.ok(ran && ran.doc);
  b.click(b.button('Ir al Mapa'));
  assert.ok(b.sandbox.PensumUI.getViews().some((v) => v.id === 'map'), 'the Map view is registered');
  assert.equal(b.state.view, 'map');
});

test('non-empty progress: credits, bar labels, critical path, Show on map emits the event', () => {
  const b = boot();
  const events = [];
  b.ctx.on('map:showCriticalPath', () => events.push('crit'));
  b.ctx.update((s) => { s.store.docs[s.store.current].completed.push({ code: 'IDI0230', grade: 85 }); });
  const t = textOf(b.app);
  assert.match(t, /\d+ \/ \d+ créditos aprobados/);
  assert.match(t, /Aprobados: \d+ créditos/);
  assert.match(t, /En el plan: \d+ créditos/);
  assert.match(t, /Pendientes: \d+ créditos/);
  assert.match(t, /Ruta crítica \(\d+\)/);
  assert.match(t, /Semestres restantes/);
  assert.match(t, /pendiente de la tabla de conversión oficial de la UASD/);
  assert.doesNotMatch(t, /Aún no has marcado nada/);
  b.click(b.button('Mostrar en el mapa'));
  eq(events, ['crit']);
});

test('credit cap persists via settings, invalid values fall back to 18', () => {
  const b = boot();
  const input = () => find(b.app, (n) => n.tag === 'input' && n.attrs.id === 'ov-cap')[0];
  input().listeners.change[0]({ target: { value: '12' } });
  assert.equal(b.sandbox.PensumUI.store.loadSettings().creditCap, 12);
  assert.match(textOf(b.app), /de 12 créditos usados/);
  input().listeners.change[0]({ target: { value: '99' } });
  assert.equal(b.sandbox.PensumUI.store.loadSettings().creditCap, 18);
  assert.match(textOf(b.app), /El tope de créditos debe ser un número entero de 1 a 30/);
  assert.match(textOf(b.app), /de 18 créditos usados/);
});

test('Add / Add all put courses in doc.interested once, without touching completed', () => {
  const b = boot();
  const code = b.ctx.summary().nextTerm.items.find((i) => !i.placeholder).code;
  b.click(find(b.app, (n) => n.tag === 'button' && n.attrs['aria-label'] === 'Agregar ' + code + ' al plan')[0]);
  eq(b.ctx.doc().interested, [code]);
  assert.equal(find(b.app, (n) => n.tag === 'button' && n.attrs['aria-label'] === 'Agregar ' + code + ' al plan').length, 0);
  b.click(b.button('Agregar todas al plan'));
  const all = b.ctx.summary().nextTerm.items.filter((i) => !i.placeholder).map((i) => i.code);
  const interested = b.ctx.doc().interested;
  assert.equal(new Set(interested).size, interested.length);
  for (const c of all) assert.ok(interested.includes(c));
  assert.equal(b.ctx.doc().completed.length, 0);
});

test('warnings list appears (collapsed) for orphaned codes and invalid grades', () => {
  const b = boot();
  b.ctx.update((s) => { const d = s.store.docs[s.store.current]; d.completed.push({ code: 'ZZZ9999', grade: 90 }, { code: 'IDI0230', invalid: true, rawGrade: 'x' }); });
  const t = textOf(b.app);
  assert.match(t, /Avisos/);
  assert.match(t, /Códigos que no están en esta carrera/);
  assert.match(t, /ZZZ-?9999/);
  assert.match(t, /Notas no válidas/);
  assert.equal(find(b.app, (n) => n.tag === 'details').filter((n) => /aviso/.test(textOf(n))).length >= 1, true);
});

test('the sample button does not throw when the progress doc has no completed list', () => {
  const b = boot();
  b.ctx.doc().completed = undefined;
  b.render();
  b.click(b.button('Probar con progreso de ejemplo'));
  assert.ok(b.ctx.doc().completed.length > 0 && b.ctx.doc().completed.every((e) => e.grade === 80));
});

test('Warnings card renders an exam-limit warning through the real shell context (integration, not only warningGroups)', () => {
  const exam = { schema: 'pensum-comparator/exam@1', id: 'ex-min', university: 'UASD', programIds: ['P-LEMI'], name: 'Placement X', grants: [{ code: 'IDI0240' }], minScore: 50, source: { kind: 'user' } };
  const doc = { schema: 2, programId: 'P-LEMI', university: 'UASD', passingGrade: 70, completed: [], plan: { term: null, sections: [] }, interested: [], exams: [{ examId: 'ex-min', score: 10 }] };
  const b = boot({
    'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI' }),
    'pc/v2/exams': JSON.stringify({ schema: 'pensum-comparator/exams@1', exams: [exam] }),
    'pc/v2/progress/P-LEMI': JSON.stringify(doc),
  });
  assert.equal(b.ctx.C, b.sandbox.PensumCore);
  const t = textOf(b.app);
  assert.match(t, /Avisos/);
  assert.match(t, /Límites de exámenes/);
  assert.match(t, /Placement X": el puntaje 10 está por debajo del mínimo de 50/);
});

test('Warnings card falls back to the global PensumCore when the shell context has no C (R3-004)', () => {
  const exam = { schema: 'pensum-comparator/exam@1', id: 'ex-min', university: 'UASD', programIds: ['P-LEMI'], name: 'Placement X', grants: [{ code: 'IDI0240' }], minScore: 50, source: { kind: 'user' } };
  const doc = { schema: 2, programId: 'P-LEMI', university: 'UASD', passingGrade: 70, completed: [], plan: { term: null, sections: [] }, interested: [], exams: [{ examId: 'ex-min', score: 10 }] };
  const b = boot({
    'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI' }),
    'pc/v2/exams': JSON.stringify({ schema: 'pensum-comparator/exams@1', exams: [exam] }),
    'pc/v2/progress/P-LEMI': JSON.stringify(doc),
  });
  b.ctx.C = undefined; // primary branch unavailable: the fallback must still produce the exam limits
  assert.equal(b.ctx.C, undefined);
  b.ctx.render();
  assert.match(textOf(b.app), /Placement X": el puntaje 10 está por debajo del mínimo de 50/);
  // and with neither source the card degrades to "no exam limits" without throwing
  const saved = b.sandbox.PensumCore;
  b.sandbox.PensumCore = undefined;
  b.ctx.render();
  assert.doesNotMatch(textOf(b.app), /Placement X/);
  b.sandbox.PensumCore = saved;
});
