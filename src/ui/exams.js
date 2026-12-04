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
  const FAIL_BANNER = { id: 'exams-save', kind: 'bad', text: 'No se pudieron guardar las definiciones de exámenes en el almacenamiento del navegador (lleno o desactivado). Solo se conservan en esta sesión: expórtalas (Datos > Exportar definiciones de exámenes) para conservarlas.' };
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
        if (v.errors.length) problems.push('Algunas definiciones de exámenes guardadas no eran válidas y se ignoraron.', ...v.errors);
      } else if (parsed !== null) problems.push('No se pudieron leer las definiciones de exámenes guardadas y se ignoraron.');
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

  const SOURCE_LABEL = { official: 'Oficial', 'student-reported': 'Reportado por estudiantes', user: 'Mío' };
  const SOURCE_CLASS = { official: 'ok', 'student-reported': 'high', user: 'medium' };
  const DEADLINE_LABEL = { 'payment-authorization': 'Autorización de pago' };
  const shortName = (e) => e.name.replace(/ \([^)]*\)$/, ''); // chain/date labels drop the trailing program tag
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
    const when = (item, today) => (C.isPast(item, today) ? h('span', { class: 'badge medium' }, 'Pasada') : h('span', { class: 'badge ok' }, 'Próxima'));
    const money = (f) => f.amount + (f.currency ? ' ' + f.currency : '') + (f.per ? ' por ' + (f.per === 'exam' ? 'examen' : f.per) : '');
    function grantsText(e) {
      const fixed = e.grants.map((g) => C.displayCode(g.code));
      const bands = e.levelRule ? e.levelRule.bands.map((b) => 'puntaje ' + b.min + (b.max != null ? '-' + b.max : '+') + ': ' + (b.grants.map(C.displayCode).join(', ') || 'ninguna')) : [];
      return [fixed.length ? 'Exime: ' + fixed.join(', ') : null, ...bands].filter(Boolean);
    }
    function passForm(e, rec) {
      const date = h('input', { type: 'date', value: (rec && rec.passedAt) || '', 'aria-label': 'Fecha de aprobación' });
      const top = C.examMaxScore(e);
      const score = h('input', { type: 'number', class: 'grade', min: 0, max: top, step: 'any', value: rec && rec.score != null ? rec.score : '', placeholder: e.minScore != null ? 'puntaje (mín. ' + e.minScore + ')' : 'puntaje', 'aria-label': 'Puntaje (de 0 a ' + top + ')' });
      const need = (e.requiresExams || []).filter((id) => (states.get(id) || {}).state !== 'passed');
      const locked = need.length > 0;
      const save = () => {
        const raw = score.value.trim();
        const n = Number(raw);
        if (raw !== '' && !(Number.isFinite(n) && n >= 0 && n <= top)) { st.msg = { kind: 'bad', text: 'Escribe el puntaje como un número de 0 a ' + top + '.' }; return ui.render(); }
        if (e.minScore != null && raw !== '' && n < e.minScore) st.msg = { kind: '', text: 'Registrado como intentado: ' + n + ' está por debajo del mínimo de ' + e.minScore + ', por lo que "' + e.name + '" no exime nada y no desbloquea el siguiente examen.' };
        else if (e.minScore != null && raw === '') st.msg = { kind: '', text: 'Marcado como aprobado sin puntaje (puntaje no registrado). Escribe el puntaje para confirmar que alcanza ' + e.minScore + '.' };
        else st.msg = null;
        ui.update(() => { C.setExamPassed(ui.doc(), e.id, { passedAt: date.value, score: raw }); });
      };
      return h('div', { class: 'row', style: 'margin-top:.5rem' },
        h('label', {}, 'Fecha ', date), h('label', {}, 'Puntaje ', score),
        h('button', { class: 'btn primary', disabled: locked, title: locked ? 'Aprueba ' + need.map(examName).join(', ') + ' primero.' : '', onclick: save }, rec ? 'Actualizar' : 'Marcar como aprobado'),
        rec ? h('button', { class: 'btn', onclick: () => ui.update(() => { C.clearExamPassed(ui.doc(), e.id); }) }, 'Desmarcar') : null);
    }
    function outcome(e, rec) {
      const mine = sim.entries.filter((x) => x.examId === e.id);
      const stt = states.get(e.id);
      if (rec && stt.state === 'attempted') return h('p', {}, h('b', {}, 'Intentado, no aprobado: '), 'el puntaje ' + stt.score + ' está por debajo del mínimo de ' + stt.minScore + '. No se exime nada.');
      if (rec && stt.state === 'locked') return h('p', {}, h('b', {}, 'No acreditado: '), 'requiere ' + stt.missing.map(examName).join(', ') + ' primero.');
      if (rec) {
        const all = C.grantedCodes(e, rec).map((g) => g.code);
        const skipped = all.filter((c) => !mine.some((m) => ctx.equivalent(m.code, c)));
        return h('div', {},
          h('p', {}, h('b', {}, 'Acreditadas: '), mine.length ? mine.map((m) => courseLabel(m.code)).join('; ') : 'nada nuevo', stt.scoreMissing ? ' (puntaje no registrado)' : ''),
          skipped.length ? h('p', { class: 'muted' }, 'No aplicadas (ya aprobadas, fuera de esta carrera o eximidas por otro examen): ' + skipped.map(C.displayCode).join(', ')) : null);
      }
      const lockedBy = (e.requiresExams || []).filter((id) => (states.get(id) || {}).state !== 'passed');
      if (lockedBy.length) return h('p', { class: 'muted' }, 'Bloqueado hasta que apruebes ' + lockedBy.map(examName).join(', ') + '.');
      if (e.levelRule && !e.grants.length) return h('p', { class: 'muted' }, 'Las materias dependen de tu puntaje; marca el examen como aprobado con un puntaje para verlas.');
      const probe = JSON.parse(JSON.stringify(doc));
      C.setExamPassed(probe, e.id, {});
      const r = C.statusWithExams(ctx, program.id, probe, defs);
      const had = new Set(sim.status.available.map((x) => x.code));
      const unlock = r.status.available.filter((x) => !had.has(x.code));
      return h('p', { class: 'muted' }, 'Si lo apruebas: ' + (unlock.length ? 'quedan disponibles ' + unlock.map((x) => x.code).join(', ') : 'no se habilita ninguna materia nueva') + '.');
    }
    function stateBadge(e, rec) {
      const stt = states.get(e.id);
      if (!rec) return (e.requiresExams || []).some((id) => (states.get(id) || {}).state !== 'passed') ? h('span', { class: 'badge medium' }, 'Bloqueado') : null;
      const tail = (rec.passedAt ? ' ' + rec.passedAt : '') + (rec.score != null ? ' (puntaje ' + rec.score + ')' : '');
      if (stt.state === 'attempted') return h('span', { class: 'badge bad' }, 'Intentado' + tail);
      if (stt.state === 'locked') return h('span', { class: 'badge bad' }, 'No acreditado' + tail);
      return h('span', { class: 'badge ok' }, 'Aprobado' + tail);
    }
    /** Official-notice details: requirements block, fee, deadlines, sessions, contact, source. */
    function official(e) {
      const conflicts = C.enrollmentConflicts(e, doc);
      const elig = (e.eligibility && e.eligibility.notes) || [];
      const bits = [
        e.minScore != null ? h('li', {}, 'Puntaje mínimo: ' + e.minScore + ' puntos (por debajo de él, el examen cuenta como intentado y no exime nada).') : null,
        e.fee ? h('li', {}, 'Costo: ' + money(e.fee) + '.') : null,
        e.contact && e.contact.email ? h('li', {}, 'Contacto: ', h('a', { href: 'mailto:' + e.contact.email }, e.contact.email), e.contact.note ? ' (' + e.contact.note + ')' : '') : null,
        ...(e.deadlines || []).map((d) => h('li', {}, (DEADLINE_LABEL[d.kind] || d.kind) + ': ' + d.date + ' ', when(d), d.note ? h('div', { class: 'muted' }, d.note) : null)),
        ...(e.sessions || []).map((x) => h('li', {}, 'Sesión: ' + x.date + (x.time ? ' ' + x.time : '') + (x.place ? ', ' + x.place : '') + ' ', when(x))),
      ].filter(Boolean);
      return h('div', {},
        e.mappingConfidence === 'inferred' ? h('div', { class: 'msg' }, 'La correspondencia de materias es inferida, no oficial. ' + (e.mappingNote || 'Confírmala con la oficina que emite el aviso.')) : null,
        conflicts.length ? h('div', { class: 'msg' }, 'El aviso indica que no debes tener inscrito ningún nivel de ese idioma, pero tu plan o tu lista de materias de interés incluye ' + conflicts.map(C.displayCode).join(', ') + ' (es solo una advertencia: la aplicación no puede ver tu inscripción real).') : null,
        bits.length ? h('ul', {}, bits) : null,
        elig.length || e.requirements ? h('details', {}, h('summary', {}, e.source.kind === 'official' ? 'Requisitos (del aviso oficial)' : 'Requisitos'),
          h('blockquote', { lang: 'es', style: 'margin:.4rem 0 .4rem 1rem' },
            elig.length ? h('ul', {}, elig.map((t) => h('li', {}, t))) : null,
            e.requirements ? h('p', {}, e.requirements) : null)) : null,
        e.source.file ? h('p', { class: 'muted' }, 'Imagen de la fuente (no incluida en esta página): ', h('a', { href: e.source.file, target: '_blank', rel: 'noopener noreferrer' }, h('code', {}, e.source.file)), e.source.verifiedAt ? ', verificada el ' + e.source.verifiedAt : '') : null);
    }
    function card(e) {
      const rec = passedRec(e.id);
      const builtin = isBuiltinId(e.id);
      const over = isOverride(e);
      // Notice details (fee, deadlines, sessions, contact, minimum score, eligibility notes) render through official(); a plain user exam keeps the one-line requirements.
      const hasNotice = e.minScore != null || !!e.fee || !!e.contact || (e.deadlines || []).length > 0 || (e.sessions || []).length > 0 || !!(e.eligibility && (e.eligibility.notes || []).length);
      const showNotice = e.source.kind === 'official' || hasNotice;
      return h('div', { class: 'card' },
        h('div', { class: 'row' }, h('h3', { style: 'margin:0' }, e.name), sourceBadge(e), over ? h('span', { class: 'badge medium' }, 'Copia editada') : null, stateBadge(e, rec)),
        h('ul', {}, grantsText(e).map((t) => h('li', {}, t))),
        e.requiresExams ? h('p', { class: 'muted' }, 'Requiere primero: ' + e.requiresExams.map((id) => examName(id) + ((states.get(id) || {}).state === 'passed' ? ' (aprobado)' : ' (no aprobado)')).join('; ')) : null,
        showNotice ? official(e) : null,
        !showNotice && e.requirements ? h('p', { class: 'muted' }, 'Requisitos: ' + e.requirements) : null,
        e.maxAttempts ? h('p', { class: 'muted' }, 'Máximo de intentos: ' + e.maxAttempts) : null,
        e.source.kind !== 'official' ? h('p', { class: 'muted' }, 'No verificado con una fuente oficial' + (e.source.note ? ': ' + e.source.note : '') + '.') : null,
        e.source.url ? h('p', {}, h('a', { href: e.source.url, target: '_blank', rel: 'noopener noreferrer' }, e.source.url)) : null,
        outcome(e, rec),
        passForm(e, rec),
        h('div', { class: 'row', style: 'margin-top:.5rem' },
          h('button', { class: 'btn', onclick: () => { st.editing = e.id; st.draft = draftFrom(e); st.msg = null; ui.render(); } }, builtin && !over ? 'Editar una copia' : 'Editar'),
          builtin ? h('button', { class: 'btn', onclick: () => { if (!setHidden(program.id, e.id, true)) st.msg = { kind: 'bad', text: 'No se pudo guardar el estado oculto en el almacenamiento del navegador.' }; refresh(); } }, 'Ocultar para ' + program.id) : null,
          over ? h('button', { class: 'btn', onclick: () => {
            if (!confirm('¿Restaurar la definición oficial de "' + e.name + '"? Tu copia editada se descarta; los registros de exámenes aprobados se conservan.')) return;
            if (!restore(e.id)) st.msg = { kind: 'bad', text: 'No se pudo guardar en el almacenamiento del navegador.' }; refresh();
          } }, 'Restaurar la oficial') : null,
          !builtin ? h('button', { class: 'btn danger', onclick: () => {
            if (!confirm('¿Eliminar la definición del examen "' + e.name + '"? Los registros aprobados que la referencian dejan de eximir materias.')) return;
            persist(userDefs.filter((x) => x.id !== e.id)); refresh();
          } }, 'Eliminar') : null));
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
      const label = (e) => ({ none: 'no presentado', passed: 'aprobado', attempted: 'intentado', locked: 'no acreditado' }[states.get(e.id).state]);
      return h('div', { class: 'card' }, h('h3', {}, 'Cadenas de exámenes'),
        h('p', { class: 'muted' }, 'Cada examen requiere haber aprobado el anterior con el puntaje mínimo.'),
        cs.map((seq) => {
          const sug = seq.find((e) => states.get(e.id).state !== 'passed');
          return h('p', {}, seq.map((e, i) => [i ? ' \u2192 ' : '', h('span', { class: 'badge ' + (states.get(e.id).state === 'passed' ? 'ok' : states.get(e.id).state === 'none' && sug !== e ? 'medium' : states.get(e.id).state === 'none' ? 'high' : 'bad') }, shortName(e) + ': ' + label(e))]),
            sug ? h('span', { class: 'muted' }, '  Siguiente en esta cadena: ' + sug.name + '.') : h('span', { class: 'muted' }, '  Cadena completa.'));
        }));
    }
    function sessionsCard() {
      const withSessions = applicable.filter((e) => (e.sessions || []).length);
      if (!withSessions.length) return null;
      const up = C.upcomingSessions(withSessions);
      return h('div', { class: 'card' }, h('h3', {}, 'Fechas de exámenes'),
        up.length ? h('p', {}, 'Próximas: ' + up.map((u) => shortName(u.exam) + ' ' + u.session.date + (u.session.time ? ' ' + u.session.time : '')).join('; ') + '.')
          : h('p', {}, 'No hay sesiones próximas registradas: todas las fechas indicadas ya pasaron. Mantente atento al próximo aviso de la Escuela de Idiomas (consulta el correo de contacto en cada examen) y agrega sus sesiones a la definición.'));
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
      const progBoxes = [{ id: '*', name: 'Todas las carreras' }, ...ctx.programs].map((p) => h('label', { style: 'margin-right:.8rem' },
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
      const search = h('input', { type: 'text', 'aria-label': 'Buscar materias', placeholder: 'Buscar materias...', oninput: (ev) => { const q = ev.target.value.toLowerCase(); for (const r of items) r.style.display = r.dataset.s.includes(q) ? '' : 'none'; } });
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
          source: { ...(base.source || {}), kind: isBuiltinId(id) && d.kind === 'official' ? 'user' : d.kind, url: d.url, note: isBuiltinId(id) && d.kind === 'official' ? 'Copia editada de la definición oficial. ' + d.note : d.note },
        };
        if (bandsParsed.bands.length) def.levelRule = { type: 'score-bands', bands: bandsParsed.bands };
        else delete def.levelRule; // clearing the bands textarea clears the rule (the spread above would keep the old one)
        const r = C.validateExam(def, ctx);
        const errs = [...bandsParsed.errors, ...r.errors];
        if (errs.length) { st.msg = { kind: 'bad', text: 'No se puede guardar este examen.', list: errs }; return ui.render(); }
        const saved = persist(userDefs.some((x) => x.id === id) ? userDefs.map((x) => (x.id === id ? r.exam : x)) : [...userDefs, r.exam]);
        st.editing = null; st.draft = null;
        st.msg = saved ? { kind: r.warnings.length ? '' : 'ok', text: 'Se guardó "' + name + '".', list: r.warnings }
          : { kind: 'bad', text: '"' + name + '" está activo en esta sesión, pero no se pudo guardar en el almacenamiento del navegador; desaparecerá al recargar la página.', list: r.warnings };
        refresh();
      };
      return h('div', { class: 'card' }, h('h3', {}, st.editing === 'new' ? 'Agregar examen' : 'Editar examen'),
        text('name', 'Nombre'),
        h('div', { style: 'margin:.4rem 0' }, 'Se aplica a: ', progBoxes),
        h('div', {}, h('b', {}, 'Materias que exime'), ' (de ' + program.name + ')'), search, box,
        text('extraCodes', 'Otros códigos de materia (separados por comas, opcional)', { placeholder: 'p. ej., IDI0510, IDI0520' }),
        h('label', { style: 'display:block;margin:.4rem 0' }, 'Bandas de puntaje (opcional, para exámenes de ubicación: una por línea, "50-79: IDI0230" o "80+: IDI0230, IDI0240")', h('br'),
          h('textarea', { rows: 3, style: 'width:100%', oninput: (ev) => { d.bands = ev.target.value; } }, d.bands)),
        h('label', { style: 'display:block;margin:.4rem 0' }, 'Requisitos', h('br'), h('textarea', { rows: 2, style: 'width:100%', oninput: (ev) => { d.requirements = ev.target.value; } }, d.requirements)),
        text('maxAttempts', 'Máximo de intentos (opcional)', { type: 'number', min: 1 }),
        text('minScore', 'Puntaje mínimo para aprobar (opcional)', { type: 'number', min: 0 }),
        text('maxScore', 'Tope de la escala de puntaje (opcional, por defecto 100)', { type: 'number', min: 1 }),
        h('div', { class: 'row' },
          h('label', {}, 'Fuente ', h('select', { onchange: (ev) => { d.kind = ev.target.value; } }, C.EXAM_SOURCE_KINDS.map((k) => h('option', { value: k, selected: k === d.kind }, SOURCE_LABEL[k])))),
          h('label', { style: 'flex:1' }, 'URL de la fuente ', h('input', { type: 'text', style: 'width:100%', value: d.url, oninput: (ev) => { d.url = ev.target.value; } }))),
        text('note', 'Nota de la fuente (quién te informó, cuándo y qué tan confiable es)'),
        msgBox(st.msg),
        h('div', { class: 'row', style: 'margin-top:.5rem' },
          h('button', { class: 'btn primary', onclick: submit }, 'Guardar examen'),
          h('button', { class: 'btn', onclick: () => { st.editing = null; st.draft = null; st.msg = null; ui.render(); } }, 'Cancelar')));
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
      h('div', { class: 'card' }, h('h2', {}, 'Exámenes de convalidación'),
        h('p', { class: 'muted' }, 'Registra los exámenes que aprobaste para omitir materias. Las materias eximidas por un examen cuentan para los créditos y los prerrequisitos, pero NO para el promedio.'),
        !hasOfficial ? h('div', { class: 'msg' }, 'No hay ningún examen oficial incorporado para ' + program.id + '. Agrega los que te indicó tu departamento e indica de dónde proviene la información; no confíes en reglas no verificadas.') : null,
        msgBox(st.editing ? null : st.msg),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => { st.editing = 'new'; st.draft = draftFrom(null); st.msg = null; ui.render(); } }, 'Agregar examen'),
          h('span', { class: 'muted' }, 'Comparte las definiciones con Datos > Exportar definiciones de exámenes.'))),
      st.editing ? form() : null,
      chainCard(), sessionsCard(),
      sim.entries.length ? h('div', { class: 'card' }, h('h3', {}, 'Efecto de tus exámenes aprobados en ' + program.id),
        h('p', {}, UI.plural(sim.entries.length, 'materia') + (sim.entries.length === 1 ? ' eximida: ' : ' eximidas: ') + sim.entries.map((x) => C.displayCode(x.code)).join(', ') + '.'),
        h('p', {}, newly.length ? 'Nuevas materias disponibles: ' + newly.map((r) => r.code + ' ' + r.course.name).join('; ') + '.' : 'No se habilita ninguna materia nueva.')) : null,
      limits.length ? h('div', { class: 'card' }, h('h3', {}, 'Límites y avisos'), h('ul', {}, limits.map((w) => h('li', {}, h('span', { class: 'badge ' + (w.level === 'warn' ? 'bad' : 'medium'), style: 'margin-right:.4rem' }, w.level === 'warn' ? 'Aviso' : 'Nota'), w.message)))) : null,
      applicable.length ? applicable.map(card) : h('div', { class: 'card muted' }, 'Aún no hay ningún examen definido para ' + program.id + '.'),
      hiddenApplicable.length ? h('details', { class: 'card' }, h('summary', {}, UI.plural(hiddenApplicable.length, 'examen oficial oculto', 'exámenes oficiales ocultos') + ' para ' + program.id),
        h('ul', {}, hiddenApplicable.map((e) => h('li', {}, e.name + ' ',
          h('button', { class: 'btn', onclick: () => { if (!setHidden(program.id, e.id, false)) st.msg = { kind: 'bad', text: 'No se pudo guardar en el almacenamiento del navegador.' }; refresh(); } }, 'Mostrar'))))) : null,
      others.length ? h('details', { class: 'card' }, h('summary', {}, UI.plural(others.length, 'examen definido', 'exámenes definidos') + ' para otras carreras'),
        h('ul', {}, others.map((e) => h('li', {}, e.name + ' (' + e.programIds.join(', ') + ') ', sourceBadge(e), ' ',
          h('button', { class: 'btn', onclick: () => { st.editing = e.id; st.draft = draftFrom(e); ui.render(); } }, 'Editar'))))) : null);
  }

  UI.registerView({ id: 'exams', label: 'Exámenes', order: 45, render: (mount, ui) => examsView(ui) });

  function importDefinitions(ctx) {
    const input = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', 'aria-label': 'Archivo de definiciones de exámenes' });
    input.addEventListener('change', async () => {
      const f = input.files[0];
      input.remove();
      if (!f) return;
      let content;
      try { content = await readFile(f); } catch (e) { ctx.state.message = { kind: 'bad', text: 'No se pudo leer el archivo: ' + (e && e.message ? e.message : e) }; return ctx.render(); }
      const r = C.parseExamsFile(content, ctx.core);
      if (!r.ok || !r.exams.length) { ctx.state.message = { kind: 'bad', text: r.errors[0] || 'No se encontraron definiciones de exámenes válidas.', list: r.errors.slice(1) }; return ctx.render(); }
      const m = C.mergeExams(list(), r.exams);
      const saved = save(m.exams);
      if (saved) ctx.removeBanner('exams-save'); else ctx.addBanner(FAIL_BANNER);
      ctx.state.message = { kind: !saved ? 'bad' : r.errors.length || r.warnings.length ? '' : 'ok', text: 'Se importaron ' + UI.plural(r.exams.length, 'definición de examen', 'definiciones de exámenes') + (m.replaced.length ? ' (reemplazadas: ' + m.replaced.join(', ') + ')' : '') + '. Revisa sus fuentes antes de confiar en ellas.' + (saved ? '' : ' No se pudieron guardar en el almacenamiento del navegador y desaparecerán al recargar la página.'), list: [...r.errors, ...r.warnings] };
      ctx.update(() => {});
    });
    document.body.appendChild(input);
    input.click();
  }
  UI.registerDataAction({ id: 'exams-import', label: 'Importar definiciones de exámenes', order: 45, run: importDefinitions });
  UI.registerDataAction({ id: 'exams-export', label: 'Exportar definiciones de exámenes', order: 46, run: () => download('exam-definitions.json', C.serializeExams(list())) });

  load();
})(globalThis);
