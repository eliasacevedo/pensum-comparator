/*
 * Pensum Comparator UI / views / convalidation: the "Convalidation" view (same-university
 * comparison of a grade record against a target program, export result). Owner: shared.
 * Registers itself with PensumUI.registerView (order 50).
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI;
  const { h, msgBox, download, readFile, TIER_LABEL } = UI;

  function convalidationView(ui) {
    // Bind the names the original single-file UI used, so the view code below is unchanged.
    const C = ui.C;
    const ctx = ui.core; // core context (equivalence, programs)
    const PROGRAMS = ctx.programs;
    const store = ui.state.store;
    const state = ui.state; // shared: message, sectionsRaw
    const doc = ui.doc, program = ui.program, status = ui.status;
    const commit = () => ui.update(() => {});
    const render = () => ui.render();
    function convalidationTab() {
      const cv = ui.viewState('convalidation', { sourceId: null, targetId: null, mode: 'current', record: null, recordName: '', passing: null, msg: null });
      if (!cv.sourceId || !ctx.byId.has(cv.sourceId)) cv.sourceId = store.current;
      if (!cv.targetId || !ctx.byId.has(cv.targetId)) cv.targetId = (PROGRAMS.find((p) => p.id !== cv.sourceId) || PROGRAMS[0]).id;
      const progSel = (value, onchange, label) => h('label', {}, label + ' ', h('select', { onchange }, PROGRAMS.map((p) => h('option', { value: p.id, selected: p.id === value }, p.name + ' (' + p.id + ')'))));
      // Saved progress of the source program includes the courses granted by passed exams.
      const savedDoc = store.docs[cv.sourceId] || C.emptyProgress(cv.sourceId, 'UASD');
      const sourceDoc = { ...savedDoc, completed: C.effectiveCompleted(ctx.byId.get(cv.sourceId), savedDoc, null, ctx) };
      const record = cv.mode === 'import' && cv.record ? cv.record : sourceDoc;
      const passing = cv.passing != null ? cv.passing : (record.passingGrade != null ? record.passingGrade : 70);
      const ta = h('textarea', { 'aria-label': 'Récord de notas para convalidar', placeholder: 'Pega un récord de notas (JSON de progreso) o líneas: CÓDIGO [nota]' });
      const loadRecord = (text) => {
        const t = text.trim();
        if (t.startsWith('{')) {
          const r = C.parseProgress(t, ctx);
          if (!r.ok) { cv.msg = { kind: 'bad', text: r.error }; return render(); }
          cv.record = r.progress; cv.passing = null;
          cv.msg = { kind: 'ok', text: 'Se cargó un récord de notas con ' + UI.plural(r.progress.completed.length, 'materia') + '.', list: [...r.warnings, ...(r.unknownCodes.length ? ['Códigos desconocidos (se conservaron): ' + r.unknownCodes.join(', ')] : [])] };
        } else {
          const r = C.parsePaste(t);
          if (!r.entries.length) { cv.msg = { kind: 'bad', text: 'No se encontraron líneas válidas.', list: r.errors.map((e) => 'Línea ' + e.line + ': ' + e.message) }; return render(); }
          cv.record = Object.assign(C.emptyProgress(cv.sourceId, 'UASD'), { completed: r.entries });
          cv.msg = { kind: 'ok', text: 'Se cargaron ' + UI.plural(r.entries.length, 'entrada') + '.', list: r.errors.map((e) => 'Línea ' + e.line + ': ' + e.message) };
        }
        cv.mode = 'import'; render();
      };
      const controls = h('div', { class: 'card' }, h('h2', {}, 'Convalidación'),
        h('p', { class: 'muted' }, 'Misma universidad: qué materias de la carrera de destino quedan cubiertas por un récord de notas de la carrera de origen (mismo código o un equivalente, con nota de aprobación).'),
        h('div', { class: 'row' }, progSel(cv.sourceId, (e) => { cv.sourceId = e.target.value; cv.record = null; cv.mode = 'current'; render(); }, 'Desde'), progSel(cv.targetId, (e) => { cv.targetId = e.target.value; render(); }, 'Hacia'),
          h('label', {}, 'Nota mínima de aprobación ', h('input', { type: 'number', class: 'grade', min: 0, max: 100, value: passing, onchange: (e) => { cv.passing = C.parsePassingGrade(e.target.value); render(); } }))),
        h('div', { class: 'row', style: 'margin-top:.75rem' },
          h('label', {}, h('input', { type: 'radio', name: 'cvmode', checked: cv.mode === 'current', onchange: () => { cv.mode = 'current'; render(); } }), ' Usar el progreso guardado de la carrera de origen (' + UI.plural(sourceDoc.completed.length, 'materia') + ')'),
          h('label', {}, h('input', { type: 'radio', name: 'cvmode', checked: cv.mode === 'import', disabled: !cv.record, onchange: () => { cv.mode = 'import'; render(); } }), ' Usar el récord de notas importado' + (cv.record ? ' (' + UI.plural(cv.record.completed.length, 'materia') + ')' : ''))),
        h('details', {}, h('summary', {}, 'Importar un récord de notas aparte'),
          h('input', { type: 'file', 'aria-label': 'Archivo del récord de notas', accept: '.json,application/json,text/plain', onchange: async (e) => { if (e.target.files[0]) loadRecord(await readFile(e.target.files[0])); } }), ta,
          h('div', { style: 'margin-top:.5rem' }, h('button', { class: 'btn primary', onclick: () => loadRecord(ta.value) }, 'Cargar récord'))),
        msgBox(cv.msg));
      if (cv.sourceId === cv.targetId) return h('div', {}, controls, h('div', { class: 'msg' }, 'Elige dos carreras distintas para compararlas.'));

      const res = C.convalidate(ctx, record, { sourceProgramId: cv.sourceId, targetProgramId: cv.targetId, passingGrade: passing });
      const t = ctx.byId.get(cv.targetId);
      const result = h('div', {},
        h('div', { class: 'card' }, h('div', { class: 'stats' },
          h('div', { class: 'stat' }, h('b', {}, res.convalidatedCredits + ' / ' + res.totalRequiredCredits), 'créditos obligatorios convalidados'),
          h('div', { class: 'stat' }, h('b', {}, res.percentage + '%'), 'de los créditos obligatorios de ' + t.id),
          h('div', { class: 'stat' }, h('b', {}, res.convalidated.length), 'materias convalidadas'),
          h('div', { class: 'stat' }, h('b', {}, res.pending.length), 'aún pendientes')),
          h('div', { style: 'margin-top:.75rem' }, h('button', { class: 'btn', onclick: () => download('convalidation-' + cv.sourceId + '-to-' + cv.targetId + '.json', exportResult(res)) }, 'Exportar resultado en JSON'))),
        h('div', { class: 'card' }, h('h3', {}, 'Materias convalidadas'),
          res.convalidated.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Destino', 'Materia', 'Cr', 'Se cuenta desde', 'Nota'].map((x) => h('th', {}, x)))), h('tbody', {}, res.convalidated.map((x) => h('tr', {},
            h('td', {}, h('b', {}, x.target.displayCode)), h('td', {}, x.target.name + (x.target.kind === 'elective' ? ' (electiva)' : '')), h('td', {}, x.target.credits),
            h('td', {}, C.displayCode(x.source.code) + (x.source.name ? ' ' + x.source.name : '') + (x.exact ? '' : ' (equivalente)')), h('td', {}, x.source.grade == null ? '—' : x.source.grade))))) : h('p', {}, 'Ninguna materia se convalida.')),
        res.matchedElsewhere.length ? h('div', { class: 'card' }, h('h3', {}, 'Ya asignadas a otra materia'),
          h('p', { class: 'muted' }, 'Una materia de origen acredita una sola materia de destino.'),
          h('ul', {}, res.matchedElsewhere.map((m) => h('li', {}, m.target.displayCode + ' ' + m.target.name + ': ' + C.displayCode(m.source) + ' ya acredita ' + C.displayCode(m.creditedTo))))) : null,
        res.failed.length ? h('div', { class: 'card' }, h('h3', {}, 'Por debajo de la nota mínima o no válidas (excluidas)'), res.failed.map((f) => h('span', { class: 'badge bad', style: 'margin-right:.4rem' }, C.displayCode(f.code) + ' ' + (f.invalid ? 'nota no válida' : f.grade)))) : null,
        h('div', { class: 'card' }, h('h3', {}, 'Materias de origen que no se transfieren'),
          h('p', { class: 'muted' }, 'No están en ' + t.id + '; solo pueden contar para su cupo de otro departamento.'),
          res.nonTransferring.length ? h('ul', {}, res.nonTransferring.map((x) => h('li', {}, C.displayCode(x.code) + (x.name ? ' ' + x.name : '') + ' — ' + x.credits + ' cr' + (x.assumed ? ' (supuestos)' : '')))) : h('p', {}, 'Ninguna.'),
          res.slots.length ? res.slots.map((s) => h('div', { class: 'slot' }, h('div', { class: 'row' }, h('b', {}, s.name), h('span', { class: 'muted' }, s.filled + ' / ' + s.total + ' créditos')), h('div', { class: 'bar' }, h('span', { style: 'width:' + (s.total ? (s.filled / s.total) * 100 : 0) + '%' })))) : null),
        h('div', { class: 'card' }, h('details', {}, h('summary', {}, 'Pendientes en ' + t.id + ' (' + res.pending.length + ')'),
          h('table', {}, h('tbody', {}, res.pending.map((c) => h('tr', {}, h('td', {}, h('b', {}, c.displayCode)), h('td', {}, c.name), h('td', {}, c.credits + ' cr'), h('td', { class: 'hide-sm' }, typeof c.semester === 'number' ? 'sem. ' + c.semester : UI.label(UI.KIND_LABEL, c.kind)))))))),
        h('div', { class: 'card' }, h('h3', {}, 'Disponibles en ' + t.id + ' tras la convalidación (' + res.available.length + ')'),
          res.available.length ? h('table', {}, h('tbody', {}, res.available.map((r) => h('tr', {}, h('td', {}, h('b', {}, r.course.displayCode)), h('td', {}, r.course.name), h('td', {}, h('span', { class: 'badge ' + r.tier }, TIER_LABEL[r.tier])), h('td', { class: 'num hide-sm' }, 'desbloquea ' + r.score), h('td', { class: 'num' }, r.course.credits + ' cr'))))) : h('p', {}, 'No hay nada disponible.')));
      return h('div', {}, controls, result);
    }

    function exportResult(res) {
      return {
        schema: 'pensum-comparator/convalidation@1', source: res.sourceProgramId, target: res.targetProgramId, passingGrade: res.passingGrade,
        convalidatedCredits: res.convalidatedCredits, totalRequiredCredits: res.totalRequiredCredits, percentage: res.percentage,
        convalidated: res.convalidated.map((x) => ({ target: x.target.code, targetName: x.target.name, credits: x.target.credits, from: x.source.code, grade: x.source.grade, exact: x.exact })),
        pending: res.pending.map((c) => c.code),
        belowPassing: res.failed,
        nonTransferring: res.nonTransferring.map((x) => ({ code: x.code, credits: x.credits, grade: x.grade })),
        slots: res.slots.map((s) => ({ code: s.code, slotType: s.slotType, filled: s.filled, total: s.total })),
        available: res.available.map((r) => r.code),
      };
    }


    return convalidationTab();
  }

  UI.registerView({ id: 'convalidation', label: 'Convalidación', order: 50, render: (mount, ui) => convalidationView(ui) });
})(globalThis);
