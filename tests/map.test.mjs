import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import '../scripts/load-core.mjs';
import { root } from '../scripts/sources.mjs';

for (const f of ['dom.js', 'registry.js', 'map.js']) await import(pathToFileURL(join(root, 'src/ui', f)).href);

const C = globalThis.PensumCore;
const UI = globalThis.PensumUI;
const M = UI.map;
const data = JSON.parse(readFileSync(new URL('../data/uasd/programs.json', import.meta.url), 'utf8'));
const programs = Array.isArray(data) ? data : data.programs;
const coreCtx = C.buildContext(programs);

function modelFor(programId, completed = [], extra = {}) {
  const program = programs.find((p) => p.id === programId);
  const passed = C.passedCodes(completed, 70);
  const status = C.programStatus(coreCtx, programId, passed);
  const model = M.buildModel({ C, coreCtx, program, status, entries: completed, passingGrade: 70, ...extra });
  return { program, status, model, passed };
}

test('columns: semesters ascending, thesis last; every non-elective course has a card', () => {
  for (const p of programs) {
    const { model } = modelFor(p.id);
    const keys = model.columns.map((c) => c.key);
    const sems = keys.filter((k) => /^s\d+$/.test(k)).map((k) => Number(k.slice(1)));
    assert.deepEqual(sems, [...sems].sort((a, b) => a - b));
    assert.equal(keys[keys.length - 1], 'thesis');
    const shown = new Set(model.columns.flatMap((c) => c.cards.map((x) => x.code)));
    for (const c of p.courses) if (c.kind !== 'elective') assert.ok(shown.has(c.code), p.id + ' ' + c.code);
    assert.ok(!model.columns.flatMap((c) => c.cards).some((c) => c.kind === 'elective'), 'untouched electives are hidden');
  }
});

test('state classification: passed, blocked, available, failed, in-plan, exam, convalidated', () => {
  const base = modelFor('P-LEMI');
  const a = base.status.available.find((r) => r.course.kind === 'required');
  assert.equal(base.model.cards.get(a.code).state, 'available');
  const blocked = base.status.blocked.find((r) => r.course.kind === 'required');
  assert.equal(base.model.cards.get(blocked.code).state, 'blocked');
  assert.equal(modelFor('P-LEMI', [{ code: a.code, grade: 90 }]).model.cards.get(a.code).state, 'passed');
  assert.equal(modelFor('P-LEMI', [{ code: a.code, grade: 40 }]).model.cards.get(a.code).state, 'failed');
  assert.equal(modelFor('P-LEMI', [], { plan: { sections: [{ courseCode: a.code, section: '01' }] } }).model.cards.get(a.code).state, 'in-plan');
  assert.equal(modelFor('P-LEMI', [], { interested: [a.code] }).model.cards.get(a.code).state, 'in-plan');
  assert.equal(modelFor('P-LEMI', [{ code: a.code, via: 'convalidated' }]).model.cards.get(a.code).state, 'convalidated');
  assert.equal(modelFor('P-LEMI', [{ code: a.code, via: 'exam', examId: 'x' }]).model.cards.get(a.code).state, 'exam');
  // a failed attempt plus a passing exam grant is "exam", not "passed"
  assert.equal(modelFor('P-LEMI', [{ code: a.code, grade: 40 }, { code: a.code, via: 'exam', examId: 'x' }]).model.cards.get(a.code).state, 'exam');
});

test('a passed elective shows in the electives column; slots are cards without a tier', () => {
  const lemi = programs.find((p) => p.id === 'P-LEMI');
  const el = lemi.courses.find((c) => c.kind === 'elective');
  const { model } = modelFor('P-LEMI', [{ code: el.code, grade: 80 }]);
  const col = model.columns.find((c) => c.key === 'electives');
  assert.ok(col.cards.some((c) => c.code === el.code && c.state === 'passed'));
  const slots = col.cards.filter((c) => c.slot);
  assert.equal(slots.length, 2);
  assert.ok(slots.every((s) => s.tier === null && s.kind === 'elective-slot'));
});

test('linkSets: ancestors are transitive prerequisites, descendants transitive unlocks, edges are typed', () => {
  const { model } = modelFor('P-LEMI');
  const code = [...model.cards.values()].find((c) => !c.slot && model.parents.get(c.code).size && model.children.get(c.code).size).code;
  const s = M.linkSets(model, code);
  for (const p of model.parents.get(code)) assert.ok(s.ancestors.has(p));
  for (const c of model.children.get(code)) assert.ok(s.descendants.has(c));
  assert.ok(!s.ancestors.has(code) && !s.descendants.has(code));
  assert.ok(s.edges.length > 0);
  for (const e of s.edges) {
    if (e.kind === 'anc') assert.ok(s.ancestors.has(e.from) && (s.ancestors.has(e.to) || e.to === code));
    else assert.ok(s.descendants.has(e.to) && (s.descendants.has(e.from) || e.from === code));
  }
  assert.equal(s.descendants.size, C.descendantsOf(coreCtx, 'P-LEMI', code).length);
});

test('the thesis has no link edges (all-rule) and the critical path ends in it', () => {
  const { model } = modelFor('P-LEMI');
  assert.ok(!model.edges.some((e) => e.to === 'IDI6000'));
  const cp = model.critical.courses;
  assert.equal(cp[cp.length - 1], 'IDI6000');
  const ce = M.criticalEdges(model);
  assert.equal(ce.length, cp.length - 1);
  assert.ok(ce.every((e) => e.kind === 'crit'));
});

test('critical path shrinks as courses are passed', () => {
  const full = modelFor('P-LEMI').model.critical;
  const first = full.courses[0];
  const after = modelFor('P-LEMI', [{ code: first, grade: 90 }]).model.critical;
  assert.ok(!after.courses.includes(first));
  assert.ok(after.length <= full.length);
});

test('credits strip: passed vs total per column', () => {
  const { program, model } = modelFor('P-LEMI');
  const sem1 = program.courses.filter((c) => c.semester === 1).reduce((a, c) => a + c.credits, 0);
  assert.equal(model.strip.find((s) => s.key === 's1').total, sem1);
  assert.equal(model.strip.find((s) => s.key === 's1').passed, 0);
  const codes = program.courses.filter((c) => c.semester === 1).map((c) => ({ code: c.code, grade: 90 }));
  const s1 = modelFor('P-LEMI', codes).model.strip.find((s) => s.key === 's1');
  assert.equal(s1.passed, s1.total);
  assert.equal(s1.remaining, 0);
});

test('filterMatch', () => {
  const a = modelFor('P-LEMI').status.available.find((r) => r.course.kind === 'required');
  const { model } = modelFor('P-LEMI', [{ code: a.code, grade: 90 }]);
  const cards = [...model.cards.values()];
  const done = model.cards.get(a.code);
  assert.ok(M.filterMatch(done, 'all') && !M.filterMatch(done, 'remaining') && !M.filterMatch(done, 'available') && !M.filterMatch(done, 'blocked'));
  const blocked = cards.find((c) => c.state === 'blocked');
  assert.ok(M.filterMatch(blocked, 'blocked') && M.filterMatch(blocked, 'remaining') && !M.filterMatch(blocked, 'available'));
  const av = cards.find((c) => c.state === 'available' && !c.slot);
  assert.ok(M.filterMatch(av, 'available') && M.filterMatch(av, 'remaining'));
});

test('navigate: arrows move across columns and rows, clamp at the edges, skip empty columns', () => {
  const grid = [['a1', 'a2', 'a3'], [], ['b1', 'b2'], ['c1']];
  assert.equal(M.navigate(grid, 'a2', 'ArrowDown'), 'a3');
  assert.equal(M.navigate(grid, 'a3', 'ArrowDown'), 'a3');
  assert.equal(M.navigate(grid, 'a1', 'ArrowUp'), 'a1');
  assert.equal(M.navigate(grid, 'a3', 'ArrowRight'), 'b2');
  assert.equal(M.navigate(grid, 'b2', 'ArrowRight'), 'c1');
  assert.equal(M.navigate(grid, 'c1', 'ArrowRight'), 'c1');
  assert.equal(M.navigate(grid, 'b1', 'ArrowLeft'), 'a1');
  assert.equal(M.navigate(grid, 'a2', 'End'), 'a3');
  assert.equal(M.navigate(grid, 'a2', 'Home'), 'a1');
  assert.equal(M.navigate(grid, 'zz', 'ArrowDown'), 'a1');
  assert.equal(M.navigate(grid, 'a1', 'x'), 'a1');
  assert.equal(M.navigate([], 'a1', 'ArrowDown'), null);
});

test('panelInfo: prerequisites with done flags, human-readable missing text, slots, unknown code', () => {
  const entries = [{ code: 'IDI0230', grade: 90 }];
  const { model, passed } = modelFor('P-LEMI', entries);
  const target = [...model.cards.values()].find((c) => !c.slot && c.state === 'blocked' && model.parents.get(c.code).size);
  const info = M.panelInfo(model, target.code, { C, coreCtx, passed });
  assert.equal(info.state, 'blocked');
  assert.ok(info.prereqs.length > 0);
  assert.match(info.missing, /^requiere /);
  const thesis = M.panelInfo(model, 'IDI6000', { C, coreCtx, passed });
  assert.equal(thesis.all, true);
  assert.match(thesis.missing, /todas las materias obligatorias/);
  const slot = M.panelInfo(model, [...model.cards.values()].find((c) => c.slot).code, { C, coreCtx, passed });
  assert.match(slot.slotText, /0 \/ \d+ créditos/);
  assert.equal(M.panelInfo(model, 'NOPE', { C, coreCtx, passed }), null);
});

test('cardLabel follows the aria contract', () => {
  const { model } = modelFor('P-LEMI');
  const c = [...model.cards.values()].find((x) => !x.slot);
  assert.equal(M.cardLabel(c), c.displayCode + ' ' + c.name + ', ' + M.STATE_LABEL[c.state] + ', ' + c.credits + ' créditos');
});

test('linkPath draws left-to-right cubics, and vertical ones inside a column', () => {
  assert.match(M.linkPath({ l: 0, r: 100, t: 0, b: 50 }, { l: 200, r: 300, t: 100, b: 150 }), /^M100 25 C.* 200 125$/);
  assert.match(M.linkPath({ l: 0, r: 100, t: 0, b: 50 }, { l: 0, r: 100, t: 100, b: 150 }), /^M50 50 C50 .* 50 100$/);
});

// ---- fake-DOM render ----------------------------------------------------------------------------

function fakeDom() {
  const fake = { focused: null };
  const mk = (tag) => ({
    tag, children: [], style: {}, attrs: {}, listeners: {}, className: '', textContent: '', nodeType: 1,
    appendChild(c) { this.children.push(c); return c; },
    replaceChildren(...c) { this.children = c; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    focus() { fake.focused = this; },
  });
  return Object.assign(fake, {
    head: mk('head'),
    createElement: mk, createElementNS: (ns, t) => mk(t), createTextNode: (t) => ({ nodeType: 3, text: String(t), children: [] }),
  });
}
const find = (n, pred, out = []) => { if (n.attrs && pred(n)) out.push(n); (n.children || []).forEach((c) => find(c, pred, out)); return out; };
const textOf = (n) => (n.text !== undefined ? n.text : (n.children || []).map(textOf).join(' '));
const gridCells = (n) => find(n, (x) => x.attrs && x.attrs.role === 'gridcell');

function mount(programId = 'P-LEMI', completed = [], views = {}, dom = fakeDom()) {
  globalThis.document = dom;
  const program = programs.find((p) => p.id === programId);
  const emitted = [];
  const doc = { passingGrade: 70, completed, plan: { sections: [] }, interested: [] };
  const ctx = {
    C, UI, core: coreCtx, program: () => program, doc: () => doc,
    completed: () => completed, passed: () => C.passedCodes(completed, 70),
    status: () => C.programStatus(coreCtx, programId, C.passedCodes(completed, 70)),
    viewState: (id, init) => views[id] || (views[id] = { ...init }),
    emit: (e, p) => emitted.push([e, p]),
  };
  const rootEl = dom.createElement('div');
  UI.map.render(rootEl, ctx);
  return { dom, rootEl, ctx, emitted, views };
}

test('render: roving tabindex grid, a11y roles, one card per course, style injected once', () => {
  for (const p of programs) {
    const { dom, rootEl } = mount(p.id);
    const grid = find(rootEl, (n) => n.attrs['data-map-grid'] !== undefined)[0];
    assert.equal(grid.attrs.role, 'grid');
    const rows = find(grid, (n) => n.attrs.role === 'row');
    assert.ok(rows.length >= 8);
    assert.ok(rows.every((r) => r.attrs['data-semester'] && /^(Semestre \d+|Electivas|Tesis|Otras)$/.test(r.attrs['aria-label'])));
    const cards = gridCells(grid);
    assert.ok(cards.length >= 40 && cards.length <= 80, p.id + ' ' + cards.length);
    assert.ok(cards.every((c) => c.attrs['data-code'] && M.STATES.includes(c.attrs['data-state']) && / créditos$/.test(c.attrs['aria-label'])));
    assert.equal(cards.filter((c) => c.attrs.tabindex === '0').length, 1);
    assert.equal(find(grid, (n) => n.attrs['data-action'] === 'semester-menu').length, rows.filter((r) => /^\d+$/.test(r.attrs['data-semester'])).length);
    assert.equal(dom.head.children.filter((s) => s.attrs['data-module'] === 'map').length, 1);
  }
});

test('render: click selects (intent select); double-click, Space, Enter, state icon emit toggle; shift-click emits details', () => {
  const { rootEl, emitted } = mount();
  const card = find(rootEl, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available' && !n.attrs['aria-label'].includes('Z0'))[0];
  const code = card.attrs['data-code'];
  card.listeners.click[0]({ target: {}, shiftKey: false, altKey: false });
  assert.deepEqual(emitted.pop(), ['course:activate', { code, shiftKey: false, altKey: false, source: 'map', intent: 'select' }]);
  assert.equal(card.attrs['aria-selected'], 'true');
  card.listeners.click[0]({ target: {}, shiftKey: true, altKey: false });
  assert.equal(emitted.pop()[1].intent, 'details');
  card.listeners.dblclick[0]({ shiftKey: false, altKey: true });
  const dbl = emitted.pop()[1];
  assert.equal(dbl.intent, 'toggle');
  assert.equal(dbl.altKey, true);
  card.listeners.keydown[0]({ key: ' ', preventDefault() {} });
  assert.deepEqual(emitted.pop()[1], { code, shiftKey: false, altKey: false, source: 'map', intent: 'toggle', key: ' ' });
  card.listeners.keydown[0]({ key: 'Enter', preventDefault() {} });
  assert.equal(emitted.pop()[1].key, 'Enter');
  card.listeners.click[0]({ target: { closest: () => ({}) }, stopPropagation() {} });
  assert.equal(emitted.pop()[1].intent, 'toggle');
  assert.equal(emitted.length, 0);
});

test('render: slots can be selected but never emit course:activate', () => {
  const { rootEl, emitted } = mount();
  const slot = gridCells(rootEl).find((c) => /^IDIZ/.test(c.attrs['data-code']));
  slot.listeners.click[0]({ target: {} });
  slot.listeners.keydown[0]({ key: ' ', preventDefault() {} });
  slot.listeners.dblclick[0]({});
  assert.equal(emitted.length, 0);
  assert.equal(slot.attrs['aria-selected'], 'true');
});

test('render: arrows move roving focus, Escape clears selection, filters dim and skip cards', () => {
  const { dom, rootEl } = mount();
  const cards = gridCells(rootEl);
  const first = cards.find((c) => c.attrs.tabindex === '0');
  const col = find(rootEl, (n) => n.attrs.role === 'row' && find(n, (x) => x === first).length)[0];
  const colCards = gridCells(col);
  first.listeners.keydown[0]({ key: 'ArrowDown', preventDefault() {} });
  assert.equal(dom.focused, colCards[1]);
  assert.equal(colCards[1].attrs.tabindex, '0');
  assert.equal(first.attrs.tabindex, '-1');
  colCards[1].listeners.keydown[0]({ key: 'ArrowRight', preventDefault() {} });
  assert.notEqual(dom.focused, colCards[1]);
  assert.equal(cards.filter((c) => c.attrs.tabindex === '0').length, 1);
  colCards[1].listeners.click[0]({ target: {} });
  assert.equal(colCards[1].attrs['aria-selected'], 'true');
  colCards[1].listeners.keydown[0]({ key: 'Escape' });
  assert.equal(colCards[1].attrs['aria-selected'], 'false');
  const chip = find(rootEl, (n) => n.attrs['data-filter'] === 'blocked')[0];
  chip.listeners.click[0]({});
  assert.equal(chip.attrs['aria-pressed'], 'true');
  const off = cards.filter((c) => /pm-off/.test(c.className));
  assert.ok(off.length > 0 && off.every((c) => c.attrs['data-state'] !== 'blocked'));
  assert.equal(cards.find((c) => c.attrs.tabindex === '0').attrs['data-state'], 'blocked');
});

test('render: hover highlights ancestors/descendants and dims the rest; critical toggle marks the chain', () => {
  const { rootEl, ctx, views } = mount();
  const cards = gridCells(rootEl);
  const model = M.buildModel({ C, coreCtx, program: ctx.program(), status: ctx.status(), entries: [], passingGrade: 70 });
  const code = [...model.cards.values()].find((c) => !c.slot && model.parents.get(c.code).size && model.children.get(c.code).size).code;
  const el = cards.find((c) => c.attrs['data-code'] === code);
  el.listeners.mouseenter[0]();
  const sets = M.linkSets(model, code);
  for (const c of cards) {
    const k = c.attrs['data-code'];
    if (sets.ancestors.has(k)) assert.match(c.className, /pm-anc/);
    else if (sets.descendants.has(k)) assert.match(c.className, /pm-desc/);
    else if (k !== code) assert.match(c.className, /pm-dim/);
  }
  el.listeners.mouseleave[0]();
  assert.ok(!cards.some((c) => /pm-dim|pm-anc|pm-desc/.test(c.className)));
  const btn = find(rootEl, (n) => n.attrs['data-action'] === 'critical-path')[0];
  assert.match(textOf(btn), /Mostrar ruta crítica \(\d+ semestres?\)/);
  btn.listeners.click[0]({});
  assert.equal(views.map.showCritical, true);
  const crit = cards.filter((c) => /pm-crit/.test(c.className)).map((c) => c.attrs['data-code']);
  assert.deepEqual(new Set(crit), new Set(model.critical.courses));
});

test('render: selection and focus survive a re-render by code; selecting shows the info panel', () => {
  const m = mount();
  const card = find(m.rootEl, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'blocked')[0];
  card.listeners.click[0]({ target: {} });
  const panel = find(m.rootEl, (n) => n.tag === 'aside')[0];
  assert.doesNotMatch(panel.className, /pm-empty/);
  assert.match(textOf(panel), /Prerrequisitos/);
  assert.match(textOf(panel), /Bloqueada: requiere /);
  card.listeners.focus[0]();
  const rootEl2 = m.dom.createElement('div');
  UI.map.render(rootEl2, m.ctx);
  const again = find(rootEl2, (n) => n.attrs['data-code'] === card.attrs['data-code'])[0];
  assert.equal(again.attrs['aria-selected'], 'true');
  assert.equal(again.attrs.tabindex, '0');
  assert.equal(m.dom.focused, again);
});

test('render: semester menu button emits semester:menu with the semester codes and its anchor', () => {
  const { rootEl, emitted } = mount();
  const row = find(rootEl, (n) => n.attrs['data-semester'] === '3')[0];
  const btn = find(row, (n) => n.attrs['data-action'] === 'semester-menu')[0];
  btn.listeners.click[0]({ target: btn, currentTarget: btn });
  const [ev, p] = emitted.pop();
  assert.equal(ev, 'semester:menu');
  assert.equal(p.semester, 3);
  assert.equal(p.anchor, btn);
  assert.deepEqual(p.codes, gridCells(row).map((c) => c.attrs['data-code']));
});

test('render: map:showCriticalPath switches the critical path on and re-renders (dashboard "Show on map")', () => {
  const dom = fakeDom();
  const handlers = {};
  const views = {};
  const m = mount('P-LEMI', [], views, dom);
  let renders = 0;
  m.ctx.on = (e, fn) => { (handlers[e] = handlers[e] || []).push(fn); return () => {}; };
  m.ctx.render = () => { renders++; };
  UI.map.render(m.rootEl, m.ctx);
  UI.map.render(m.rootEl, m.ctx); // bound once per ctx
  assert.equal(handlers['map:showCriticalPath'].length, 1);
  assert.equal(views.map.showCritical, false);
  views.map.selected = 'X';
  handlers['map:showCriticalPath'][0]();
  assert.equal(views.map.showCritical, true);
  assert.equal(views.map.selected, null);
  assert.equal(renders, 1);
});

test('mobile CSS: the board is a width-bound scroller (column layout stretches, so the page never scrolls sideways)', () => {
  const css = readFileSync(join(root, 'src/ui/map.js'), 'utf8');
  const mobile = css.slice(css.indexOf('@media (max-width:719px)'));
  assert.match(mobile, /\.pm\{flex-direction:column;align-items:stretch\}/);
  assert.match(mobile, /\.pm-main\{width:100%\}/);
});

test('render: a blur caused by switching away does not leave a focus flag that steals focus on the next render', async () => {
  const m = mount();
  const card = find(m.rootEl, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available')[0];
  card.listeners.focus[0]();
  assert.equal(m.views.map.hasFocus, true);
  const grid = find(m.rootEl, (n) => n.attrs['data-map-grid'] !== undefined)[0];
  grid.isConnected = false;                                   // the view was replaced synchronously
  const other = m.dom.createElement('button');
  m.dom.activeElement = other;                                // focus moved to e.g. a tab button
  card.listeners.blur[0]();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(m.views.map.hasFocus, false);
  m.dom.focused = null;
  UI.map.render(m.dom.createElement('div'), m.ctx);
  assert.equal(m.dom.focused, null, 'the new render must not call focus()');
});

test('render: never steals focus from another element even if the flag is stale', () => {
  const m = mount();
  const card = find(m.rootEl, (n) => n.attrs.role === 'gridcell')[0];
  card.listeners.focus[0]();
  m.dom.activeElement = m.dom.createElement('input');
  m.dom.focused = null;
  UI.map.render(m.dom.createElement('div'), m.ctx);
  assert.equal(m.dom.focused, null);
});

test('render: the style element is injected once across re-renders into the same document', () => {
  const dom = fakeDom();
  dom.querySelector = (sel) => (/data-module="map"/.test(sel) ? dom.head.children.find((s) => s.attrs['data-module'] === 'map') || null : null);
  const m = mount('P-LEMI', [], {}, dom);
  UI.map.render(dom.createElement('div'), m.ctx);
  UI.map.render(dom.createElement('div'), m.ctx);
  assert.equal(dom.head.children.filter((s) => s.attrs['data-module'] === 'map').length, 1);
});

// ---- mobile bottom sheet (<720px) ---------------------------------------------------------------

async function withMobile(fn) {
  const prev = globalThis.matchMedia;
  globalThis.matchMedia = (q) => ({ matches: /max-width:\s*719px/.test(q) });
  try { return await fn(); } finally { if (prev === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = prev; }
}
const sideOf = (rootEl) => find(rootEl, (n) => n.tag === 'aside')[0];
const btnByText = (n, label) => find(n, (x) => x.tag === 'button' && textOf(x).trim() === label)[0];

test('sheet: on mobile, tapping a card opens a labelled dialog sheet with state, prereqs, unlocks and actions; focus moves into it', () => withMobile(() => {
  const m = mount();
  const side = sideOf(m.rootEl);
  assert.match(side.className, /pm-empty/); // nothing selected: hidden
  const card = find(m.rootEl, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'blocked')[0];
  card.listeners.click[0]({ target: {} });
  assert.doesNotMatch(side.className, /pm-empty/);
  assert.equal(side.attrs.role, 'dialog');
  assert.equal(side.attrs['aria-live'], 'off');
  const title = find(side, (n) => n.tag === 'h3')[0];
  assert.equal(side.attrs['aria-labelledby'], title.attrs.id);
  assert.match(textOf(side), /Bloqueada: requiere /);
  assert.match(textOf(side), /Prerrequisitos/);
  assert.match(textOf(side), /Desbloquea/);
  assert.ok(btnByText(side, 'Marcar como aprobada') && btnByText(side, 'Detalles') && find(side, (n) => n.attrs['aria-label'] === 'Cerrar detalles').length === 1);
  assert.equal(m.dom.focused, side, 'focus moves to the sheet');
  assert.match(m.rootEl.children[0].className, /pm-sheet-open/);
}));

test('sheet: desktop keeps the plain side panel (no dialog role, no auto focus, same selection behaviour)', () => {
  const m = mount();
  const card = find(m.rootEl, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'blocked')[0];
  card.listeners.click[0]({ target: {} });
  const side = sideOf(m.rootEl);
  assert.equal(side.attrs.role, 'complementary');
  assert.notEqual(m.dom.focused, side);
});

test('sheet: Mark passed emits course:activate intent toggle, Details emits details with its button as anchor', () => withMobile(() => {
  const m = mount();
  const card = find(m.rootEl, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available' && !/^IDIZ/.test(n.attrs['data-code']))[0];
  const code = card.attrs['data-code'];
  card.listeners.click[0]({ target: {} });
  m.emitted.length = 0;
  const side = sideOf(m.rootEl);
  const mark = btnByText(side, 'Marcar como aprobada');
  mark.listeners.click[0]({ target: mark, currentTarget: mark });
  assert.deepEqual(m.emitted.pop(), ['course:activate', { code, shiftKey: false, altKey: false, source: 'map', intent: 'toggle' }]);
  const det = btnByText(side, 'Detalles');
  det.listeners.click[0]({ target: det, currentTarget: det });
  const [, p] = m.emitted.pop();
  assert.equal(p.intent, 'details');
  assert.equal(p.anchor, det);
}));

test('sheet: a passed course offers Unmark passed; slots have no actions', () => withMobile(() => {
  const m = mount('P-LEMI', [{ code: 'IDI0230', grade: 85 }]);
  find(m.rootEl, (n) => n.attrs['data-code'] === 'IDI0230')[0].listeners.click[0]({ target: {} });
  assert.ok(btnByText(sideOf(m.rootEl), 'Desmarcar aprobada'));
  const slot = gridCells(m.rootEl).find((c) => /^IDIZ/.test(c.attrs['data-code']));
  slot.listeners.click[0]({ target: {} });
  assert.equal(btnByText(sideOf(m.rootEl), 'Marcar como aprobada'), undefined);
  assert.match(textOf(sideOf(m.rootEl)), /Cupo de electiva/);
}));

test('sheet: the close button, Escape inside the sheet and a swipe down close it and give focus back to the card', () => withMobile(() => {
  const open = (m) => { const c = find(m.rootEl, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available')[0]; c.listeners.click[0]({ target: {} }); return c; };
  // close button
  let m = mount(); let card = open(m);
  let side = sideOf(m.rootEl);
  find(side, (n) => n.attrs['aria-label'] === 'Cerrar detalles')[0].listeners.click[0]({});
  assert.match(side.className, /pm-empty/); assert.equal(m.views.map.selected, null); assert.equal(m.dom.focused, card);
  // Escape
  m = mount(); card = open(m); side = sideOf(m.rootEl);
  let stopped = false;
  side.listeners.keydown[0]({ key: 'Escape', stopPropagation() { stopped = true; } });
  assert.ok(stopped); assert.match(side.className, /pm-empty/); assert.equal(m.dom.focused, card);
  // swipe: a short drag keeps it open, a long one closes
  m = mount(); card = open(m); side = sideOf(m.rootEl); side.scrollTop = 0;
  const touch = (y) => ({ touches: [{ clientY: y }] });
  side.listeners.touchstart[0](touch(100)); side.listeners.touchmove[0](touch(130));
  assert.equal(side.style.transform, 'translateY(30px)');
  side.listeners.touchend[0]({});
  assert.equal(side.style.transform, '');
  assert.doesNotMatch(side.className, /pm-empty/);
  side.listeners.touchstart[0](touch(100)); side.listeners.touchmove[0](touch(200)); side.listeners.touchend[0]({});
  assert.match(side.className, /pm-empty/); assert.equal(m.dom.focused, card);
  // a swipe that starts while the sheet is scrolled does not close it
  m = mount(); open(m); side = sideOf(m.rootEl); side.scrollTop = 40;
  side.listeners.touchstart[0](touch(100)); side.listeners.touchmove[0](touch(260)); side.listeners.touchend[0]({});
  assert.doesNotMatch(side.className, /pm-empty/);
}));

test('sheet: keyboard selection (Space) on mobile does not pop the sheet; filtered-out cards are aria-hidden', () => withMobile(() => {
  const m = mount();
  const card = find(m.rootEl, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available' && !/^IDIZ/.test(n.attrs['data-code']))[0];
  card.listeners.keydown[0]({ key: ' ', preventDefault() {} });
  assert.match(sideOf(m.rootEl).className, /pm-empty/);
  const chip = find(m.rootEl, (n) => n.attrs['data-filter'] === 'blocked')[0];
  chip.listeners.click[0]({});
  assert.equal(card.attrs['aria-hidden'], 'true');
  const blocked = find(m.rootEl, (n) => n.attrs['data-state'] === 'blocked')[0];
  assert.equal(blocked.attrs['aria-hidden'], 'false');
}));

test('styles: dimmed cards keep their text colours (no opacity on .pm-dim) and the sheet respects reduced motion', () => {
  const css = readFileSync(new URL('../src/ui/map.js', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.pm-dim[^{]*\{[^}]*opacity/);
  assert.match(css, /\.pm-card\.pm-off\{opacity:\.3\}/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});
