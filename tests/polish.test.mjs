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
  assert.match(textOf(card), /Elige tu carrera/);
  assert.match(textOf(card), /Espacio, o haz doble clic/);
  assert.match(textOf(card), /importa tu récord de notas/);
  assert.match(textOf(card), /Lenguas Modernas\?.*Exámenes.*exámenes oficiales de nivel/);
  b.click(btn(card, 'Entendido, ocultar esto'));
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

test('onboarding: dismissing works for the session even if the settings cannot be saved, and says it was not remembered', () => {
  const b = boot({}, { view: null });
  b.sandbox.localStorage.setItem = () => { throw new Error('quota'); };
  b.click(btn(b.app, 'Entendido, ocultar esto'));
  assert.equal(find(b.app, (n) => n.attrs['data-onboarding'] !== undefined).length, 0, 'the card is gone');
  assert.match(textOf(b.app), /solo en esta sesión/, 'an honest banner explains the choice was not saved');
  assert.equal(b.storage['pc/v2/settings'], undefined, 'nothing was written');
});

test('onboarding: dismissing when saveSettings itself throws still hides the card and shows the banner', () => {
  const b = boot({}, { view: null });
  b.sandbox.PensumUI.store.saveSettings = () => { throw new Error('security error'); };
  b.click(btn(b.app, 'Entendido, ocultar esto'));
  assert.equal(find(b.app, (n) => n.attrs['data-onboarding'] !== undefined).length, 0);
  assert.match(textOf(b.app), /solo en esta sesión/);
});

test('onboarding: dismissing keeps every other persisted setting (saveSettings merges)', () => {
  const settings = { schema: 2, currentProgram: 'P-LEMF', passingGrade: 65, creditCap: 21, theme: 'dark' };
  const b = boot({ 'pc/v2/settings': JSON.stringify(settings) }, { view: null });
  b.click(btn(b.app, 'Entendido, ocultar esto'));
  const saved = JSON.parse(b.storage['pc/v2/settings']);
  assert.deepEqual({ ...saved }, { ...settings, lastView: null, onboardingDone: true });
  assert.equal(find(b.app, (n) => n.attrs['data-onboarding'] !== undefined).length, 0);
});

// ---- isFirstRun: pure helper ----------------------------------------------------------------------

test('isFirstRun: settings flag, session flag, and progress in every field (loaded or saved but not loaded) end the first run', () => {
  const first = (storage, prep) => { const b = boot(storage, { view: null }); if (prep) prep(b); return b.sandbox.PensumUI.dashboard.isFirstRun(b.ctx); };
  assert.equal(first({}), true, 'fresh install');
  assert.equal(first({ 'pc/v2/settings': JSON.stringify({ schema: 2, onboardingDone: true }) }), false, 'dismissed in settings');
  assert.equal(first({}, (b) => { b.ctx.viewState('overview', {}).onboardingHidden = true; }), false, 'dismissed for the session');
  const fields = { completed: [{ code: 'IDI0230' }], exams: [{ examId: 'x' }], interested: ['IDI0230'], plan: { term: '2027-1', sections: [{ courseCode: 'IDI0240', section: '01', nrc: '1', professor: 'P', campus: 'C', modality: 'm', capacity: 10, meetings: [{ day: 'Mon', start: '08:00', end: '10:00' }] }] } };
  for (const [field, value] of Object.entries(fields)) {
    assert.equal(first({ 'pc/v2/progress/P-PSIC': doc('P-PSIC', { [field]: value }) }), false, field + ' in a saved program that was never loaded');
  }
  assert.equal(first({ 'pc/v2/progress/P-PSIC': doc('P-PSIC') }), true, 'a saved but empty doc is still a first run');
  assert.equal(first({}, (b) => { b.ctx.update(() => { b.ctx.doc().interested.push('IDI0230'); }); }), false, 'progress in a loaded doc');
});

test('isFirstRun: falls back to false when storage throws, and never creates or caches docs (pure)', () => {
  const b = boot({ 'pc/v2/progress/P-PSIC': doc('P-PSIC') }, { view: null });
  const D = b.sandbox.PensumUI.dashboard;
  const before = Object.keys(b.state.store.docs).sort();
  assert.equal(D.isFirstRun(b.ctx), true);
  assert.deepEqual(Object.keys(b.state.store.docs).sort(), before, 'no doc was materialized for the saved program');
  let docCalls = 0;
  const realDoc = b.ctx.doc;
  b.ctx.doc = (...a) => { docCalls++; return realDoc(...a); };
  D.isFirstRun(b.ctx);
  assert.equal(docCalls, 0, 'isFirstRun never goes through ctx.doc');
  b.ctx.doc = realDoc;
  b.sandbox.PensumUI.store.listProgressIds = () => { throw new Error('boom'); };
  assert.equal(D.isFirstRun(b.ctx), false, 'a failing probe suppresses onboarding instead of throwing');
});

test('onboarding: step buttons navigate to the Map and Exams', () => {
  const b = boot({}, { view: null });
  b.click(btn(b.app, 'Abrir Exámenes'));
  assert.equal(b.state.view, 'exams');
  b.ctx.navigate('overview');
  b.click(btn(b.app, 'Abrir el Mapa'));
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
  b.click(btn(side, 'Marcar como aprobada'));
  assert.ok(b.ctx.doc().completed.some((e) => e.code === code), 'the course is now passed');
  side = find(b.app, (n) => n.tag === 'aside')[0];
  assert.doesNotMatch(side.className, /pm-empty/, 'the sheet stays open on the same course');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(textOf(btn(side, 'Desmarcar aprobada') || { children: [] }).trim(), 'Desmarcar aprobada');
  assert.equal(b.doc.activeElement, btn(side, 'Desmarcar aprobada'), 'focus stays on the action button');
  side.listeners.keydown[0]({ key: 'Escape', stopPropagation() {} });
  assert.match(find(b.app, (n) => n.tag === 'aside')[0].className, /pm-empty/);
});

// ---- mobile sheet: focus, ids, non-modal behaviour, quick toggle ------------------------------------

const MOBILE = (q) => /max-width:\s*719px/.test(q);
const tick = () => new Promise((r) => setTimeout(r, 10));
const availableCard = (b) => find(b.app, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available' && !/^IDIZ/.test(n.attrs['data-code']))[0];
const sideOf = (b) => find(b.app, (n) => n.tag === 'aside')[0];
function openSheet(b, card = availableCard(b)) { b.click(card); return sideOf(b); }

test('sheet focus: after Mark passed the deferred focus lands on the NEW action button (the sheet was rebuilt)', async () => {
  const b = boot(LEMI, { view: 'map', matchMedia: MOBILE });
  const side = openSheet(b);
  const oldMark = btn(side, 'Marcar como aprobada');
  b.click(oldMark);
  const fresh = btn(sideOf(b), 'Desmarcar aprobada');
  assert.ok(fresh && fresh !== oldMark, 'a new button replaced the old one');
  assert.equal(oldMark.isConnected, false, 'precondition: the old button was removed from the page');
  await tick();
  assert.equal(b.doc.activeElement, fresh, 'focus is on the live button, not on the removed one');
});

test('sheet focus: the deferred focus never steals focus the user moved elsewhere in the meantime', async () => {
  const b = boot(LEMI, { view: 'map', matchMedia: MOBILE });
  const side = openSheet(b);
  b.click(btn(side, 'Marcar como aprobada'));
  const elsewhere = find(b.app, (n) => n.attrs['data-action'] === 'critical-path')[0];
  elsewhere.focus(); // before the deferred focus runs
  await tick();
  assert.equal(b.doc.activeElement, elsewhere, 'focus stayed where the user put it');
});

test('sheet focus: a second render before the deferred focus runs does not focus a removed button', async () => {
  const b = boot(LEMI, { view: 'map', matchMedia: MOBILE });
  const side = openSheet(b);
  b.click(btn(side, 'Marcar como aprobada'));
  const stale = btn(sideOf(b), 'Desmarcar aprobada');
  b.ctx.render(); // replaces the sheet again before the timer fires
  assert.equal(stale.isConnected, false);
  await tick();
  assert.notEqual(b.doc.activeElement, stale, 'a detached node never receives focus');
});

test('sheet focus: a toggle that never re-renders does not leave a flag that steals focus on a later render', async () => {
  const b = boot(LEMI, { view: 'map', matchMedia: MOBILE });
  const side = openSheet(b);
  const realEmit = b.ctx.emit;
  b.ctx.emit = () => {}; // the host ignores the toggle: nothing changes, nothing re-renders
  b.click(btn(side, 'Marcar como aprobada'));
  b.ctx.emit = realEmit;
  b.doc.activeElement = null;
  b.ctx.render(); // an unrelated render with the sheet still open
  await tick();
  const mark = btn(sideOf(b), 'Marcar como aprobada');
  assert.ok(mark);
  assert.notEqual(b.doc.activeElement, mark, 'focus was not moved to the action button without the user asking');
});

test('sheet: crossing the breakpoint swaps the sheet and the side panel on window resize', () => {
  let mobile = true;
  const b = boot(LEMI, { view: 'map', matchMedia: (q) => (MOBILE(q) ? mobile : false) });
  const side = openSheet(b);
  assert.equal(side.attrs.role, 'dialog');
  assert.match(find(b.app, (n) => n.className && /\bpm\b/.test(n.className))[0].className, /pm-sheet-open/);
  mobile = false;
  (b.sandbox.winListeners.resize || []).forEach((f) => f({}));
  assert.equal(sideOf(b).attrs.role, 'complementary', 'desktop: a plain side panel');
  assert.equal(sideOf(b).attrs['aria-modal'], undefined);
  assert.doesNotMatch(find(b.app, (n) => n.className && /\bpm\b/.test(n.className))[0].className, /pm-sheet-open/);
  assert.doesNotMatch(sideOf(b).className, /pm-empty/, 'the selected course still shows in the side panel');
  mobile = true;
  (b.sandbox.winListeners.resize || []).forEach((f) => f({}));
  assert.equal(sideOf(b).attrs.role, 'dialog');
});

test('sheet is non-modal: aria-modal=false, Tab is not trapped (it leaves the sheet naturally)', () => {
  const b = boot(LEMI, { view: 'map', matchMedia: MOBILE });
  const side = openSheet(b);
  assert.equal(side.attrs.role, 'dialog');
  assert.equal(side.attrs['aria-modal'], 'false');
  const items = b.sandbox.PensumUI.a11y.focusables(side);
  assert.ok(items.length >= 2);
  items[items.length - 1].focus();
  const tab = b.key(side, 'Tab');
  assert.notEqual(tab.defaultPrevented, true, 'Tab at the last control is left to the browser');
  assert.equal(b.doc.activeElement, items[items.length - 1], 'the shell does not move focus');
  items[0].focus();
  const back = b.key(side, 'Tab', { shiftKey: true });
  assert.notEqual(back.defaultPrevented, true, 'Shift+Tab at the first control is left to the browser');
  assert.ok(b.sandbox.PensumUI.a11y.focusables(b.app).some((n) => n.attrs.role === 'gridcell'), 'the map cards stay reachable');
});

test('sheet labelling: unique heading id per open and per map view; no stale aria-labelledby once closed', () => {
  const b = boot(LEMI, { view: 'map', matchMedia: MOBILE });
  const first = openSheet(b);
  const id1 = first.attrs['aria-labelledby'];
  assert.ok(id1 && find(first, (n) => n.attrs.id === id1).length === 1, 'labelledby resolves to the heading');
  b.click(btn(first, 'Marcar como aprobada')); // re-render rebuilds the heading
  const id2 = sideOf(b).attrs['aria-labelledby'];
  assert.ok(find(sideOf(b), (n) => n.attrs.id === id2).length === 1);
  assert.notEqual(id2, id1, 'a new id for every rebuilt heading');
  b.click(find(sideOf(b), (n) => n.attrs['aria-label'] === 'Cerrar detalles')[0]);
  assert.equal(sideOf(b).attrs['aria-labelledby'], undefined, 'closed: the attribute is removed, not left dangling');
  assert.equal(sideOf(b).attrs['aria-label'], 'Detalles de la materia', 'the aria-label still names the aside');
  // a second map view in the same document must not reuse the id
  const holder = b.sandbox.document.createElement('div');
  b.sandbox.PensumUI.map.render(holder, b.ctx);
  const other = find(holder, (n) => n.tag === 'aside')[0];
  b.click(find(holder, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available')[0]);
  const idOther = find(holder, (n) => n.tag === 'aside')[0].attrs['aria-labelledby'];
  assert.ok(idOther);
  assert.notEqual(idOther, sideOf(b).attrs['aria-labelledby'] || id2);
  assert.notEqual(other, undefined);
});

test('sheet: the card state toggle does not close (or open) the sheet and does not steal focus', () => {
  const b = boot(LEMI, { view: 'map', matchMedia: MOBILE });
  const card = availableCard(b);
  const code = card.attrs['data-code'];
  const side = openSheet(b, card);
  assert.doesNotMatch(side.className, /pm-empty/);
  const other = find(b.app, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available' && n.attrs['data-code'] !== code && !/^IDIZ/.test(n.attrs['data-code']))[0];
  b.doc.activeElement = side;
  const icon = { closest: (sel) => (sel === '[data-action="toggle-state"]' ? icon : null) };
  const cardNow = find(b.app, (n) => n.attrs['data-code'] === code)[0];
  cardNow.listeners.click[0]({ target: icon });
  assert.ok(b.ctx.doc().completed.some((e) => e.code === code), 'the toggle marked the course');
  assert.doesNotMatch(sideOf(b).className, /pm-empty/, 'the sheet is still open');
  assert.match(textOf(sideOf(b)), new RegExp(code.slice(0, 3)));
  // with the sheet closed, the toggle control must not open it either
  b.click(find(sideOf(b), (n) => n.attrs['aria-label'] === 'Cerrar detalles')[0]);
  const otherNow = find(b.app, (n) => n.attrs['data-code'] === other.attrs['data-code'])[0];
  otherNow.listeners.click[0]({ target: icon });
  assert.match(sideOf(b).className, /pm-empty/, 'toggling does not pop the sheet open');
});

test('sheet swipe: touchcancel drops the gesture and resets the transform; scrolled sheets and desktop ignore swipes', () => {
  const touch = (y) => ({ touches: [{ clientY: y }] });
  const b = boot(LEMI, { view: 'map', matchMedia: MOBILE });
  const side = openSheet(b);
  side.scrollTop = 0;
  side.listeners.touchstart[0](touch(100)); side.listeners.touchmove[0](touch(190));
  assert.equal(side.style.transform, 'translateY(90px)');
  side.listeners.touchcancel[0]({});
  assert.equal(side.style.transform, '', 'transform reset on cancel');
  side.listeners.touchend[0]({}); // a late touchend after cancel must not close it
  assert.doesNotMatch(side.className, /pm-empty/);
  // exactly at the threshold closes, one pixel below does not
  side.listeners.touchstart[0](touch(100)); side.listeners.touchmove[0](touch(169)); side.listeners.touchend[0]({});
  assert.doesNotMatch(sideOf(b).className, /pm-empty/, '69px stays open');
  side.listeners.touchstart[0](touch(100)); side.listeners.touchmove[0](touch(170)); side.listeners.touchend[0]({});
  assert.match(sideOf(b).className, /pm-empty/, '70px closes');
  // upward drag never moves the sheet
  const b2 = boot(LEMI, { view: 'map', matchMedia: MOBILE });
  const s2 = openSheet(b2); s2.scrollTop = 0;
  s2.listeners.touchstart[0](touch(200)); s2.listeners.touchmove[0](touch(100));
  assert.equal(s2.style.transform, '', 'dragging up does nothing');
});

test('sheet motion: the swipe transform is applied directly (no CSS transition on the sheet), so reduced motion has nothing to animate', () => {
  const src = readFileSync(new URL('../src/ui/map.js', import.meta.url), 'utf8');
  const rules = [...src.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].filter((m) => /\.pm-side|\.pm-grip/.test(m[1]));
  assert.ok(rules.length >= 3, 'found the sheet rules');
  for (const [, sel, body] of rules) assert.doesNotMatch(body, /transition|animation|transform/, 'sheet rule "' + sel.trim() + '" must not animate');
  // the one animated thing in the map is gated behind reduced motion, and the global rule backs it up
  assert.match(src, /@media \(prefers-reduced-motion:reduce\)\{\.pm-card\{transition:none\}\}/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \*, \*::before, \*::after \{[^}]*transition-duration: 0\.001ms !important/);
});

// ---- dialogs ------------------------------------------------------------------------------------

test('dialogs: role=dialog, aria-modal, labelled by their heading, focus trapped and returned to the opener', () => {
  const b = boot(LEMI, { view: null });
  const opener = btn(b.app, 'Datos') || find(b.app, (n) => n.tag === 'summary')[0];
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
  b.click(btn(dlg, 'Cancelar'));
  assert.equal(b.doc.activeElement, opener, 'focus returns to the opener');
});

test('every dialog the app opens passes the dialog contract and has only named controls', () => {
  const b = boot(LEMI, { view: null });
  for (const id of ['import-progress', 'import-pensum', 'manage-programs', 'import-grade-record', 'import-everything']) {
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
  assert.equal(find(b.app, (n) => n.attrs.role === 'tablist')[0].attrs['aria-label'], 'Vistas');
  assert.deepEqual(tabs().map((t) => t.attrs.tabindex), ['0', '-1', '-1', '-1', '-1', '-1']);
  const panel = find(b.app, (n) => n.attrs.role === 'tabpanel')[0];
  assert.equal(panel.attrs['aria-labelledby'], tabs()[0].attrs.id);
  assert.equal(tabs()[0].attrs['aria-controls'], panel.attrs.id);
  const controls = tabs().map((t) => t.attrs['aria-controls']).filter(Boolean);
  assert.deepEqual(controls, [panel.attrs.id], 'only the selected tab has aria-controls');
  for (const id of controls) assert.ok(b.doc.getElementById(id), 'aria-controls resolves to a mounted element: ' + id);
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
  b.click(btn(b.app, 'Agregar examen'));
  assert.deepEqual(plain(A.auditNames(b.app)), [], 'exam form');
  b.ctx.navigate('map');
  const card = find(b.app, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === 'available')[0];
  b.click(card);
  assert.deepEqual(plain(A.auditNames(b.app)), [], 'map with a selected card');
  // the marker popovers (semester menu and details) live on <body>
  b.ctx.emit('semester:menu', { semester: 1, codes: ['IDI0230', 'FIL0110'], anchor: card });
  const pop = find(b.body, (n) => n.attrs['data-pc-kind'] === 'menu')[0];
  assert.ok(pop, 'semester popover is open');
  assert.deepEqual(plain(A.auditNames(pop)), [], 'semester popover');
  b.ctx.emit('course:activate', { code: 'IDI0240', intent: 'details', anchor: card });
  const det = find(b.body, (n) => n.attrs['data-pc-kind'] === 'details')[0];
  assert.ok(det, 'details popover is open');
  assert.deepEqual(plain(A.auditNames(det)), [], 'details popover');
});

test('a11y: the mobile sheet (role=dialog) has only named controls, with and without a passed course', () => {
  const b = boot({ ...LEMI, 'pc/v2/progress/P-LEMI': doc('P-LEMI', { completed: [{ code: 'IDI0230', grade: 85 }] }) }, { view: 'map', matchMedia: (q) => /max-width:\s*719px/.test(q) });
  const A = b.sandbox.PensumUI.a11y;
  for (const sel of ['passed', 'available', 'blocked']) {
    const card = find(b.app, (n) => n.attrs.role === 'gridcell' && n.attrs['data-state'] === sel && !/^IDIZ/.test(n.attrs['data-code']))[0];
    b.click(card);
    const side = find(b.app, (n) => n.tag === 'aside')[0];
    assert.equal(side.attrs.role, 'dialog', sel);
    assert.deepEqual(plain(A.auditNames(side)), [], 'sheet for a ' + sel + ' course');
  }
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
  assert.match(t, /Debes estar en ese sitio/);
  assert.match(t, /listUasdPrograms\(\)/);
  assert.match(t, /te pregunta qué códigos extraer/);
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
    const copy = btn(dlg, 'Copiar fragmento');
    copy.listeners.click[0]({});
    await new Promise((r) => setTimeout(r, 5));
    const note = find(dlg, (n) => n.attrs.role === 'status' && n.attrs['aria-live'] === 'polite' && n.tag === 'span')[0];
    return { note: note.textContent, b };
  };
  let written = null;
  const ok = await run({ clipboard: { writeText: async (t) => { written = t; } } }, () => false);
  assert.match(ok.note, /Fragmento copiado/);
  assert.match(written, /copyUasdPensums\(\);\s*$/);
  let execCalls = 0;
  const fallback = await run({ clipboard: { writeText: async () => { throw new Error('denied'); } } }, () => { execCalls++; return true; });
  assert.equal(execCalls, 1);
  assert.match(fallback.note, /Fragmento copiado/);
  const none = await run(undefined, () => false);
  assert.match(none.note, /Se seleccionó todo: presiona Ctrl\/Cmd\+C para copiar/);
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
