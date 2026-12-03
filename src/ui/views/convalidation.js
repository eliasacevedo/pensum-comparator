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
      const ta = h('textarea', { 'aria-label': 'Grade record to convalidate', placeholder: 'Paste a grade record (progress JSON) or lines: CODE [grade]' });
      const loadRecord = (text) => {
        const t = text.trim();
        if (t.startsWith('{')) {
          const r = C.parseProgress(t, ctx);
          if (!r.ok) { cv.msg = { kind: 'bad', text: r.error }; return render(); }
          cv.record = r.progress; cv.passing = null;
          cv.msg = { kind: 'ok', text: 'Loaded grade record with ' + r.progress.completed.length + ' courses.', list: [...r.warnings, ...(r.unknownCodes.length ? ['Unknown codes (kept): ' + r.unknownCodes.join(', ')] : [])] };
        } else {
          const r = C.parsePaste(t);
          if (!r.entries.length) { cv.msg = { kind: 'bad', text: 'No valid lines found.', list: r.errors.map((e) => 'Line ' + e.line + ': ' + e.message) }; return render(); }
          cv.record = Object.assign(C.emptyProgress(cv.sourceId, 'UASD'), { completed: r.entries });
          cv.msg = { kind: 'ok', text: 'Loaded ' + r.entries.length + ' entries.', list: r.errors.map((e) => 'Line ' + e.line + ': ' + e.message) };
        }
        cv.mode = 'import'; render();
      };
      const controls = h('div', { class: 'card' }, h('h2', {}, 'Convalidation'),
        h('p', { class: 'muted' }, 'Same university: which courses of the target program are covered by a grade record of the source program (same code or an equivalent, passing grade).'),
        h('div', { class: 'row' }, progSel(cv.sourceId, (e) => { cv.sourceId = e.target.value; cv.record = null; cv.mode = 'current'; render(); }, 'From'), progSel(cv.targetId, (e) => { cv.targetId = e.target.value; render(); }, 'To'),
          h('label', {}, 'Passing grade ', h('input', { type: 'number', class: 'grade', min: 0, max: 100, value: passing, onchange: (e) => { cv.passing = C.parsePassingGrade(e.target.value); render(); } }))),
        h('div', { class: 'row', style: 'margin-top:.75rem' },
          h('label', {}, h('input', { type: 'radio', name: 'cvmode', checked: cv.mode === 'current', onchange: () => { cv.mode = 'current'; render(); } }), ' Use saved progress of the source program (' + sourceDoc.completed.length + ' courses)'),
          h('label', {}, h('input', { type: 'radio', name: 'cvmode', checked: cv.mode === 'import', disabled: !cv.record, onchange: () => { cv.mode = 'import'; render(); } }), ' Use imported grade record' + (cv.record ? ' (' + cv.record.completed.length + ' courses)' : ''))),
        h('details', {}, h('summary', {}, 'Import a separate grade record'),
          h('input', { type: 'file', 'aria-label': 'Grade record file', accept: '.json,application/json,text/plain', onchange: async (e) => { if (e.target.files[0]) loadRecord(await readFile(e.target.files[0])); } }), ta,
          h('div', { style: 'margin-top:.5rem' }, h('button', { class: 'btn primary', onclick: () => loadRecord(ta.value) }, 'Load record'))),
        msgBox(cv.msg));
      if (cv.sourceId === cv.targetId) return h('div', {}, controls, h('div', { class: 'msg' }, 'Pick two different programs to compare.'));

      const res = C.convalidate(ctx, record, { sourceProgramId: cv.sourceId, targetProgramId: cv.targetId, passingGrade: passing });
      const t = ctx.byId.get(cv.targetId);
      const result = h('div', {},
        h('div', { class: 'card' }, h('div', { class: 'stats' },
          h('div', { class: 'stat' }, h('b', {}, res.convalidatedCredits + ' / ' + res.totalRequiredCredits), 'required credits convalidated'),
          h('div', { class: 'stat' }, h('b', {}, res.percentage + '%'), 'of ' + t.id + ' required credits'),
          h('div', { class: 'stat' }, h('b', {}, res.convalidated.length), 'courses convalidated'),
          h('div', { class: 'stat' }, h('b', {}, res.pending.length), 'still pending')),
          h('div', { style: 'margin-top:.75rem' }, h('button', { class: 'btn', onclick: () => download('convalidation-' + cv.sourceId + '-to-' + cv.targetId + '.json', exportResult(res)) }, 'Export result JSON'))),
        h('div', { class: 'card' }, h('h3', {}, 'Convalidated courses'),
          res.convalidated.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Target', 'Course', 'Cr', 'Counted from', 'Grade'].map((x) => h('th', {}, x)))), h('tbody', {}, res.convalidated.map((x) => h('tr', {},
            h('td', {}, h('b', {}, x.target.displayCode)), h('td', {}, x.target.name + (x.target.kind === 'elective' ? ' (elective)' : '')), h('td', {}, x.target.credits),
            h('td', {}, C.displayCode(x.source.code) + (x.source.name ? ' ' + x.source.name : '') + (x.exact ? '' : ' (equivalent)')), h('td', {}, x.source.grade == null ? '—' : x.source.grade))))) : h('p', {}, 'No course convalidates.')),
        res.matchedElsewhere.length ? h('div', { class: 'card' }, h('h3', {}, 'Matched elsewhere'),
          h('p', { class: 'muted' }, 'One source course credits one target course only.'),
          h('ul', {}, res.matchedElsewhere.map((m) => h('li', {}, m.target.displayCode + ' ' + m.target.name + ': ' + C.displayCode(m.source) + ' already credits ' + C.displayCode(m.creditedTo))))) : null,
        res.failed.length ? h('div', { class: 'card' }, h('h3', {}, 'Below passing grade or invalid (excluded)'), res.failed.map((f) => h('span', { class: 'badge bad', style: 'margin-right:.4rem' }, C.displayCode(f.code) + ' ' + (f.invalid ? 'invalid grade' : f.grade)))) : null,
        h('div', { class: 'card' }, h('h3', {}, 'Source courses that do not transfer'),
          h('p', { class: 'muted' }, 'They are not in ' + t.id + '; they can only count toward its other-department slot.'),
          res.nonTransferring.length ? h('ul', {}, res.nonTransferring.map((x) => h('li', {}, C.displayCode(x.code) + (x.name ? ' ' + x.name : '') + ' — ' + x.credits + ' cr' + (x.assumed ? ' (assumed)' : '')))) : h('p', {}, 'None.'),
          res.slots.length ? res.slots.map((s) => h('div', { class: 'slot' }, h('div', { class: 'row' }, h('b', {}, s.name), h('span', { class: 'muted' }, s.filled + ' / ' + s.total + ' credits')), h('div', { class: 'bar' }, h('span', { style: 'width:' + (s.total ? (s.filled / s.total) * 100 : 0) + '%' })))) : null),
        h('div', { class: 'card' }, h('details', {}, h('summary', {}, 'Pending in ' + t.id + ' (' + res.pending.length + ')'),
          h('table', {}, h('tbody', {}, res.pending.map((c) => h('tr', {}, h('td', {}, h('b', {}, c.displayCode)), h('td', {}, c.name), h('td', {}, c.credits + ' cr'), h('td', { class: 'hide-sm' }, typeof c.semester === 'number' ? 'sem ' + c.semester : c.kind))))))),
        h('div', { class: 'card' }, h('h3', {}, 'Available in ' + t.id + ' after convalidation (' + res.available.length + ')'),
          res.available.length ? h('table', {}, h('tbody', {}, res.available.map((r) => h('tr', {}, h('td', {}, h('b', {}, r.course.displayCode)), h('td', {}, r.course.name), h('td', {}, h('span', { class: 'badge ' + r.tier }, TIER_LABEL[r.tier])), h('td', { class: 'num hide-sm' }, 'unlocks ' + r.score), h('td', { class: 'num' }, r.course.credits + ' cr'))))) : h('p', {}, 'Nothing available.')));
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

  UI.registerView({ id: 'convalidation', label: 'Convalidation', order: 50, render: (mount, ui) => convalidationView(ui) });
})(globalThis);
