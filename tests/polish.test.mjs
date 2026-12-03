// T8u polish: onboarding, mobile map sheet through the real shell, dialogs and focus, tab bar, accessible names, contrast, extractor copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boot, find, textOf, html } from './helpers/app-harness.mjs';

const LEMI = { 'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI' }) };
const btn = (root, label) => find(root, (n) => n.tag === 'button' && textOf(n).trim() === label)[0];
const plain = (x) => JSON.parse(JSON.stringify(x)); // results of code running in the vm realm
const doc = (id, over = {}) => JSON.stringify({ schema: 2, programId: id, university: 'UASD', passingGrade: 70, completed: [], plan: { term: null, sections: [] }, interested: [], exams: [], ...over });

// ---- onboarding -------------------------------------------------------------------------------

test('onboarding: a first run shows the 3-step intro on Overview; "Got it" hides it and remembers it in settings', () => {
  const b = boot({}, { view: null });
  assert.equal(b.state.view, 'overview');
  const card = find(b.app, (n) => n.attrs['data-onboarding'] !== undefined)[0];
  assert.ok(card, 'onboarding card rendered');
  assert.equal(find(card, (n) => n.tag === 'li' && n.parent && n.parent.tag === 'ol').length, 3);
  assert.match(textOf(card), /Pick your program/);
  assert.match(textOf(card), /Space, or double-click/);
  assert.match(textOf(card), /import your grade record/);
  assert.match(textOf(card), /Lenguas Modernas\?.*Exams.*official level exams/);
  b.click(btn(card, 'Got it, hide this'));
  assert.equal(find(b.app, (n) => n.attrs['data-onboarding'] !== undefined).length, 0);
  assert.equal(JSON.parse(b.storage['pc/v2/settings']).onboardingDone, true);
  const again = boot({ 'pc/v2/settings': b.storage['pc/v2/settings'] }, { view: null });
  assert.equal(find(again.app, (n) => n.attrs['data-onboarding'] !== undefined).length, 0, 'stays dismissed after a reload');
});

test('onboarding: not shown when any program already has progress, and hides by itself once something is marked', () => {
  const withProgress = boot({ ...LEMI, 'pc/v2/progress/P-PSIC': doc('P-PSIC', { completed: [{ code: 'PSI1000' }] }) }, { view: null });
  assert.equal(find(withProgress.app, (n) => n.attrs['data-onboarding'] !== undefined).length, 0);
  const b = boot({}, { view: null });
  assert.equal(b.sandbox.PensumUI.dashboard.isFirstRun(b.ctx), true);
  b.ctx.update(() => { b.ctx.doc().completed.push({ code: 'IDI0230' }); });
  assert.equal(find(b.app, (n) => n.attrs['data-onboarding'] !== undefined).length, 0);
});

test('onboarding: dismissing works for the session even if the settings cannot be saved', () => {
  const b = boot({}, { view: null });
  b.sandbox.localStorage.setItem = () => { throw new Error('quota'); };
  b.click(btn(b.app, 'Got it, hide this'));
  assert.equal(find(b.app, (n) => n.attrs['data-onboarding'] !== undefined).length, 0);
});

test('onboarding: step buttons navigate to the Map and Exams', () => {
  const b = boot({}, { view: null });
  b.click(btn(b.app, 'Open Exams'));
  assert.equal(b.state.view, 'exams');
  b.ctx.navigate('overview');
  b.click(btn(b.app, 'Open the Map'));
  assert.equal(b.state.view, 'map');
});

// ---- mobile sheet through the real shell --------------------------------------------------------

test('mobile sheet in the real app: tap a card, Mark passed marks it and keeps focus on the sheet button, Esc closes', async () => {
  const b = boot(LEMI, { view: 'map', matchMedia: (q) => /max-width:\s*719px/.test(q) });
  const card = find(b.app, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available' && !/^IDIZ/.test(n.attrs['data-code']))[0];
  const code = card.attrs['data-code'];
  b.click(card);
  let side = find(b.app, (n) => n.tag === 'aside')[0];
  assert.equal(side.attrs.role, 'dialog');
  b.click(btn(side, 'Mark passed'));
  assert.ok(b.ctx.doc().completed.some((e) => e.code === code), 'the course is now passed');
  side = find(b.app, (n) => n.tag === 'aside')[0];
  assert.doesNotMatch(side.className, /pm-empty/, 'the sheet stays open on the same course');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(textOf(btn(side, 'Unmark passed') || { children: [] }).trim(), 'Unmark passed');
  assert.equal(b.doc.activeElement, btn(side, 'Unmark passed'), 'focus stays on the action button');
  side.listeners.keydown[0]({ key: 'Escape', stopPropagation() {} });
  assert.match(find(b.app, (n) => n.tag === 'aside')[0].className, /pm-empty/);
});

// ---- dialogs ------------------------------------------------------------------------------------

test('dialogs: role=dialog, aria-modal, labelled by their heading, focus trapped and returned to the opener', () => {
  const b = boot(LEMI, { view: null });
  const opener = btn(b.app, 'Data') || find(b.app, (n) => n.tag === 'summary')[0];
  const actions = b.sandbox.PensumUI.getDataActions();
  opener.focus();
  actions.find((a) => a.id === 'import-progress').run(b.ctx);
  const dlg = find(b.body, (n) => n.tag === 'dialog').pop();
  assert.equal(dlg.attrs.role, 'dialog');
  assert.equal(dlg.attrs['aria-modal'], 'true');
  const title = find(dlg, (n) => n.tag === 'h3')[0];
  assert.equal(dlg.attrs['aria-labelledby'], title.attrs.id);
  const items = b.sandbox.PensumUI.a11y.focusables(dlg);
  assert.ok(items.length >= 4);
  assert.equal(b.doc.activeElement, find(dlg, (n) => n.tag === 'textarea')[0], 'initial focus on the text box');
  items[items.length - 1].focus();
  const tab = b.key(dlg, 'Tab');
  assert.equal(tab.defaultPrevented, true);
  assert.equal(b.doc.activeElement, items[0], 'Tab at the last control wraps to the first');
  const back = b.key(dlg, 'Tab', { shiftKey: true });
  assert.equal(back.defaultPrevented, true);
  assert.equal(b.doc.activeElement, items[items.length - 1], 'Shift+Tab at the first wraps to the last');
  b.click(btn(dlg, 'Cancel'));
  assert.equal(b.doc.activeElement, opener, 'focus returns to the opener');
});

test('every dialog the app opens passes the dialog contract and has only named controls', () => {
  const b = boot(LEMI, { view: null });
  for (const id of ['import-progress', 'import-pensum', 'manage-programs', 'import-grade-record']) {
    b.sandbox.PensumUI.getDataActions().find((a) => a.id === id).run(b.ctx);
    const dlg = find(b.body, (n) => n.tag === 'dialog').pop();
    assert.equal(dlg.attrs.role, 'dialog', id);
    assert.equal(dlg.attrs['aria-modal'], 'true', id);
    assert.ok(dlg.attrs['aria-labelledby'], id);
    assert.deepEqual(plain(b.sandbox.PensumUI.a11y.auditNames(dlg)), [], id + ' has unnamed controls');
    dlg.close(); dlg.remove();
  }
});

// ---- tab bar ------------------------------------------------------------------------------------

test('tab bar: tablist with roving tabindex, panels labelled by their tab, arrows/Home/End switch and keep focus', () => {
  const b = boot(LEMI, { view: null });
  const tabs = () => find(b.app, (n) => n.attrs.role === 'tab');
  assert.equal(find(b.app, (n) => n.attrs.role === 'tablist')[0].attrs['aria-label'], 'Views');
  assert.deepEqual(tabs().map((t) => t.attrs.tabindex), ['0', '-1', '-1', '-1', '-1', '-1']);
  const panel = find(b.app, (n) => n.attrs.role === 'tabpanel')[0];
  assert.equal(panel.attrs['aria-labelledby'], tabs()[0].attrs.id);
  assert.equal(tabs()[0].attrs['aria-controls'], panel.attrs.id);
  tabs()[0].focus();
  b.key(tabs()[0], 'ArrowRight');
  assert.equal(b.state.view, 'map');
  assert.equal(b.doc.activeElement.attrs.id, 'tab-map', 'focus follows the selected tab through the re-render');
  b.key(b.doc.activeElement, 'End');
  assert.equal(b.state.view, 'convalidation');
  b.key(b.doc.activeElement, 'ArrowRight');
  assert.equal(b.state.view, 'overview', 'wraps around');
  b.key(b.doc.activeElement, 'ArrowLeft');
  assert.equal(b.state.view, 'convalidation');
  b.key(b.doc.activeElement, 'Home');
  assert.equal(b.state.view, 'overview');
});

test('shell: main landmark is the skip-link target and focusable programmatically', () => {
  const b = boot(LEMI, { view: null });
  const main = find(b.app, (n) => n.tag === 'main')[0];
  assert.equal(main.attrs.id, 'main-content');
  assert.equal(main.attrs.tabindex, '-1');
  assert.match(html, /href="#main-content"/);
});

// ---- accessible names across every view ----------------------------------------------------------

test('a11y: every button, input, select, textarea, link and widget has an accessible name in every view', () => {
  const marked = [{ code: 'IDI0230', grade: 85 }, { code: 'FIL0110', grade: 90 }];
  const b = boot({ ...LEMI, 'pc/v2/progress/P-LEMI': doc('P-LEMI', { completed: marked }) }, { view: null });
  const A = b.sandbox.PensumUI.a11y;
  const sections = { schema: 'pensum-comparator/sections@1', university: 'UASD', term: '2027-1', sections: [{ courseCode: 'IDI0240', section: '01', nrc: '1', professor: 'P', campus: 'C', modality: 'm', capacity: 10, meetings: [{ day: 'Mon', start: '08:00', end: '10:00' }] }] };
  b.ctx.update((s) => { s.sectionsRaw = sections; });
  const seen = [];
  for (const v of b.sandbox.PensumUI.getViews()) {
    b.ctx.navigate(v.id);
    seen.push(v.id);
    assert.deepEqual(plain(A.auditNames(b.app)), [], 'view ' + v.id);
  }
  assert.deepEqual(seen, ['overview', 'map', 'progress', 'sections', 'exams', 'convalidation']);
  // exam form open + a selected map card + the open semester popover are covered too
  b.ctx.navigate('exams');
  b.click(btn(b.app, 'Add exam'));
  assert.deepEqual(plain(A.auditNames(b.app)), [], 'exam form');
  b.ctx.navigate('map');
  const card = find(b.app, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available')[0];
  b.click(card);
  assert.deepEqual(plain(A.auditNames(b.app)), [], 'map with a selected card');
});

test('a11y: auditNames really detects unnamed controls and honours labels, aria-label and aria-labelledby', () => {
  const b = boot({}, { view: null });
  const { h, a11y } = b.sandbox.PensumUI;
  const tree = h('div', {},
    h('button', {}),                                   // unnamed
    h('button', {}, 'Named by text'),
    h('button', { 'aria-label': 'Named by aria-label' }),
    h('input', { type: 'text' }),                      // unnamed
    h('label', {}, 'Wrapped ', h('input', { type: 'text' })),
    h('label', { for: 'x1' }, 'For label'), h('input', { id: 'x1', type: 'text' }),
    h('span', { id: 'lbl' }, 'By reference'), h('select', { 'aria-labelledby': 'lbl' }),
    h('a', { href: '#x' }),                            // unnamed link
    h('textarea', {}));                                // unnamed
  const bad = a11y.auditNames(tree);
  assert.deepEqual(plain(bad.map((x) => x.tag)), ['button', 'input', 'a', 'textarea']);
});

test('live regions: toasts, banners and messages are announced', () => {
  const b = boot(LEMI, { view: 'map' });
  const card = find(b.app, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available' && !/^IDIZ/.test(n.attrs['data-code']))[0];
  b.ctx.emit('course:activate', { code: card.attrs['data-code'], intent: 'toggle', source: 'map' });
  const region = find(b.body, (n) => n.className === 'pc-toasts')[0];
  assert.equal(region.attrs.role, 'status');
  assert.equal(region.attrs['aria-live'], 'polite');
  const m = b.sandbox.PensumUI.msgBox({ kind: 'bad', text: 'x' });
  assert.equal(m.attrs.role, 'alert');
  assert.equal(b.sandbox.PensumUI.msgBox({ kind: 'ok', text: 'x' }).attrs.role, 'status');
});

// ---- styles: contrast, focus, motion ------------------------------------------------------------

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
function vars(block) { const o = {}; for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{3,6})\b/g)) o[m[1]] = m[2].length === 4 ? '#' + [...m[2].slice(1)].map((c) => c + c).join('') : m[2]; return o; }
const lightBlock = /:root \{([^}]*)\}/.exec(css)[1];
const darkBlock = /prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}/.exec(css)[1];
const light = vars(lightBlock), dark = { ...light, ...vars(darkBlock) };
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const PAIRS = [
  ['text', 'bg'], ['text', 'panel'], ['muted', 'bg'], ['muted', 'panel'], ['muted', 'ok-bg'], ['muted', 'warn-bg'], ['muted', 'bad-bg'], ['muted', 'hl'],
  ['accent-text', 'accent'], ['accent', 'panel'], ['accent', 'bg'], ['ok', 'ok-bg'], ['ok', 'panel'], ['ok', 'bg'], ['warn', 'warn-bg'], ['warn', 'panel'], ['warn', 'bg'],
  ['bad', 'bad-bg'], ['bad', 'panel'], ['bad', 'bg'], ['critical', 'panel'], ['critical', 'bg'], ['high', 'panel'], ['high', 'bg'], ['medium', 'panel'], ['medium', 'bg'],
  ['terminal', 'panel'], ['terminal', 'bg'], ['text', 'hl'],
];
for (const [name, theme] of [['light', light], ['dark', dark]]) {
  test('contrast (' + name + '): every text/background pair used by the CSS variables is at least 4.5:1', () => {
    const low = PAIRS.map(([f, g]) => [f, g, ratio(theme[f], theme[g])]).filter(([, , r]) => r < 4.5).map(([f, g, r]) => f + ' on ' + g + ' = ' + r.toFixed(2));
    assert.deepEqual(low, []);
  });
}

test('styles: visible focus ring, skip link, reduced motion', () => {
  assert.match(css, /:focus-visible \{ outline: 3px solid var\(--accent\)/);
  assert.match(css, /\.skip-link:focus \{ top: \.5rem; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.deepEqual([...css.matchAll(/([^{}]+)\{[^}]*outline:\s*none/g)].map((m) => m[1].trim()), ['main:focus']); // only the programmatic focus target of the skip link
});

// ---- favicon ------------------------------------------------------------------------------------

test('favicon: inline SVG data URL in the page head (no /favicon.ico request)', () => {
  const m = /<link rel="icon" href="(data:image\/svg\+xml,[^"]+)">/.exec(html);
  assert.ok(m);
  assert.match(decodeURIComponent(m[1]), /<svg xmlns='http:\/\/www\.w3\.org\/2000\/svg'/);
});

// ---- extractor copy flow ------------------------------------------------------------------------

test('import pensum dialog: instructions name app.uasd.edu.do/planesgrado, the same-site requirement and listUasdPrograms()', () => {
  const b = boot(LEMI, { view: null });
  b.sandbox.PensumUI.getDataActions().find((a) => a.id === 'import-pensum').run(b.ctx);
  const dlg = find(b.body, (n) => n.tag === 'dialog').pop();
  const t = textOf(dlg);
  assert.match(t, /app\.uasd\.edu\.do\/planesgrado/);
  assert.match(t, /must be on that site/);
  assert.match(t, /listUasdPrograms\(\)/);
  assert.match(t, /asks which codes to extract/);
  const link = find(dlg, (n) => n.tag === 'a')[0];
  assert.equal(link.attrs.href, 'https://app.uasd.edu.do/planesgrado/');
  assert.equal(link.attrs.rel, 'noopener noreferrer');
});

test('Copy snippet: clipboard API first, select-all fallback when it is missing or rejects, honest note when both fail', async () => {
  const run = async (navigator, execCommand) => {
    const b = boot(LEMI, { view: null, navigator });
    b.doc.execCommand = execCommand;
    b.sandbox.PensumUI.getDataActions().find((a) => a.id === 'import-pensum').run(b.ctx);
    const dlg = find(b.body, (n) => n.tag === 'dialog').pop();
    const copy = btn(dlg, 'Copy snippet');
    copy.listeners.click[0]({});
    await new Promise((r) => setTimeout(r, 5));
    const note = find(dlg, (n) => n.attrs.role === 'status' && n.attrs['aria-live'] === 'polite' && n.tag === 'span')[0];
    return { note: note.textContent, b };
  };
  let written = null;
  const ok = await run({ clipboard: { writeText: async (t) => { written = t; } } }, () => false);
  assert.match(ok.note, /Snippet copied/);
  assert.match(written, /copyUasdPensums\(\);\s*$/);
  let execCalls = 0;
  const fallback = await run({ clipboard: { writeText: async () => { throw new Error('denied'); } } }, () => { execCalls++; return true; });
  assert.equal(execCalls, 1);
  assert.match(fallback.note, /Snippet copied/);
  const none = await run(undefined, () => false);
  assert.match(none.note, /Select-all done: press Ctrl\/Cmd\+C to copy/);
});

test('dialog focus return falls back to the menu summary when the opener (a closed menu item) cannot take focus', () => {
  const b = boot(LEMI, { view: null });
  const { h, a11y } = b.sandbox.PensumUI;
  const sum = h('summary', {}, 'Data');
  const item = h('button', {}, 'Open');
  const menu = h('details', {}, sum, item);
  b.body.appendChild(menu);
  item.closest = (sel) => (sel === 'details' ? menu : null);
  menu.querySelector = (sel) => (sel === 'summary' ? sum : null);
  item.focus = function () { /* not rendered: focus is refused */ };
  b.doc.activeElement = item;
  const dlg = h('dialog', {}, h('h3', {}, 'T'), h('button', {}, 'x'));
  b.body.appendChild(dlg);
  a11y.showModal(dlg);
  b.doc.activeElement = null;
  dlg.close();
  assert.equal(b.doc.activeElement, sum);
});
