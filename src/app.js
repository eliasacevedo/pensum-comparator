/* Pensum Comparator UI. Plain JS, no dependencies. Needs PensumCore and PENSUM_DATA. */
(function () {
  'use strict';
  const C = window.PensumCore;
  const PROGRAMS = window.PENSUM_DATA;
  const ctx = C.buildContext(PROGRAMS);
  const STORE_KEY = 'pensum-comparator/progress@1';
  const SECTIONS_KEY = 'pensum-comparator/sections@1';
  const TIER_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', terminal: 'Terminal' };

  // ---------- tiny DOM helper ----------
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

  // ---------- persistence ----------
  // Loads and VALIDATES the saved store. A corrupted store never bricks the app: it is replaced
  // by an empty one, a raw copy is kept under a backup key, and a banner offers a reset.
  function loadStore() {
    let rawText = null;
    try { rawText = localStorage.getItem(STORE_KEY); } catch (_) { return { store: { current: PROGRAMS[0].id, docs: {} }, problems: ['Browser storage is unavailable: progress will not be saved.'] }; }
    if (rawText == null) return { store: { current: PROGRAMS[0].id, docs: {} }, problems: [] };
    let parsed;
    try { parsed = JSON.parse(rawText); } catch (_) { parsed = undefined; }
    const r = C.sanitizeStore(parsed, ctx, PROGRAMS[0].id);
    if (r.problems.length) { try { localStorage.setItem(STORE_KEY + '/corrupt-backup', rawText); } catch (_) { /* ignore */ } }
    return r;
  }
  function saveStore() { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); return true; } catch (_) { return false; } }
  function loadSections() { try { return JSON.parse(localStorage.getItem(SECTIONS_KEY) || 'null'); } catch (_) { return null; } }
  function saveSections() { try { localStorage.setItem(SECTIONS_KEY, JSON.stringify(state.sectionsRaw)); } catch (_) { /* ignore */ } }

  const loaded = loadStore();
  const store = loaded.store;
  const state = {
    banners: loaded.problems.length ? [{ id: 'storage', kind: 'bad', text: 'Some saved data was unreadable or invalid and was ignored or repaired (a raw copy was kept in browser storage).', list: loaded.problems, reset: true }] : [],
    tab: 'progress', highlight: null, showAllSections: false, showBlocked: false, message: null,
    sectionsRaw: loadSections(), sectionsMsg: null,
    conv: { sourceId: null, targetId: null, mode: 'current', record: null, recordName: '', passing: null, msg: null },
  };

  function doc(programId) {
    const id = programId || store.current;
    if (!store.docs[id]) store.docs[id] = C.emptyProgress(id, ctx.byId.get(id).university);
    return store.docs[id];
  }
  const program = () => ctx.byId.get(store.current);
  const status = () => C.programStatus(ctx, store.current, C.passedCodes(doc().completed, doc().passingGrade));
  function commit() {
    if (!saveStore() && !state.banners.some((b) => b.id === 'save')) state.banners.push({ id: 'save', kind: 'bad', text: 'Could not save to browser storage (full or disabled). Export your progress to keep it.' });
    render();
  }
  function resetSavedData() {
    for (const k of [STORE_KEY, SECTIONS_KEY]) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } }
    store.docs = {}; store.current = PROGRAMS[0].id; state.sectionsRaw = null; state.banners = []; render();
  }
  function bannerBox(b) {
    return h('div', { class: 'msg ' + (b.kind || ''), role: 'alert' }, b.text,
      b.list && b.list.length ? h('ul', {}, b.list.slice(0, 10).map((x) => h('li', {}, x))) : null,
      h('div', { class: 'row', style: 'margin-top:.4rem' },
        b.reset ? h('button', { class: 'btn danger', onclick: () => { if (confirm('Delete ALL saved progress and sections in this browser?')) resetSavedData(); } }, 'Reset saved data') : null,
        h('button', { class: 'btn', onclick: () => { state.banners = state.banners.filter((x) => x !== b); render(); } }, 'Dismiss')));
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
    return h('div', { class: 'msg ' + (m.kind || '') }, m.text, m.list && m.list.length ? h('ul', {}, m.list.slice(0, 20).map((x) => h('li', {}, x)), m.list.length > 20 ? h('li', {}, '... and ' + (m.list.length - 20) + ' more') : null) : null);
  }

  // ---------- progress editing ----------
  function entryOf(code) { return doc().completed.find((e) => e.code === code); }
  function setPassed(code, on) { C.setPassed(doc(), ctx, code, on); commit(); }
  function setGrade(code, value) {
    const r = C.setGrade(doc(), code, value);
    if (!r.ok) { state.message = { kind: 'bad', text: r.error }; return render(); }
    commit();
  }
  function toggleInterest(code) { C.toggleInterest(doc(), code); commit(); }

  // ---------- header + import dialog ----------
  function header() {
    const sel = h('select', { 'aria-label': 'Program', onchange: (e) => { store.current = e.target.value; state.highlight = null; state.message = null; commit(); } },
      PROGRAMS.map((p) => h('option', { value: p.id, selected: p.id === store.current }, p.name + ' (' + p.id + ')')));
    return h('header', { class: 'top' },
      h('h1', {}, 'Pensum Comparator'), sel, h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => importDialog() }, 'Import'),
      h('button', { class: 'btn', onclick: () => download('progress-' + store.current + '.json', doc()) }, 'Export'),
      h('button', { class: 'btn danger', onclick: () => { if (confirm('Reset all progress for ' + program().name + '?')) { store.docs[store.current] = C.emptyProgress(store.current, program().university); state.message = null; commit(); } } }, 'Reset'));
  }

  function importDialog() {
    const ta = h('textarea', { placeholder: 'Paste progress JSON, or one course per line: CODE [grade]\nIDI0230 85\nFIL-0110\nMAT0140, 90' });
    const replace = h('input', { type: 'checkbox' });
    const out = h('div');
    const dlg = h('dialog', {},
      h('h3', {}, 'Import progress'),
      h('p', { class: 'muted' }, 'Choose a progress JSON file, or paste JSON / a list of courses. A progress file is merged into the saved progress of its program (the higher grade wins on conflicts).'),
      h('input', { type: 'file', accept: '.json,application/json,text/plain', onchange: async (e) => { if (e.target.files[0]) ta.value = await readFile(e.target.files[0]); } }),
      ta,
      h('label', { class: 'muted', style: 'display:block;margin-top:.5rem' }, replace, ' Replace the saved progress of that program instead of merging (asks for confirmation)'),
      out,
      h('div', { class: 'row', style: 'margin-top:.75rem' },
        h('button', { class: 'btn primary', onclick: () => { const r = doImport(ta.value, replace.checked); if (r) { dlg.close(); dlg.remove(); } else out.replaceChildren(msgBox(state.message)); } }, 'Import'),
        h('button', { class: 'btn', onclick: () => { dlg.close(); dlg.remove(); } }, 'Cancel')));
    document.body.appendChild(dlg);
    dlg.showModal();
  }

  function doImport(text, replaceExisting) {
    const t = text.trim();
    if (!t) { state.message = { kind: 'bad', text: 'Nothing to import.' }; return false; }
    if (t.startsWith('{')) {
      const r = C.parseProgress(t, ctx);
      if (!r.ok) { state.message = { kind: 'bad', text: r.error }; return false; }
      const p = r.progress;
      const known = p.programId && ctx.byId.has(p.programId);
      const target = known ? p.programId : store.current;
      const existing = store.docs[target];
      const hasData = existing && (existing.completed.length || existing.interested.length || existing.plan.sections.length);
      if (replaceExisting && hasData && !confirm('Replace ALL saved progress for ' + ctx.byId.get(target).name + ' with the imported file? This cannot be undone.')) {
        state.message = { kind: 'bad', text: 'Import cancelled; nothing was changed.' }; return false;
      }
      const base = replaceExisting || !existing ? C.emptyProgress(target, p.university) : existing;
      store.docs[target] = C.mergeProgress(base, p);
      store.docs[target].programId = target;
      if (replaceExisting || !existing) store.docs[target].passingGrade = p.passingGrade;
      store.current = target;
      const list = [...r.warnings, ...(known || !p.programId ? [] : ['The file is for unknown program "' + p.programId + '"; it was imported into the current program.']), ...(r.unknownCodes.length ? ['Unknown codes (kept): ' + r.unknownCodes.join(', ')] : [])];
      state.message = { kind: list.length ? '' : 'ok', text: (replaceExisting ? 'Replaced progress of ' : 'Merged ' + p.completed.length + ' completed courses into ') + ctx.byId.get(target).name + '.', list };
    } else {
      const r = C.parsePaste(t);
      const d = doc();
      for (const e of r.entries) { d.completed = d.completed.filter((x) => x.code !== e.code); d.completed.push(e); }
      const unknown = r.entries.filter((e) => !ctx.isKnownCode(e.code)).map((e) => e.code);
      const list = [...r.errors.map((e) => 'Line ' + e.line + ': ' + e.message), ...(unknown.length ? ['Unknown codes (kept): ' + unknown.join(', ')] : [])];
      if (!r.entries.length) { state.message = { kind: 'bad', text: 'No valid lines found.', list }; return false; }
      state.message = { kind: list.length ? '' : 'ok', text: 'Imported ' + r.entries.length + ' entries.', list };
    }
    commit();
    return true;
  }

  // ---------- Progress tab ----------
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
      h('table', {}, h('tbody', {}, byTier[t].map((r) => h('tr', { class: 'clickable' + (state.highlight === r.code ? ' hl' : ''), onclick: (e) => { if (e.target.closest('button')) return; state.highlight = state.highlight === r.code ? null : r.code; render(); } },
        h('td', {}, h('button', { class: 'star' + (d.interested.includes(r.code) ? ' on' : ''), title: 'Mark as interested', 'aria-label': 'Toggle interested for ' + r.code, onclick: () => toggleInterest(r.code) }, d.interested.includes(r.code) ? '★' : '☆')),
        h('td', {}, h('b', {}, r.course.displayCode)),
        h('td', {}, r.course.name),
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
    if (!state.highlight) return null;
    const desc = C.descendantsOf(ctx, store.current, state.highlight);
    const names = desc.map((c) => { const r = st.rows.find((x) => x.code === c); return r ? r.course.displayCode + ' ' + r.course.name : c; });
    return h('div', { class: 'msg ok' }, state.highlight + ' unlocks ' + desc.length + ' course(s):', h('ul', {}, names.map((n) => h('li', {}, n))));
  }

  function blockedCard(st) {
    return h('div', { class: 'card' }, h('details', { open: state.showBlocked, ontoggle: (e) => { state.showBlocked = e.target.open; } },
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
    return h('tr', { class: r.status + (state.highlight === c.code || hlSet.has(c.code) ? ' hl' : '') },
      h('td', {}, h('input', { type: 'checkbox', checked: r.status === 'passed', 'aria-label': 'Passed ' + c.displayCode, onchange: (ev) => setPassed(c.code, ev.target.checked) })),
      h('td', {}, h('b', {}, c.displayCode)),
      h('td', {}, c.name, r.status === 'blocked' ? h('div', { class: 'muted' }, C.formatMissing(r.missingGroups, r.missingAll)) : null,
        via.length ? h('div', { class: 'muted' }, 'passed via ' + via.map(C.displayCode).join(', ')) : null,
        r.status === 'passed' && !r.credited ? h('div', { class: 'muted' }, 'credit counted on another course (shared equivalent)') : null),
      h('td', { class: 'num' }, c.credits),
      h('td', {}, h('input', { type: 'number', class: 'grade', min: 0, max: 100, placeholder: 'grade', value: e && e.grade != null ? e.grade : e && e.invalid && e.rawGrade != null ? e.rawGrade : '', 'aria-label': 'Grade ' + c.displayCode, onchange: (ev) => setGrade(c.code, ev.target.value) }),
        failed ? h('span', { class: 'badge bad', style: 'margin-left:.4rem' }, e.invalid ? 'invalid grade' : 'below ' + doc().passingGrade) : null),
      h('td', {}, h('span', { class: 'badge ' + (r.status === 'passed' ? 'ok' : r.status === 'available' ? 'medium' : 'terminal') }, r.status)),
      h('td', { class: 'hide-sm' }, r.score ? h('span', { class: 'badge ' + r.tier, title: 'unlocks ' + r.score }, r.score) : ''),
      h('td', {}, h('button', { class: 'btn', onclick: () => { state.highlight = state.highlight === c.code ? null : c.code; render(); } }, 'Unlocks')));
  }

  function pensumCard(st) {
    const hlSet = new Set(state.highlight ? C.descendantsOf(ctx, store.current, state.highlight) : []);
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
    return h('div', {}, msgBox(state.message), summaryCard(st), availableCard(st), blockedCard(st), slotsCard(st), pensumCard(st), warningsCard());
  }

  // ---------- Sections tab ----------
  function sectionsData() { return state.sectionsRaw ? C.normalizeSections(state.sectionsRaw) : null; }

  function sectionsTab() {
    const data = sectionsData();
    const d = doc();
    const st = status();
    const body = [h('div', { class: 'msg' }, 'Section offerings are loaded from a generic JSON file (schema ' + C.SECTIONS_SCHEMA + '). A converter for the real UASD offering will come later.')];
    body.push(h('div', { class: 'card' }, h('h2', {}, 'Load sections'), sectionsLoader(), msgBox(state.sectionsMsg),
      data ? h('p', { class: 'muted' }, data.sections.length + ' valid sections' + (data.term ? ' for ' + data.term : '') + (data.errors.length ? ', ' + data.errors.length + ' rows with errors' : '') + '.') : null,
      data && data.errors.length ? h('details', {}, h('summary', {}, 'Row errors'), h('ul', {}, data.errors.slice(0, 50).map((e) => h('li', {}, (e.row == null ? '' : 'Row ' + e.row + ': ') + e.message)))) : null));
    if (!data || !data.sections.length) return h('div', {}, body);

    const avail = new Map(st.available.map((r) => [r.code, r]));
    const interested = new Set(d.interested);
    const rowFor = (code) => st.rows.find((r) => ctx.equivalent(r.code, code));
    const visible = data.sections.filter((s) => {
      if (state.showAllSections) return true;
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
      h('label', {}, h('input', { type: 'checkbox', checked: state.showAllSections, onchange: (e) => { state.showAllSections = e.target.checked; render(); } }), ' Show all courses (not just interested + available)')),
      !byCourse.size ? h('p', {}, 'No sections match your interested + available courses. Star courses in the Progress tab, or show all courses.') : null,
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
    const ta = h('textarea', { placeholder: 'Paste sections JSON here' });
    const load = (text) => {
      const r = C.normalizeSections(text);
      if (!r.sections.length && r.errors.length) { state.sectionsMsg = { kind: 'bad', text: 'Could not load sections.', list: r.errors.map((e) => e.message) }; return render(); }
      try { state.sectionsRaw = JSON.parse(text); } catch (_) { return; }
      state.sectionsMsg = { kind: r.errors.length ? '' : 'ok', text: 'Loaded ' + r.sections.length + ' sections.', list: [...r.warnings, ...r.errors.map((e) => 'Row ' + e.row + ': ' + e.message)] };
      saveSections(); render();
    };
    return h('div', {},
      h('div', { class: 'row' }, h('input', { type: 'file', accept: '.json,application/json', onchange: async (e) => { if (e.target.files[0]) load(await readFile(e.target.files[0])); } }),
        state.sectionsRaw ? h('button', { class: 'btn danger', onclick: () => { state.sectionsRaw = null; state.sectionsMsg = null; try { localStorage.removeItem(SECTIONS_KEY); } catch (_) { /* ignore */ } render(); } }, 'Clear loaded sections') : null),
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

  // ---------- Convalidation tab ----------
  function convalidationTab() {
    const cv = state.conv;
    if (!cv.sourceId || !ctx.byId.has(cv.sourceId)) cv.sourceId = store.current;
    if (!cv.targetId || !ctx.byId.has(cv.targetId)) cv.targetId = (PROGRAMS.find((p) => p.id !== cv.sourceId) || PROGRAMS[0]).id;
    const progSel = (value, onchange, label) => h('label', {}, label + ' ', h('select', { onchange }, PROGRAMS.map((p) => h('option', { value: p.id, selected: p.id === value }, p.name + ' (' + p.id + ')'))));
    const sourceDoc = store.docs[cv.sourceId] || C.emptyProgress(cv.sourceId, 'UASD');
    const record = cv.mode === 'import' && cv.record ? cv.record : sourceDoc;
    const passing = cv.passing != null ? cv.passing : (record.passingGrade != null ? record.passingGrade : 70);
    const ta = h('textarea', { placeholder: 'Paste a grade record (progress JSON) or lines: CODE [grade]' });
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
        h('input', { type: 'file', accept: '.json,application/json,text/plain', onchange: async (e) => { if (e.target.files[0]) loadRecord(await readFile(e.target.files[0])); } }), ta,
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

  // ---------- shell ----------
  function render() {
    const root = document.getElementById('app');
    const scroll = window.scrollY;
    const tabs = [['progress', 'Progress'], ['sections', 'Sections'], ['convalidation', 'Convalidation']];
    let view;
    try {
      view = state.tab === 'progress' ? progressTab() : state.tab === 'sections' ? sectionsTab() : convalidationTab();
    } catch (err) {
      // Never leave a blank page: show the error and a way out.
      view = h('div', { class: 'msg bad', role: 'alert' }, 'This view could not be displayed (' + (err && err.message) + '). Your saved data may be damaged.',
        h('div', { class: 'row', style: 'margin-top:.4rem' }, h('button', { class: 'btn danger', onclick: () => { if (confirm('Delete ALL saved progress and sections in this browser?')) resetSavedData(); } }, 'Reset saved data')));
    }
    root.replaceChildren(header(),
      h('main', {}, state.banners.map(bannerBox), h('nav', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': state.tab === id ? 'true' : 'false', onclick: () => { state.tab = id; render(); } }, label))), view));
    window.scrollTo(0, scroll);
  }

  window.PensumApp = { state, store, render };
  render();
})();
