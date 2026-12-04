/*
 * Pensum Comparator UI / marker: marking interactions, undo/redo, toasts.
 *
 * Owner: T7u. Docs: docs/marker.md. Tests: tests/marker.test.mjs.
 * Edits progress ONLY through ctx.update. Reacts to events emitted by the map:
 *   'course:activate' {code, intent:'toggle'|'details'|..., anchor?}  -> toggle passed / details popover
 *   'semester:menu'   {semester, codes, anchor?}                       -> mark / unmark a whole semester
 * History: snapshots of every progress doc per program, taken from ctx.on('change') (so imports are undoable too).
 *
 * Exports: PensumUI.marker = { attach(ctx), detach(), undo(), redo(), canUndo(), canRedo(),
 *   createHistory(limit), formatMissing(groups, missingAll, nameOf), docFingerprint(doc), changedCodes(a, b) }
 * attach() is idempotent; the module attaches itself to PensumApp.ctx right after app.js has booted
 * (see docs/marker.md), or the shell may call PensumUI.marker.attach(ctx) explicitly.
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const C = root.PensumCore || {};

  const LIMIT = 50;
  const clone = (v) => JSON.parse(JSON.stringify(v));

  // ---- pure helpers (tested without a DOM) -----------------------------------------------------

  /** Stable string for a progress doc, ignoring the persistence timestamp. */
  function docFingerprint(doc) {
    if (!doc) return '';
    const { updatedAt: _u, ...rest } = doc;
    return JSON.stringify(rest);
  }

  /** Codes whose completed entry was added, removed or modified between two docs. */
  function changedCodes(a, b) {
    const map = (d) => new Map(((d && d.completed) || []).map((e) => [e.code, JSON.stringify(e)]));
    const ma = map(a), mb = map(b);
    const out = [];
    for (const [k, v] of ma) if (mb.get(k) !== v) out.push(k);
    for (const k of mb.keys()) if (!ma.has(k)) out.push(k);
    return out;
  }

  /**
   * Bounded undo/redo stacks of immutable values. push(prev) records the state BEFORE a change and clears
   * redo. undo(current) -> previous (current goes to redo); redo(current) -> next (current goes to undo).
   */
  function createHistory(limit) {
    const max = limit || LIMIT;
    const undoS = [], redoS = [];
    return {
      push(prev) { undoS.push(prev); if (undoS.length > max) undoS.shift(); redoS.length = 0; },
      undo(current) { if (!undoS.length) return null; redoS.push(current); return undoS.pop(); },
      redo(current) { if (!redoS.length) return null; undoS.push(current); if (undoS.length > max) undoS.shift(); return redoS.pop(); },
      canUndo: () => undoS.length > 0,
      canRedo: () => redoS.length > 0,
      sizes: () => ({ undo: undoS.length, redo: redoS.length }),
    };
  }

  /** "Inglés II (IDI0240) and (A or B)" from missing OR-groups; nameOf(code) -> name or ''. */
  function formatMissing(groups, missingAll, nameOf) {
    const label = (c) => { const n = nameOf ? nameOf(c) : ''; return n ? n + ' (' + c + ')' : c; };
    const parts = (groups || []).map((g) => (g.length > 1 ? '(' + g.map(label).join(' o ') + ')' : label(g[0])));
    if (missingAll) parts.push('todas las materias obligatorias y los cupos de electivas');
    return parts.join(' y ');
  }

  // ---- CSS --------------------------------------------------------------------------------------

  const CSS = [
    '.pc-toasts{position:fixed;left:50%;bottom:1rem;transform:translateX(-50%);z-index:60;display:flex;flex-direction:column;gap:.4rem;align-items:center;max-width:min(32rem,calc(100vw - 1.5rem));pointer-events:none}',
    '.pc-toast{pointer-events:auto;display:flex;gap:.75rem;align-items:center;background:var(--text,#1c2330);color:var(--bg,#f6f7f9);border-radius:8px;padding:.5rem .8rem;box-shadow:0 6px 20px rgba(0,0,0,.3);font-size:.9rem;animation:pc-toast-in .18s ease-out}',
    '.pc-toast button{background:none;border:0;color:inherit;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer;padding:.1rem .25rem;border-radius:4px}',
    '.pc-toast button:focus-visible{outline:2px solid currentColor;outline-offset:2px}',
    '.pc-pop{position:fixed;z-index:55;width:min(19rem,calc(100vw - 1rem));background:var(--panel,#fff);color:var(--text,#1c2330);border:1px solid var(--border,#d9dee7);border-radius:10px;padding:.8rem;box-shadow:0 8px 28px rgba(0,0,0,.3)}',
    '.pc-pop h3{margin:0 0 .5rem;font-size:.95rem}',
    '.pc-pop label{display:block;font-size:.8rem;color:var(--muted,#5d6778);margin:.45rem 0 .15rem}',
    '.pc-pop input[type=text]{width:100%;padding:.35rem .5rem;border:1px solid var(--border,#d9dee7);border-radius:6px;background:var(--bg,#f6f7f9);color:inherit;font:inherit}',
    '.pc-pop label.pc-check{display:flex;gap:.5rem;align-items:center;color:var(--text,#1c2330);font-size:.9rem;margin:.6rem 0 0}',
    '.pc-pop .pc-err{color:var(--bad,#b3261e);font-size:.8rem;margin:.25rem 0 0;min-height:1em}',
    '.pc-pop .pc-note{color:var(--muted,#5d6778);font-size:.78rem;margin:.4rem 0 0}',
    '.pc-pop .pc-actions{display:flex;gap:.5rem;justify-content:flex-end;margin-top:.7rem}',
    '.pc-pop button{font:inherit;padding:.3rem .8rem;border-radius:6px;border:1px solid var(--border,#d9dee7);background:var(--panel,#fff);color:inherit;cursor:pointer}',
    '.pc-pop button.pc-primary{background:var(--accent,#2456d6);color:var(--accent-text,#fff);border-color:var(--accent,#2456d6)}',
    '.pc-pop button:focus-visible,.pc-pop input:focus-visible{outline:2px solid var(--accent,#2456d6);outline-offset:2px}',
    '.pc-pop .pc-items{display:flex;flex-direction:column;gap:.3rem}',
    '.pc-pop .pc-items button{text-align:left}',
    '.pc-shake{animation:pc-shake .4s linear}',
    '@keyframes pc-shake{10%,90%{transform:translateX(-1px)}20%,80%{transform:translateX(2px)}30%,50%,70%{transform:translateX(-4px)}40%,60%{transform:translateX(4px)}}',
    '@keyframes pc-toast-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}',
    '@media (prefers-reduced-motion:reduce){.pc-toast{animation:none}.pc-shake{animation:none}}',
  ].join('\n');

  function ensureStyle() {
    if (typeof document === 'undefined') return;
    const head = document.head || document.body;
    if (!head) return;
    if (document.querySelector && document.querySelector('style[data-module="marker"]')) return;
    if (head.__pcMarkerStyle) return;
    const st = document.createElement('style');
    st.setAttribute('data-module', 'marker');
    st.textContent = CSS;
    head.appendChild(st);
    head.__pcMarkerStyle = true;
  }

  // ---- controller -------------------------------------------------------------------------------

  let current = null; // { ctx, offs, histories, last, suppress, pending, toasts, ... }

  const reducedMotion = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const plural = (n, w) => UI.plural(n, w);
  const agree = (n, w) => w + (n === 1 ? '' : 's'); // participle agreement: 'aprobada' / 'aprobadas'
  const isTyping = (t) => !!t && (/^(input|textarea|select)$/i.test(t.tagName || t.tag || '') || t.isContentEditable === true);

  function attach(ctx) {
    if (current && current.ctx === ctx) return api;
    detach();
    ensureStyle();
    const s = current = { ctx, offs: [], histories: new Map(), last: new Map(), suppress: false, pending: null, region: null, toastCount: 0, popover: null, token: 0 };
    try { ctx.doc(); } catch (_) { /* no current program yet */ } // make sure the current doc exists so its first edit is undoable
    snapshotAll(s);
    s.offs.push(ctx.on('change', () => onChange(s)));
    // Docs are created lazily by views (ctx.doc()); baseline them as soon as they render, before the user's first edit.
    s.offs.push(ctx.on('render', () => { for (const [id, d] of Object.entries(docs(s))) if (!s.last.has(id)) s.last.set(id, clone(d)); }));
    s.offs.push(ctx.on('course:activate', (e) => onActivate(s, e)));
    s.offs.push(ctx.on('semester:menu', (e) => onSemesterMenu(s, e)));
    if (typeof document !== 'undefined' && document.addEventListener) {
      const onKey = (e) => onKeydown(e);
      document.addEventListener('keydown', onKey);
      s.offs.push(() => document.removeEventListener && document.removeEventListener('keydown', onKey));
    }
    return api;
  }

  function detach() {
    if (!current) return;
    closePopover(current, false);
    current.offs.forEach((off) => { try { off(); } catch (e) { /* ignore */ } });
    if (current.region && current.region.remove) current.region.remove();
    current = null;
  }

  const hist = (s, id) => { if (!s.histories.has(id)) s.histories.set(id, createHistory(LIMIT)); return s.histories.get(id); };
  const docs = (s) => s.ctx.state.store.docs;
  const currentId = (s) => s.ctx.state.store.current;

  function snapshotAll(s) {
    for (const [id, d] of Object.entries(docs(s))) s.last.set(id, clone(d));
  }

  /** Record the previous snapshot of every doc that changed since the last 'change'. */
  function onChange(s) {
    let changed = [];
    let docChanged = false;
    for (const [id, d] of Object.entries(docs(s))) {
      const prev = s.last.get(id);
      if (!prev) { s.last.set(id, clone(d)); continue; } // first sight of this doc: baseline only
      if (docFingerprint(prev) === docFingerprint(d)) continue;
      if (!s.suppress) hist(s, id).push(prev);
      if (id === currentId(s)) { changed = changedCodes(prev, d); docChanged = true; }
      s.last.set(id, clone(d));
    }
    if (s.suppress) return;
    const pending = s.pending; s.pending = null;
    if (pending && docChanged) toast(s, pending, [{ label: 'Deshacer', run: () => api.undo() }]);
    else if (!pending && changed.length >= 2) toast(s, plural(changed.length, 'materia') + ' ' + agree(changed.length, 'modificada'), [{ label: 'Deshacer', run: () => api.undo() }]);
  }

  function apply(s, id, snapshot) {
    s.suppress = true;
    try {
      s.ctx.update((state) => { state.store.docs[id] = clone(snapshot); });
    } finally { s.suppress = false; }
    s.last.set(id, clone(snapshot));
  }

  function undo() {
    const s = current; if (!s) return false;
    const id = currentId(s);
    const now = s.last.get(id) || docs(s)[id];
    if (!id || !now) return false;
    const prev = hist(s, id).undo(clone(now));
    if (!prev) return false;
    apply(s, id, prev);
    toast(s, 'Acción deshecha', [{ label: 'Rehacer', run: () => api.redo() }]);
    return true;
  }
  function redo() {
    const s = current; if (!s) return false;
    const id = currentId(s);
    const now = s.last.get(id) || docs(s)[id];
    if (!id || !now) return false;
    const next = hist(s, id).redo(clone(now));
    if (!next) return false;
    apply(s, id, next);
    toast(s, 'Acción rehecha', [{ label: 'Deshacer', run: () => api.undo() }]);
    return true;
  }
  const canUndo = () => !!current && hist(current, currentId(current)).canUndo();
  const canRedo = () => !!current && hist(current, currentId(current)).canRedo();

  function onKeydown(e) {
    if (!current || !e || e.defaultPrevented) return;
    if (isTyping(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const k = String(e.key || '').toLowerCase();
    let done = null;
    if (k === 'z') done = e.shiftKey ? redo() : undo();
    else if (k === 'y' && e.ctrlKey && !e.shiftKey) done = redo();
    else return;
    if (e.preventDefault) e.preventDefault();
    return done;
  }

  // ---- toasts -----------------------------------------------------------------------------------

  function toastRegion(s) {
    if (typeof document === 'undefined' || !document.body) return null;
    if (!s.region) {
      s.region = UI.h('div', { class: 'pc-toasts', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'false' });
      document.body.appendChild(s.region);
    }
    return s.region;
  }

  function toast(s, text, actions) {
    const region = toastRegion(s);
    if (!region) return null;
    const el = UI.h('div', { class: 'pc-toast' }, UI.h('span', {}, text));
    const close = () => { if (el.remove) el.remove(); s.toastCount = Math.max(0, s.toastCount - 1); };
    for (const a of actions || []) {
      el.appendChild(UI.h('button', { type: 'button', onclick: () => { close(); a.run(); } }, a.label));
    }
    region.appendChild(el);
    s.toastCount++;
    while (region.children && region.children.length > 3 && region.children[0] !== el) { region.children[0].remove(); s.toastCount--; }
    if (typeof setTimeout === 'function') {
      const t = setTimeout(close, actions && actions.length ? 8000 : 5000);
      if (t && t.unref) t.unref();
    }
    return el;
  }

  // ---- course helpers ---------------------------------------------------------------------------

  const normCode = (c) => (C.normCode ? C.normCode(c) : String(c || '').toUpperCase());
  function nameOf(s, code) {
    const p = s.ctx.program();
    const c = p && p.courses.find((x) => x.code === code);
    return c ? (c.name || '') : '';
  }
  const entryOf = (s, code) => s.ctx.doc().completed.find((e) => e.code === code);
  /** Entry for the code itself or for any course equivalent to it (a course can show as passed through an equivalent). */
  const entryOrEquivalent = (s, code) => s.ctx.doc().completed.find((e) => e.code === code || s.ctx.core.equivalent(e.code, code));
  const cardOf = (code) => (typeof document !== 'undefined' && document.querySelector ? document.querySelector('[data-code="' + String(code).replace(/[^A-Za-z0-9_-]/g, '') + '"]') : null);

  /** Name of the exam that credits the course when no doc entry does, else null. */
  function examCredit(s, code) {
    const ctx = s.ctx;
    const d = ctx.doc();
    if (d.completed.some((e) => e.code === code || ctx.core.equivalent(e.code, code))) return null;
    if (!ctx.passed().has(code)) return null;
    const entries = C.examEntries ? C.examEntries(ctx.program(), d, null, ctx.core) : [];
    const ent = entries.find((e) => e.code === code || ctx.core.equivalent(e.code, code));
    if (!ent) return null;
    const def = C.getExamDefs ? C.getExamDefs().find((x) => x.id === ent.examId) : null;
    return (def && def.name) || ent.examId || 'un examen';
  }

  function addPassed(s, doc, code) {
    C.setPassed(doc, s.ctx.core, code, true);
    const e = doc.completed.find((x) => x.code === code);
    if (e) { e.via = 'passed'; e.source = 'manual'; }
  }

  /** Run a progress edit through ctx.update; `msg` becomes the Undo toast of the resulting change. */
  function act(s, msg, mutator) {
    s.pending = msg;
    try { s.ctx.update(mutator); } finally { s.pending = null; }
  }

  function shake(code) {
    if (reducedMotion()) return;
    const card = cardOf(code);
    if (!card || !card.classList) return;
    card.classList.remove('pc-shake');
    void card.offsetWidth; // restart the animation
    card.classList.add('pc-shake');
    if (typeof setTimeout === 'function') { const t = setTimeout(() => card.classList.remove('pc-shake'), 450); if (t && t.unref) t.unref(); }
  }

  // ---- toggle -----------------------------------------------------------------------------------

  function onActivate(s, e) {
    if (!e || !e.code) return;
    const code = normCode(e.code);
    if (e.intent === 'toggle') toggle(s, code);
    else if (e.intent === 'details') openDetails(s, code, e.anchor);
  }

  function toggle(s, code) {
    const ctx = s.ctx;
    const examName = examCredit(s, code);
    if (examName) { toast(s, 'Acreditada por el examen ' + examName + ': desmarca el examen en Exámenes'); return; }
    if (entryOrEquivalent(s, code)) {
      act(s, code + ' desmarcada', () => { C.setPassed(ctx.doc(), ctx.core, code, false); });
      return;
    }
    const row = ctx.status().rows.find((r) => r.code === code);
    if (row && row.status === 'blocked') {
      shake(code);
      const need = formatMissing(row.missingGroups, row.missingAll, (c) => nameOf(s, c));
      toast(s, code + ' está bloqueada: requiere ' + need, [{ label: 'Marcar de todos modos', run: () => markNow(s, code) }]);
      return;
    }
    markNow(s, code);
  }

  function markNow(s, code) {
    const ctx = s.ctx;
    act(s, code + ' marcada como aprobada', () => { if (!entryOf(s, code)) addPassed(s, ctx.doc(), code); });
  }

  // ---- semester menu ----------------------------------------------------------------------------

  function onSemesterMenu(s, e) {
    if (!e || !Array.isArray(e.codes)) return;
    const codes = e.codes.map(normCode);
    const todo = codes.filter((c) => !entryOrEquivalent(s, c) && !examCredit(s, c));
    const marked = codes.filter((c) => entryOrEquivalent(s, c));
    const title = e.semester != null ? 'Semestre ' + e.semester : 'Semestre';
    const pop = openPopover(s, e.anchor, title, 'menu', null);
    const body = pop.body;
    const items = UI.h('div', { class: 'pc-items' });
    body.appendChild(items);
    const showMenu = () => {
      items.replaceChildren(
        UI.h('button', { type: 'button', disabled: !todo.length, onclick: showConfirm }, 'Marcar semestre como aprobado'),
        UI.h('button', { type: 'button', disabled: !marked.length, onclick: unmark }, 'Desmarcar semestre'));
      pop.focusFirst();
    };
    const showConfirm = () => {
      items.replaceChildren(
        UI.h('div', { class: 'pc-note' }, '¿Marcar ' + plural(todo.length, 'materia') + ' como ' + agree(todo.length, 'aprobada') + '?'),
        UI.h('div', { class: 'pc-actions' },
          UI.h('button', { type: 'button', onclick: () => closePopover(s, true) }, 'Cancelar'),
          UI.h('button', { type: 'button', class: 'pc-primary', onclick: markAll }, 'Marcar ' + plural(todo.length, 'materia'))));
      pop.focusFirst();
    };
    const markAll = () => {
      closePopover(s, true);
      act(s, plural(todo.length, 'materia') + ' ' + agree(todo.length, 'marcada') + ' como ' + agree(todo.length, 'aprobada'), () => { for (const c of todo) if (!entryOf(s, c)) addPassed(s, s.ctx.doc(), c); });
    };
    const unmark = () => {
      closePopover(s, true);
      act(s, plural(marked.length, 'materia') + ' ' + agree(marked.length, 'desmarcada'), () => { for (const c of marked) C.setPassed(s.ctx.doc(), s.ctx.core, c, false); });
    };
    showMenu();
  }

  // ---- popover (shared by details and semester menu) --------------------------------------------

  const FOCUSABLE = 'button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])';

  function placeAt(el, anchor) {
    let r = null;
    if (anchor && typeof anchor.getBoundingClientRect === 'function') r = anchor.getBoundingClientRect();
    else if (anchor && typeof anchor === 'object' && (anchor.left != null || anchor.x != null)) {
      const l = anchor.left != null ? anchor.left : anchor.x, t = anchor.top != null ? anchor.top : anchor.y;
      r = { left: l, top: t, bottom: anchor.bottom != null ? anchor.bottom : t, right: anchor.right != null ? anchor.right : l };
    }
    const vw = root.innerWidth || 800, vh = root.innerHeight || 600;
    if (!r) { el.style.left = Math.max(8, vw / 2 - 152) + 'px'; el.style.top = Math.max(8, vh / 3) + 'px'; return; }
    el.style.left = Math.max(8, Math.min(r.left, vw - 312)) + 'px';
    const below = (r.bottom || 0) + 6;
    el.style.top = (below + 260 > vh ? Math.max(8, (r.top || 0) - 260) : below) + 'px';
  }

  /** Create + show the popover shell. Returns { el, body, focusFirst }. Focus returns to `returnTo` on close. */
  function openPopover(s, anchor, title, kind, code) {
    closePopover(s, false);
    const returnTo = (anchor && anchor.focus && anchor.tagName ? anchor : null) || (code ? cardOf(code) : null)
      || (typeof document !== 'undefined' ? document.activeElement : null);
    const body = UI.h('div', {});
    const el = UI.h('div', { class: 'pc-pop', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1', 'data-pc-kind': kind },
      UI.h('h3', {}, title), body);
    const focusables = () => (el.querySelectorAll ? [...el.querySelectorAll(FOCUSABLE)] : []);
    const focusFirst = () => { const f = focusables()[0]; if (f && f.focus) f.focus(); else if (el.focus) el.focus(); };
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { if (e.stopPropagation) e.stopPropagation(); if (e.preventDefault) e.preventDefault(); closePopover(s, true); return; }
      if (e.key !== 'Tab') return;
      const f = focusables();
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1], active = document.activeElement;
      if (e.shiftKey && (active === first || active === el)) { if (e.preventDefault) e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { if (e.preventDefault) e.preventDefault(); first.focus(); }
    });
    const outside = (e) => { if (el.contains && e.target && !el.contains(e.target)) closePopover(s, false); };
    placeAt(el, anchor);
    document.body.appendChild(el);
    if (document.addEventListener) setTimeout(() => { if (s.popover && s.popover.el === el) document.addEventListener('pointerdown', outside, true); }, 0);
    s.popover = { el, returnTo, outside };
    return { el, body, focusFirst };
  }

  function closePopover(s, restoreFocus) {
    const p = s.popover;
    if (!p) return;
    s.popover = null;
    if (p.el.remove) p.el.remove();
    if (document.removeEventListener) document.removeEventListener('pointerdown', p.outside, true);
    if (restoreFocus && p.returnTo && p.returnTo.focus) p.returnTo.focus();
  }

  // ---- details popover --------------------------------------------------------------------------

  function openDetails(s, code, anchor) {
    const ctx = s.ctx;
    const examName = examCredit(s, code);
    if (examName) { toast(s, 'Acreditada por el examen ' + examName + ': desmarca el examen en Exámenes'); return; }
    const entry = entryOf(s, code) || null;
    const nm = nameOf(s, code);
    const pop = openPopover(s, anchor || cardOf(code), code + (nm ? ' · ' + nm : ''), 'details', code);
    const idp = 'pc-' + (++s.token);
    const grade = UI.h('input', { type: 'text', id: idp + '-g', inputmode: 'numeric', autocomplete: 'off', value: entry && entry.grade != null ? String(entry.grade) : '', 'aria-describedby': idp + '-e' });
    const term = UI.h('input', { type: 'text', id: idp + '-t', autocomplete: 'off', placeholder: 'p. ej., 2025-1', value: (entry && entry.term) || '' });
    const conv = UI.h('input', { type: 'checkbox', id: idp + '-c', checked: !!(entry && entry.via === 'convalidated') });
    const err = UI.h('div', { class: 'pc-err', id: idp + '-e', role: 'alert' });
    const sync = () => { grade.disabled = !!conv.checked; };
    conv.addEventListener('change', sync);
    sync();
    const save = () => {
      const raw = String(grade.value == null ? '' : grade.value).trim();
      const isConv = !!conv.checked;
      let g = null;
      if (!isConv && raw !== '') {
        g = C.parsePassingGrade ? C.parsePassingGrade(raw) : null;
        if (g === null) { err.textContent = 'La nota debe ser un número de 0 a 100.'; if (grade.setAttribute) grade.setAttribute('aria-invalid', 'true'); if (grade.focus) grade.focus(); return; }
      }
      const t = String(term.value == null ? '' : term.value).trim();
      closePopover(s, true);
      act(s, code + ' guardada', () => {
        const d = ctx.doc();
        let e = entryOf(s, code);
        if (!e) { addPassed(s, d, code); e = entryOf(s, code); }
        delete e.invalid; delete e.rawGrade;
        e.via = isConv ? 'convalidated' : 'passed';
        if (!e.source) e.source = 'manual';
        if (isConv || g === null) delete e.grade; else e.grade = g;
        if (t) e.term = t; else delete e.term;
      });
    };
    pop.body.appendChild(UI.h('label', { for: idp + '-g' }, 'Nota (0–100, opcional)'));
    pop.body.appendChild(grade);
    pop.body.appendChild(err);
    pop.body.appendChild(UI.h('label', { for: idp + '-t' }, 'Periodo'));
    pop.body.appendChild(term);
    pop.body.appendChild(UI.h('label', { class: 'pc-check', for: idp + '-c' }, conv, 'Convalidada'));
    pop.body.appendChild(UI.h('div', { class: 'pc-note' }, entry ? 'Las materias convalidadas cuentan para los créditos, pero no para el promedio.' : 'Al guardar, la materia se marca como aprobada.'));
    pop.body.appendChild(UI.h('div', { class: 'pc-actions' },
      UI.h('button', { type: 'button', onclick: () => closePopover(s, true) }, 'Cancelar'),
      UI.h('button', { type: 'button', class: 'pc-primary', onclick: save }, 'Guardar')));
    pop.el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT' && e.target.type === 'text') { if (e.preventDefault) e.preventDefault(); save(); } });
    pop.focusFirst();
  }

  const api = { attach, detach, undo, redo, canUndo, canRedo, createHistory, formatMissing, docFingerprint, changedCodes, LIMIT };
  UI.marker = api;

  // Self-attach once the shell has booted (app.js loads last and publishes PensumApp). Explicit
  // PensumUI.marker.attach(ctx) from the shell is equivalent and idempotent.
  if (typeof setTimeout === 'function') {
    setTimeout(() => {
      try { if (root.PensumApp && root.PensumApp.ctx) attach(root.PensumApp.ctx); } catch (err) { if (root.console) console.error('marker attach failed:', err); }
    }, 0);
  }
})(globalThis);
