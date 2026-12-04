/*
 * Pensum Comparator UI shell / router. Plain JS, no dependencies.
 * Needs PensumCore, PENSUM_DATA and the PensumUI modules loaded before it (see
 * docs/ARCHITECTURE.md). This file knows NO feature: views and Data actions register
 * themselves (PensumUI.registerView / registerDataAction), the shell only renders them.
 *
 * Builds the context `ctx` handed to every view and Data action:
 *   ctx.C            PensumCore            ctx.UI   PensumUI
 *   ctx.core         core context (programs, equivalence lookups); getter, rebuilt by setPrograms
 *   ctx.state        { store: {current, docs}, view, message, sectionsRaw, banners, views }
 *   ctx.update(mutator, opts?)   mutator(state, ctx) mutates state; then save + emit 'change' + render.
 *                                Return false from the mutator to abort (nothing saved or rendered).
 *                                opts: { persist = true, render = true }
 *   ctx.on(event, fn) -> off     events: 'change' (after update), 'render' (after each render),
 *                                'view' (view switched). ctx.emit(event, payload) for module events.
 *   ctx.render()                 re-render without saving.   ctx.navigate(viewId) (also remembers it as settings.lastView)
 *   ctx.viewState(id, init)      per-view state bag, created from `init` on first use
 *   ctx.doc(programId?) / ctx.program() / ctx.status()    current progress doc / program / status
 *   ctx.completed(programId?)    doc.completed + the entries granted by passed exams (core/exams.js). Use this,
 *                                never doc.completed, to build a passed set. Exam entries have no grade.
 *   ctx.passed(programId?)       Set of passed codes from ctx.completed (grade filtered)
 *   ctx.creditsByCode(programId?) {CODE: credits} for entries that carry their own credits
 *   ctx.status(programId?)       programStatus over ctx.passed + ctx.creditsByCode
 *   ctx.summary(opts?)           progressSummary(program, status, doc, ...) for dashboards (opts.creditCap overrides settings)
 *   ctx.setPrograms(list)        replace the program list (rebuilds ctx.core)
 *   ctx.addBanner({id, kind, text, list?, reset?, actions?: [{label, run()}], onDismiss?}) / ctx.removeBanner(id) / ctx.resetSavedData()
 */
(function (root) {
  'use strict';
  const C = root.PensumCore;
  const UI = root.PensumUI;
  const { h } = UI;

  // Built-ins plus programs imported in-app (ui/programs.js); falls back to the bare data.
  let programs = UI.programs ? UI.programs.merged() : root.PENSUM_DATA;
  let core = C.buildContext(programs);

  if (UI.exams) UI.exams.load(); // registers the exam definitions before the first status is computed
  const loaded = UI.store.load(core, programs[0].id);
  const state = {
    store: loaded.store,
    view: null,
    message: null,
    sectionsRaw: UI.store.loadSections(),
    banners: [],
    views: {},
  };
  let savedSections = state.sectionsRaw;
  const bus = UI.createBus();

  function addBanner(b) { state.banners = [...state.banners.filter((x) => x.id !== b.id), b]; }
  function removeBanner(id) { state.banners = state.banners.filter((x) => x.id !== id); }
  UI.store.setNotifier(addBanner); // quota errors show a storage-full banner
  if (Array.isArray(root.PENSUM_PROGRAM_PROBLEMS) && root.PENSUM_PROGRAM_PROBLEMS.length) {
    addBanner({ id: 'programs', kind: 'bad', text: 'No se pudieron cargar algunas carreras importadas y se ignoraron.', list: root.PENSUM_PROGRAM_PROBLEMS });
  }
  if (UI.exams && UI.exams.problems.length) {
    addBanner({ id: 'exams-load', kind: 'bad', text: 'Algunas definiciones de exámenes guardadas no eran válidas y se ignoraron (se conservó una copia sin procesar en el almacenamiento del navegador).', list: UI.exams.problems });
  }
  if (loaded.problems.length) {
    addBanner({ id: 'storage', kind: 'bad', text: 'Algunos datos guardados no se pudieron leer o no eran válidos, y se ignoraron o repararon (se conservó una copia sin procesar en el almacenamiento del navegador).', list: loaded.problems, reset: true });
  }

  /**
   * The progress doc of a program. A program that was not loaded at boot (e.g. imported during this
   * session) may already have saved progress: read it from storage before falling back to an empty
   * doc, so the next save never overwrites it.
   */
  function doc(programId) {
    const id = programId || state.store.current;
    if (!state.store.docs[id]) {
      let d = null;
      const saved = UI.store.loadProgress(id);
      if (saved) {
        const r = C.parseProgress(saved, core);
        if (r.ok) { d = r.progress; d.programId = id; if (saved.updatedAt) d.updatedAt = saved.updatedAt; }
        else {
          // never let the empty fallback silently replace saved progress: keep a raw copy and say so
          UI.store.backupCorrupt(JSON.stringify(saved));
          addBanner({ id: 'progress-' + id, kind: 'bad', text: 'No se pudo leer el progreso guardado de ' + id + '; se conservó una copia sin procesar en el almacenamiento del navegador y se inició un progreso vacío.', list: r.error ? [r.error] : [] });
        }
      }
      state.store.docs[id] = d || C.emptyProgress(id, core.byId.get(id).university);
    }
    return state.store.docs[id];
  }

  function completed(programId) {
    const id = programId || state.store.current;
    return C.effectiveCompleted(core.byId.get(id), doc(id), null, core);
  }
  function passed(programId) {
    const id = programId || state.store.current;
    return C.passedCodes(completed(id), doc(id).passingGrade);
  }
  const creditsByCode = (programId) => C.creditsFromEntries(doc(programId).completed);
  function status(programId) {
    const id = programId || state.store.current;
    return C.programStatus(core, id, passed(id), { creditsByCode: creditsByCode(id), interested: doc(id).interested });
  }

  let lastFailedView = null;
  const ctx = {
    C, UI,
    get core() { return core; },
    state,
    on: bus.on,
    emit: bus.emit,
    viewState(id, init) {
      return state.views[id] || (state.views[id] = typeof init === 'function' ? init() : { ...init });
    },
    doc,
    program: () => core.byId.get(state.store.current),
    completed, passed, creditsByCode, status,
    summary(opts) {
      const id = state.store.current;
      const creditCap = opts && opts.creditCap != null ? opts.creditCap : UI.store.loadSettings().creditCap;
      return C.progressSummary(core.byId.get(id), status(id), doc(id), { ctx: core, creditCap, creditsByCode: creditsByCode(id), ...(opts || {}) });
    },
    addBanner, removeBanner,
    update(mutator, opts) {
      if (mutator && mutator(state, ctx) === false) return;
      if (!opts || opts.persist !== false) {
        let ok = UI.store.save(state.store);
        if (state.sectionsRaw !== savedSections) { ok = UI.store.saveSections(state.sectionsRaw) && ok; savedSections = state.sectionsRaw; }
        if (!ok) addBanner({ id: 'save', kind: 'bad', text: 'No se pudo guardar en el almacenamiento del navegador (lleno o desactivado). Exporta tu progreso para conservarlo.' });
      }
      bus.emit('change', { state });
      if (!opts || opts.render !== false) render();
    },
    render: () => render(),
    navigate(id) {
      state.view = id; bus.emit('view', { id });
      // Remembering the view is best effort: a failing save (storage full) must never block navigation,
      // and a view whose save failed is not retried (each failure would re-raise the "storage full" banner).
      // After a success the memory is cleared, so a later change of the stored view is persisted again.
      if (id !== lastFailedView) {
        try {
          if (UI.store.loadSettings().lastView !== id && UI.store.saveSettings({ lastView: id }) === false) lastFailedView = id; else lastFailedView = null;
        } catch (_) { lastFailedView = id; }
      }
      render();
    },
    setPrograms(list) {
      programs = list;
      core = C.buildContext(programs);
      if (!core.byId.has(state.store.current)) state.store.current = programs[0].id;
      ctx.update(() => {});
    },
    resetSavedData() {
      UI.store.clear();
      state.store.docs = {}; state.store.current = programs[0].id;
      state.sectionsRaw = null; savedSections = null; state.banners = []; state.views = {}; state.message = null;
      render();
    },
  };

  function confirmReset() { if (confirm('¿Eliminar TODO el progreso y las secciones guardados en este navegador?')) ctx.resetSavedData(); }

  function bannerBox(b) {
    return h('div', { class: 'msg ' + (b.kind || ''), role: 'alert' }, b.text,
      b.list && b.list.length ? h('ul', {}, b.list.slice(0, 10).map((x) => h('li', {}, x))) : null,
      h('div', { class: 'row', style: 'margin-top:.4rem' },
        b.reset ? h('button', { class: 'btn danger', onclick: confirmReset }, 'Restablecer datos guardados') : null,
        (b.actions || []).map((a) => h('button', { class: 'btn', onclick: () => a.run() }, a.label)),
        h('button', { class: 'btn', onclick: () => { removeBanner(b.id); if (b.onDismiss) { try { b.onDismiss(); } catch (_) { /* best effort */ } } render(); } }, 'Descartar')));
  }

  function dataMenu() {
    const actions = UI.getDataActions();
    if (!actions.length) return null;
    const menu = h('details', { class: 'menu' }, h('summary', {}, 'Datos'),
      h('div', { class: 'menu-items' }, actions.map((a) => h('button', {
        class: 'btn' + (a.danger ? ' danger' : ''),
        onclick: () => { menu.open = false; a.run(ctx); },
      }, a.label))));
    return menu;
  }

  function header() {
    return h('header', { class: 'top' },
      h('h1', {}, 'Comparador de pensums'),
      UI.programPicker ? UI.programPicker(ctx) : null,
      h('span', { class: 'spacer' }),
      dataMenu());
  }

  function renderView(view) {
    const mount = h('div', { class: 'view', 'data-view': view.id, role: 'tabpanel', id: panelId(view.id), 'aria-labelledby': tabId(view.id) });
    try {
      const out = view.render(mount, ctx);
      if (out) UI.append(mount, out);
      return mount;
    } catch (err) {
      // Never leave a blank page: show the error and a way out.
      return h('div', { class: 'msg bad', role: 'alert' }, 'No se pudo mostrar esta vista (' + (err && err.message) + '). Es posible que tus datos guardados estén dañados.',
        h('div', { class: 'row', style: 'margin-top:.4rem' }, h('button', { class: 'btn danger', onclick: confirmReset }, 'Restablecer datos guardados')));
    }
  }

  /** Build a piece of the page; if it throws, show `fallback()` instead so the page never goes blank. */
  function guarded(build, fallback) {
    try { return build(); } catch (err) { return fallback(err); }
  }
  const resetRow = () => h('div', { class: 'row', style: 'margin-top:.4rem' }, h('button', { class: 'btn danger', onclick: confirmReset }, 'Restablecer datos guardados'));

  const tabId = (id) => 'tab-' + id;
  const panelId = (id) => 'view-' + id;
  function findTab(mountPoint, id) {
    const want = tabId(id);
    const walk = (n) => { if (n.getAttribute && n.getAttribute('id') === want) return n; for (const c of n.children || []) { const r = c.nodeType === 1 ? walk(c) : null; if (r) return r; } return null; };
    return walk(mountPoint);
  }
  /** Tab bar: role=tablist, roving tabindex, Left/Right/Home/End switch views (automatic activation). */
  function tabBar(views) {
    const ids = views.map((v) => v.id);
    const onKey = (e, i) => {
      const k = e.key;
      let to = null;
      if (k === 'ArrowRight') to = (i + 1) % ids.length;
      else if (k === 'ArrowLeft') to = (i - 1 + ids.length) % ids.length;
      else if (k === 'Home') to = 0;
      else if (k === 'End') to = ids.length - 1;
      if (to === null) return;
      if (e.preventDefault) e.preventDefault();
      ctx.navigate(ids[to]); // the render keeps focus on the selected tab
    };
    // Only the selected tab points at its panel: render mounts just the current view's tabpanel, so
    // aria-controls on the other tabs would reference ids that are not in the DOM.
    return h('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'Vistas' }, views.map((v, i) => h('button', {
      type: 'button', role: 'tab', id: tabId(v.id), 'aria-selected': v.id === state.view ? 'true' : 'false',
      'aria-controls': v.id === state.view ? panelId(v.id) : null,
      tabindex: v.id === state.view ? '0' : '-1', onclick: () => ctx.navigate(v.id), onkeydown: (e) => onKey(e, i),
    }, v.label)));
  }

  function render() {
    const mountPoint = document.getElementById('app');
    const scroll = root.scrollY;
    const views = UI.getViews();
    const current = views.find((v) => v.id === state.view) || views[0];
    state.view = current ? current.id : null;
    const top = guarded(header, () => h('header', { class: 'top' }, h('h1', {}, 'Comparador de pensums')));
    const banners = guarded(() => state.banners.map(bannerBox), (err) => [h('div', { class: 'msg bad', role: 'alert' }, 'No se pudieron mostrar los avisos (' + (err && err.message) + ').', resetRow())]);
    const tabs = guarded(() => tabBar(views), () => h('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'Vistas' }));
    // keyboard users: a re-render must not drop focus from the tab they just used
    const ae = document.activeElement;
    const tabHadFocus = !!(ae && ae.getAttribute && ae.getAttribute('role') === 'tab');
    mountPoint.replaceChildren(top,
      h('main', { id: 'main-content', tabindex: '-1' }, banners, tabs,
        current ? renderView(current) : h('div', { class: 'msg' }, 'No hay vistas registradas.')));
    if (tabHadFocus) { const sel = findTab(mountPoint, state.view); if (sel && sel.focus) sel.focus(); }
    root.scrollTo(0, scroll);
    bus.emit('render', { view: state.view });
  }

  /** Landing view: the last one used if still registered, else Overview, else the first by order. */
  function initialView() {
    const views = UI.getViews();
    const has = (id) => views.some((v) => v.id === id);
    const last = UI.store.loadSettings().lastView;
    if (last && has(last)) return last;
    return has('overview') ? 'overview' : (views[0] ? views[0].id : null);
  }
  state.view = initialView();

  root.PensumApp = { ctx, state, store: state.store, render };
  if (UI.marker && UI.marker.attach) UI.marker.attach(ctx); // idempotent; marker also self-attaches
  if (UI.backup && UI.backup.attach) UI.backup.attach(ctx); // shows the "Imported backup ... Restore previous data" banner after a reload
  render();
})(globalThis);
