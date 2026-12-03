/*
 * Pensum Comparator UI / exams: the "Exams" view (order 45) plus the Data actions
 * "Import exam definitions" / "Export exam definitions". Owner: T9u.
 *
 * Two sources of definitions, merged by id (mirrors the programs module):
 *  - built-in OFFICIAL ones: window.PENSUM_EXAMS, inlined by the build from data/<university>/exams.json.
 *    Read-only: they cannot be deleted, only hidden per program (localStorage 'pc/v2/exams.hidden',
 *    { [programId]: [examId] }) or overridden by a user definition with the same id ("Restore official"
 *    removes the override).
 *  - USER-DEFINED ones in localStorage under 'pc/v2/exams' ({ schema: 'pensum-comparator/exams@1', exams }).
 * Passed exams are stored in the progress doc (doc.exams) through ctx.update. Hidden exams stay in
 * the registry, so a record that references one keeps granting its courses.
 *
 * PensumUI.exams = { KEY, HIDDEN_KEY, load(), save(userList), list() (user definitions), set(userList),
 *   all() (merged), builtins(), isBuiltinId(id), configure({builtins}), hidden(programId),
 *   setHidden(programId, examId, hide) -> boolean, restore(examId) -> boolean }
 * Loading registers the merged definitions with PensumCore.setExamDefs so core helpers see them.
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const C = root.PensumCore;
  const { h, msgBox, download, readFile } = UI;
  const KEY = 'pc/v2/exams';
  const HIDDEN_KEY = 'pc/v2/exams.hidden';

  let cache = null;
  let problems = [];
  let builtinList = null;
  function loadBuiltins(raw) {
    const src = raw !== undefined ? raw : root.PENSUM_EXAMS;
    builtinList = C.validateExams(Array.isArray(src) ? src : []).exams;
  }
  const builtins = () => { if (!builtinList) loadBuiltins(); return builtinList; };
  const isBuiltinId = (id) => builtins().some((e) => e.id === id);
  /** Built-ins with user definitions overriding by id, then the user-only ones. */
  function merged(user) {
    const byId = new Map((user || []).map((e) => [e.id, e]));
    return [...builtins().map((e) => byId.get(e.id) || e), ...(user || []).filter((e) => !isBuiltinId(e.id))];
  }
  /** Registers the merged definitions; only built-ins that no user definition replaced may count as internal exams. */
  function register(userList) {
    const overridden = new Set((userList || []).map((e) => e.id));
    C.setExamDefs(merged(userList), { trustedIds: builtins().map((e) => e.id).filter((id) => !overridden.has(id)) });
  }
  function readHidden() {
    try {
      const o = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (_) { return {}; }
  }
  const hidden = (programId) => (Array.isArray(readHidden()[programId]) ? readHidden()[programId] : []).filter(isBuiltinId);
  /** Only built-in exams can be hidden (user-defined ones are deleted instead). False when storage refused. */
  function setHidden(programId, examId, hide) {
    if (!isBuiltinId(examId)) return false;
    const all = readHidden();
    const ids = new Set(hidden(programId));
    if (hide) ids.add(examId); else ids.delete(examId);
    if (ids.size) all[programId] = [...ids]; else delete all[programId];
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(all)); return true; } catch (_) { return false; }
  }
  const FAIL_BANNER = { id: 'exams-save', kind: 'bad', text: 'Could not save exam definitions to browser storage (full or disabled). They are kept for this session only: export them (Data > Export exam definitions) to keep them.' };
  /** True when a raw copy of exactly this text is already kept: load() runs on every boot, so copy each distinct text once. */
  function hasInvalidCopy(text) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(KEY + '.invalid-') && localStorage.getItem(k) === text) return true;
      }
    } catch (_) { /* treat as no copy */ }
    return false;
  }
  /**
   * Reads the stored definitions. Anything that is dropped (bad JSON, invalid definitions) is reported in
   * `UI.exams.problems`, and a raw copy of the stored text is kept under <KEY>.invalid-<ts> before a later
   * save() can overwrite it.
   */
  function load() {
    problems = [];
    let text = null;
    try { text = localStorage.getItem(KEY); } catch (_) { text = null; }
    let list = [];
    if (text != null) {
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (_) { parsed = undefined; }
      if (parsed && Array.isArray(parsed.exams)) {
        const v = C.validateExams(parsed.exams);
        list = v.exams;
        if (v.errors.length) problems.push('Some saved exam definitions were invalid and ignored.', ...v.errors);
      } else if (parsed !== null) problems.push('Saved exam definitions were unreadable and ignored.');
      if (problems.length && !hasInvalidCopy(text)) { try { localStorage.setItem(KEY + '.invalid-' + Date.now(), text); } catch (_) { /* best effort */ } }
    }
    cache = list; register(list);
    return list;
  }
  /** Returns false when storage refused the write (the definitions stay active in memory). */
  function save(list) {
    cache = C.validateExams(list).exams; register(cache);
    try { localStorage.setItem(KEY, JSON.stringify(C.serializeExams(cache))); return true; } catch (_) { return false; }
  }
  const list = () => (cache || load());
  /** Drops a user override so the official definition shows again. */
  const restore = (examId) => isBuiltinId(examId) && save(list().filter((e) => e.id !== examId));
  const all = () => merged(list());
  function configure(opts) {
    if (opts && 'builtins' in opts) { loadBuiltins(opts.builtins); register(list()); }
  }
  UI.exams = { KEY, HIDDEN_KEY, load, save, list, set: save, all, builtins, isBuiltinId, configure, hidden, setHidden, restore, get problems() { return problems; }, FAIL_BANNER };

  const SOURCE_LABEL = { official: 'Official', 'student-reported': 'Student-reported', user: 'Mine' };
  const SOURCE_CLASS = { official: 'ok', 'student-reported': 'high', user: 'medium' };
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'exam';

  function examsView(ui) {
    const ctx = ui.core;
    const program = ui.program();
    const doc = ui.doc();
    const userDefs = list();
    const defs = all();
    const st = ui.viewState('exams', { editing: null, draft: null, msg: null });
    const refresh = () => ui.update(() => {}, { persist: false });
    // save + tell the user when storage refused (otherwise the definition silently vanishes on reload)
    const persist = (next) => { const ok = save(next); if (ok) ui.removeBanner('exams-save'); else ui.addBanner(FAIL_BANNER); return ok; };
    const hiddenIds = new Set(hidden(program.id));
    const applicable = defs.filter((e) => C.examAppliesTo(e, program.id) && !hiddenIds.has(e.id));
    const hiddenApplicable = defs.filter((e) => C.examAppliesTo(e, program.id) && hiddenIds.has(e.id));
    const others = defs.filter((e) => !C.examAppliesTo(e, program.id));
    const states = C.examStates(doc, defs);
    const byId = new Map(defs.map((e) => [e.id, e]));
    const examName = (id) => (byId.get(id) || {}).name || id;
    const isOverride = (e) => isBuiltinId(e.id) && userDefs.some((u) => u.id === e.id);
    const passedRec = (id) => (doc.exams || []).find((r) => r.examId === id);
    const courseLabel = (code) => {
      const c = ctx.courseInfo(code);
      return C.displayCode(code) + (c ? ' ' + c.name : '');
    };

    // ---- summary of what passed exams do ----
    const sim = C.statusWithExams(ctx, program.id, doc, defs);
    const limits = C.examLimits(program, doc, defs, sim.entries, ctx);

    // ---- cards ----
    function sourceBadge(e) {
      return h('span', { class: 'badge ' + SOURCE_CLASS[e.source.kind], title: e.source.note || '' }, SOURCE_LABEL[e.source.kind]);
    }
    const when = (item, today) => (C.isPast(item, today) ? h('span', { class: 'badge medium' }, 'Past') : h('span', { class: 'badge ok' }, 'Upcoming'));
    const money = (f) => f.amount + (f.currency ? ' ' + f.currency : '') + (f.per ? ' per ' + f.per : '');
    function grantsText(e) {
      const fixed = e.grants.map((g) => C.displayCode(g.code));
      const bands = e.levelRule ? e.levelRule.bands.map((b) => 'score ' + b.min + (b.max != null ? '-' + b.max : '+') + ': ' + (b.grants.map(C.displayCode).join(', ') || 'nothing')) : [];
      return [fixed.length ? 'Exempts ' + fixed.join(', ') : null, ...bands].filter(Boolean);
    }
    function passForm(e, rec) {
      const date = h('input', { type: 'date', value: (rec && rec.passedAt) || '', 'aria-label': 'Date passed' });
      const top = C.examMaxScore(e);
      const score = h('input', { type: 'number', class: 'grade', min: 0, max: top, step: 'any', value: rec && rec.score != null ? rec.score : '', placeholder: e.minScore != null ? 'score (min ' + e.minScore + ')' : 'score', 'aria-label': 'Score (0 to ' + top + ')' });
      const need = (e.requiresExams || []).filter((id) => (states.get(id) || {}).state !== 'passed');
      const locked = need.length > 0;
      const save = () => {
        const raw = score.value.trim();
        const n = Number(raw);
        if (raw !== '' && !(Number.isFinite(n) && n >= 0 && n <= top)) { st.msg = { kind: 'bad', text: 'Enter the score as a number from 0 to ' + top + '.' }; return ui.render(); }
        if (e.minScore != null && raw !== '' && n < e.minScore) st.msg = { kind: '', text: 'Recorded as attempted: ' + n + ' is below the minimum ' + e.minScore + ', so "' + e.name + '" grants nothing and does not unlock the next exam.' };
        else if (e.minScore != null && raw === '') st.msg = { kind: '', text: 'Marked as passed without a score (score not recorded). Enter the score to confirm it reaches ' + e.minScore + '.' };
        else st.msg = null;
        ui.update(() => { C.setExamPassed(ui.doc(), e.id, { passedAt: date.value, score: raw }); });
      };
      return h('div', { class: 'row', style: 'margin-top:.5rem' },
        h('label', {}, 'Date ', date), h('label', {}, 'Score ', score),
        h('button', { class: 'btn primary', disabled: locked, title: locked ? 'Pass ' + need.map(examName).join(', ') + ' first.' : '', onclick: save }, rec ? 'Update' : 'Mark as passed'),
        rec ? h('button', { class: 'btn', onclick: () => ui.update(() => { C.clearExamPassed(ui.doc(), e.id); }) }, 'Unmark') : null);
    }
    function outcome(e, rec) {
      const mine = sim.entries.filter((x) => x.examId === e.id);
      const stt = states.get(e.id);
      if (rec && stt.state === 'attempted') return h('p', {}, h('b', {}, 'Attempted, not passed: '), 'score ' + stt.score + ' is below the minimum ' + stt.minScore + '. Nothing is granted.');
      if (rec && stt.state === 'locked') return h('p', {}, h('b', {}, 'Not granted: '), 'requires ' + stt.missing.map(examName).join(', ') + ' first.');
      if (rec) {
        const all = C.grantedCodes(e, rec).map((g) => g.code);
        const skipped = all.filter((c) => !mine.some((m) => ctx.equivalent(m.code, c)));
        return h('div', {},
          h('p', {}, h('b', {}, 'Granted: '), mine.length ? mine.map((m) => courseLabel(m.code)).join('; ') : 'nothing new', stt.scoreMissing ? ' (score not recorded)' : ''),
          skipped.length ? h('p', { class: 'muted' }, 'Not applied (already passed, outside this program or granted by another exam): ' + skipped.map(C.displayCode).join(', ')) : null);
      }
      const lockedBy = (e.requiresExams || []).filter((id) => (states.get(id) || {}).state !== 'passed');
      if (lockedBy.length) return h('p', { class: 'muted' }, 'Locked until you pass ' + lockedBy.map(examName).join(', ') + '.');
      if (e.levelRule && !e.grants.length) return h('p', { class: 'muted' }, 'Courses depend on your score; mark the exam as passed with a score to see them.');
      const probe = JSON.parse(JSON.stringify(doc));
      C.setExamPassed(probe, e.id, {});
      const r = C.statusWithExams(ctx, program.id, probe, defs);
      const had = new Set(sim.status.available.map((x) => x.code));
      const unlock = r.status.available.filter((x) => !had.has(x.code));
      return h('p', { class: 'muted' }, 'If passed: ' + (unlock.length ? 'makes available ' + unlock.map((x) => x.code).join(', ') : 'no new course becomes available') + '.');
    }
    function stateBadge(e, rec) {
      const stt = states.get(e.id);
      if (!rec) return (e.requiresExams || []).some((id) => (states.get(id) || {}).state !== 'passed') ? h('span', { class: 'badge medium' }, 'Locked') : null;
      const tail = (rec.passedAt ? ' ' + rec.passedAt : '') + (rec.score != null ? ' (score ' + rec.score + ')' : '');
      if (stt.state === 'attempted') return h('span', { class: 'badge bad' }, 'Attempted' + tail);
      if (stt.state === 'locked') return h('span', { class: 'badge bad' }, 'Not granted' + tail);
      return h('span', { class: 'badge ok' }, 'Passed' + tail);
    }
    /** Official-notice details: requirements block, fee, deadlines, sessions, contact, source. */
    function official(e) {
      const conflicts = C.enrollmentConflicts(e, doc);
      const elig = (e.eligibility && e.eligibility.notes) || [];
      const bits = [
        e.minScore != null ? h('li', {}, 'Minimum score: ' + e.minScore + ' points (below it the exam counts as attempted and grants nothing).') : null,
        e.fee ? h('li', {}, 'Fee: ' + money(e.fee) + '.') : null,
        e.contact && e.contact.email ? h('li', {}, 'Contact: ', h('a', { href: 'mailto:' + e.contact.email }, e.contact.email), e.contact.note ? ' (' + e.contact.note + ')' : '') : null,
        ...(e.deadlines || []).map((d) => h('li', {}, d.kind + ': ' + d.date + ' ', when(d), d.note ? h('div', { class: 'muted' }, d.note) : null)),
        ...(e.sessions || []).map((x) => h('li', {}, 'Session: ' + x.date + (x.time ? ' ' + x.time : '') + (x.place ? ', ' + x.place : '') + ' ', when(x))),
      ].filter(Boolean);
      return h('div', {},
        e.mappingConfidence === 'inferred' ? h('div', { class: 'msg' }, 'Course mapping is inferred, not official. ' + (e.mappingNote || 'Confirm with the issuing office.')) : null,
        conflicts.length ? h('div', { class: 'msg' }, 'The notice says you must not be enrolled in a level of that language, but your plan or interest list has ' + conflicts.map(C.displayCode).join(', ') + ' (advisory: the app cannot see your real enrollment).') : null,
        bits.length ? h('ul', {}, bits) : null,
        elig.length || e.requirements ? h('details', {}, h('summary', {}, e.source.kind === 'official' ? 'Requirements (from the official notice)' : 'Requirements'),
          h('blockquote', { lang: 'es', style: 'margin:.4rem 0 .4rem 1rem' },
            elig.length ? h('ul', {}, elig.map((t) => h('li', {}, t))) : null,
            e.requirements ? h('p', {}, e.requirements) : null)) : null,
        e.source.file ? h('p', { class: 'muted' }, 'Source image (not bundled in this page): ', h('a', { href: e.source.file, target: '_blank', rel: 'noopener noreferrer' }, h('code', {}, e.source.file)), e.source.verifiedAt ? ', verified ' + e.source.verifiedAt : '') : null);
    }
    function card(e) {
      const rec = passedRec(e.id);
      const builtin = isBuiltinId(e.id);
      const over = isOverride(e);
      // Notice details (fee, deadlines, sessions, contact, minimum score, eligibility notes) render through official(); a plain user exam keeps the one-line requirements.
      const hasNotice = e.minScore != null || !!e.fee || !!e.contact || (e.deadlines || []).length > 0 || (e.sessions || []).length > 0 || !!(e.eligibility && (e.eligibility.notes || []).length);
      const showNotice = e.source.kind === 'official' || hasNotice;
      return h('div', { class: 'card' },
        h('div', { class: 'row' }, h('h3', { style: 'margin:0' }, e.name), sourceBadge(e), over ? h('span', { class: 'badge medium' }, 'Edited copy') : null, stateBadge(e, rec)),
        h('ul', {}, grantsText(e).map((t) => h('li', {}, t))),
        e.requiresExams ? h('p', { class: 'muted' }, 'Requires first: ' + e.requiresExams.map((id) => examName(id) + ((states.get(id) || {}).state === 'passed' ? ' (passed)' : ' (not passed)')).join('; ')) : null,
        showNotice ? official(e) : null,
        !showNotice && e.requirements ? h('p', { class: 'muted' }, 'Requirements: ' + e.requirements) : null,
        e.maxAttempts ? h('p', { class: 'muted' }, 'Max attempts: ' + e.maxAttempts) : null,
        e.source.kind !== 'official' ? h('p', { class: 'muted' }, 'Not verified against an official source' + (e.source.note ? ': ' + e.source.note : '') + '.') : null,
        e.source.url ? h('p', {}, h('a', { href: e.source.url, target: '_blank', rel: 'noopener noreferrer' }, e.source.url)) : null,
        outcome(e, rec),
        passForm(e, rec),
        h('div', { class: 'row', style: 'margin-top:.5rem' },
          h('button', { class: 'btn', onclick: () => { st.editing = e.id; st.draft = draftFrom(e); st.msg = null; ui.render(); } }, builtin && !over ? 'Edit a copy' : 'Edit'),
          builtin ? h('button', { class: 'btn', onclick: () => { if (!setHidden(program.id, e.id, true)) st.msg = { kind: 'bad', text: 'Could not save the hidden state to browser storage.' }; refresh(); } }, 'Hide for ' + program.id) : null,
          over ? h('button', { class: 'btn', onclick: () => {
            if (!confirm('Restore the official definition of "' + e.name + '"? Your edited copy is discarded; passed records are kept.')) return;
            if (!restore(e.id)) st.msg = { kind: 'bad', text: 'Could not save to browser storage.' }; refresh();
          } }, 'Restore official') : null,
          !builtin ? h('button', { class: 'btn danger', onclick: () => {
            if (!confirm('Delete the exam definition "' + e.name + '"? Passed records that reference it stop granting courses.')) return;
            persist(userDefs.filter((x) => x.id !== e.id)); refresh();
          } }, 'Delete') : null));
    }
    /** Chains (1-2 -> 3-4 -> 5-6) of the applicable exams: roots first, following requiresExams. */
    function chains() {
      const ids = new Set(applicable.map((e) => e.id));
      const next = (e) => applicable.find((x) => (x.requiresExams || []).includes(e.id));
      const out = [];
      for (const root of applicable.filter((e) => !(e.requiresExams || []).some((id) => ids.has(id)) && next(e))) {
        const seq = [root];
        for (let n = next(root); n && !seq.includes(n); n = next(n)) seq.push(n);
        out.push(seq);
      }
      return out;
    }
    function chainCard() {
      const cs = chains();
      if (!cs.length) return null;
      const label = (e) => ({ none: 'not taken', passed: 'passed', attempted: 'attempted', locked: 'not granted' }[states.get(e.id).state]);
      return h('div', { class: 'card' }, h('h3', {}, 'Exam chains'),
        h('p', { class: 'muted' }, 'Each exam needs the previous one passed with the minimum score.'),
        cs.map((seq) => {
          const sug = seq.find((e) => states.get(e.id).state !== 'passed');
          return h('p', {}, seq.map((e, i) => [i ? ' \u2192 ' : '', h('span', { class: 'badge ' + (states.get(e.id).state === 'passed' ? 'ok' : states.get(e.id).state === 'none' && sug !== e ? 'medium' : states.get(e.id).state === 'none' ? 'high' : 'bad') }, e.name.replace(/ placement exam.*$/, '') + ': ' + label(e))]),
            sug ? h('span', { class: 'muted' }, '  Next in this chain: ' + sug.name + '.') : h('span', { class: 'muted' }, '  Chain complete.'));
        }));
    }
    function sessionsCard() {
      const withSessions = applicable.filter((e) => (e.sessions || []).length);
      if (!withSessions.length) return null;
      const up = C.upcomingSessions(withSessions);
      return h('div', { class: 'card' }, h('h3', {}, 'Exam dates'),
        up.length ? h('p', {}, 'Upcoming: ' + up.map((u) => u.exam.name.replace(/ placement exam.*$/, '') + ' ' + u.session.date + (u.session.time ? ' ' + u.session.time : '')).join('; ') + '.')
          : h('p', {}, 'No upcoming session is on file: the listed dates are all past. Watch for the next notice from the Escuela de Idiomas (see each exam for the contact email) and add its sessions to the definition.'));
    }

    // ---- form ----
    function draftFrom(e) {
      return {
        id: e ? e.id : null, name: e ? e.name : '',
        programs: e ? [...e.programIds] : [program.id],
        codes: e ? e.grants.map((g) => g.code) : [],
        extraCodes: '', bands: e && e.levelRule ? C.formatBandsText(e.levelRule) : '',
        requirements: e ? e.requirements || '' : '', maxAttempts: e && e.maxAttempts ? e.maxAttempts : '', minScore: e && e.minScore != null ? e.minScore : '', maxScore: e && e.maxScore != null ? e.maxScore : '',
        kind: e ? e.source.kind : 'user', url: e ? e.source.url || '' : '', note: e ? e.source.note || '' : '',
        credits: e ? Object.fromEntries(e.grants.filter((g) => g.credits != null).map((g) => [g.code, g.credits])) : {},
      };
    }
    function form() {
      const d = st.draft;
      const text = (key, label, attrs) => h('label', { style: 'display:block;margin:.4rem 0' }, label, h('br'), h('input', { type: 'text', style: 'width:100%', value: d[key], oninput: (ev) => { d[key] = ev.target.value; }, ...attrs }));
      const progBoxes = [{ id: '*', name: 'All programs' }, ...ctx.programs].map((p) => h('label', { style: 'margin-right:.8rem' },
        h('input', { type: 'checkbox', checked: d.programs.includes(p.id), onchange: (ev) => {
          if (ev.target.checked) d.programs = p.id === '*' ? ['*'] : [...d.programs.filter((x) => x !== '*'), p.id];
          else d.programs = d.programs.filter((x) => x !== p.id);
        } }), ' ' + p.name));
      const items = program.courses.filter((c) => c.kind !== 'elective-slot').map((c) => {
        const row = h('label', { style: 'display:block', 'data-s': (c.code + ' ' + c.name).toLowerCase() },
          h('input', { type: 'checkbox', checked: d.codes.includes(c.code), onchange: (ev) => { d.codes = ev.target.checked ? [...d.codes, c.code] : d.codes.filter((x) => x !== c.code); } }),
          ' ' + C.displayCode(c.code) + ' ' + c.name + ' (' + c.credits + ' cr)');
        return row;
      });
      const box = h('div', { style: 'max-height:14rem;overflow:auto;border:1px solid var(--border);border-radius:6px;padding:.4rem' }, items);
      const search = h('input', { type: 'text', 'aria-label': 'Search courses', placeholder: 'Search courses...', oninput: (ev) => { const q = ev.target.value.toLowerCase(); for (const r of items) r.style.display = r.dataset.s.includes(q) ? '' : 'none'; } });
      const submit = () => {
        const extra = d.extraCodes.split(/[\s,;]+/).filter(Boolean);
        const bandsParsed = C.parseBandsText(d.bands);
        const name = d.name.trim();
        const id = d.id || uniqueId(slug(name));
        const base = d.id ? defs.find((x) => x.id === d.id) || {} : {};
        const def = {
          ...base, // keep what the form does not edit (sessions, fee, chain, ...)
          id, name, university: base.university || program.university || 'UASD', programIds: d.programs,
          grants: [...new Set([...d.codes, ...extra])].map((code) => (d.credits[code] != null ? { code, credits: d.credits[code] } : { code })),
          requirements: d.requirements, maxAttempts: d.maxAttempts === '' ? null : d.maxAttempts,
          minScore: d.minScore === '' ? null : d.minScore,
          maxScore: d.maxScore === '' ? null : d.maxScore,
          // an edited copy of an official definition is no longer the official text
          source: { ...(base.source || {}), kind: isBuiltinId(id) && d.kind === 'official' ? 'user' : d.kind, url: d.url, note: isBuiltinId(id) && d.kind === 'official' ? 'Edited copy of the official definition. ' + d.note : d.note },
        };
        if (bandsParsed.bands.length) def.levelRule = { type: 'score-bands', bands: bandsParsed.bands };
        else delete def.levelRule; // clearing the bands textarea clears the rule (the spread above would keep the old one)
        const r = C.validateExam(def, ctx);
        const errs = [...bandsParsed.errors, ...r.errors];
        if (errs.length) { st.msg = { kind: 'bad', text: 'Cannot save this exam.', list: errs }; return ui.render(); }
        const saved = persist(userDefs.some((x) => x.id === id) ? userDefs.map((x) => (x.id === id ? r.exam : x)) : [...userDefs, r.exam]);
        st.editing = null; st.draft = null;
        st.msg = saved ? { kind: r.warnings.length ? '' : 'ok', text: 'Saved "' + name + '".', list: r.warnings }
          : { kind: 'bad', text: '"' + name + '" is active for this session but could not be saved to browser storage; it will be gone after a reload.', list: r.warnings };
        refresh();
      };
      return h('div', { class: 'card' }, h('h3', {}, st.editing === 'new' ? 'Add exam' : 'Edit exam'),
        text('name', 'Name'),
        h('div', { style: 'margin:.4rem 0' }, 'Applies to: ', progBoxes),
        h('div', {}, h('b', {}, 'Courses it exempts'), ' (from ' + program.name + ')'), search, box,
        text('extraCodes', 'Other course codes (comma separated, optional)', { placeholder: 'e.g. IDI0510, IDI0520' }),
        h('label', { style: 'display:block;margin:.4rem 0' }, 'Score bands (optional, for placement exams: one per line, "50-79: IDI0230" or "80+: IDI0230, IDI0240")', h('br'),
          h('textarea', { rows: 3, style: 'width:100%', oninput: (ev) => { d.bands = ev.target.value; } }, d.bands)),
        h('label', { style: 'display:block;margin:.4rem 0' }, 'Requirements', h('br'), h('textarea', { rows: 2, style: 'width:100%', oninput: (ev) => { d.requirements = ev.target.value; } }, d.requirements)),
        text('maxAttempts', 'Max attempts (optional)', { type: 'number', min: 1 }),
        text('minScore', 'Minimum score to pass (optional)', { type: 'number', min: 0 }),
        text('maxScore', 'Top of the score scale (optional, default 100)', { type: 'number', min: 1 }),
        h('div', { class: 'row' },
          h('label', {}, 'Source ', h('select', { onchange: (ev) => { d.kind = ev.target.value; } }, C.EXAM_SOURCE_KINDS.map((k) => h('option', { value: k, selected: k === d.kind }, SOURCE_LABEL[k])))),
          h('label', { style: 'flex:1' }, 'Source URL ', h('input', { type: 'text', style: 'width:100%', value: d.url, oninput: (ev) => { d.url = ev.target.value; } }))),
        text('note', 'Source note (who told you, when, how reliable)'),
        msgBox(st.msg),
        h('div', { class: 'row', style: 'margin-top:.5rem' },
          h('button', { class: 'btn primary', onclick: submit }, 'Save exam'),
          h('button', { class: 'btn', onclick: () => { st.editing = null; st.draft = null; st.msg = null; ui.render(); } }, 'Cancel')));
    }
    function uniqueId(base) {
      const ids = new Set(defs.map((x) => x.id));
      let id = base, n = 2;
      while (ids.has(id)) id = base + '-' + n++;
      return id;
    }

    // ---- page ----
    const hasOfficial = applicable.some((e) => e.source.kind === 'official');
    const newly = sim.newlyAvailable;
    return h('div', {},
      h('div', { class: 'card' }, h('h2', {}, 'Convalidation exams'),
        h('p', { class: 'muted' }, 'Record the exams you passed to skip courses. Courses granted by an exam count for credits and prerequisites but NOT for the grade average.'),
        !hasOfficial ? h('div', { class: 'msg' }, 'No official exam is built in for ' + program.id + '. Add the ones your department told you about and label where the information came from; do not rely on unverified rules.') : null,
        msgBox(st.editing ? null : st.msg),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => { st.editing = 'new'; st.draft = draftFrom(null); st.msg = null; ui.render(); } }, 'Add exam'),
          h('span', { class: 'muted' }, 'Share definitions with Data > Export exam definitions.'))),
      st.editing ? form() : null,
      chainCard(), sessionsCard(),
      sim.entries.length ? h('div', { class: 'card' }, h('h3', {}, 'Effect of your passed exams in ' + program.id),
        h('p', {}, sim.entries.length + ' course(s) granted: ' + sim.entries.map((x) => C.displayCode(x.code)).join(', ') + '.'),
        h('p', {}, newly.length ? 'Newly available: ' + newly.map((r) => r.code + ' ' + r.course.name).join('; ') + '.' : 'No new course becomes available.')) : null,
      limits.length ? h('div', { class: 'card' }, h('h3', {}, 'Limits and warnings'), h('ul', {}, limits.map((w) => h('li', {}, h('span', { class: 'badge ' + (w.level === 'warn' ? 'bad' : 'medium'), style: 'margin-right:.4rem' }, w.level === 'warn' ? 'Warning' : 'Note'), w.message)))) : null,
      applicable.length ? applicable.map(card) : h('div', { class: 'card muted' }, 'No exam is defined for ' + program.id + ' yet.'),
      hiddenApplicable.length ? h('details', { class: 'card' }, h('summary', {}, hiddenApplicable.length + ' hidden official exam(s) for ' + program.id),
        h('ul', {}, hiddenApplicable.map((e) => h('li', {}, e.name + ' ',
          h('button', { class: 'btn', onclick: () => { if (!setHidden(program.id, e.id, false)) st.msg = { kind: 'bad', text: 'Could not save to browser storage.' }; refresh(); } }, 'Show'))))) : null,
      others.length ? h('details', { class: 'card' }, h('summary', {}, others.length + ' exam(s) defined for other programs'),
        h('ul', {}, others.map((e) => h('li', {}, e.name + ' (' + e.programIds.join(', ') + ') ', sourceBadge(e), ' ',
          h('button', { class: 'btn', onclick: () => { st.editing = e.id; st.draft = draftFrom(e); ui.render(); } }, 'Edit'))))) : null);
  }

  UI.registerView({ id: 'exams', label: 'Exams', order: 45, render: (mount, ui) => examsView(ui) });

  function importDefinitions(ctx) {
    const input = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', 'aria-label': 'Exam definitions file' });
    input.addEventListener('change', async () => {
      const f = input.files[0];
      input.remove();
      if (!f) return;
      let content;
      try { content = await readFile(f); } catch (e) { ctx.state.message = { kind: 'bad', text: 'Could not read the file: ' + (e && e.message ? e.message : e) }; return ctx.render(); }
      const r = C.parseExamsFile(content, ctx.core);
      if (!r.ok || !r.exams.length) { ctx.state.message = { kind: 'bad', text: r.errors[0] || 'No valid exam definitions found.', list: r.errors.slice(1) }; return ctx.render(); }
      const m = C.mergeExams(list(), r.exams);
      const saved = save(m.exams);
      if (saved) ctx.removeBanner('exams-save'); else ctx.addBanner(FAIL_BANNER);
      ctx.state.message = { kind: !saved ? 'bad' : r.errors.length || r.warnings.length ? '' : 'ok', text: 'Imported ' + r.exams.length + ' exam definition(s)' + (m.replaced.length ? ' (replaced: ' + m.replaced.join(', ') + ')' : '') + '. Review their sources before relying on them.' + (saved ? '' : ' They could not be saved to browser storage and will be gone after a reload.'), list: [...r.errors, ...r.warnings] };
      ctx.update(() => {});
    });
    document.body.appendChild(input);
    input.click();
  }
  UI.registerDataAction({ id: 'exams-import', label: 'Import exam definitions', order: 45, run: importDefinitions });
  UI.registerDataAction({ id: 'exams-export', label: 'Export exam definitions', order: 46, run: () => download('exam-definitions.json', C.serializeExams(list())) });

  load();
})(globalThis);
