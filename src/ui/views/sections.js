/*
 * Pensum Comparator UI / views / sections: the "Sections" view (load a sections JSON, choose
 * sections, conflicts, weekly grid, export plan). Owner: shared.
 * Registers itself with PensumUI.registerView (order 40).
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI;
  const { h, msgBox, download, readFile } = UI;

  function sectionsView(ui) {
    // Bind the names the original single-file UI used, so the view code below is unchanged.
    const C = ui.C;
    const ctx = ui.core; // core context (equivalence, programs)
    const PROGRAMS = ctx.programs;
    const store = ui.state.store;
    const state = ui.state; // shared: message, sectionsRaw
    const doc = ui.doc, program = ui.program, status = ui.status;
    const commit = () => ui.update(() => {});
    const render = () => ui.render();
    const vs = ui.viewState('sections', { showAllSections: false, sectionsMsg: null });
    const saveStore = () => ui.update(() => {}, { render: false });

    function sectionsData() { return ui.state.sectionsRaw ? C.normalizeSections(ui.state.sectionsRaw) : null; }

    function sectionsTab() {
      const data = sectionsData();
      const d = doc();
      const st = status();
      const body = [h('div', { class: 'msg' }, 'Section offerings are loaded from a generic JSON file (schema ' + C.SECTIONS_SCHEMA + '). A converter for the real UASD offering will come later.')];
      body.push(h('div', { class: 'card' }, h('h2', {}, 'Load sections'), sectionsLoader(), msgBox(vs.sectionsMsg),
        data ? h('p', { class: 'muted' }, data.sections.length + ' valid sections' + (data.term ? ' for ' + data.term : '') + (data.errors.length ? ', ' + data.errors.length + ' rows with errors' : '') + '.') : null,
        data && data.errors.length ? h('details', {}, h('summary', {}, 'Row errors'), h('ul', {}, data.errors.slice(0, 50).map((e) => h('li', {}, (e.row == null ? '' : 'Row ' + e.row + ': ') + e.message)))) : null));
      if (!data || !data.sections.length) return h('div', {}, body);

      const avail = new Map(st.available.map((r) => [r.code, r]));
      const interested = new Set(d.interested);
      const rowFor = (code) => st.rows.find((r) => ctx.equivalent(r.code, code));
      const visible = data.sections.filter((s) => {
        if (vs.showAllSections) return true;
        const r = rowFor(s.courseCode);
        return r && avail.has(r.code) && interested.has(r.code);
      });
      const byCourse = new Map();
      for (const s of visible) (byCourse.get(s.courseCode) || byCourse.set(s.courseCode, []).get(s.courseCode)).push(s);

      const chosenIds = new Set(d.plan.sections.map((p) => C.normCode(p.courseCode) + '-' + p.section));
      const chosen = data.sections.filter((s) => chosenIds.has(s.id));
      const conflicts = C.detectConflicts(chosen);
      const conflictIds = new Set(conflicts.flatMap((c) => [c.a, c.b]));
      const credits = C.planCredits(ctx, chosen);

      body.push(h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { style: 'margin:0' }, 'Choose sections'),
        h('label', {}, h('input', { type: 'checkbox', checked: vs.showAllSections, onchange: (e) => { vs.showAllSections = e.target.checked; render(); } }), ' Show all courses (not just interested + available)')),
        !byCourse.size ? h('p', {}, 'No sections match your interested + available courses. Star courses in the Plan tab, or show all courses.') : null,
        [...byCourse.entries()].map(([code, list]) => {
          const info = ctx.courseInfo(code);
          return h('div', {}, h('div', { class: 'tier-title' }, C.displayCode(code) + (info ? ' ' + info.name + ' (' + info.credits + ' cr)' : ' (unknown course)')),
            list.map((s) => h('div', { class: 'sec' + (chosenIds.has(s.id) ? ' chosen' : '') },
              h('button', { class: 'btn' + (chosenIds.has(s.id) ? ' primary' : ''), onclick: () => toggleSection(s) }, chosenIds.has(s.id) ? 'Chosen' : 'Choose'),
              h('b', {}, 'Sec ' + s.section), h('span', {}, s.meetings.map((m) => m.day + ' ' + m.start + '-' + m.end).join(', ')),
              h('span', { class: 'muted' }, [s.professor, s.campus, s.modality, s.capacity != null ? 'cap ' + s.capacity : '', s.nrc ? 'NRC ' + s.nrc : ''].filter(Boolean).join(' · ')))));
        })));

      body.push(h('div', { class: 'card' }, h('h2', {}, 'Weekly plan'),
        h('div', { class: 'row' }, h('span', { class: 'badge ' + (conflicts.length ? 'bad' : 'ok') }, conflicts.length ? conflicts.length + ' conflict(s)' : 'No conflicts'),
          h('b', {}, credits.credits + ' credits'), h('span', { class: 'muted' }, chosen.length + ' section(s)' + (credits.unknown.length ? ', unknown credits for ' + credits.unknown.join(', ') : '')),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn', onclick: () => { d.plan.term = data.term || d.plan.term; saveStore(); download('plan-' + store.current + '.json', d); } }, 'Export plan')),
        conflicts.length ? h('ul', {}, conflicts.map((c) => h('li', {}, c.courseA + ' and ' + c.courseB + ' overlap on ' + c.day + ' ' + c.start + '-' + c.end))) : null,
        weekGrid(chosen, conflictIds),
        d.plan.sections.length !== chosen.length ? h('p', { class: 'muted' }, (d.plan.sections.length - chosen.length) + ' saved section(s) are not in the loaded file.') : null));
      return h('div', {}, body);
    }

    function toggleSection(s) {
      const d = doc();
      const key = (p) => C.normCode(p.courseCode) + '-' + p.section;
      const was = d.plan.sections.some((p) => key(p) === s.id);
      // at most one section per course (including equivalent course codes)
      d.plan.sections = d.plan.sections.filter((p) => !ctx.equivalent(p.courseCode, s.courseCode));
      if (!was) d.plan.sections.push({ courseCode: s.courseCode, section: s.section });
      const data = sectionsData();
      if (data && data.term) d.plan.term = data.term;
      commit();
    }

    function sectionsLoader() {
      const ta = h('textarea', { 'aria-label': 'Sections JSON', placeholder: 'Paste sections JSON here' });
      const load = (text) => {
        const r = C.normalizeSections(text);
        if (!r.sections.length && r.errors.length) { vs.sectionsMsg = { kind: 'bad', text: 'Could not load sections.', list: r.errors.map((e) => e.message) }; return render(); }
        try { ui.state.sectionsRaw = JSON.parse(text); } catch (_) { return; }
        vs.sectionsMsg = { kind: r.errors.length ? '' : 'ok', text: 'Loaded ' + r.sections.length + ' sections.', list: [...r.warnings, ...r.errors.map((e) => 'Row ' + e.row + ': ' + e.message)] };
        commit(); // persists the loaded sections too
      };
      return h('div', {},
        h('div', { class: 'row' }, h('input', { type: 'file', 'aria-label': 'Sections file', accept: '.json,application/json', onchange: async (e) => { if (e.target.files[0]) load(await readFile(e.target.files[0])); } }),
          ui.state.sectionsRaw ? h('button', { class: 'btn danger', onclick: () => { ui.state.sectionsRaw = null; vs.sectionsMsg = null; commit(); } }, 'Clear loaded sections') : null),
        ta, h('div', { style: 'margin-top:.5rem' }, h('button', { class: 'btn primary', onclick: () => load(ta.value) }, 'Load pasted JSON')));
    }

    function weekGrid(chosen, conflictIds) {
      if (!chosen.length) return h('p', { class: 'muted' }, 'Choose sections to see your week.');
      const toMin = (t) => { const [a, b] = t.split(':').map(Number); return a * 60 + b; };
      const meetings = chosen.flatMap((s) => s.meetings.map((m) => ({ s, m })));
      if (!meetings.length) return h('p', { class: 'muted' }, 'The chosen sections have no meeting times (for example online sections), so there is nothing to draw.');
      const days = C.DAYS.filter((dd) => dd !== 'DO' || meetings.some((x) => x.m.day === 'DO'));
      const first = Math.floor(Math.min(...meetings.map((x) => toMin(x.m.start))) / 60);
      const last = Math.ceil(Math.max(...meetings.map((x) => toMin(x.m.end))) / 60);
      const PX = 44;
      const height = (last - first) * PX;
      const hoursCol = h('div', { class: 'hours', style: 'height:' + height + 'px' }, Array.from({ length: last - first }, (_, i) => h('span', { style: 'top:' + i * PX + 'px' }, String(first + i).padStart(2, '0') + ':00')));
      const cols = days.map((day) => h('div', { class: 'col', style: 'height:' + height + 'px' },
        Array.from({ length: last - first }, (_, i) => h('div', { class: 'hour', style: 'top:' + i * PX + 'px' })),
        meetings.filter((x) => x.m.day === day).map((x) => {
          const top = ((toMin(x.m.start) - first * 60) / 60) * PX;
          const hh = ((toMin(x.m.end) - toMin(x.m.start)) / 60) * PX;
          return h('div', { class: 'block' + (conflictIds.has(x.s.id) ? ' conflict' : ''), style: 'top:' + top + 'px;height:' + hh + 'px', title: x.s.id + ' ' + x.m.start + '-' + x.m.end + (x.m.room ? ' ' + x.m.room : '') },
            h('b', {}, C.displayCode(x.s.courseCode) + '-' + x.s.section), h('div', {}, x.m.start + '-' + x.m.end), x.m.room ? h('div', {}, x.m.room) : null);
        })));
      return h('div', { class: 'grid-wrap', style: '--cols:' + days.length },
        h('div', { class: 'head' }, ''), days.map((dd) => h('div', { class: 'head' }, dd)), hoursCol, cols);
    }


    return sectionsTab();
  }

  UI.registerView({ id: 'sections', label: 'Sections', order: 40, render: (mount, ui) => sectionsView(ui) });
})(globalThis);
