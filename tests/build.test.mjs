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

test('app boots in a fake DOM and renders Progress, Sections and Convalidation tabs', () => {
  const { doc, app } = fakeDom();
  const store = {};
  const sandbox = {
    document: doc, window: null, console,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    scrollTo() {}, scrollY: 0, setTimeout, URL, Blob, FileReader: class {}, confirm: () => true,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  scripts.forEach((s) => vm.runInContext(s, sandbox));
  const { state, store: st, render } = sandbox.PensumApp;
  assert.match(textOf(app), /Pensum Comparator/);
  assert.match(textOf(app), /Available now/);
  assert.match(textOf(app), /Full pensum/);
  // fresh LEMF/LEMI student has available courses
  assert.ok(find(app, (n) => n.tag === 'tr' && /clickable/.test(n.className)).length > 0);
  st.docs[st.current] = { ...st.docs[st.current], completed: [{ code: 'IDI0230', grade: 85 }] };
  render();
  state.tab = 'sections'; render();
  assert.match(textOf(app), /converter for the real UASD offering will come later/);
  state.tab = 'convalidation'; render();
  assert.match(textOf(app), /required credits convalidated/);
  assert.match(textOf(app), /Available in/);
});

test('committed index.html is up to date with sources', () => {
  assert.equal(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), html);
});
