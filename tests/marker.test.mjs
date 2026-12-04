import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/load-core.mjs';

// ---- tiny fake DOM (enough for dom.js h(), toasts and popovers) -----------------------------------
const doc = {
  activeElement: null, listeners: {},
  createElement: (tag) => mk(tag),
  createTextNode: (t) => ({ nodeType: 3, text: String(t), children: [], textAll: String(t), remove() {}, parent: null }),
  addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
  removeEventListener(k, f) { this.listeners[k] = (this.listeners[k] || []).filter((x) => x !== f); },
  querySelector(sel) { return doc.body.querySelector(sel) || doc.head.querySelector(sel); },
  key(ev) { const e = { target: doc.body, preventDefault() { e.defaultPrevented = true; }, ...ev }; (this.listeners.keydown || []).forEach((f) => f(e)); return e; },
};

function mk(tag) {
  const el = {
    nodeType: 1, tag, tagName: tag.toUpperCase(), children: [], parent: null, style: {}, attrs: {}, listeners: {}, className: '', textContent: '', value: '', checked: false, disabled: false,
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    appendChild(c) { if (c.parent) c.remove(); c.parent = this; this.children.push(c); return c; },
    replaceChildren(...c) { this.children.forEach((x) => { x.parent = null; }); this.children = []; c.forEach((x) => this.appendChild(x)); },
    remove() { if (this.parent) { this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; } },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; },
    focus() { doc.activeElement = this; },
    all() { return this.children.flatMap((c) => (c.nodeType === 1 ? [c, ...c.all()] : [])); },
    querySelectorAll(sel) { return this.all().filter((n) => matches(n, sel)); },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    fire(type, ev = {}) { const e = { target: this, preventDefault() { e.defaultPrevented = true; }, stopPropagation() {}, ...ev }; (this.listeners[type] || []).forEach((f) => f(e)); return e; },
  };
  Object.defineProperty(el, 'type', { get() { return el.attrs.type; } });
  Object.defineProperty(el, 'textAll', { get() { return el.textContent + el.children.map((c) => (c.nodeType === 3 ? c.text : c.textAll)).join(' '); } });
  return el;
}
function matches(n, sel) {
  return sel.split(',').some((s) => {
    s = s.trim();
    const m = /^\[data-code="([^"]+)"\]$/.exec(s);
    if (m) return n.attrs['data-code'] === m[1];
    if (/^button:not/.test(s)) return n.tag === 'button' && !n.disabled;
    if (/^input:not/.test(s)) return n.tag === 'input' && !n.disabled;
    if (/^style\[data-module="marker"\]$/.test(s)) return n.tag === 'style' && n.attrs['data-module'] === 'marker';
    return false;
  });
}
doc.body = mk('body');
doc.head = mk('head');
globalThis.document = doc;
await import('../src/ui/dom.js');
await import('../src/ui/registry.js');
await import('../src/ui/marker.js');

const C = globalThis.PensumCore;
const M = globalThis.PensumUI.marker;
const programs = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));
const core = C.buildContext(programs);

function makeCtx() {
  const bus = globalThis.PensumUI.createBus();
  const state = { store: { current: 'P-LEMI', docs: { 'P-LEMI': C.emptyProgress('P-LEMI', 'UASD') } } };
  const ctx = {
    state, on: bus.on, emit: bus.emit, core, updates: 0,
    doc: (id) => state.store.docs[id || state.store.current],
    program: () => core.byId.get(state.store.current),
    completed: () => C.effectiveCompleted(ctx.program(), ctx.doc(), null, core),
    passed: () => C.passedCodes(ctx.completed(), ctx.doc().passingGrade),
    status: () => C.programStatus(core, state.store.current, ctx.passed(), { creditsByCode: C.creditsFromEntries(ctx.doc().completed) }),
    update(mutator) {
      if (mutator && mutator(state, ctx) === false) return;
      ctx.updates++;
      bus.emit('change', { state });
    },
  };
  return ctx;
}
const free = (ctx) => ctx.status().available[0].code;
const region = () => doc.body.children.find((c) => c.className === 'pc-toasts');
const lastToast = () => { const r = region(); const t = r ? r.children : []; return t.length ? t[t.length - 1].textAll : ''; };
const btn = (root, label) => root.all().find((n) => n.tag === 'button' && n.children.some((c) => c.text === label));
const toastButton = (label) => btn(region(), label);
const fresh = () => { M.detach(); doc.body.children.slice().forEach((c) => c.remove()); const ctx = makeCtx(); M.attach(ctx); return ctx; };
const passedCodes = (ctx) => ctx.doc().completed.map((e) => e.code).sort();
const popover = () => doc.body.children.find((c) => /pc-pop/.test(c.className));

// ---- pure helpers ---------------------------------------------------------------------------------

test('createHistory: bounded to the limit, push clears redo, undo/redo round trip', () => {
  const h = M.createHistory(3);
  [1, 2, 3, 4].forEach((n) => h.push(n));
  assert.deepEqual(h.sizes(), { undo: 3, redo: 0 });
  assert.equal(h.undo(5), 4);
  assert.equal(h.undo(4), 3);
  assert.ok(h.canRedo());
  assert.equal(h.redo(3), 4);
  h.push(9);
  assert.equal(h.canRedo(), false);
  const e = M.createHistory(2);
  assert.equal(e.undo(1), null);
  assert.equal(e.redo(1), null);
  assert.equal(M.LIMIT, 50);
});

test('docFingerprint ignores updatedAt; changedCodes reports adds, removes and edits', () => {
  const a = { completed: [{ code: 'A' }, { code: 'B', grade: 80 }], updatedAt: '1' };
  const b = { completed: [{ code: 'B', grade: 90 }, { code: 'C' }], updatedAt: '2' };
  assert.equal(M.docFingerprint({ ...a, updatedAt: 'x' }), M.docFingerprint(a));
  assert.notEqual(M.docFingerprint(a), M.docFingerprint(b));
  assert.deepEqual(M.changedCodes(a, b).sort(), ['A', 'B', 'C']);
  assert.deepEqual(M.changedCodes(a, a), []);
});

test('formatMissing names courses and joins OR groups', () => {
  const nm = (c) => ({ A: 'Alpha' }[c] || '');
  assert.equal(M.formatMissing([['A'], ['B', 'C']], false, nm), 'Alpha (A) y (B o C)');
  assert.equal(M.formatMissing([], true, nm), 'todas las materias obligatorias y los cupos de electivas');
});

// ---- toggle ---------------------------------------------------------------------------------------

test('toggle marks with via/source, unmarks again, and each shows an Undo toast', () => {
  const ctx = fresh();
  const code = free(ctx);
  ctx.emit('course:activate', { code, intent: 'toggle', source: 'map' });
  assert.deepEqual(ctx.doc().completed, [{ code, via: 'passed', source: 'manual' }]);
  assert.match(lastToast(), new RegExp(code + ' marcada como aprobada'));
  assert.match(lastToast(), /Deshacer/);
  ctx.emit('course:activate', { code, intent: 'toggle' });
  assert.deepEqual(ctx.doc().completed, []);
  assert.match(lastToast(), /desmarcada/);
});

test("'select' intent is ignored", () => {
  const ctx = fresh();
  ctx.emit('course:activate', { code: free(ctx), intent: 'select' });
  assert.equal(ctx.updates, 0);
});

test('blocked course: not marked, toast names missing prereqs, Mark anyway overrides', () => {
  const ctx = fresh();
  const row = ctx.status().blocked[0];
  ctx.emit('course:activate', { code: row.code, intent: 'toggle' });
  assert.deepEqual(ctx.doc().completed, []);
  assert.match(lastToast(), /está bloqueada: requiere /);
  assert.match(lastToast(), /Marcar de todos modos/);
  toastButton('Marcar de todos modos').fire('click');
  assert.deepEqual(passedCodes(ctx), [row.code]);
});

test('exam-credited course: no toggle, toast points to Exams', () => {
  const ctx = fresh();
  const code = free(ctx);
  C.setExamDefs([{ schema: C.EXAM_SCHEMA, id: 'ex1', university: 'UASD', programIds: ['P-LEMI'], name: 'English placement', grants: [{ code }], source: { kind: 'user' } }]);
  C.setExamPassed(ctx.doc(), 'ex1', { passedAt: '2025-01-01' });
  try {
    assert.ok(ctx.passed().has(code), 'precondition: exam credits the course');
    assert.ok(!ctx.doc().completed.some((e) => e.code === code));
    ctx.emit('course:activate', { code, intent: 'toggle' });
    assert.equal(ctx.updates, 0);
    assert.match(lastToast(), /Acreditada por el examen English placement: desmarca el examen en Exámenes/);
  } finally { C.setExamDefs([]); }
});

// ---- undo / redo ----------------------------------------------------------------------------------

test('undo/redo restore snapshots, clear redo on new change, and do not record themselves', () => {
  const ctx = fresh();
  const [a, b] = ctx.status().available.map((r) => r.code);
  ctx.emit('course:activate', { code: a, intent: 'toggle' });
  ctx.emit('course:activate', { code: b, intent: 'toggle' });
  assert.equal(M.canUndo(), true);
  assert.equal(M.undo(), true);
  assert.deepEqual(passedCodes(ctx), [a]);
  assert.equal(M.canRedo(), true);
  assert.equal(M.undo(), true);
  assert.deepEqual(passedCodes(ctx), []);
  assert.equal(M.canUndo(), false);
  assert.equal(M.undo(), false);
  assert.equal(M.redo(), true);
  assert.deepEqual(passedCodes(ctx), [a]);
  ctx.emit('course:activate', { code: b, intent: 'toggle' });
  assert.equal(M.canRedo(), false);
  assert.deepEqual(passedCodes(ctx), [a, b].sort());
});

test('history is capped at 50 steps', () => {
  const ctx = fresh();
  const code = free(ctx);
  for (let i = 0; i < 60; i++) ctx.emit('course:activate', { code, intent: 'toggle' });
  let n = 0;
  while (M.undo()) n++;
  assert.equal(n, 50);
});

test('external changes (imports) are undoable; bulk change shows a toast, single does not', () => {
  const ctx = fresh();
  const codes = ctx.status().available.slice(0, 3).map((r) => r.code);
  ctx.update((s) => { s.store.docs['P-LEMI'].completed.push({ code: codes[0] }); });
  assert.ok(!/modificadas/.test(lastToast()));
  ctx.update((s) => { s.store.docs['P-LEMI'].completed.push({ code: codes[1] }, { code: codes[2] }); });
  assert.match(lastToast(), /2 materias modificadas/);
  M.undo();
  assert.deepEqual(passedCodes(ctx), [codes[0]]);
  M.undo();
  assert.deepEqual(passedCodes(ctx), []);
});

test('a change that touches nothing in the doc records no history', () => {
  const ctx = fresh();
  ctx.update(() => {});
  assert.equal(M.canUndo(), false);
});

test('updatedAt-only changes record no history', () => {
  const ctx = fresh();
  ctx.update((s) => { s.store.docs['P-LEMI'].updatedAt = 'later'; });
  assert.equal(M.canUndo(), false);
});

test('stacks are separate per program', () => {
  const ctx = fresh();
  const other = programs.find((p) => p.id !== 'P-LEMI').id;
  ctx.state.store.docs[other] = C.emptyProgress(other, 'UASD');
  ctx.emit('course:activate', { code: free(ctx), intent: 'toggle' });
  assert.equal(M.canUndo(), true);
  ctx.update((s) => { s.store.current = other; });
  assert.equal(M.canUndo(), false, 'other program has its own (empty) history');
  ctx.update((s) => { s.store.current = 'P-LEMI'; });
  assert.equal(M.canUndo(), true);
});

test('toast Undo button undoes the action', () => {
  const ctx = fresh();
  ctx.emit('course:activate', { code: free(ctx), intent: 'toggle' });
  toastButton('Deshacer').fire('click');
  assert.deepEqual(ctx.doc().completed, []);
});

test('keyboard: Ctrl/Cmd+Z undo, Ctrl+Shift+Z / Ctrl+Y redo, ignored while typing', () => {
  const ctx = fresh();
  ctx.emit('course:activate', { code: free(ctx), intent: 'toggle' });
  const ig = doc.key({ key: 'z', ctrlKey: true, target: mk('input') });
  assert.equal(ig.defaultPrevented, undefined);
  assert.equal(passedCodes(ctx).length, 1);
  assert.equal(doc.key({ key: 'z', metaKey: true }).defaultPrevented, true);
  assert.equal(passedCodes(ctx).length, 0);
  doc.key({ key: 'Z', ctrlKey: true, shiftKey: true });
  assert.equal(passedCodes(ctx).length, 1);
  doc.key({ key: 'z', ctrlKey: true });
  assert.equal(passedCodes(ctx).length, 0);
  doc.key({ key: 'y', ctrlKey: true });
  assert.equal(passedCodes(ctx).length, 1);
  doc.key({ key: 'z' });
  assert.equal(passedCodes(ctx).length, 1);
});

test('toasts live in an aria-live polite region; style injected once, scoped to marker', () => {
  const ctx = fresh();
  ctx.emit('course:activate', { code: free(ctx), intent: 'toggle' });
  assert.equal(region().attrs['aria-live'], 'polite');
  fresh();
  assert.equal(doc.head.children.filter((c) => c.attrs['data-module'] === 'marker').length, 1);
});

// ---- semester menu --------------------------------------------------------------------------------

test('semester menu: mark with confirmation, then unmark, both undoable', () => {
  const ctx = fresh();
  const codes = ctx.status().available.slice(0, 3).map((r) => r.code);
  ctx.emit('semester:menu', { semester: 1, codes });
  btn(popover(), 'Marcar semestre como aprobado').fire('click');
  assert.match(popover().textAll, /¿Marcar 3 materias como aprobadas\?/);
  btn(popover(), 'Cancelar').fire('click');
  assert.equal(popover(), undefined);
  assert.deepEqual(ctx.doc().completed, []);

  ctx.emit('semester:menu', { semester: 1, codes });
  btn(popover(), 'Marcar semestre como aprobado').fire('click');
  btn(popover(), 'Marcar 3 materias').fire('click');
  assert.deepEqual(passedCodes(ctx), [...codes].sort());
  assert.ok(ctx.doc().completed.every((e) => e.via === 'passed' && e.source === 'manual'));
  assert.match(lastToast(), /3 materias marcadas como aprobadas/);
  M.undo();
  assert.deepEqual(ctx.doc().completed, []);
  M.redo();
  assert.equal(passedCodes(ctx).length, 3);

  ctx.emit('semester:menu', { semester: 1, codes });
  assert.equal(btn(popover(), 'Marcar semestre como aprobado').disabled, true, 'nothing left to mark');
  btn(popover(), 'Desmarcar semestre').fire('click');
  assert.deepEqual(ctx.doc().completed, []);
  assert.match(lastToast(), /3 materias desmarcadas/);
});

test('semester menu: Unmark semester also clears a course that only shows as passed through an equivalent', () => {
  const ctx = fresh();
  assert.ok(core.equivalent('DOP0100', 'DOP1000'), 'precondition: equivalent codes');
  ctx.update((s) => { s.store.docs['P-LEMI'].completed.push({ code: 'DOP0100' }); });
  const rowStatus = () => ctx.status().rows.find((r) => r.code === 'DOP1000').status;
  assert.equal(rowStatus(), 'passed', 'precondition: DOP1000 counts as passed through DOP0100');
  ctx.emit('semester:menu', { semester: 1, codes: ['DOP1000'] });
  assert.equal(btn(popover(), 'Desmarcar semestre').disabled, false, 'the equivalent counts as marked');
  btn(popover(), 'Desmarcar semestre').fire('click');
  assert.deepEqual(ctx.doc().completed, [], 'the equivalent entry is removed too');
  assert.notEqual(rowStatus(), 'passed', 'the course really stops being passed');
  assert.match(lastToast(), /1 materia desmarcada/);
});

// ---- details popover ------------------------------------------------------------------------------

test('details popover: saves grade, term and marks the course; focus returns to the card', () => {
  const ctx = fresh();
  const code = free(ctx);
  const card = mk('button'); card.setAttribute('data-code', code); doc.body.appendChild(card);
  ctx.emit('course:activate', { code, intent: 'details', anchor: card });
  const pop = popover();
  assert.equal(pop.attrs.role, 'dialog');
  const [grade, term] = pop.all().filter((n) => n.tag === 'input' && n.attrs.type === 'text');
  grade.value = '85'; term.value = '2025-1';
  btn(pop, 'Guardar').fire('click');
  assert.deepEqual(ctx.doc().completed, [{ code, via: 'passed', source: 'manual', grade: 85, term: '2025-1' }]);
  assert.equal(popover(), undefined);
  assert.equal(doc.activeElement, card);
});

test('details popover validates the grade and keeps the popover open', () => {
  const ctx = fresh();
  const code = free(ctx);
  ctx.emit('course:activate', { code, intent: 'details' });
  const pop = popover();
  const grade = pop.all().find((n) => n.tag === 'input' && n.attrs.type === 'text');
  for (const bad of ['101', '-1', 'abc']) {
    grade.value = bad;
    btn(pop, 'Guardar').fire('click');
    assert.match(pop.textAll, /La nota debe ser un número de 0 a 100/);
    assert.deepEqual(ctx.doc().completed, []);
    assert.ok(popover());
  }
  grade.value = '';
  btn(pop, 'Guardar').fire('click');
  assert.deepEqual(ctx.doc().completed, [{ code, via: 'passed', source: 'manual' }]);
});

test('details popover: Convalidated sets via and drops the grade; unchecking restores passed', () => {
  const ctx = fresh();
  const code = free(ctx);
  ctx.update((s) => { s.store.docs['P-LEMI'].completed.push({ code, grade: 90, via: 'passed', source: 'manual' }); });
  ctx.emit('course:activate', { code, intent: 'details' });
  let pop = popover();
  const check = pop.all().find((n) => n.attrs.type === 'checkbox');
  check.checked = true; check.fire('change');
  assert.equal(pop.all().find((n) => n.attrs.type === 'text').disabled, true);
  btn(pop, 'Guardar').fire('click');
  assert.deepEqual(ctx.doc().completed, [{ code, via: 'convalidated', source: 'manual' }]);
  ctx.emit('course:activate', { code, intent: 'details' });
  pop = popover();
  const c2 = pop.all().find((n) => n.attrs.type === 'checkbox');
  assert.equal(c2.checked, true);
  c2.checked = false; c2.fire('change');
  btn(pop, 'Guardar').fire('click');
  assert.equal(ctx.doc().completed[0].via, 'passed');
});

test('details popover: Esc closes and restores focus, Tab wraps (focus trap), Cancel does not edit', () => {
  const ctx = fresh();
  const code = free(ctx);
  const card = mk('button'); card.setAttribute('data-code', code); doc.body.appendChild(card);
  ctx.emit('course:activate', { code, intent: 'details', anchor: card });
  const pop = popover();
  const f = pop.all().filter((n) => n.tag === 'button' || (n.tag === 'input' && !n.disabled));
  const last = f[f.length - 1];
  last.focus();
  const e = pop.fire('keydown', { key: 'Tab', target: last });
  assert.equal(e.defaultPrevented, true);
  assert.equal(doc.activeElement, f[0]);
  pop.fire('keydown', { key: 'Escape' });
  assert.equal(popover(), undefined);
  assert.equal(doc.activeElement, card);
  ctx.emit('course:activate', { code, intent: 'details' });
  btn(popover(), 'Cancelar').fire('click');
  assert.equal(ctx.updates, 0);
});

test('attach is idempotent per ctx and detach removes listeners', () => {
  const ctx = fresh();
  M.attach(ctx);
  ctx.emit('course:activate', { code: free(ctx), intent: 'toggle' });
  assert.equal(ctx.updates, 1);
  M.detach();
  ctx.emit('course:activate', { code: free(ctx), intent: 'toggle' });
  assert.equal(ctx.updates, 1);
  assert.equal(M.undo(), false);
});

test('toggling a course that shows as passed through an equivalent unmarks it (no new entry)', () => {
  const ctx = fresh();
  assert.ok(core.equivalent('DOP0100', 'DOP1000'), 'precondition: equivalent codes');
  ctx.update((s) => { s.store.docs['P-LEMI'].completed.push({ code: 'DOP0100' }); });
  assert.equal(ctx.status().rows.find((r) => r.code === 'DOP1000').status, 'passed', 'precondition: shown as passed through the equivalent');
  ctx.emit('course:activate', { code: 'DOP1000', intent: 'toggle' });
  assert.deepEqual(ctx.doc().completed, []);
  assert.notEqual(ctx.status().rows.find((r) => r.code === 'DOP1000').status, 'passed', 'the course really stops being passed, not just the toast');
  assert.match(lastToast(), /DOP1000 desmarcada/);
});

test('undo/redo return false (no throw) when the current program has no doc', () => {
  const ctx = fresh();
  ctx.state.store.current = null;
  assert.equal(M.undo(), false);
  assert.equal(M.redo(), false);
  ctx.state.store.current = 'P-LEMI';
  ctx.state.store.docs = {};
  assert.equal(M.undo(), false);
  assert.equal(M.redo(), false);
  const ev = doc.key({ key: 'z', ctrlKey: true });
  assert.ok(ev);
});
