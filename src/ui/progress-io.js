/*
 * Pensum Comparator UI / progress-io: Data menu actions for the progress document of the
 * current program: Import progress (dialog: file / pasted JSON / "CODE [grade]" lines),
 * Export progress, Reset progress.
 *
 * Owner: T3u (store + migration) for the document format; T2u adds its own grade-record import
 * as a separate Data action in importers.js.
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const { h, msgBox, download, readFile } = UI;

  /** Imports pasted/loaded text into the current store. Returns true when something was imported. */
  function doImport(ctx, text, replaceExisting) {
    const C = ctx.C, core = ctx.core, state = ctx.state, store = state.store;
    const t = text.trim();
    if (!t) { state.message = { kind: 'bad', text: 'No hay nada que importar.' }; return false; }
    if (t.startsWith('{')) {
      const r = C.parseProgress(t, core);
      if (!r.ok) { state.message = { kind: 'bad', text: r.error }; return false; }
      const p = r.progress;
      const known = p.programId && core.byId.has(p.programId);
      const target = known ? p.programId : store.current;
      const existing = store.docs[target];
      const hasData = existing && (existing.completed.length || existing.interested.length || existing.plan.sections.length);
      if (replaceExisting && hasData && !confirm('¿Reemplazar TODO el progreso guardado de ' + core.byId.get(target).name + ' con el archivo importado? Esta acción no se puede deshacer.')) {
        state.message = { kind: 'bad', text: 'Importación cancelada; no se modificó nada.' }; return false;
      }
      const base = replaceExisting || !existing ? C.emptyProgress(target, p.university) : existing;
      store.docs[target] = C.mergeProgress(base, p);
      store.docs[target].programId = target;
      if (replaceExisting || !existing) store.docs[target].passingGrade = p.passingGrade;
      store.current = target;
      const list = [...r.warnings, ...(known || !p.programId ? [] : ['El archivo corresponde a una carrera desconocida ("' + p.programId + '"); se importó en la carrera actual.']), ...(r.unknownCodes.length ? ['Códigos desconocidos (se conservaron): ' + r.unknownCodes.join(', ')] : [])];
      state.message = { kind: list.length ? '' : 'ok', text: (replaceExisting ? 'Se reemplazó el progreso de ' : 'Se combinaron ' + UI.plural(p.completed.length, 'materia completada', 'materias completadas') + ' en ') + core.byId.get(target).name + '.', list };
    } else {
      const r = C.parsePaste(t);
      const d = ctx.doc();
      for (const e of r.entries) { d.completed = d.completed.filter((x) => x.code !== e.code); d.completed.push(e); }
      const unknown = r.entries.filter((e) => !core.isKnownCode(e.code)).map((e) => e.code);
      const list = [...r.errors.map((e) => 'Línea ' + e.line + ': ' + e.message), ...(unknown.length ? ['Códigos desconocidos (se conservaron): ' + unknown.join(', ')] : [])];
      if (!r.entries.length) { state.message = { kind: 'bad', text: 'No se encontraron líneas válidas.', list }; return false; }
      state.message = { kind: list.length ? '' : 'ok', text: 'Se importaron ' + UI.plural(r.entries.length, 'entrada') + '.', list };
    }
    return true;
  }

  function importDialog(ctx) {
    const ta = h('textarea', { 'aria-label': 'JSON de progreso o lista de materias', placeholder: 'Pega el JSON de progreso, o una materia por línea: CÓDIGO [nota]\nIDI0230 85\nFIL-0110\nMAT0140, 90' });
    const replace = h('input', { type: 'checkbox' });
    const out = h('div');
    const close = () => { dlg.close(); dlg.remove(); };
    const dlg = h('dialog', {},
      h('h3', {}, 'Importar progreso'),
      h('p', { class: 'muted' }, 'Elige un archivo JSON de progreso, o pega el JSON o una lista de materias. Un archivo de progreso se combina con el progreso guardado de su carrera (si hay conflicto, gana la nota más alta).'),
      h('input', { type: 'file', 'aria-label': 'Archivo de progreso', accept: '.json,application/json,text/plain', onchange: async (e) => { if (!e.target.files[0]) return; try { ta.value = await readFile(e.target.files[0]); out.replaceChildren(); } catch (err) { out.replaceChildren(msgBox({ kind: 'bad', text: 'No se pudo leer el archivo: ' + (err && err.message ? err.message : err) })); } } }),
      ta,
      h('label', { class: 'muted', style: 'display:block;margin-top:.5rem' }, replace, ' Reemplazar el progreso guardado de esa carrera en lugar de combinarlo (pide confirmación)'),
      out,
      h('div', { class: 'row', style: 'margin-top:.75rem' },
        h('button', { class: 'btn primary', onclick: () => {
          let ok = false;
          ctx.update(() => { ok = doImport(ctx, ta.value, replace.checked); return ok; }); // false aborts: no save, no render
          if (ok) close(); else out.replaceChildren(msgBox(ctx.state.message));
        } }, 'Importar'),
        h('button', { class: 'btn', onclick: close }, 'Cancelar')));
    document.body.appendChild(dlg);
    UI.a11y.showModal(dlg, { focus: ta });
  }

  UI.progressIO = { doImport };
  UI.registerDataAction({ id: 'import-progress', label: 'Importar progreso', order: 10, run: importDialog });
  UI.registerDataAction({ id: 'export-progress', label: 'Exportar progreso', order: 20, run: (ctx) => download('progress-' + ctx.state.store.current + '.json', ctx.doc()) });
  UI.registerDataAction({
    id: 'reset-progress', label: 'Restablecer progreso', order: 90, danger: true,
    run: (ctx) => {
      if (!confirm('¿Restablecer todo el progreso de ' + ctx.program().name + '?')) return;
      ctx.update((s) => { s.store.docs[s.store.current] = ctx.C.emptyProgress(s.store.current, ctx.program().university); s.message = null; });
    },
  });
})(globalThis);
