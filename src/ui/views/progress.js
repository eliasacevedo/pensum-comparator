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
      if (byExam.length) state.message = { kind: '', text: C.displayCode(code) + ' is still credited by exam ' + byExam.join(', ') + '. Unmark the exam in the Exams tab to remove it.' };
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
          h('div', { class: 'stat' }, h('b', {}, st.credits.passed + ' / ' + st.credits.total), 'credits passed'),
          h('div', { class: 'stat' }, h('b', {}, pct + '%'), 'of the program'),
          h('div', { class: 'stat' }, h('b', {}, sem.done + ' / ' + sem.total), 'semesters completed'),
          h('div', { class: 'stat' }, h('b', {}, st.available.length), 'courses available now')),
        h('div', { class: 'bar', style: 'margin:.75rem 0' }, h('span', { style: 'width:' + pct + '%' })),
        h('div', { class: 'row' },
          h('label', {}, 'Passing grade ', h('input', { type: 'number', class: 'grade', min: 0, max: 100, value: d.passingGrade, onchange: (e) => { const v = C.parsePassingGrade(e.target.value); d.passingGrade = v === null ? C.DEFAULT_PASSING_GRADE : v; commit(); } })),
          h('span', { class: 'muted' }, 'Courses without a grade count as passed; grades below the passing grade do not.')),
        st.assumedCredits.length ? h('p', { class: 'muted' }, 'Credits assumed as ' + C.ASSUMED_OTHER_CREDITS + ' for unknown courses: ' + st.assumedCredits.join(', ')) : null);
    }

    function availableCard(st) {
      const d = doc();
      const byTier = {};
      for (const r of st.available) (byTier[r.tier] = byTier[r.tier] || []).push(r);
      const sections = ['critical', 'high', 'medium', 'terminal'].filter((t) => byTier[t]).map((t) => h('div', {},
        h('div', { class: 'tier-title' }, TIER_LABEL[t] + ' (' + byTier[t].length + ')'),
        h('table', { class: 'tier-table' }, h('tbody', {}, byTier[t].map((r) => h('tr', { class: 'clickable' + (vs.highlight === r.code ? ' hl' : ''), onclick: (e) => { if (e.target.closest('button')) return; vs.highlight = vs.highlight === r.code ? null : r.code; render(); } },
          h('td', {}, h('button', { class: 'star' + (d.interested.includes(r.code) ? ' on' : ''), title: 'Mark as interested', 'aria-label': 'Toggle interested for ' + r.code, onclick: () => toggleInterest(r.code) }, d.interested.includes(r.code) ? '★' : '☆')),
          h('td', {}, h('b', {}, r.course.displayCode)),
          h('td', { title: r.course.name }, r.course.name),
          h('td', {}, h('span', { class: 'badge ' + r.tier }, TIER_LABEL[r.tier])),
          h('td', { class: 'num hide-sm', title: 'Distinct transitive descendants' }, 'unlocks ' + r.score),
          h('td', { class: 'num hide-sm', title: 'Direct children' }, r.children + ' direct'),
          h('td', { class: 'num' }, r.course.credits + ' cr'),
          h('td', { class: 'num hide-sm' }, typeof r.course.semester === 'number' ? 'sem ' + r.course.semester : r.course.kind)))))));
      return h('div', { class: 'card' }, h('h2', {}, 'Available now'),
        h('p', { class: 'muted' }, 'Sorted by importance (how many courses depend on it, directly or not). Click a course to highlight what it unlocks; use the star to mark it for section planning.'),
        st.available.length ? sections : h('p', {}, 'Nothing available yet. Mark some courses as passed below.'),
        highlightPanel(st));
    }

    function highlightPanel(st) {
      if (!vs.highlight) return null;
      const desc = C.descendantsOf(ctx, store.current, vs.highlight);
      const names = desc.map((c) => { const r = st.rows.find((x) => x.code === c); return r ? r.course.displayCode + ' ' + r.course.name : c; });
      return h('div', { class: 'msg ok' }, vs.highlight + ' unlocks ' + desc.length + ' course(s):', h('ul', {}, names.map((n) => h('li', {}, n))));
    }

    function blockedCard(st) {
      return h('div', { class: 'card' }, h('details', { open: vs.showBlocked, ontoggle: (e) => { vs.showBlocked = e.target.open; } },
        h('summary', {}, 'Blocked (' + st.blocked.length + ')'),
        h('table', {}, h('tbody', {}, st.blocked.map((r) => h('tr', { class: 'blocked' },
          h('td', {}, h('b', {}, r.course.displayCode)), h('td', {}, r.course.name),
          h('td', {}, C.formatMissing(r.missingGroups, r.missingAll)), h('td', { class: 'num' }, r.course.credits + ' cr')))))));
    }

    function slotsCard(st) {
      if (!st.slots.length) return null;
      return h('div', { class: 'card' }, h('h2', {}, 'Elective slots'),
        st.slots.map((s) => h('div', { class: 'slot' },
          h('div', { class: 'row' }, h('b', {}, s.name), h('span', { class: 'muted' }, s.slotType + ' · ' + s.filled + ' / ' + s.total + ' credits' + (s.courses.length ? ' (' + s.courses.join(', ') + ')' : ''))),
          h('div', { class: 'bar' }, h('span', { style: 'width:' + (s.total ? (s.filled / s.total) * 100 : 0) + '%' })))),
        h('p', { class: 'muted' }, 'Language slots are filled by passed courses from the electives table below; other-department slots by any passed course that is not part of this program.'));
    }

    function courseRow(r, hlSet) {
      const c = r.course;
      const e = entryOf(c.code);
      const failed = e && (e.invalid || e.grade != null) && r.status !== 'passed';
      // Passed through an equivalent code: the checkbox reflects the status, and unchecking clears that pass.
      const via = r.status === 'passed' && !e ? doc().completed.filter((x) => ctx.equivalent(x.code, c.code)).map((x) => x.code) : [];
      const byExam = r.status === 'passed' && !e ? examIdsFor(c.code) : [];
      return h('tr', { class: r.status + (vs.highlight === c.code || hlSet.has(c.code) ? ' hl' : '') },
        h('td', {}, h('input', { type: 'checkbox', checked: r.status === 'passed', 'aria-label': 'Passed ' + c.displayCode, onchange: (ev) => setPassed(c.code, ev.target.checked) })),
        h('td', {}, h('b', {}, c.displayCode)),
        h('td', {}, c.name, r.status === 'blocked' ? h('div', { class: 'muted' }, C.formatMissing(r.missingGroups, r.missingAll)) : null,
          via.length ? h('div', { class: 'muted' }, 'passed via ' + via.map(C.displayCode).join(', ')) : null,
          byExam.length ? h('div', { class: 'muted' }, 'credited by exam ' + byExam.join(', ')) : null,
          r.status === 'passed' && !r.credited ? h('div', { class: 'muted' }, 'credit counted on another course (shared equivalent)') : null),
        h('td', { class: 'num' }, c.credits),
        h('td', {}, h('input', { type: 'number', class: 'grade', min: 0, max: 100, placeholder: 'grade', value: e && e.grade != null ? e.grade : e && e.invalid && e.rawGrade != null ? e.rawGrade : '', 'aria-label': 'Grade ' + c.displayCode, onchange: (ev) => setGrade(c.code, ev.target.value) }),
          failed ? h('span', { class: 'badge bad', style: 'margin-left:.4rem' }, e.invalid ? 'invalid grade' : 'below ' + doc().passingGrade) : null),
        h('td', {}, h('span', { class: 'badge ' + (r.status === 'passed' ? 'ok' : r.status === 'available' ? 'medium' : 'terminal') }, r.status)),
        h('td', { class: 'hide-sm' }, r.score ? h('span', { class: 'badge ' + r.tier, title: 'unlocks ' + r.score }, r.score) : ''),
        h('td', {}, h('button', { class: 'btn', onclick: () => { vs.highlight = vs.highlight === c.code ? null : c.code; render(); } }, 'Unlocks')));
    }

    function pensumCard(st) {
      const hlSet = new Set(vs.highlight ? C.descendantsOf(ctx, store.current, vs.highlight) : []);
      const groups = new Map();
      for (const r of st.rows) {
        const k = r.course.kind === 'elective' ? 'Electives' : typeof r.course.semester === 'number' ? 'Semester ' + r.course.semester : 'Thesis';
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(r);
      }
      const order = (k) => (k === 'Electives' ? 98 : k === 'Thesis' ? 99 : Number(k.split(' ')[1]));
      return h('div', { class: 'card' }, h('h2', {}, 'Full pensum'),
        [...groups.keys()].sort((a, b) => order(a) - order(b)).map((k) => h('details', { open: k !== 'Electives' },
          h('summary', {}, k + ' (' + groups.get(k).filter((r) => r.status === 'passed').length + ' / ' + groups.get(k).length + ' passed)'),
          h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Done'), h('th', {}, 'Code'), h('th', {}, 'Course'), h('th', { class: 'num' }, 'Cr'), h('th', {}, 'Grade'), h('th', {}, 'Status'), h('th', { class: 'hide-sm' }, 'Unlocks'), h('th', {}, ''))),
            h('tbody', {}, groups.get(k).map((r) => courseRow(r, hlSet)))))));
    }

    function warningsCard() {
      const w = program().courses.filter((c) => c.warnings && c.warnings.length);
      if (!w.length) return null;
      return h('details', { class: 'muted' }, h('summary', {}, 'Data notes (' + w.length + ')'),
        h('ul', {}, w.map((c) => h('li', {}, c.displayCode + ' (prerequisites "' + c.prereqRaw + '"): ' + c.warnings.join('; ')))));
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
