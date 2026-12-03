/*
 * Pensum Comparator UI / programs: program picker (and, later, pensum import/export).
 * Owner: T1u (pensum import/export in-app, manage programs).
 *
 * PensumUI.programPicker(ctx) -> element shown in the header (the shell calls it if defined).
 * T1u extends this file: source info in the picker, "Import pensum" / "Manage programs" via
 * PensumUI.registerDataAction (no app.js edit needed).
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const { h } = UI;

  UI.programPicker = function programPicker(ctx) {
    const cur = ctx.state.store.current;
    return h('select', { 'aria-label': 'Program', onchange: (e) => ctx.update((s) => { s.store.current = e.target.value; s.message = null; }) },
      ctx.core.programs.map((p) => h('option', { value: p.id, selected: p.id === cur }, p.name + ' (' + p.id + ')')));
  };
})(globalThis);
