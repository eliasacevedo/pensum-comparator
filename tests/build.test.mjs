import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { build, escapeInline } from '../scripts/build.mjs';

const html = build();
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

test('built html is self-contained: 3 inline scripts, no external references, data embedded', () => {
  assert.equal(scripts.length, 3);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+href=(?!["']data:)/i); // only the inline (data:) favicon
  assert.match(html, /<link rel="icon" href="data:image\/svg\+xml,/); // no favicon.ico request, no 404
  assert.match(html, /<a class="skip-link" href="#main-content">/);
  assert.doesNotMatch(html, /https?:\/\/(?!app\.uasd)[^\s"')]*\.(js|css)/i);
  for (const id of ['P-LEMI', 'P-LEMF', 'P-PSIC']) assert.ok(html.includes(id));
  scripts.forEach((s) => new vm.Script(s)); // syntax check
});

test('escapeInline neutralizes closing tags', () => {
  assert.equal(escapeInline('a</script>b</STYLE>c<!--d'), 'a<\\/script>b<\\/STYLE>c<\\!--d');
  assert.equal(escapeInline('x'), 'x');
});

// Minimal fake DOM: enough to execute the real app and render every tab.
function fakeDom() {
  const mk = (tag) => ({
    tag, children: [], style: {}, attrs: {}, listeners: {}, className: '', textContent: '',
    nodeType: 1,
    appendChild(c) { this.children.push(c); return c; },
    replaceChildren(...c) { this.children = c; },
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    remove() {}, focus() {}, click() {}, closest() { return null; }, showModal() {}, close() {},
  });
  const app = mk('div');
  const doc = {
    createElement: mk, createTextNode: (t) => ({ nodeType: 3, text: String(t), children: [] }),
    getElementById: () => app, body: mk('body'),
  };
  return { doc, app };
}
const textOf = (n) => (n.text !== undefined ? n.text : (n.children || []).map(textOf).join(' '));
const find = (n, pred, out = []) => { if (pred(n)) out.push(n); (n.children || []).forEach((c) => find(c, pred, out)); return out; };

function boot(initialStorage = {}, opts = {}) {
  const { doc, app } = fakeDom();
  const storage = { ...initialStorage };
  const sandbox = {
    document: doc, window: null, console,
    localStorage: { getItem: (k) => storage[k] ?? null, setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; }, get length() { return Object.keys(storage).length; }, key: (i) => Object.keys(storage)[i] ?? null },
    scrollTo() {}, scrollY: 0, setTimeout, URL, Blob, FileReader: class {},
    confirm: (msg) => { sandbox.confirms.push(msg); return opts.confirm === undefined ? true : opts.confirm; }, confirms: [],
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  scripts.forEach((s) => vm.runInContext(s, sandbox));
  const api = sandbox.PensumApp;
  // The app lands on Overview; most tests here exercise the Plan view (id 'progress'). Pass { view: null } to keep the landing view.
  if (opts.view !== null) api.ctx.navigate(opts.view || 'progress');
  const click = (n) => n.listeners.click[0]({ target: n });
  const change = (n, target) => n.listeners.change[0]({ target });
  const button = (root, label) => find(root, (n) => n.tag === 'button' && textOf(n).trim() === label)[0];
  return { sandbox, storage, app, doc, ...api, click, change, button };
}
const STORE_KEY = 'pensum-comparator/progress@1';
const PROGRESS_PREFIX = 'pc/v2/progress/';

test('app boots in a fake DOM and renders Overview first, then Plan, Sections and Convalidation tabs', () => {
  const first = boot({}, { view: null });
  assert.equal(first.state.view, 'overview'); // default landing view
  assert.match(textOf(first.app), /Comparador de pensums/);
  assert.match(textOf(first.app), /Resumen/);
  const { app, ctx, store: st, render } = boot();
  assert.equal(ctx.state.view, 'progress');
  assert.match(textOf(app), /Comparador de pensums/);
  assert.match(textOf(app), /Disponibles ahora/);
  assert.match(textOf(app), /Pensum completo/);
  // fresh LEMF/LEMI student has available courses
  assert.ok(find(app, (n) => n.tag === 'tr' && /clickable/.test(n.className)).length > 0);
  st.docs[st.current] = { ...st.docs[st.current], completed: [{ code: 'IDI0230', grade: 85 }] };
  render();
  ctx.navigate('sections');
  assert.match(textOf(app), /conversor para la oferta real de la UASD/);
  ctx.navigate('convalidation');
  assert.match(textOf(app), /créditos obligatorios convalidados/);
  assert.match(textOf(app), /Disponibles en/);
});

test('grade changes drive status and credits: a passing grade unlocks dependants, a failing one does not', () => {
  const b = boot();
  b.ctx.navigate('progress');
  const gradeInput = (code) => find(b.app, (n) => n.tag === 'input' && n.attrs['aria-label'] === 'Nota ' + code)[0];
  b.change(gradeInput('IDI-0230'), { value: '85' });
  assert.match(textOf(b.app), /Disponibles ahora/);
  assert.equal(b.store.docs[b.store.current].completed[0].grade, 85);
  assert.match(textOf(b.app), /\b6 \/ \d+\s*créditos aprobados/);
  b.change(gradeInput('IDI-0230'), { value: '40' });
  const row = find(b.app, (n) => n.tag === 'tr' && /^(passed|available|blocked)/.test(n.className) && /IDI-0230/.test(textOf(n)))[0];
  assert.doesNotMatch(row.className, /passed/);
  assert.match(textOf(row), /por debajo de 70/);
  assert.match(textOf(b.app), /\b0 \/ \d+\s*créditos aprobados/);
  b.change(gradeInput('IDI-0230'), { value: 'abc' });
  assert.match(textOf(b.app), /La nota debe ser un número de 0 a 100/);
  assert.equal(b.store.docs[b.store.current].completed[0].grade, 40);
});

test('passing grade: empty/invalid input falls back to 70 (never 0/NaN), in Progress and Convalidation', () => {
  const b = boot();
  const passing = () => find(b.app, (n) => n.tag === 'input' && /grade/.test(n.className) && !n.attrs['aria-label'])[0];
  b.change(passing(), { value: '55' });
  assert.equal(b.store.docs[b.store.current].passingGrade, 55);
  b.change(passing(), { value: '' });
  assert.equal(b.store.docs[b.store.current].passingGrade, 70);
  b.change(passing(), { value: 'abc' });
  assert.equal(b.store.docs[b.store.current].passingGrade, 70);
  b.change(passing(), { value: '150' });
  assert.equal(b.store.docs[b.store.current].passingGrade, 70);
  b.ctx.navigate('convalidation');
  b.change(passing(), { value: '' });
  assert.equal(b.ctx.viewState('convalidation').passing, null);
  assert.match(textOf(b.app), /créditos obligatorios convalidados/);
});

test('Done checkbox reflects passes through equivalents and unchecking clears them', () => {
  const b = boot();
  b.store.current = 'P-LEMI';
  b.store.docs['P-LEMI'] = { ...b.store.docs['P-LEMI'] || {}, schema: 'pensum-comparator/progress@1', programId: 'P-LEMI', passingGrade: 70, completed: [{ code: 'OSI0310' }], plan: { term: null, sections: [] }, interested: [] };
  b.render();
  const box = () => find(b.app, (n) => n.tag === 'input' && n.attrs['aria-label'] === 'Aprobada DOP-1000')[0];
  assert.equal(box().checked, true);
  assert.match(textOf(b.app), /aprobada mediante OSI-0310/);
  b.change(box(), { checked: false });
  assert.equal(JSON.stringify(b.store.docs['P-LEMI'].completed), '[]');
  assert.ok(!box().checked);
});

test('corrupted localStorage never bricks the app: banner with reset, app still renders', () => {
  for (const raw of ['{not json', '"str"', '[]', '{"docs":{"P-LEMI":{"completed":"x","interested":3,"plan":{"sections":1}},"P-GONE":1},"current":"nope"}']) {
    const b = boot({ [STORE_KEY]: raw });
    assert.match(textOf(b.app), /Disponibles ahora/, raw);
    assert.match(textOf(b.app), /datos guardados no se pudieron leer o no eran válidos/, raw);
    assert.ok(b.button(b.app, 'Restablecer datos guardados'), raw);
    // the raw v1 text is never lost: kept as a .corrupt-<ts> copy, or as the .v1-backup of a migrated store
    const kept = Object.keys(b.storage).filter((k) => k.startsWith(STORE_KEY + '.corrupt-') || k === STORE_KEY + '.v1-backup');
    assert.ok(kept.some((k) => b.storage[k] === raw), raw);
    b.click(b.button(b.app, 'Restablecer datos guardados'));
    assert.equal(b.storage[STORE_KEY], undefined);
    assert.deepEqual(Object.keys(b.storage).filter((k) => k.startsWith(PROGRESS_PREFIX) || k === 'pc/v2/settings'), [], raw); // v2 data cleared
    assert.ok(kept.every((k) => b.storage[k] !== undefined), raw); // the safety copies survive a reset
    assert.doesNotMatch(textOf(b.app), /no eran válidos/);
  }
  // an unexpected render error shows a recoverable message instead of a blank page
  const b = boot();
  b.store.docs['P-LEMF'] = { completed: null };
  b.store.current = 'P-LEMF';
  b.render();
  assert.match(textOf(b.app), /No se pudo mostrar esta vista/);
  assert.ok(b.button(b.app, 'Restablecer datos guardados'));
  assert.match(textOf(b.app), /Comparador de pensums/); // header still there
});

test('JSON import merges by default (higher grade wins) and replace asks for confirmation', () => {
  const imp = (b, json, replace) => {
    b.click(b.button(b.app, 'Importar progreso'));
    const dlg = find(b.doc.body, (n) => n.tag === 'dialog').pop();
    find(dlg, (n) => n.tag === 'textarea')[0].value = json;
    if (replace) find(dlg, (n) => n.tag === 'input' && n.attrs.type === 'checkbox')[0].checked = true;
    b.click(b.button(dlg, 'Importar'));
  };
  const doc = (b) => b.store.docs['P-LEMI'];
  const b = boot({}, { confirm: false });
  b.store.current = 'P-LEMI'; b.render();
  imp(b, 'IDI0230 90\nFIL0110 50');
  imp(b, JSON.stringify({ schema: 'pensum-comparator/progress@1', programId: 'P-LEMI', completed: [{ code: 'IDI0230', grade: 75 }, { code: 'FIL0110', grade: 80 }, { code: 'MAT0140' }], interested: ['IDI0240'] }));
  const g = (c) => doc(b).completed.find((e) => e.code === c);
  assert.equal(g('IDI0230').grade, 90); // kept the higher existing grade
  assert.equal(g('FIL0110').grade, 80);
  assert.ok(g('MAT0140'));
  assert.equal(JSON.stringify(doc(b).interested), '["IDI0240"]');
  assert.equal(b.sandbox.confirms.length, 0); // merging never needs confirmation
  // replace: declined -> nothing changes
  imp(b, JSON.stringify({ programId: 'P-LEMI', completed: [{ code: 'ART1130' }] }), true);
  assert.equal(b.sandbox.confirms.length, 1);
  assert.ok(g('IDI0230'));
  assert.ok(!g('ART1130'));
  // replace: confirmed -> replaced
  b.sandbox.confirm = () => true;
  imp(b, JSON.stringify({ programId: 'P-LEMI', completed: [{ code: 'ART1130' }] }), true);
  assert.equal(JSON.stringify(doc(b).completed.map((e) => e.code)), '["ART1130"]');
  // unknown programId: imported into the current program, with a warning
  imp(b, JSON.stringify({ programId: 'P-NOPE', completed: [{ code: 'HIS1130' }] }));
  assert.ok(g('HIS1130'));
  const dialogs = find(b.doc.body, (n) => n.tag === 'dialog');
  assert.ok(dialogs.length > 0);
  assert.match(textOf(b.app), /carrera desconocida \("P-NOPE"\)/);
});

const sectionsDoc = (sections) => ({ schema: 'pensum-comparator/sections@1', university: 'UASD', term: '2027-1', sections });
const sec = (courseCode, section, meetings) => ({ courseCode, section, nrc: '1', professor: 'P', campus: 'C', modality: 'm', capacity: 10, meetings });

test('Sections: choose, conflict display, week grid, and an empty-meetings plan shows an empty state', () => {
  const b = boot();
  b.store.current = 'P-LEMI';
  b.state.sectionsRaw = sectionsDoc([
    sec('IDI0230', '01', [{ day: 'LU', start: '08:00', end: '10:00', room: 'A1' }]),
    sec('IDI0210', '01', [{ day: 'LU', start: '09:00', end: '11:00', room: 'A2' }]),
    sec('FIL0110', '01', []),
  ]);
  b.ctx.viewState('sections').showAllSections = true;
  b.ctx.navigate('sections');
  assert.match(textOf(b.app), /3 secciones válidas/);
  const choose = () => find(b.app, (n) => n.tag === 'button' && textOf(n).trim() === 'Elegir');
  assert.equal(choose().length, 3);
  b.click(choose()[0]);
  b.click(choose()[0]);
  assert.match(textOf(b.app), /1 choque de horario/);
  assert.match(textOf(b.app), /coinciden el LU 09:00-10:00/);
  assert.ok(find(b.app, (n) => /\bblock\b/.test(n.className)).length >= 2);
  // plan with only a section that has no meetings: no NaN/Infinity layout, clear message
  b.store.docs['P-LEMI'].plan.sections = [{ courseCode: 'FIL0110', section: '01' }];
  b.render();
  assert.match(textOf(b.app), /no tienen horario/);
  assert.equal(find(b.app, (n) => /grid-wrap/.test(n.className)).length, 0);
});

test('extension points: a module can add a view and a Data action without touching the shell', () => {
  const b = boot({}, { view: null });
  const UI = b.sandbox.PensumUI;
  let renders = 0;
  UI.registerView({ id: 'extra', label: 'Extra', order: 15, render: (mount, ctx) => { renders++; return b.sandbox.PensumUI.h('p', {}, 'extra view for ' + ctx.state.store.current); } });
  let ran = null;
  UI.registerDataAction({ id: 'extra-action', label: 'Do extra', order: 5, run: (ctx) => { ran = ctx; } });
  b.render();
  const tabs = find(b.app, (n) => n.attrs && n.attrs.role === 'tab').map((n) => textOf(n).trim());
  assert.equal(tabs.join(','), 'Resumen,Extra,Mapa,Plan,Secciones,Exámenes,Convalidación');
  assert.ok(b.button(b.app, 'Do extra'));
  assert.equal(find(b.app, (n) => n.tag === 'button' && /^(Do extra|Importar progreso|Exportar progreso|Restablecer progreso)$/.test(textOf(n).trim())).map((n) => textOf(n).trim()).join(), 'Do extra,Importar progreso,Exportar progreso,Restablecer progreso');
  b.click(b.button(b.app, 'Do extra'));
  assert.equal(ran, b.ctx); // actions receive the shared ctx
  // navigate renders the plugged-in view and emits 'view'
  const seen = [];
  const off = b.ctx.on('view', (e) => seen.push(e.id));
  b.ctx.navigate('extra');
  assert.match(textOf(b.app), /extra view for P-LEMF/);
  assert.equal(seen.join(), 'extra');
  off();
  b.ctx.navigate('progress');
  assert.equal(seen.length, 1);
  assert.ok(renders >= 1);
});

test('ctx.update persists, emits change and renders; returning false aborts; failing views are contained', () => {
  const b = boot();
  const changes = [];
  b.ctx.on('change', () => changes.push(1));
  b.ctx.update((s) => { s.store.docs[s.store.current] = b.ctx.C.emptyProgress(s.store.current); s.store.docs[s.store.current].completed.push({ code: 'IDI0230' }); });
  assert.equal(changes.length, 1);
  const progressKey = PROGRESS_PREFIX + b.store.current;
  assert.match(b.storage[progressKey], /IDI0230/);
  b.ctx.update(() => false);
  assert.equal(changes.length, 1);
  b.ctx.update(() => { b.ctx.state.store.docs[b.ctx.state.store.current].completed.length = 0; }, { persist: false, render: false });
  assert.equal(changes.length, 2);
  assert.match(b.storage[progressKey], /IDI0230/); // not persisted
  b.sandbox.PensumUI.registerView({ id: 'broken', label: 'Broken', order: 1, render() { throw new Error('kaboom'); } });
  b.ctx.navigate('broken');
  assert.match(textOf(b.app), /No se pudo mostrar esta vista \(kaboom\)/);
  assert.match(textOf(b.app), /Comparador de pensums/);
});

test('committed index.html is up to date with sources', () => {
  assert.equal(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), html);
});

// ---- integration: exams, store v2 fields, imported programs, banners, render guard ----------------

const J = (x) => JSON.parse(JSON.stringify(x)); // plain objects: the app runs in another vm realm
const examDef = (over = {}) => ({
  schema: 'pensum-comparator/exam@1', id: 'ex-en', university: 'UASD', programIds: ['P-LEMI'], name: 'English placement',
  grants: [{ code: 'IDI0240' }], requirements: 'x', source: { kind: 'user' }, ...over,
});
const examsStorage = (...defs) => ({ 'pc/v2/exams': JSON.stringify({ schema: 'pensum-comparator/exams@1', exams: defs }) });
const progressDoc = (id, over = {}) => ({ schema: 2, programId: id, university: 'UASD', passingGrade: 70, completed: [], plan: { term: null, sections: [] }, interested: [], exams: [], ...over });
const lemiBoot = (storage = {}) => boot({
  'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI' }),
  ...storage,
});
const importedRaw = (id) => ({
  id, number: '1', university: 'UASD', name: 'Licenciatura Importada', school: 'Escuela', plan: '1', sourceUrl: 'https://x', extractedAt: '2026-12-03T10:00:00Z',
  courses: [
    { code: 'ZZZ0100', name: 'Course A', ht: 3, hp: 0, credits: 3, semester: 1, prereqRaw: '', equivalents: [], kind: 'required' },
    { code: 'ZZZ0200', name: 'Course B', ht: 3, hp: 0, credits: 3, semester: 2, prereqRaw: 'ZZZ0100', equivalents: [], kind: 'required' },
  ],
});
const importedStorage = (b, id) => {
  const C = b.sandbox.PensumCore;
  return { 'pc/v2/programs': JSON.stringify([C.withSource(C.normalizeProgram(importedRaw(id), C.getAdapter('UASD')), 'imported')]) };
};

test('exams reach the shell status: a passed exam unlocks dependants and counts credits; exam entries stay out of the average', () => {
  const none = lemiBoot();
  none.ctx.update((s) => { s.store.docs['P-LEMI'] = none.ctx.C.emptyProgress('P-LEMI'); s.store.docs['P-LEMI'].completed.push({ code: 'IDI0230', grade: 90 }); });
  assert.ok(!none.ctx.status().passed.some((r) => r.code === 'IDI0240'));
  const b = lemiBoot(examsStorage(examDef()));
  b.ctx.update((s) => {
    const d = b.ctx.doc('P-LEMI');
    d.completed.push({ code: 'IDI0230', grade: 90 });
    b.ctx.C.setExamPassed(d, 'ex-en', { passedAt: '2026-01-01' });
  });
  const st = b.ctx.status();
  assert.ok(st.passed.some((r) => r.code === 'IDI0240'), 'exam course counts as passed');
  assert.ok(b.ctx.passed().has('IDI0240'));
  assert.equal(b.ctx.completed().filter((e) => e.via === 'exam').length, 1);
  assert.equal(b.ctx.doc().completed.length, 1, 'exam entries are never written into doc.completed');
  assert.ok(st.credits.passed > none.ctx.status().credits.passed);
  // dependants of IDI0240 become available through the exam
  const dependants = st.rows.filter((r) => r.course.prereq.groups.some((g) => g.includes('IDI0240')));
  assert.ok(dependants.length > 0);
  assert.ok(dependants.some((r) => r.status === 'available' || r.status === 'passed'));
  // the progress view shows where the pass came from
  b.ctx.navigate('progress');
  assert.match(textOf(b.app), /acreditada por el examen ex-en/);
  // average: only the graded real entry counts
  const avg = b.ctx.C.averageGrade(b.ctx.program(), { ...b.ctx.doc(), completed: b.ctx.completed() }, { ctx: b.ctx.core });
  assert.equal(avg.count, 1);
  assert.equal(avg.simple, 90);
  assert.deepEqual(J(avg.excluded.via), ['IDI0240']);
  const conv = b.ctx.C.averageGrade(b.ctx.program(), { ...b.ctx.doc(), completed: [{ code: 'IDI0230', grade: 90 }, { code: 'FIL0110', grade: 20, via: 'convalidated' }] }, { ctx: b.ctx.core });
  assert.equal(conv.simple, 90);
  // the summary helper uses the effective set
  assert.equal(b.ctx.summary().credits.passed, st.credits.passed);
});

test('unmarking a course credited by an exam says so instead of silently doing nothing', () => {
  const b = lemiBoot(examsStorage(examDef()));
  b.ctx.update(() => { b.ctx.C.setExamPassed(b.ctx.doc('P-LEMI'), 'ex-en', {}); });
  b.ctx.navigate('progress');
  const box = find(b.app, (n) => n.tag === 'input' && n.attrs['aria-label'] === 'Aprobada IDI-0240')[0];
  assert.equal(box.checked, true);
  b.change(box, { checked: false });
  assert.match(textOf(b.app), /sigue acreditada por el examen ex-en/);
});

test('convalidation "saved progress" source includes exam-granted courses', () => {
  const b = lemiBoot(examsStorage(examDef({ grants: [{ code: 'FIL0110' }] })));
  b.ctx.update(() => { b.ctx.C.setExamPassed(b.ctx.doc('P-LEMI'), 'ex-en', {}); });
  b.ctx.navigate('convalidation');
  const cv = b.ctx.viewState('convalidation');
  cv.sourceId = 'P-LEMI'; cv.targetId = 'P-PSIC'; cv.mode = 'current';
  b.render();
  assert.match(textOf(b.app), /Usar el progreso guardado de la carrera de origen \(1 materia\)/);
});

test('reload round trip: exams[] and entry fields (credits, via, source, recordCode, term, rawGrade) survive', () => {
  const a = lemiBoot(examsStorage(examDef()));
  a.ctx.update(() => {
    const d = a.ctx.doc('P-LEMI');
    d.completed.push(
      { code: 'ABC1234', grade: 88, credits: 4, via: 'passed', source: 'record', recordCode: 'ABC-1234', term: '2025-1' },
      { code: 'IDI0230', grade: 91, term: '2024-2' },
      { code: 'MAT0140', via: 'convalidated', source: 'manual' },
      { code: 'HIS1130', invalid: true, rawGrade: 'XX' },
    );
    a.ctx.C.setExamPassed(d, 'ex-en', { passedAt: '2026-02-03', score: 85 });
  });
  const key = PROGRESS_PREFIX + 'P-LEMI';
  assert.ok(a.storage[key]);
  const saved = JSON.parse(a.storage[key]);
  assert.deepEqual(J(saved.exams), [{ examId: 'ex-en', passedAt: '2026-02-03', score: 85 }]);
  const b = lemiBoot({ ...a.storage }); // a fresh page over the same localStorage
  const d = b.ctx.doc('P-LEMI');
  assert.deepEqual(J(d.exams), [{ examId: 'ex-en', passedAt: '2026-02-03', score: 85 }]);
  const e = (c) => d.completed.find((x) => x.code === c);
  assert.deepEqual(J(e('ABC1234')), { code: 'ABC1234', grade: 88, credits: 4, via: 'passed', source: 'record', recordCode: 'ABC-1234', term: '2025-1' });
  assert.equal(e('IDI0230').term, '2024-2');
  assert.equal(e('MAT0140').via, 'convalidated');
  assert.equal(e('HIS1130').invalid, true);
  assert.equal(e('HIS1130').rawGrade, 'XX');
  assert.ok(b.ctx.passed().has('IDI0240'), 'the exam still grants its course after reload');
});

test('entry credits for outside-department records feed programStatus: the assumed 3 credits are only a last resort', () => {
  const b = lemiBoot();
  b.ctx.update(() => { b.ctx.doc('P-LEMI').completed.push({ code: 'ABC1234', grade: 88, credits: 4 }, { code: 'ABC9999', grade: 80 }); });
  const st = b.ctx.status();
  assert.deepEqual(J(st.assumedCredits), ['ABC9999']);
  const other = b.ctx.C.programStatus(b.ctx.core, 'P-LEMI', new Set(['ABC1234']), {});
  assert.deepEqual(J(other.assumedCredits), ['ABC1234']); // without the entry credits it would be assumed
  const slot = (s) => s.slots.find((x) => x.slotType === 'other-department');
  assert.ok(slot(st).courses.includes('ABC1234') && slot(st).courses.includes('ABC9999'));
  assert.equal(b.ctx.creditsByCode().ABC1234, 4);
  assert.equal(b.ctx.creditsByCode().ABC9999, undefined);
});

test('imported programs: saved progress is hydrated at boot and never overwritten by an empty doc', () => {
  const probe = boot();
  const imp = importedStorage(probe, 'P-IMP');
  const saved = progressDoc('P-IMP', { completed: [{ code: 'ZZZ0100', grade: 95, via: 'passed' }] });
  const b = boot({ ...imp, 'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-IMP' }), [PROGRESS_PREFIX + 'P-IMP']: JSON.stringify(saved) });
  assert.equal(b.store.current, 'P-IMP'); // the merged program list accepted the imported id
  assert.ok(b.ctx.core.byId.has('P-IMP'));
  assert.equal(b.store.docs['P-IMP'].completed[0].grade, 95);
  assert.deepEqual(J([...b.ctx.passed()]), ['ZZZ0100']);
  b.ctx.update(() => {});
  assert.equal(JSON.parse(b.storage[PROGRESS_PREFIX + 'P-IMP']).completed[0].code, 'ZZZ0100');
});

test('imported program added during the session: its saved progress is read before any save', () => {
  const b = boot();
  const imp = importedStorage(b, 'P-LATE');
  // progress for a program that was not in the list at boot (e.g. imported earlier, then removed and re-added)
  b.storage[PROGRESS_PREFIX + 'P-LATE'] = JSON.stringify(progressDoc('P-LATE', { completed: [{ code: 'ZZZ0100', grade: 77, via: 'passed' }], exams: [{ examId: 'x1' }] }));
  const C = b.ctx.C;
  b.ctx.setPrograms([...b.ctx.core.programs, ...JSON.parse(imp['pc/v2/programs'])]);
  b.ctx.update((s) => { s.store.current = 'P-LATE'; });
  assert.equal(b.ctx.doc().completed[0].grade, 77);
  assert.deepEqual(J(b.ctx.doc().exams), [{ examId: 'x1' }]);
  b.ctx.update(() => {}); // saves every doc in the store
  const after = JSON.parse(b.storage[PROGRESS_PREFIX + 'P-LATE']);
  assert.equal(after.completed.length, 1);
  assert.equal(after.completed[0].grade, 77);
  assert.equal(C.parseProgress(b.ctx.doc(), b.ctx.core).ok, true);
});

test('storage quota: the shell shows the "Storage full" banner through the store notifier', () => {
  const b = boot();
  const real = b.sandbox.localStorage.setItem;
  b.sandbox.localStorage.setItem = () => { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; };
  b.ctx.update((s) => { b.ctx.doc().completed.push({ code: 'IDI0230' }); });
  assert.match(textOf(b.app), /Almacenamiento lleno/);
  assert.ok(b.state.banners.some((x) => x.id === 'storage-full'));
  b.sandbox.localStorage.setItem = real;
});

test('render guard: a throwing header, banner or tab bar never blanks the page', () => {
  const b = boot();
  const UI = b.sandbox.PensumUI;
  const picker = UI.programPicker;
  UI.programPicker = () => { throw new Error('picker boom'); };
  b.render();
  assert.match(textOf(b.app), /Comparador de pensums/);
  assert.match(textOf(b.app), /Disponibles ahora/); // the view still renders
  UI.programPicker = picker;
  // a malformed banner (list is not an array) must not take the page down either
  b.ctx.addBanner({ id: 'bad', kind: 'bad', text: 'broken banner', list: { length: 1 } });
  b.render();
  assert.match(textOf(b.app), /No se pudieron mostrar los avisos/);
  assert.match(textOf(b.app), /Disponibles ahora/);
  assert.ok(b.button(b.app, 'Restablecer datos guardados'));
  b.ctx.removeBanner('bad');
  b.render();
  assert.doesNotMatch(textOf(b.app), /No se pudieron mostrar los avisos/);
});

test('hydration of an unparsable saved doc keeps a raw copy and tells the user instead of silently starting empty', () => {
  const b = boot();
  const UI = b.sandbox.PensumUI;
  const realLoad = UI.store.loadProgress;
  UI.store.loadProgress = () => [1, 2]; // truthy but rejected by parseProgress
  delete b.store.docs['P-LEMI'];
  const d = b.ctx.doc('P-LEMI');
  UI.store.loadProgress = realLoad;
  assert.deepEqual(J(d.completed), []);
  assert.ok(b.state.banners.some((x) => x.id === 'progress-P-LEMI'));
  assert.ok(Object.keys(b.storage).some((k) => k.startsWith(STORE_KEY + '.corrupt-')));
});

test('ctx.summary honours an explicit creditCap of 0 override instead of falling back to the settings value', () => {
  const b = boot();
  const seen = [];
  const real = b.ctx.C.progressSummary;
  b.ctx.C.progressSummary = (p, st, d, o) => { seen.push(o.creditCap); return real(p, st, d, o); };
  b.ctx.summary({ creditCap: 0 });
  b.ctx.summary();
  b.ctx.C.progressSummary = real;
  assert.equal(seen[0], 0);
  assert.equal(seen[1], 18);
});

test('exams: a failed save of a definition change shows a banner instead of failing silently; invalid stored definitions are announced', () => {
  const b = lemiBoot(examsStorage(examDef()));
  b.ctx.navigate('exams');
  const real = b.sandbox.localStorage.setItem;
  b.sandbox.localStorage.setItem = () => { throw new Error('denied'); };
  b.click(b.button(b.app, 'Eliminar'));
  b.sandbox.localStorage.setItem = real;
  assert.ok(b.state.banners.some((x) => x.id === 'exams-save'));
  assert.match(textOf(b.app), /No se pudieron guardar las definiciones de exámenes/);
  // invalid stored definitions are reported at boot (and kept raw)
  const bad = lemiBoot(examsStorage(examDef(), examDef({ id: 'bad', grants: [] })));
  assert.ok(bad.state.banners.some((x) => x.id === 'exams-load'));
  assert.ok(Object.keys(bad.storage).some((k) => k.startsWith('pc/v2/exams.invalid-')));
});

test('grade-record import: confirming before any progress exists works, and every auto-accepted fuzzy row is visible and toggleable', () => {
  const b = boot();
  const id = b.store.current;
  const names = b.ctx.program().courses.filter((c) => c.kind === 'required').slice(0, 4).map((c) => c.name);
  b.click(b.button(b.app, 'Importar récord de notas'));
  const dlg = find(b.doc.body, (n) => n.tag === 'dialog').pop();
  const ta = find(dlg, (n) => n.tag === 'textarea')[0];
  ta.value = names.map((n) => n + '\t3\t2024-1\t90').join('\n');
  ta.listeners.input[0]({ target: ta });
  const boxes = find(dlg, (n) => n.tag === 'input' && n.attrs['aria-label'] === 'Aceptar coincidencia aproximada');
  assert.equal(boxes.length, names.length); // all fuzzy rows are listed, none hidden
  assert.ok(boxes.every((x) => x.checked), 'high-confidence rows are pre-accepted');
  b.change(boxes[0], { checked: false }); // and can be rejected
  const importBtn = find(dlg, (n) => n.tag === 'button' && n.className === 'btn primary')[0];
  assert.match(importBtn.textContent, new RegExp('Importar ' + (names.length - 1) + ' materia'));
  delete b.store.docs[id]; // no progress doc yet: used to throw inside ctx.update
  b.click(importBtn);
  assert.equal(b.store.docs[id].completed.length, names.length - 1);
  assert.match(textOf(b.app), /Se importaron \d+ materias/);
});

test('landing view: Overview by default; the last view is remembered and restored if still registered', () => {
  const a = boot({}, { view: null });
  assert.equal(a.state.view, 'overview');
  a.ctx.navigate('map');
  assert.equal(JSON.parse(a.storage['pc/v2/settings']).lastView, 'map');
  const b = boot({ 'pc/v2/settings': a.storage['pc/v2/settings'] }, { view: null });
  assert.equal(b.state.view, 'map');
  const gone = boot({ 'pc/v2/settings': JSON.stringify({ schema: 2, lastView: 'no-such-view' }) }, { view: null });
  assert.equal(gone.state.view, 'overview'); // unregistered saved view falls back to the default
  const junk = boot({ 'pc/v2/settings': JSON.stringify({ schema: 2, lastView: { x: 1 } }) }, { view: null });
  assert.equal(junk.state.view, 'overview');
});

test('the marker is attached explicitly by the shell before the first render', () => {
  // Source order in the shipped app script: the shell's attach call comes before its first render() call.
  const app = scripts[2];
  const attachAt = app.indexOf('UI.marker.attach(ctx)');
  const firstRenderAt = app.lastIndexOf('  render();\n})(globalThis);');
  assert.ok(attachAt > 0 && firstRenderAt > attachAt, 'attach precedes the first render in app.js');
  // Behaviour: the marker's own self-attach is a timer that cannot have fired in this synchronous test, so history only records if the shell attached it.
  const b = boot({}, { view: null });
  assert.equal(b.sandbox.PensumUI.marker.canUndo(), false);
  const add = (code) => b.ctx.update((s) => { b.ctx.doc().completed.push({ code }); });
  add('IDI0230'); add('FIL0110');
  assert.equal(b.sandbox.PensumUI.marker.canUndo(), true);
  b.sandbox.PensumUI.marker.undo();
  assert.equal(b.ctx.doc().completed.map((e) => e.code).join(), 'IDI0230');
  assert.ok(b.sandbox.PensumUI.marker.attach(b.ctx) !== false); // idempotent re-attach does not throw
});

test('navigate still renders when settings cannot be saved, and does not retry the failing write for the same view', () => {
  const b = boot({}, { view: null });
  let writes = 0;
  const realSet = b.sandbox.localStorage.setItem;
  b.sandbox.localStorage.setItem = (k, v) => { if (k === 'pc/v2/settings') { writes++; const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } return realSet(k, v); };
  b.ctx.navigate('map');
  assert.equal(b.state.view, 'map');
  assert.match(b.app.children.map(textOf).join(' '), /Critical path|Ruta crítica|Semestre/i);
  const first = writes;
  assert.ok(first >= 1);
  b.ctx.navigate('map'); b.ctx.navigate('map');
  assert.equal(writes, first, 'no retry while the view is unchanged');
  b.ctx.navigate('progress');
  assert.equal(b.state.view, 'progress');
});

test('navigate: after a SUCCESSFUL save the view is persisted again when the stored view later differs (R3-003)', () => {
  const b = boot({}, { view: null });
  b.ctx.navigate('map');
  assert.equal(JSON.parse(b.storage['pc/v2/settings']).lastView, 'map');
  // the stored settings are replaced behind the shell's back (import, reset, another tab)
  b.storage['pc/v2/settings'] = JSON.stringify({ schema: 2, lastView: 'progress' });
  b.ctx.navigate('map');
  assert.equal(JSON.parse(b.storage['pc/v2/settings']).lastView, 'map', 'the same view is written again');
  // and a failed write for A is retried once the user went through a view whose save worked
  const realSet = b.sandbox.localStorage.setItem;
  b.sandbox.localStorage.setItem = (k, v) => { if (k === 'pc/v2/settings') throw new Error('quota'); return realSet(k, v); };
  b.ctx.navigate('progress'); // fails
  b.sandbox.localStorage.setItem = realSet;
  b.ctx.navigate('map');      // succeeds, clears the failure memory
  b.ctx.navigate('progress'); // retried now
  assert.equal(JSON.parse(b.storage['pc/v2/settings']).lastView, 'progress');
});

test('dashboard "Show on map" through the real shell: the Map opens with the critical path switched on', () => {
  const b = boot({ 'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI' }), ...{} }, { view: null });
  b.ctx.update(() => { b.ctx.doc().completed.push({ code: 'IDI0230', grade: 85 }); });
  assert.equal(b.state.view, 'overview');
  b.click(b.button(b.app, 'Mostrar en el mapa'));
  assert.equal(b.state.view, 'map');
  assert.equal(b.ctx.viewState('map', {}).showCritical, true);
  const toggle = find(b.app, (n) => n.attrs && n.attrs['data-action'] === 'critical-path')[0];
  assert.ok(toggle, 'the critical path toggle is rendered');
  assert.equal(toggle.attrs['aria-pressed'], 'true');
});

test('styles: header children and the program picker never exceed the viewport width', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /header\.top > \* \{ max-width: 100%; \}/);
  assert.match(css, /header\.top select \{ max-width: 100%;/);
  assert.match(css, /main select, main label \{ max-width: 100%; \}/);
  assert.match(css, /main details \{ overflow-x: auto; \}/); // wide tables scroll inside their section
});

test('the very first mark of a fresh session is undoable and shows the Undo toast (the doc is created lazily)', () => {
  const b = boot({}, { view: null });
  assert.equal(Object.keys(b.store.docs).length, 1, 'the landing view created the current doc');
  b.ctx.emit('course:activate', { code: 'IDI0230', intent: 'toggle', source: 'map' });
  assert.equal(b.ctx.doc().completed.length, 1);
  assert.equal(b.sandbox.PensumUI.marker.canUndo(), true);
  assert.equal(b.sandbox.PensumUI.marker.undo(), true);
  assert.equal(b.ctx.doc().completed.length, 0);
});
