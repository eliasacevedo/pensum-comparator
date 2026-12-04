/*
 * Pensum Comparator UI / dom: tiny DOM helpers and shared labels.
 * Owner: shared foundation (change only for additions that every view needs).
 *
 * All UI files are classic scripts that merge their exports into `globalThis.PensumUI`.
 * Exports: h(tag, attrs, ...children), append(el, child), download(name, obj),
 * readFile(file) -> Promise<string>, msgBox({kind, text, list}), TIER_LABEL.
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};

  const TIER_LABEL = { critical: 'Crítica', high: 'Alta', medium: 'Media', terminal: 'Terminal' };

  /** Create an element. Attrs: class, onXxx handlers, checked/value/disabled/open as properties. */
  function h(tag, attrs) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'value' || k === 'disabled' || k === 'open') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (let i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach((x) => append(el, x));
    else el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }

  function download(name, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function readFile(file) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(file); });
  }
  function msgBox(m) {
    if (!m) return null;
    return h('div', { class: 'msg ' + (m.kind || ''), role: m.kind === 'bad' ? 'alert' : 'status' }, m.text, m.list && m.list.length ? h('ul', {}, m.list.slice(0, 20).map((x) => h('li', {}, x)), m.list.length > 20 ? h('li', {}, '... y ' + (m.list.length - 20) + ' más') : null) : null);
  }

  /** Spanish plural: plural(1, 'materia') -> '1 materia'; plural(2, 'materia') -> '2 materias'. `many` overrides the default 's'/'es' form. */
  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : (many || (/[aeiouáéíóú]$/i.test(one) ? one + 's' : one + 'es')));
  }

  /** Small "Optativa" badge for elective courses (visible text is the accessible name). */
  const electiveBadge = () => h('span', { class: 'badge elective' }, 'Optativa');
  const isElective = (course) => !!course && course.kind === 'elective';

  // Spanish labels for raw data values shown in tables (unknown values pass through unchanged).
  const KIND_LABEL = { required: 'obligatoria', elective: 'electiva', 'elective-slot': 'cupo de electiva', thesis: 'tesis' };
  const SLOT_TYPE_LABEL = { language: 'idiomas', 'other-department': 'otro departamento', generic: 'general' };
  const STATUS_LABEL = { passed: 'Aprobada', available: 'Disponible', blocked: 'Bloqueada' };
  const label = (table, key) => table[key] || key;

  Object.assign(UI, { h, append, download, readFile, msgBox, plural, label, electiveBadge, isElective, TIER_LABEL, KIND_LABEL, SLOT_TYPE_LABEL, STATUS_LABEL });
})(globalThis);
