/*
 * Pensum Comparator UI / views / progress: the "Plan" view (id progress) (summary, available now, blocked,
 * elective slots, full pensum with Done checkboxes and grades, data notes).
 * Owner: shared (becomes the "Plan" view later; T7u marker and T5u map link into it via ctx).
 * Registers itself with PensumUI.registerView (order 30).
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI;
  const { h, msgBox, TIER_LABEL } = UI;

  function progressView(ui) {
    // Bind the names the original single-file UI used, so the view code below is unchanged.
    const C = ui.C;
    const ctx = ui.core; // core context (equivalence, programs)
    const PROGRAMS = ctx.programs;
    const store = ui.state.store;
    const state = ui.state; // shared: message, sectionsRaw
    const doc = ui.doc, program = ui.program, status = ui.status;
    const commit = () => ui.update(() => {});
    const render = () => ui.render();
    const vs = ui.viewState('progress', { highlight: null, showBlocked: false, programId: null });
    if (vs.programId !== store.current) { vs.programId = store.current; vs.highlight = null; }

    function entryOf(code) { return doc().completed.find((e) => e.code === code); }
    const examIdsFor = (code) => ui.completed().filter((x) => x.via === 'exam' && ctx.equivalent(x.code, code)).map((x) => x.examId);
    function setPassed(code, on) {
      C.setPassed(doc(), ctx, code, on);
      const byExam = on ? [] : examIdsFor(code);
      if (byExam.length) state.message = { kind: '', text: C.displayCode(code) + ' sigue acreditada por el examen ' + byExam.join(', ') + '. Desmarca el examen en la pestaña Exámenes para quitarla.' };
      commit();
    }
    function setGrade(code, value) {
      const r = C.setGrade(doc(), code, value);
      if (!r.ok) { state.message = { kind: 'bad', text: r.error }; return render(); }
      commit();
    }
    function toggleInterest(code) { C.toggleInterest(doc(), code); commit(); }

    function semestersDone(st) {
      const sems = new Map();
      for (const r of st.rows) {
        if (r.course.kind !== 'required' || typeof r.course.semester !== 'number') continue;
        const s = sems.get(r.course.semester) || { total: 0, done: 0 };
        s.total++; if (r.status === 'passed') s.done++;
        sems.set(r.course.semester, s);
      }
      const all = [...sems.values()];
      return { done: all.filter((s) => s.done === s.total).length, total: all.length };
    }

    function summaryCard(st) {
      const pct = st.credits.total ? Math.round((st.credits.passed / st.credits.total) * 1000) / 10 : 0;
      const sem = semestersDone(st);
      const d = doc();
      return h('div', { class: 'card' },
        h('div', { class: 'stats' },
          h('div', { class: 'stat' }, h('b', {}, st.credits.passed + ' / ' + st.credits.total), 'créditos aprobados'),
          h('div', { class: 'stat' }, h('b', {}, pct + '%'), 'de la carrera'),
          h('div', { class: 'stat' }, h('b', {}, sem.done + ' / ' + sem.total), 'semestres completados'),
          h('div', { class: 'stat' }, h('b', {}, st.available.length), 'materias disponibles ahora')),
        h('div', { class: 'bar', style: 'margin:.75rem 0' }, h('span', { style: 'width:' + pct + '%' })),
        h('div', { class: 'row' },
          h('label', {}, 'Nota mínima de aprobación ', h('input', { type: 'number', class: 'grade', min: 0, max: 100, value: d.passingGrade, onchange: (e) => { const v = C.parsePassingGrade(e.target.value); d.passingGrade = v === null ? C.DEFAULT_PASSING_GRADE : v; commit(); } })),
          h('span', { class: 'muted' }, 'Las materias sin nota cuentan como aprobadas; las notas por debajo de la nota mínima no.')),
        st.assumedCredits.length ? h('p', { class: 'muted' }, 'Créditos supuestos (' + C.ASSUMED_OTHER_CREDITS + ') para materias desconocidas: ' + st.assumedCredits.join(', ')) : null);
    }

    /** "desbloquea N" on the first line; elective count on a second, muted line so the column stays narrow. */
    function unlocksCell(u) {
      const e = u.electives + u.starred;
      const opt = e ? UI.plural(e, 'optativa', 'optativas') : '';
      if (!u.required && e) return [h('span', { class: 'ul-main' }, 'desbloquea'), ' ', h('span', { class: 'ul-opt' }, opt)];
      return [h('span', { class: 'ul-main' }, 'desbloquea ' + u.required), e ? ' ' : null, e ? h('span', { class: 'ul-opt' }, '+ ' + opt) : null];
    }
    function availableCard(st) {
      const d = doc();
      const byTier = {};
      for (const r of st.available) (byTier[r.tier] = byTier[r.tier] || []).push(r);
      const sections = ['critical', 'high', 'medium', 'terminal'].filter((t) => byTier[t]).map((t) => h('div', {},
        h('div', { class: 'tier-title' }, TIER_LABEL[t] + ' (' + byTier[t].length + ')'),
        h('table', { class: 'tier-table' }, h('tbody', {}, byTier[t].map((r) => h('tr', { class: 'clickable' + (vs.highlight === r.code ? ' hl' : ''), onclick: (e) => { if (e.target.closest('button')) return; vs.highlight = vs.highlight === r.code ? null : r.code; render(); } },
          h('td', {}, h('button', { class: 'star' + (d.interested.includes(r.code) ? ' on' : ''), title: 'Marcar como de interés', 'aria-label': 'Alternar de interés para ' + r.code, onclick: () => toggleInterest(r.code) }, d.interested.includes(r.code) ? '★' : '☆')),
          h('td', {}, h('b', {}, r.course.displayCode)),
          h('td', { title: r.course.name }, r.course.name, UI.isElective(r.course) ? UI.electiveBadge() : null),
          h('td', {}, h('span', { class: 'badge ' + r.tier }, TIER_LABEL[r.tier])),
          h('td', { class: 'num hide-sm unlocks', title: 'Materias distintas que desbloquea, directa o indirectamente (las optativas se cuentan aparte)' }, unlocksCell(r.unlocks)),
          h('td', { class: 'num hide-sm', title: 'Materias que dependen directamente de ella' }, r.children + (r.children === 1 ? ' directa' : ' directas')),
          h('td', { class: 'num' }, r.course.credits + ' cr'),
          h('td', { class: 'num hide-sm' }, UI.isElective(r.course) ? 'optativa' : typeof r.course.semester === 'number' ? 'sem. ' + r.course.semester : UI.label(UI.KIND_LABEL, r.course.kind))))))));
      return h('div', { class: 'card' }, h('h2', {}, 'Disponibles ahora'),
        h('p', { class: 'muted' }, 'Ordenadas por importancia (cuántas materias dependen de ella, directa o indirectamente). Haz clic en una materia para resaltar lo que desbloquea; usa la estrella para marcarla para la planificación de secciones.'),
        h('p', { class: 'muted', 'data-role': 'elective-weight' }, electiveWeightText(st.weight)),
        st.available.length ? sections : h('p', {}, 'Aún no hay materias disponibles. Marca algunas materias como aprobadas más abajo.'),
        highlightPanel(st));
    }

    function electiveWeightText(w) {
      if (!w || !w.available) return 'No quedan optativas por aprobar; las marcadas con ★ cuentan completas.';
      if (!w.remaining) return 'Las optativas no suman importancia porque ya completaste los créditos optativos; las que marcas con ★ cuentan completas.';
      const pct = (Math.round(w.w * 1000) / 10).toLocaleString('es', { maximumFractionDigits: 1 }) + ' %';
      return 'Las optativas cuentan ' + pct + ' de una obligatoria (te faltan ' + w.remaining + ' de ' + w.available + ' créditos optativos disponibles); las que marcas con ★ cuentan completas.';
    }

    function highlightPanel(st) {
      if (!vs.highlight) return null;
      const desc = C.descendantsOf(ctx, store.current, vs.highlight);
      const starred = new Set(st.interested || []);
      const rowOf = (c) => st.rows.find((x) => x.code === c);
      const label = (c) => { const r = rowOf(c); return r ? r.course.displayCode + ' ' + r.course.name : c; };
      const isElective = (c) => { const r = rowOf(c); return !!r && UI.isElective(r.course); };
      const req = desc.filter((c) => !isElective(c));
      const elec = desc.filter(isElective);
      const group = (title, list, mark) => list.length ? [h('b', {}, title + ' (' + list.length + ')'), h('ul', {}, list.map((c) => h('li', {}, label(c), mark && ctx.anyIn(c, starred) ? ' ★ cuenta completa' : null)))] : null;
      return h('div', { class: 'msg ok', 'data-role': 'unlock-list' }, vs.highlight + ' desbloquea ' + (desc.length ? UI.plural(desc.length, 'materia') + ':' : 'ninguna materia.'),
        group('Obligatorias', req, false), group('Optativas', elec, true));
    }

    function blockedCard(st) {
      return h('div', { class: 'card' }, h('details', { open: vs.showBlocked, ontoggle: (e) => { vs.showBlocked = e.target.open; } },
        h('summary', {}, 'Bloqueadas (' + st.blocked.length + ')'),
        h('table', {}, h('tbody', {}, st.blocked.map((r) => h('tr', { class: 'blocked' },
          h('td', {}, h('b', {}, r.course.displayCode)), h('td', {}, r.course.name, UI.isElective(r.course) ? UI.electiveBadge() : null),
          h('td', {}, C.formatMissing(r.missingGroups, r.missingAll)), h('td', { class: 'num' }, r.course.credits + ' cr')))))));
    }

    function slotsCard(st) {
      if (!st.slots.length) return null;
      return h('div', { class: 'card' }, h('h2', {}, 'Cupos de electivas'),
        st.slots.map((s) => h('div', { class: 'slot' },
          h('div', { class: 'row' }, h('b', {}, s.name), h('span', { class: 'muted' }, UI.label(UI.SLOT_TYPE_LABEL, s.slotType) + ' · ' + s.filled + ' / ' + s.total + ' créditos' + (s.courses.length ? ' (' + s.courses.join(', ') + ')' : ''))),
          h('div', { class: 'bar' }, h('span', { style: 'width:' + (s.total ? (s.filled / s.total) * 100 : 0) + '%' })))),
        h('p', { class: 'muted' }, 'Los cupos de idiomas se llenan con materias aprobadas de la tabla de electivas que aparece más abajo; los cupos de otro departamento, con cualquier materia aprobada que no forme parte de esta carrera.'));
    }

    function courseRow(r, hlSet) {
      const c = r.course;
      const e = entryOf(c.code);
      const failed = e && (e.invalid || e.grade != null) && r.status !== 'passed';
      // Passed through an equivalent code: the checkbox reflects the status, and unchecking clears that pass.
      const via = r.status === 'passed' && !e ? doc().completed.filter((x) => ctx.equivalent(x.code, c.code)).map((x) => x.code) : [];
      const byExam = r.status === 'passed' && !e ? examIdsFor(c.code) : [];
      return h('tr', { class: r.status + (vs.highlight === c.code || hlSet.has(c.code) ? ' hl' : '') },
        h('td', {}, h('input', { type: 'checkbox', checked: r.status === 'passed', 'aria-label': 'Aprobada ' + c.displayCode, onchange: (ev) => setPassed(c.code, ev.target.checked) })),
        h('td', {}, h('b', {}, c.displayCode)),
        h('td', {}, c.name, UI.isElective(c) ? UI.electiveBadge() : null, r.status === 'blocked' ? h('div', { class: 'muted' }, C.formatMissing(r.missingGroups, r.missingAll)) : null,
          via.length ? h('div', { class: 'muted' }, 'aprobada mediante ' + via.map(C.displayCode).join(', ')) : null,
          byExam.length ? h('div', { class: 'muted' }, 'acreditada por el examen ' + byExam.join(', ')) : null,
          r.status === 'passed' && !r.credited ? h('div', { class: 'muted' }, 'crédito contado en otra materia (equivalente compartido)') : null),
        h('td', { class: 'num' }, c.credits),
        h('td', {}, h('input', { type: 'number', class: 'grade', min: 0, max: 100, placeholder: 'nota', value: e && e.grade != null ? e.grade : e && e.invalid && e.rawGrade != null ? e.rawGrade : '', 'aria-label': 'Nota ' + c.displayCode, onchange: (ev) => setGrade(c.code, ev.target.value) }),
          failed ? h('span', { class: 'badge bad', style: 'margin-left:.4rem' }, e.invalid ? 'nota no válida' : 'por debajo de ' + doc().passingGrade) : null),
        h('td', {}, h('span', { class: 'badge ' + (r.status === 'passed' ? 'ok' : r.status === 'available' ? 'medium' : 'terminal') }, UI.label(UI.STATUS_LABEL, r.status))),
        h('td', { class: 'hide-sm' }, r.score ? h('span', { class: 'badge ' + r.tier, title: 'desbloquea ' + r.score }, r.score) : ''),
        h('td', {}, h('button', { class: 'btn', onclick: () => { vs.highlight = vs.highlight === c.code ? null : c.code; render(); } }, 'Desbloquea')));
    }

    function pensumCard(st) {
      const hlSet = new Set(vs.highlight ? C.descendantsOf(ctx, store.current, vs.highlight) : []);
      const groups = new Map();
      for (const r of st.rows) {
        const k = r.course.kind === 'elective' ? 'Electivas' : typeof r.course.semester === 'number' ? 'Semestre ' + r.course.semester : 'Tesis';
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(r);
      }
      const order = (k) => (k === 'Electivas' ? 98 : k === 'Tesis' ? 99 : Number(k.split(' ')[1]));
      return h('div', { class: 'card' }, h('h2', {}, 'Pensum completo'),
        [...groups.keys()].sort((a, b) => order(a) - order(b)).map((k) => h('details', { open: k !== 'Electivas' },
          h('summary', {}, k + ' (' + groups.get(k).filter((r) => r.status === 'passed').length + ' / ' + groups.get(k).length + ' aprobadas)'),
          h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Hecha'), h('th', {}, 'Código'), h('th', {}, 'Materia'), h('th', { class: 'num' }, 'Cr'), h('th', {}, 'Nota'), h('th', {}, 'Estado'), h('th', { class: 'hide-sm' }, 'Desbloquea'), h('th', {}, ''))),
            h('tbody', {}, groups.get(k).map((r) => courseRow(r, hlSet)))))));
    }

    function warningsCard() {
      const w = program().courses.filter((c) => c.warnings && c.warnings.length);
      if (!w.length) return null;
      return h('details', { class: 'muted' }, h('summary', {}, 'Notas de datos (' + w.length + ')'),
        h('ul', {}, w.map((c) => h('li', {}, c.displayCode + ' (prerrequisitos "' + c.prereqRaw + '"): ' + c.warnings.join('; ')))));
    }

    function progressTab() {
      const st = status();
      return h('div', {}, msgBox(state.message), summaryCard(st),
        h('div', { class: 'plan-cols' }, availableCard(st), h('div', { class: 'plan-side' }, blockedCard(st), slotsCard(st))),
        pensumCard(st), warningsCard());
    }


    return progressTab();
  }

  UI.registerView({ id: 'progress', label: 'Plan', order: 30, render: (mount, ui) => progressView(ui) });
})(globalThis);
