/*
 * Pensum Comparator UI / dashboard: the Overview view (default landing tab, order 10).
 *
 * Owner: T6u. Metrics come from ctx.summary() (PensumCore.progressSummary); nothing is recomputed here and
 * `doc.completed` is never read for pass state (only to detect "no progress yet").
 * Exports (PensumUI.dashboard, pure view-model helpers used by the tests):
 *   parseCap(raw) -> {value, valid}      credit cap 1-30, fallback 18
 *   barSegments(credits) -> [{key,label,credits,pct}]
 *   addToInterested(doc, codes) -> added codes (de-duplicated, mutates doc.interested)
 *   warningGroups(summary, limits) -> [{id,title,items[]}] (empty groups dropped)
 *   sampleCodes(program) -> codes of the first-semester required courses
 *   indexValue(average, scales) -> {pending, value?, scaleId?}
 * Registers: PensumUI.registerView({ id: 'overview', label: 'Resumen', order: 10 }).
 * Tests: tests/dashboard.test.mjs. Docs: docs/dashboard.md.
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const { h, TIER_LABEL } = UI;

  const DEFAULT_CAP = 18, MIN_CAP = 1, MAX_CAP = 30;

  function parseCap(raw) {
    const s = String(raw == null ? '' : raw).trim();
    const n = Number(s);
    if (s !== '' && Number.isInteger(n) && n >= MIN_CAP && n <= MAX_CAP) return { value: n, valid: true };
    return { value: DEFAULT_CAP, valid: false };
  }

  function barSegments(credits) {
    const total = Math.max(0, Number(credits && credits.total) || 0);
    const passed = Math.min(total, Math.max(0, Number(credits && credits.passed) || 0));
    const inPlan = Math.min(total - passed, Math.max(0, Number(credits && credits.inPlan) || 0));
    const remaining = total - passed - inPlan;
    const pct = (v) => (total ? Math.round((v / total) * 1000) / 10 : 0);
    return [
      { key: 'passed', label: 'Aprobados', credits: passed, pct: pct(passed) },
      { key: 'plan', label: 'En el plan', credits: inPlan, pct: pct(inPlan) },
      { key: 'remaining', label: 'Pendientes', credits: remaining, pct: pct(remaining) },
    ];
  }

  function addToInterested(doc, codes) {
    if (!Array.isArray(doc.interested)) doc.interested = [];
    const added = [];
    for (const code of codes) {
      if (!code || doc.interested.includes(code)) continue;
      doc.interested.push(code);
      added.push(code);
    }
    return added;
  }

  function warningGroups(summary, limits) {
    const w = (summary && summary.warnings) || {};
    const groups = [
      { id: 'parse', title: 'Avisos de análisis', items: (w.parse || []).map(String) },
      { id: 'assumed', title: 'Créditos supuestos (se usaron 3; la materia no tiene un valor de créditos conocido)', items: w.assumedCredits || [] },
      { id: 'invalid', title: 'Notas no válidas', items: w.invalidGrades || [] },
      { id: 'orphaned', title: 'Códigos que no están en esta carrera (se conservan, no se cuentan)', items: w.orphaned || [] },
      { id: 'exams', title: 'Límites de exámenes', items: (limits || []).filter((l) => l && l.level === 'warn').map((l) => l.message) },
    ];
    return groups.filter((g) => g.items.length);
  }

  function sampleCodes(program) {
    const req = ((program && program.courses) || []).filter((c) => c.kind === 'required');
    if (!req.length) return [];
    const first = Math.min(...req.map((c) => Number(c.semester) || 1));
    return req.filter((c) => (Number(c.semester) || 1) === first).map((c) => c.code);
  }

  function indexValue(average, scales) {
    const scale = scales && scales[0];
    if (!average || !scale || typeof scale.toPoints !== 'function') return { pending: true };
    return { pending: false, value: scale.toPoints(average.weighted), scaleId: scale.id };
  }

  // ---- DOM ---------------------------------------------------------------------------------

  const CSS = `
.ov h2 { margin: 0 0 .6rem; font-size: 1.05rem; }
.ov h3 { margin: .8rem 0 .3rem; font-size: .95rem; }
.ov .ov-grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
.ov .ov-grid .card { margin-bottom: 0; }
.ov .ov-big { font-size: 1.7rem; font-weight: 700; line-height: 1.2; }
.ov .ov-bar { display: flex; height: 14px; border-radius: 99px; overflow: hidden; border: 1px solid var(--border); background: var(--bg); margin: .5rem 0; }
.ov .ov-seg-passed { background: var(--ok); }
.ov .ov-seg-plan { background: var(--accent); }
.ov .ov-legend { display: flex; flex-wrap: wrap; gap: .25rem 1rem; margin: 0; padding: 0; list-style: none; font-size: .9rem; }
.ov .ov-sw { display: inline-block; width: .7rem; height: .7rem; border-radius: 2px; margin-right: .3rem; border: 1px solid var(--border); }
.ov .ov-sw.passed { background: var(--ok); } .ov .ov-sw.plan { background: var(--accent); } .ov .ov-sw.remaining { background: var(--bg); }
.ov ol, .ov ul.ov-list { margin: .3rem 0; padding-left: 1.2rem; }
.ov .ov-rec { list-style: none; padding: 0; margin: .4rem 0; }
.ov .ov-rec li { display: flex; flex-wrap: wrap; gap: .4rem .6rem; align-items: baseline; padding: .35rem 0; border-top: 1px solid var(--border); }
.ov .ov-rec .ov-why { flex-basis: 100%; color: var(--muted); font-size: .85rem; }
.ov .ov-cap input { width: 4.5rem; }
.ov .ov-slot { margin: .4rem 0; }
.ov .ov-slot .ov-bar { height: 10px; margin: .2rem 0; }
.ov details > summary { cursor: pointer; font-weight: 600; }
.ov .ov-help { cursor: help; border-bottom: 1px dotted var(--muted); }
.ov .ov-empty { border-style: dashed; }
.ov .ov-empty .row { margin-top: .6rem; }
@media (prefers-reduced-motion: reduce) { .ov * { transition: none !important; animation: none !important; } }
`;
  let styled = false;
  function injectStyle() {
    if (styled || typeof document === 'undefined') return;
    const parent = document.head || document.body;
    if (!parent) return;
    const el = document.createElement('style');
    el.setAttribute('data-module', 'dashboard');
    el.textContent = CSS;
    parent.appendChild(el);
    styled = true;
  }

  const fmt = (n) => String(Math.round(n * 10) / 10);

  function statsCard(sum) {
    const c = sum.credits;
    const segs = barSegments(c);
    const bar = h('div', { class: 'ov-bar', role: 'img', 'aria-label': segs.map((s) => s.label + ' ' + s.credits + ' créditos').join(', ') },
      segs.map((s) => (s.pct > 0 && s.key !== 'remaining' ? h('div', { class: 'ov-seg-' + s.key, style: 'width:' + s.pct + '%' }) : null)));
    return h('section', { class: 'card', 'aria-labelledby': 'ov-h-credits' },
      h('h2', { id: 'ov-h-credits' }, 'Créditos'),
      h('div', { class: 'ov-big' }, c.passed + ' / ' + c.total + ' créditos aprobados (' + fmt(c.pct) + '%)'),
      bar,
      h('ul', { class: 'ov-legend' }, segs.map((s) => h('li', {}, h('span', { class: 'ov-sw ' + s.key, 'aria-hidden': 'true' }), s.label + ': ' + s.credits + ' créditos (' + fmt(s.pct) + '%)'))),
      h('p', { class: 'muted' }, 'Semestres completados: ' + sum.semesters.completed + ' / ' + sum.semesters.total));
  }

  function gradeCard(sum) {
    const a = sum.average;
    const C = root.PensumCore;
    const idx = indexValue(a, C && C.listGradeScales ? C.listGradeScales() : []);
    return h('section', { class: 'card', 'aria-labelledby': 'ov-h-grade' },
      h('h2', { id: 'ov-h-grade' }, 'Promedio (0-100)'),
      a ? h('div', { class: 'ov-big' }, fmt(a.weighted), h('span', { class: 'muted' }, ' ponderado por créditos, ' + UI.plural(a.count, 'materia') + ' con nota'))
        : h('p', { class: 'muted' }, 'Aún no hay materias con nota.'),
      idx.pending
        ? h('p', { class: 'muted' }, 'Índice académico (escala de 4 puntos): pendiente de la tabla de conversión oficial de la UASD.')
        : h('p', {}, 'Índice académico (escala de 4 puntos): ' + fmt(idx.value) + ' (escala: ' + idx.scaleId + ')'));
  }

  function pathCard(ctx, sum) {
    const sl = sum.semestersLeft, cp = sum.criticalPath;
    const tip = 'Estimación = el mayor de dos límites inferiores. Por cadena: la secuencia más larga de materias aún no aprobadas que dependen unas de otras (un semestre cada una). Por créditos: los créditos pendientes divididos entre tu tope de créditos por semestre.';
    const names = new Map(((ctx.program() && ctx.program().courses) || []).map((c) => [c.code, c.name]));
    const showMap = () => { ctx.navigate('map'); ctx.emit('map:showCriticalPath'); };
    return h('section', { class: 'card', 'aria-labelledby': 'ov-h-left' },
      h('h2', { id: 'ov-h-left' }, 'Semestres restantes'),
      h('div', { class: 'ov-big' }, h('span', { class: 'ov-help', tabindex: '0', title: tip }, String(sl.estimate)), h('span', { class: 'muted' }, ' estimados')),
      h('p', { class: 'muted' }, 'Por cadena: ' + sl.byChain + ' / por créditos: ' + sl.byCredits + '. ', h('span', { class: 'ov-help', tabindex: '0', title: tip }, '¿Qué es esto?')),
      h('h3', {}, 'Ruta crítica (' + cp.length + ')'),
      cp.courses.length
        ? [h('ol', {}, cp.courses.map((c) => { const code = typeof c === 'string' ? c : c.code; return h('li', {}, h('strong', {}, code), ' ' + (names.get(code) || (c && c.name) || '')); })),
          h('button', { class: 'btn', type: 'button', onclick: showMap }, 'Mostrar en el mapa')]
        : h('p', { class: 'muted' }, 'No queda nada en la ruta crítica.'));
  }

  function recCard(ctx, sum, doc) {
    const nt = sum.nextTerm;
    const settings = (UI.store && UI.store.loadSettings && UI.store.loadSettings()) || {};
    const input = h('input', { type: 'number', min: String(MIN_CAP), max: String(MAX_CAP), step: '1', value: String(nt.cap || settings.creditCap || DEFAULT_CAP), id: 'ov-cap' });
    let capMsg = null;
    const vs = ctx.viewState('overview', {});
    if (vs.capMsg) { capMsg = vs.capMsg; vs.capMsg = null; }
    input.addEventListener('change', (e) => {
      const r = parseCap((e.target || input).value);
      if (UI.store && UI.store.saveSettings) UI.store.saveSettings({ creditCap: r.value });
      vs.capMsg = r.valid ? null : 'El tope de créditos debe ser un número entero de ' + MIN_CAP + ' a ' + MAX_CAP + '; se usará ' + DEFAULT_CAP + '.';
      ctx.render();
    });
    const real = nt.items.filter((i) => !i.placeholder);
    const addCodes = (codes) => ctx.update(() => { if (!addToInterested(ctx.doc(), codes).length) return false; });
    const interested = new Set((doc && doc.interested) || []);
    return h('section', { class: 'card', 'aria-labelledby': 'ov-h-next' },
      h('h2', { id: 'ov-h-next' }, 'Recomendación para el próximo semestre'),
      h('div', { class: 'row ov-cap' }, h('label', { for: 'ov-cap' }, 'Tope de créditos'), input,
        h('span', { class: 'muted' }, nt.credits + ' de ' + nt.cap + ' créditos usados')),
      capMsg ? h('div', { class: 'msg', role: 'alert' }, capMsg) : null,
      nt.items.length ? h('ul', { class: 'ov-rec' }, nt.items.map((i) => h('li', {},
        h('strong', {}, i.code), ' ' + (i.name || ''), i.kind === 'elective' ? UI.electiveBadge() : null,
        i.tier ? h('span', { class: 'badge ' + i.tier }, TIER_LABEL[i.tier] || i.tier) : h('span', { class: 'badge' }, 'Cupo de electiva'),
        h('span', { class: 'muted' }, i.credits + ' cr'),
        i.placeholder ? null : (interested.has(i.code) ? h('span', { class: 'muted' }, 'Agregada') : h('button', { class: 'btn', type: 'button', 'aria-label': 'Agregar ' + i.code + ' al plan', onclick: () => addCodes([i.code]) }, 'Agregar')),
        h('span', { class: 'ov-why' }, i.reason || ''))))
        : h('p', { class: 'muted' }, 'Ninguna materia disponible cabe en este semestre.'),
      real.length ? h('button', { class: 'btn primary', type: 'button', onclick: () => addCodes(real.map((i) => i.code)) }, 'Agregar todas al plan') : null,
      h('p', { class: 'muted' }, 'Las materias agregadas se marcan como de interés; la planificación de secciones se hace en la pestaña Plan.'));
  }

  function slotsCard(ctx) {
    const slots = ctx.status().slots || [];
    if (!slots.length) return null;
    return h('section', { class: 'card', 'aria-labelledby': 'ov-h-slots' },
      h('h2', { id: 'ov-h-slots' }, 'Cupos de electivas'),
      slots.map((s) => {
        const pct = s.total ? Math.round((s.filled / s.total) * 100) : 0;
        return h('div', { class: 'ov-slot' },
          h('div', {}, h('strong', {}, s.code), ' ' + (s.name || '') + ': ' + s.filled + ' / ' + s.total + ' créditos'),
          h('div', { class: 'ov-bar', role: 'img', 'aria-label': s.code + ': ' + s.filled + ' de ' + s.total + ' créditos cubiertos' }, pct ? h('div', { class: 'ov-seg-passed', style: 'width:' + pct + '%' }) : null));
      }));
  }

  function warningsCard(ctx, sum) {
    let limits = [];
    try {
      const C = ctx.C || root.PensumCore; // same source as gradeCard: never skip silently when the shell context lacks `C`
      if (C && typeof C.examLimits === 'function') limits = C.examLimits(ctx.program(), ctx.doc(), undefined, undefined, ctx.core) || [];
    } catch (err) { limits = []; if (typeof console !== 'undefined' && console.warn) console.warn('Overview: exam limits unavailable', err); }
    const groups = warningGroups(sum, limits);
    const total = groups.reduce((a, g) => a + g.items.length, 0);
    if (!total) return null;
    return h('section', { class: 'card', 'aria-labelledby': 'ov-h-warn' },
      h('h2', { id: 'ov-h-warn' }, 'Avisos'),
      h('details', {}, h('summary', {}, UI.plural(total, 'aviso')),
        groups.map((g) => h('div', {}, h('h3', {}, g.title + ' (' + g.items.length + ')'), h('ul', { class: 'ov-list' }, g.items.map((x) => h('li', {}, x)))))));
  }

  function emptyCard(ctx) {
    const importAction = UI.getDataActions().find((a) => a.id === 'import-grade-record');
    const sample = () => {
      const codes = sampleCodes(ctx.program());
      if (!codes.length) return;
      if (!confirm('¿Marcar como aprobadas, con nota 80, las materias obligatorias del primer semestre? Son datos de ejemplo; usa Restablecer progreso (menú Datos) para eliminarlos.')) return;
      ctx.update(() => {
        const d = ctx.doc();
        for (const code of codes) {
          d.completed = (d.completed || []).filter((e) => e.code !== code);
          d.completed.push({ code, grade: 80, source: 'manual' });
        }
      });
    };
    return h('section', { class: 'card ov-empty', 'aria-labelledby': 'ov-h-empty' },
      h('h2', { id: 'ov-h-empty' }, 'Aún no has marcado nada'),
      h('p', {}, 'Elige tu carrera y luego marca en el Mapa lo que ya aprobaste, o importa tu récord de notas.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => ctx.navigate('map') }, 'Ir al Mapa'),
        importAction ? h('button', { class: 'btn', type: 'button', onclick: () => importAction.run(ctx) }, 'Importar récord de notas') : null,
        h('button', { class: 'btn', type: 'button', onclick: sample }, 'Probar con progreso de ejemplo')),
      h('p', { class: 'muted' }, 'El progreso de ejemplo marca las materias obligatorias del primer semestre con nota 80 y se guarda como el progreso real. Restablecer progreso (menú Datos) lo borra.'));
  }

  // ---- first-run onboarding ------------------------------------------------------------------

  const hasProgress = (d) => !!d && ((d.completed || []).length > 0 || (d.exams || []).length > 0 || (d.interested || []).length > 0 || ((d.plan && d.plan.sections) || []).length > 0);
  /**
   * First run: onboarding not dismissed and no program has any progress yet (loaded or saved).
   * Pure: it only reads. Loaded docs come from ctx.state.store.docs and saved-but-unloaded ones from
   * UI.store.loadProgress; ctx.doc(id) is never called because it creates and caches an empty doc.
   */
  function isFirstRun(ctx) {
    try {
      const vs = ctx.viewState('overview', {});
      if (vs.onboardingHidden) return false;
      const settings = (UI.store && UI.store.loadSettings && UI.store.loadSettings()) || {};
      if (settings.onboardingDone) return false;
      const loaded = (ctx.state && ctx.state.store && ctx.state.store.docs) || {};
      for (const id of Object.keys(loaded)) if (hasProgress(loaded[id])) return false;
      for (const id of (UI.store && UI.store.listProgressIds && UI.store.listProgressIds()) || []) {
        if (!(id in loaded) && hasProgress(UI.store.loadProgress(id))) return false;
      }
      return true;
    } catch (_) { return false; }
  }

  function onboardingCard(ctx) {
    const hasView = (id) => UI.getViews().some((v) => v.id === id);
    const importAction = UI.getDataActions().find((a) => a.id === 'import-grade-record');
    const dismiss = () => {
      ctx.viewState('overview', {}).onboardingHidden = true; // also hides it when the settings cannot be saved
      let saved = false;
      try { saved = !!(UI.store && UI.store.saveSettings && UI.store.saveSettings({ onboardingDone: true })); } catch (_) { saved = false; }
      if (!saved && ctx.addBanner) ctx.addBanner({ id: 'onboarding-save', kind: 'warn', text: 'La introducción se ocultó solo en esta sesión: no se pudo guardar tu elección en el almacenamiento del navegador (lleno o desactivado).' });
      ctx.render(); // always: the card must go away even when saving failed
    };
    const pickProgram = () => {
      const el = document.querySelector && document.querySelector('[aria-label="Carrera"]');
      if (el && el.focus) el.focus();
    };
    return h('section', { class: 'card onboarding', 'aria-labelledby': 'ov-h-onboarding', 'data-onboarding': '' },
      h('h2', { id: 'ov-h-onboarding' }, 'Te damos la bienvenida: tres pasos para empezar'),
      h('ol', {},
        h('li', {}, h('strong', {}, 'Elige tu carrera'), ' en el selector de la parte superior de la página.'),
        h('li', {}, h('strong', {}, 'Marca las materias que ya aprobaste'), ' en el Mapa (selecciona una materia y presiona Espacio, o haz doble clic), o importa tu récord de notas.'),
        h('li', {}, h('strong', {}, '¿Estudias Lenguas Modernas?'), ' Revisa Exámenes para ver los exámenes oficiales de nivel, que pueden acreditar materias.')),
      h('div', { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: pickProgram }, 'Elegir carrera'),
        hasView('map') ? h('button', { class: 'btn', type: 'button', onclick: () => ctx.navigate('map') }, 'Abrir el Mapa') : null,
        importAction ? h('button', { class: 'btn', type: 'button', onclick: () => importAction.run(ctx) }, 'Importar récord de notas') : null,
        hasView('exams') ? h('button', { class: 'btn', type: 'button', onclick: () => ctx.navigate('exams') }, 'Abrir Exámenes') : null,
        h('button', { class: 'btn primary', type: 'button', onclick: dismiss }, 'Entendido, ocultar esto')),
      h('p', { class: 'muted' }, 'Esta introducción se muestra una sola vez; al ocultarla, el navegador lo recuerda.'));
  }

  function render(rootEl, ctx) {
    injectStyle();
    const doc = ctx.doc();
    const sum = ctx.summary();
    const empty = sum.credits.passed === 0 && !((doc && doc.completed) || []).length;
    return h('div', { class: 'ov' },
      h('h2', { class: 'ov-title' }, 'Resumen: ' + ctx.program().name),
      isFirstRun(ctx) ? onboardingCard(ctx) : null,
      empty ? emptyCard(ctx) : null,
      h('div', { class: 'ov-grid' }, statsCard(sum), gradeCard(sum), pathCard(ctx, sum)),
      h('div', { style: 'margin-top:1rem' }, recCard(ctx, sum, doc), slotsCard(ctx), warningsCard(ctx, sum)));
  }

  UI.dashboard = { parseCap, barSegments, addToInterested, warningGroups, sampleCodes, indexValue, isFirstRun, render, DEFAULT_CAP };
  UI.registerView({ id: 'overview', label: 'Resumen', order: 10, render });
})(globalThis);
