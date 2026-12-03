/*
 * Pensum Comparator UI / a11y: shared accessibility helpers.
 * Owner: T8u. Docs: docs/a11y.md. Tests: tests/a11y.test.mjs.
 *
 * Exports PensumUI.a11y = { focusables(root), trapTab(container, event), labelDialog(dlg),
 *   showModal(dlg, opts?), accessibleName(el, ctx?), auditNames(root) }.
 *
 * - showModal(dlg, { focus? }) is the one way the app opens a <dialog>: it gives it role="dialog",
 *   aria-modal="true" and a label (aria-labelledby the first heading), remembers the element that had
 *   focus, traps Tab inside the dialog, moves focus into it, and returns focus to the opener on close.
 *   The native showModal() already traps focus in browsers; the explicit trap keeps the behaviour the
 *   same everywhere (and testable).
 * - auditNames(root) walks a DOM tree (a real one or the fake DOM of the tests) and returns the
 *   interactive controls that have no accessible name: [{ tag, role, id? }].
 *
 * Everything works on plain `children`/`childNodes` + attributes, so it needs no real layout engine.
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};

  const kids = (el) => (el && (el.childNodes && el.childNodes.length !== undefined ? Array.from(el.childNodes) : el.children)) || [];
  const isEl = (n) => !!n && n.nodeType === 1;
  const tagOf = (el) => String(el.tagName || el.tag || '').toLowerCase();
  const attr = (el, k) => {
    if (el.getAttribute) { const v = el.getAttribute(k); return v == null ? null : v; }
    return el.attrs && el.attrs[k] !== undefined ? String(el.attrs[k]) : null;
  };
  const hasAttr = (el, k) => attr(el, k) !== null;
  const textOf = (n) => {
    if (!n) return '';
    if (n.nodeType === 3) return String(n.text !== undefined ? n.text : n.nodeValue || '');
    if (!isEl(n)) return '';
    if (attr(n, 'aria-hidden') === 'true') return '';
    return kids(n).map(textOf).join(' ');
  };
  const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  function walk(el, fn) {
    for (const k of kids(el)) if (isEl(k)) { if (fn(k) === false) continue; walk(k, fn); }
  }

  // ---- focus -------------------------------------------------------------------------------

  const isDisabled = (el) => el.disabled === true || hasAttr(el, 'disabled');
  function isFocusable(el) {
    if (!isEl(el) || isDisabled(el) || hasAttr(el, 'hidden') || attr(el, 'aria-hidden') === 'true') return false;
    const tab = attr(el, 'tabindex');
    if (tab !== null && Number(tab) < 0) return false;
    if (tab !== null) return true;
    const t = tagOf(el);
    if (t === 'input') return attr(el, 'type') !== 'hidden';
    if (t === 'a') return hasAttr(el, 'href');
    return t === 'button' || t === 'select' || t === 'textarea' || t === 'summary';
  }
  /** Focusable descendants in DOM order (tabindex="-1" and disabled controls excluded). */
  function focusables(container) {
    const out = [];
    walk(container, (el) => {
      if (hasAttr(el, 'hidden') || attr(el, 'aria-hidden') === 'true') return false;
      if (isFocusable(el)) out.push(el);
      return true;
    });
    return out;
  }
  const active = () => (typeof document !== 'undefined' ? document.activeElement : null);
  const within = (container, node) => { for (let n = node; n; n = n.parent || n.parentNode) if (n === container) return true; return false; };

  /** Keydown handler body: wraps Tab / Shift+Tab inside `container`. Returns true when it handled the event. */
  function trapTab(container, e) {
    if (!e || e.key !== 'Tab') return false;
    const items = focusables(container);
    if (!items.length) { if (e.preventDefault) e.preventDefault(); return true; }
    const cur = active();
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (cur === first || !within(container, cur))) { if (e.preventDefault) e.preventDefault(); last.focus(); return true; }
    if (!e.shiftKey && (cur === last || !within(container, cur))) { if (e.preventDefault) e.preventDefault(); first.focus(); return true; }
    return false;
  }

  // ---- dialogs -----------------------------------------------------------------------------

  let serial = 0;
  /** aria-labelledby the first heading inside the dialog (adds an id when it has none). */
  function labelDialog(dlg) {
    if (hasAttr(dlg, 'aria-label') || hasAttr(dlg, 'aria-labelledby')) return;
    let heading = null;
    walk(dlg, (el) => { if (!heading && /^h[1-6]$/.test(tagOf(el))) heading = el; return !heading; });
    if (!heading) return;
    let id = attr(heading, 'id');
    if (!id) { id = 'pc-dlg-title-' + (++serial); heading.setAttribute('id', id); }
    dlg.setAttribute('aria-labelledby', id);
  }

  /** Open a <dialog> modally with role, aria-modal, label, focus trap, initial focus and focus return. */
  function showModal(dlg, opts) {
    const opener = active();
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    labelDialog(dlg);
    dlg.addEventListener('keydown', (e) => { trapTab(dlg, e); });
    dlg.addEventListener('close', () => {
      if (!opener || !opener.focus || opener.isConnected === false || opener === (typeof document !== 'undefined' ? document.body : null)) return;
      opener.focus();
      // The opener may sit in a menu that closed (not rendered, so it cannot take focus): fall back to that menu's summary.
      if (typeof document !== 'undefined' && document.activeElement !== opener && opener.closest) {
        const menu = opener.closest('details');
        const sum = menu && menu.querySelector && menu.querySelector('summary');
        if (sum && sum.focus) sum.focus();
      }
    });
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    const target = (opts && opts.focus) || focusables(dlg)[0];
    if (target && target.focus) target.focus();
    return dlg;
  }

  // ---- accessible names --------------------------------------------------------------------

  const INTERACTIVE_ROLES = ['button', 'tab', 'link', 'checkbox', 'radio', 'switch', 'menuitem', 'textbox', 'combobox', 'searchbox', 'slider', 'spinbutton', 'option'];

  /**
   * Accessible name of a control: aria-labelledby, aria-label, <label> (wrapping or for=), own text,
   * title, alt/value for buttons. `ctx` = { labels: Map(id -> text), ids: Map(id -> element), wrapLabel }.
   */
  function accessibleName(el, ctx) {
    const c = ctx || {};
    const by = attr(el, 'aria-labelledby');
    if (by) {
      const t = squash(by.split(/\s+/).map((id) => (c.ids && c.ids.get(id) ? textOf(c.ids.get(id)) : '')).join(' '));
      if (t) return t;
    }
    const al = squash(attr(el, 'aria-label'));
    if (al) return al;
    const t = tagOf(el);
    if (t === 'input' || t === 'select' || t === 'textarea') {
      const id = attr(el, 'id');
      if (id && c.labels && c.labels.get(id)) return c.labels.get(id);
      if (c.wrapLabel) return c.wrapLabel;
      const ty = attr(el, 'type');
      if ((ty === 'button' || ty === 'submit') && squash(attr(el, 'value'))) return squash(attr(el, 'value'));
      return squash(attr(el, 'title'));
    }
    const own = squash(textOf(el));
    if (own) return own;
    return squash(attr(el, 'title')) || squash(attr(el, 'alt'));
  }

  function needsName(el) {
    const t = tagOf(el);
    const role = attr(el, 'role');
    if (t === 'input') return attr(el, 'type') !== 'hidden';
    if (t === 'button' || t === 'select' || t === 'textarea' || t === 'summary') return true;
    if (t === 'a') return hasAttr(el, 'href');
    if (role && INTERACTIVE_ROLES.includes(role)) return true;
    // a <div role="gridcell"> / [tabindex=0] widget must be named too
    if ((role === 'gridcell' || role === 'dialog') ) return true;
    return false;
  }

  /** Interactive controls without an accessible name, as [{ tag, role, id }]. */
  function auditNames(container) {
    const labels = new Map(), ids = new Map();
    walk(container, (el) => {
      const id = attr(el, 'id');
      if (id) ids.set(id, el);
      if (tagOf(el) === 'label' && attr(el, 'for')) labels.set(attr(el, 'for'), squash(textOf(el)));
    });
    const bad = [];
    const visit = (el, wrapLabel) => {
      if (attr(el, 'aria-hidden') === 'true' || hasAttr(el, 'hidden')) return;
      let wl = wrapLabel;
      if (tagOf(el) === 'label') wl = squash(textOf(el)) || wrapLabel;
      if (needsName(el) && !accessibleName(el, { labels, ids, wrapLabel: wl })) bad.push({ tag: tagOf(el), role: attr(el, 'role') || undefined, id: attr(el, 'id') || undefined, cls: el.className || undefined });
      for (const k of kids(el)) if (isEl(k)) visit(k, wl);
    };
    for (const k of kids(container)) if (isEl(k)) visit(k, '');
    if (isEl(container) && needsName(container) && !accessibleName(container, { labels, ids })) bad.push({ tag: tagOf(container) });
    return bad;
  }

  UI.a11y = { focusables, trapTab, labelDialog, showModal, accessibleName, auditNames };
})(globalThis);
