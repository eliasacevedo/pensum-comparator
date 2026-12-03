// Shared harness: runs the real built page scripts in a vm with a small but focus-aware fake DOM.
import vm from 'node:vm';
import { build } from '../../scripts/build.mjs';

export const html = build();
export const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

export const textOf = (n) => (n.text !== undefined ? n.text : (n.children || []).map(textOf).join(' '));
export const find = (n, pred, out = []) => { if (n.nodeType === 1 && pred(n)) out.push(n); (n.children || []).forEach((c) => find(c, pred, out)); return out; };

// removed subtrees report isConnected=false (like a real DOM) so deferred focus code can be tested
const detach = (n) => { if (n && n.nodeType === 1) { n.isConnected = false; (n.children || []).forEach(detach); } };
const attach = (n) => { if (n && n.nodeType === 1) { n.isConnected = true; (n.children || []).forEach(attach); } };

export function fakeDom() {
  const doc = { activeElement: null, listeners: {} };
  const mk = (tag) => {
    const el = {
      tag, tagName: tag.toUpperCase(), nodeType: 1, children: [], parent: null, style: {}, attrs: {}, listeners: {}, className: '', textContent: '', isConnected: true,
      appendChild(c) { if (c.parent) c.parent.children = c.parent.children.filter((x) => x !== c); c.parent = this; this.children.push(c); return c; },
      replaceChildren(...c) { this.children.forEach((x) => { if (x.contains && x.contains(doc.activeElement)) doc.activeElement = null; x.parent = null; detach(x); }); this.children = []; c.forEach((x) => { attach(x); this.appendChild(x); }); },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] !== undefined ? this.attrs[k] : null; },
      removeAttribute(k) { delete this.attrs[k]; },
      addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
      remove() { if (this.parent) { this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; } this.isConnected = false; if (doc.activeElement === this) doc.activeElement = null; },
      focus() { doc.activeElement = this; },
      select() {}, click() { (this.listeners.click || []).forEach((f) => f({ target: this })); }, closest() { return null; },
      contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; },
      showModal() { this.open = true; }, close() { this.open = false; (this.listeners.close || []).forEach((f) => f({ target: this })); },
      classList: { add() {}, remove() {}, contains() { return false; } },
      querySelectorAll(sel) { return find(this, (n) => matches(n, sel)).filter((n) => n !== this); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
    return el;
  };
  function matches(n, sel) {
    return sel.split(',').some((s) => {
      s = s.trim();
      let m;
      if ((m = /^\[([\w-]+)="?([^"\]]*)"?\]$/.exec(s))) return n.attrs[m[1]] === m[2];
      if ((m = /^#([\w-]+)$/.exec(s))) return n.attrs.id === m[1];
      if ((m = /^([a-z0-9]+)$/.exec(s))) return n.tag === m[1];
      if ((m = /^\.([\w-]+)$/.exec(s))) return String(n.className).split(' ').includes(m[1]);
      return false;
    });
  }
  const app = mk('div');
  app.attrs.id = 'app';
  const body = mk('body'), head = mk('head');
  Object.assign(doc, {
    createElement: mk, createElementNS: (ns, t) => mk(t), createTextNode: (t) => ({ nodeType: 3, text: String(t), children: [], parent: null, remove() {} }),
    getElementById: (id) => (id === 'app' ? app : find(body, (n) => n.attrs.id === id)[0] || find(app, (n) => n.attrs.id === id)[0] || null),
    querySelector: (sel) => body.querySelector(sel) || head.querySelector(sel) || app.querySelector(sel),
    addEventListener(k, f) { (doc.listeners[k] = doc.listeners[k] || []).push(f); },
    removeEventListener(k, f) { doc.listeners[k] = (doc.listeners[k] || []).filter((x) => x !== f); },
    body, head,
  });
  return { doc, app, head, body };
}

/** Boots the real app. opts: { storage, view ('progress' default, null keeps the landing view), confirm, matchMedia(query)->bool, clipboard } */
export function boot(initialStorage = {}, opts = {}) {
  const { doc, app, head, body } = fakeDom();
  const storage = { ...initialStorage };
  const sandbox = {
    document: doc, window: null, console,
    localStorage: { getItem: (k) => storage[k] ?? null, setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; }, get length() { return Object.keys(storage).length; }, key: (i) => Object.keys(storage)[i] ?? null },
    scrollTo() {}, scrollY: 0, setTimeout, clearTimeout, URL, Blob, FileReader: class {},
    confirm: (msg) => { sandbox.confirms.push(msg); return opts.confirm === undefined ? true : opts.confirm; }, confirms: [],
    matchMedia: (q) => ({ matches: opts.matchMedia ? !!opts.matchMedia(q) : false, media: q, addEventListener() {}, removeEventListener() {} }),
    winListeners: {},
    addEventListener(k, f) { (sandbox.winListeners[k] = sandbox.winListeners[k] || []).push(f); },
  };
  if (opts.navigator) sandbox.navigator = opts.navigator;
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  scripts.forEach((s) => vm.runInContext(s, sandbox));
  const api = sandbox.PensumApp;
  if (opts.view !== null) api.ctx.navigate(opts.view || 'progress');
  const click = (n) => (n.listeners.click || [])[0]({ target: n, currentTarget: n });
  const change = (n, target) => n.listeners.change[0]({ target: target || n });
  const key = (n, k, extra = {}) => { const e = { key: k, target: n, preventDefault() { e.defaultPrevented = true; }, stopPropagation() {}, ...extra }; (n.listeners.keydown || []).forEach((f) => f(e)); return e; };
  const button = (root, label) => find(root, (n) => n.tag === 'button' && textOf(n).trim() === label)[0];
  return { sandbox, storage, app, doc, head, body, ...api, click, change, key, button };
}
