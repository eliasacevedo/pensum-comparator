// The UI is Spanish: no leftover English words in visible text or accessible names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, find, textOf, html } from './helpers/app-harness.mjs';

const DENY = /\b(Available|Blocked|Passed|Failed|Import|Imported|Export|Semester|Semesters|credits?|Overview|Cancel|Close|Dismiss|Settings|Warnings|Notes|Preview|Restore|Download|Undo|Redo|Back|Data|Details|Search|Loading|Save|Delete|Remove|Apply|Confirm|Course|Courses|Grade|Grades|Required|Optional)\b/;
const ATTRS = ['aria-label', 'aria-description', 'title', 'placeholder', 'alt', 'aria-roledescription'];

// visible text + accessible names of a whole subtree
function strings(root) {
  const out = [textOf(root)];
  find(root, (n) => n.attrs && ATTRS.some((a) => n.attrs[a] != null)).forEach((n) => ATTRS.forEach((a) => { if (n.attrs[a] != null) out.push(n.attrs[a]); }));
  return out.join('\n');
}
const leftovers = (s) => [...new Set((s.match(new RegExp(DENY.source, 'g')) || []))];

test('static page text is Spanish (lang, title, skip link, noscript)', () => {
  assert.match(html, /<html lang="es">/);
  assert.match(html, /<title>Comparador de pensums<\/title>/);
  assert.match(html, /<noscript>[^<]*(JavaScript|navegador)/i);
});

test('every registered view renders without leftover English UI words', () => {
  const b = boot();
  const views = b.sandbox.PensumUI.getViews().map((v) => v.id);
  assert.ok(views.length >= 6, 'all views are registered');
  for (const id of views) {
    b.ctx.navigate(id);
    b.render();
    assert.deepEqual(leftovers(strings(b.app)), [], 'view ' + id);
  }
});

test('views stay Spanish after marking progress (status labels, panels, toasts)', () => {
  const b = boot();
  b.ctx.navigate('map');
  b.render();
  const card = find(b.app, (n) => n.attrs && n.attrs['data-code'])[0];
  assert.ok(card, 'the map renders course cards');
  const code = card.attrs['data-code'];
  b.ctx.update(() => { b.ctx.doc().completed.push({ code, via: 'passed' }); });
  b.render();
  assert.ok(b.ctx.passed().has ? b.ctx.passed().has(code) : b.ctx.passed().includes(code), code + ' is marked passed');
  const texts = strings(b.app);
  assert.match(texts, /Aprobada/, 'a passed status label is rendered');
  assert.deepEqual(leftovers(texts), []);
});

test('Data menu actions and the import dialogs are Spanish', () => {
  const b = boot();
  b.render();
  const summary = find(b.app, (n) => n.tag === 'summary')[0];
  assert.equal(textOf(summary).trim(), 'Datos');
  assert.deepEqual(leftovers(strings(b.app)), [], 'open Datos menu');
  for (const label of ['Importar todo', 'Importar récord de notas']) {
    const act = find(b.app, (n) => n.tag === 'button' && textOf(n).trim() === label)[0];
    assert.ok(act, label + ' is in the Datos menu');
    b.click(act);
    const dlg = find(b.body, (n) => n.tag === 'dialog').pop();
    assert.ok(dlg, label + ' opens a dialog');
    assert.deepEqual(leftovers(strings(dlg)), [], 'dialog ' + label);
    dlg.close(); dlg.remove();
  }
});

test('merge message pluralizes the whole phrase ("2 materias completadas", "1 materia completada")', () => {
  const b = boot();
  b.render();
  const ctx = b.ctx;
  const doImport = b.sandbox.PensumUI.progressIO.doImport;
  const file = (codes) => JSON.stringify({ schema: 2, kind: 'pensum-comparator/progress', programId: ctx.state.store.current, completed: codes.map((code) => ({ code, grade: 90 })) });
  assert.equal(doImport(ctx, file(['DOP1000', 'EFS0110']), false), true);
  assert.match(ctx.state.message.text, /Se combinaron 2 materias completadas en /);
  assert.equal(doImport(ctx, file(['FIL0110']), false), true);
  assert.match(ctx.state.message.text, /Se combinaron 1 materia completada en /);
});
