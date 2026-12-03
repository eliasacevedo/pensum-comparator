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
  assert.doesNotMatch(html, /<link[^>]+href=/i);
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
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    remove() {}, click() {}, closest() { return null; }, showModal() {}, close() {},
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
    localStorage: { getItem: (k) => storage[k] ?? null, setItem: (k, v) => { storage[k] = v; }, removeItem: (k) => { delete storage[k]; } },
    scrollTo() {}, scrollY: 0, setTimeout, URL, Blob, FileReader: class {},
    confirm: (msg) => { sandbox.confirms.push(msg); return opts.confirm === undefined ? true : opts.confirm; }, confirms: [],
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  scripts.forEach((s) => vm.runInContext(s, sandbox));
  const api = sandbox.PensumApp;
  const click = (n) => n.listeners.click[0]({ target: n });
  const change = (n, target) => n.listeners.change[0]({ target });
  const button = (root, label) => find(root, (n) => n.tag === 'button' && textOf(n).trim() === label)[0];
  return { sandbox, storage, app, doc, ...api, click, change, button };
}
const STORE_KEY = 'pensum-comparator/progress@1';

test('app boots in a fake DOM and renders Progress, Sections and Convalidation tabs', () => {
  const { app, ctx, store: st, render } = boot();
  assert.match(textOf(app), /Pensum Comparator/);
  assert.match(textOf(app), /Available now/);
  assert.match(textOf(app), /Full pensum/);
  // fresh LEMF/LEMI student has available courses
  assert.ok(find(app, (n) => n.tag === 'tr' && /clickable/.test(n.className)).length > 0);
  st.docs[st.current] = { ...st.docs[st.current], completed: [{ code: 'IDI0230', grade: 85 }] };
  render();
  ctx.navigate('sections');
  assert.match(textOf(app), /converter for the real UASD offering will come later/);
  ctx.navigate('convalidation');
  assert.match(textOf(app), /required credits convalidated/);
  assert.match(textOf(app), /Available in/);
});

test('grade changes drive status and credits: a passing grade unlocks dependants, a failing one does not', () => {
  const b = boot();
  b.ctx.navigate('progress');
  const gradeInput = (code) => find(b.app, (n) => n.tag === 'input' && n.attrs['aria-label'] === 'Grade ' + code)[0];
  b.change(gradeInput('IDI-0230'), { value: '85' });
  assert.match(textOf(b.app), /Available now/);
  assert.equal(b.store.docs[b.store.current].completed[0].grade, 85);
  assert.match(textOf(b.app), /\b6 \/ \d+\s*credits passed/);
  b.change(gradeInput('IDI-0230'), { value: '40' });
  const row = find(b.app, (n) => n.tag === 'tr' && /^(passed|available|blocked)/.test(n.className) && /IDI-0230/.test(textOf(n)))[0];
  assert.doesNotMatch(row.className, /passed/);
  assert.match(textOf(row), /below 70/);
  assert.match(textOf(b.app), /\b0 \/ \d+\s*credits passed/);
  b.change(gradeInput('IDI-0230'), { value: 'abc' });
  assert.match(textOf(b.app), /Grade must be a number from 0 to 100/);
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
  assert.match(textOf(b.app), /required credits convalidated/);
});

test('Done checkbox reflects passes through equivalents and unchecking clears them', () => {
  const b = boot();
  b.store.current = 'P-LEMI';
  b.store.docs['P-LEMI'] = { ...b.store.docs['P-LEMI'] || {}, schema: 'pensum-comparator/progress@1', programId: 'P-LEMI', passingGrade: 70, completed: [{ code: 'OSI0310' }], plan: { term: null, sections: [] }, interested: [] };
  b.render();
  const box = () => find(b.app, (n) => n.tag === 'input' && n.attrs['aria-label'] === 'Passed DOP-1000')[0];
  assert.equal(box().checked, true);
  assert.match(textOf(b.app), /passed via OSI-0310/);
  b.change(box(), { checked: false });
  assert.equal(JSON.stringify(b.store.docs['P-LEMI'].completed), '[]');
  assert.ok(!box().checked);
});

test('corrupted localStorage never bricks the app: banner with reset, app still renders', () => {
  for (const raw of ['{not json', '"str"', '[]', '{"docs":{"P-LEMI":{"completed":"x","interested":3,"plan":{"sections":1}},"P-GONE":1},"current":"nope"}']) {
    const b = boot({ [STORE_KEY]: raw });
    assert.match(textOf(b.app), /Available now/, raw);
    assert.match(textOf(b.app), /saved data was unreadable or invalid/, raw);
    assert.ok(b.button(b.app, 'Reset saved data'), raw);
    assert.equal(b.storage[STORE_KEY + '/corrupt-backup'], raw);
    b.click(b.button(b.app, 'Reset saved data'));
    assert.equal(b.storage[STORE_KEY], undefined);
    assert.doesNotMatch(textOf(b.app), /unreadable or invalid/);
  }
  // an unexpected render error shows a recoverable message instead of a blank page
  const b = boot();
  b.store.docs['P-LEMF'] = { completed: null };
  b.store.current = 'P-LEMF';
  b.render();
  assert.match(textOf(b.app), /could not be displayed/);
  assert.ok(b.button(b.app, 'Reset saved data'));
  assert.match(textOf(b.app), /Pensum Comparator/); // header still there
});

test('JSON import merges by default (higher grade wins) and replace asks for confirmation', () => {
  const imp = (b, json, replace) => {
    b.click(b.button(b.app, 'Import progress'));
    const dlg = find(b.doc.body, (n) => n.tag === 'dialog').pop();
    find(dlg, (n) => n.tag === 'textarea')[0].value = json;
    if (replace) find(dlg, (n) => n.tag === 'input' && n.attrs.type === 'checkbox')[0].checked = true;
    b.click(b.button(dlg, 'Import'));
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
  assert.match(textOf(b.app), /unknown program "P-NOPE"/);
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
  assert.match(textOf(b.app), /3 valid sections/);
  const choose = () => find(b.app, (n) => n.tag === 'button' && textOf(n).trim() === 'Choose');
  assert.equal(choose().length, 3);
  b.click(choose()[0]);
  b.click(choose()[0]);
  assert.match(textOf(b.app), /1 conflict\(s\)/);
  assert.match(textOf(b.app), /overlap on LU 09:00-10:00/);
  assert.ok(find(b.app, (n) => /\bblock\b/.test(n.className)).length >= 2);
  // plan with only a section that has no meetings: no NaN/Infinity layout, clear message
  b.store.docs['P-LEMI'].plan.sections = [{ courseCode: 'FIL0110', section: '01' }];
  b.render();
  assert.match(textOf(b.app), /no meeting times/);
  assert.equal(find(b.app, (n) => /grid-wrap/.test(n.className)).length, 0);
});

test('extension points: a module can add a view and a Data action without touching the shell', () => {
  const b = boot();
  const UI = b.sandbox.PensumUI;
  let renders = 0;
  UI.registerView({ id: 'extra', label: 'Extra', order: 15, render: (mount, ctx) => { renders++; return b.sandbox.PensumUI.h('p', {}, 'extra view for ' + ctx.state.store.current); } });
  let ran = null;
  UI.registerDataAction({ id: 'extra-action', label: 'Do extra', order: 5, run: (ctx) => { ran = ctx; } });
  b.render();
  const tabs = find(b.app, (n) => n.attrs && n.attrs.role === 'tab').map((n) => textOf(n).trim());
  assert.equal(tabs.join(','), 'Extra,Progress,Sections,Convalidation');
  assert.ok(b.button(b.app, 'Do extra'));
  assert.equal(find(b.app, (n) => n.tag === 'button' && /^(Do extra|Import progress|Export progress|Reset progress)$/.test(textOf(n).trim())).map((n) => textOf(n).trim()).join(), 'Do extra,Import progress,Export progress,Reset progress');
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
  assert.match(b.storage[STORE_KEY], /IDI0230/);
  b.ctx.update(() => false);
  assert.equal(changes.length, 1);
  b.ctx.update(() => { b.ctx.state.store.docs[b.ctx.state.store.current].completed.length = 0; }, { persist: false, render: false });
  assert.equal(changes.length, 2);
  assert.match(b.storage[STORE_KEY], /IDI0230/); // not persisted
  b.sandbox.PensumUI.registerView({ id: 'broken', label: 'Broken', order: 1, render() { throw new Error('kaboom'); } });
  b.ctx.navigate('broken');
  assert.match(textOf(b.app), /This view could not be displayed \(kaboom\)/);
  assert.match(textOf(b.app), /Pensum Comparator/);
});

test('committed index.html is up to date with sources', () => {
  assert.equal(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), html);
});
