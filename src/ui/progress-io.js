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
    if (!t) { state.message = { kind: 'bad', text: 'Nothing to import.' }; return false; }
    if (t.startsWith('{')) {
      const r = C.parseProgress(t, core);
      if (!r.ok) { state.message = { kind: 'bad', text: r.error }; return false; }
      const p = r.progress;
      const known = p.programId && core.byId.has(p.programId);
      const target = known ? p.programId : store.current;
      const existing = store.docs[target];
      const hasData = existing && (existing.completed.length || existing.interested.length || existing.plan.sections.length);
      if (replaceExisting && hasData && !confirm('Replace ALL saved progress for ' + core.byId.get(target).name + ' with the imported file? This cannot be undone.')) {
        state.message = { kind: 'bad', text: 'Import cancelled; nothing was changed.' }; return false;
      }
      const base = replaceExisting || !existing ? C.emptyProgress(target, p.university) : existing;
      store.docs[target] = C.mergeProgress(base, p);
      store.docs[target].programId = target;
      if (replaceExisting || !existing) store.docs[target].passingGrade = p.passingGrade;
      store.current = target;
      const list = [...r.warnings, ...(known || !p.programId ? [] : ['The file is for unknown program "' + p.programId + '"; it was imported into the current program.']), ...(r.unknownCodes.length ? ['Unknown codes (kept): ' + r.unknownCodes.join(', ')] : [])];
      state.message = { kind: list.length ? '' : 'ok', text: (replaceExisting ? 'Replaced progress of ' : 'Merged ' + p.completed.length + ' completed courses into ') + core.byId.get(target).name + '.', list };
    } else {
      const r = C.parsePaste(t);
      const d = ctx.doc();
      for (const e of r.entries) { d.completed = d.completed.filter((x) => x.code !== e.code); d.completed.push(e); }
      const unknown = r.entries.filter((e) => !core.isKnownCode(e.code)).map((e) => e.code);
      const list = [...r.errors.map((e) => 'Line ' + e.line + ': ' + e.message), ...(unknown.length ? ['Unknown codes (kept): ' + unknown.join(', ')] : [])];
      if (!r.entries.length) { state.message = { kind: 'bad', text: 'No valid lines found.', list }; return false; }
      state.message = { kind: list.length ? '' : 'ok', text: 'Imported ' + r.entries.length + ' entries.', list };
    }
    return true;
  }

  function importDialog(ctx) {
    const ta = h('textarea', { 'aria-label': 'Progress JSON or course list', placeholder: 'Paste progress JSON, or one course per line: CODE [grade]\nIDI0230 85\nFIL-0110\nMAT0140, 90' });
    const replace = h('input', { type: 'checkbox' });
    const out = h('div');
    const close = () => { dlg.close(); dlg.remove(); };
    const dlg = h('dialog', {},
      h('h3', {}, 'Import progress'),
      h('p', { class: 'muted' }, 'Choose a progress JSON file, or paste JSON / a list of courses. A progress file is merged into the saved progress of its program (the higher grade wins on conflicts).'),
      h('input', { type: 'file', 'aria-label': 'Progress file', accept: '.json,application/json,text/plain', onchange: async (e) => { if (!e.target.files[0]) return; try { ta.value = await readFile(e.target.files[0]); out.replaceChildren(); } catch (err) { out.replaceChildren(msgBox({ kind: 'bad', text: 'Could not read the file: ' + (err && err.message ? err.message : err) })); } } }),
      ta,
      h('label', { class: 'muted', style: 'display:block;margin-top:.5rem' }, replace, ' Replace the saved progress of that program instead of merging (asks for confirmation)'),
      out,
      h('div', { class: 'row', style: 'margin-top:.75rem' },
        h('button', { class: 'btn primary', onclick: () => {
          let ok = false;
          ctx.update(() => { ok = doImport(ctx, ta.value, replace.checked); return ok; }); // false aborts: no save, no render
          if (ok) close(); else out.replaceChildren(msgBox(ctx.state.message));
        } }, 'Import'),
        h('button', { class: 'btn', onclick: close }, 'Cancel')));
    document.body.appendChild(dlg);
    UI.a11y.showModal(dlg, { focus: ta });
  }

  UI.registerDataAction({ id: 'import-progress', label: 'Import progress', order: 10, run: importDialog });
  UI.registerDataAction({ id: 'export-progress', label: 'Export progress', order: 20, run: (ctx) => download('progress-' + ctx.state.store.current + '.json', ctx.doc()) });
  UI.registerDataAction({
    id: 'reset-progress', label: 'Reset progress', order: 90, danger: true,
    run: (ctx) => {
      if (!confirm('Reset all progress for ' + ctx.program().name + '?')) return;
      ctx.update((s) => { s.store.docs[s.store.current] = ctx.C.emptyProgress(s.store.current, ctx.program().university); s.message = null; });
    },
  });
})(globalThis);
