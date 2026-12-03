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
 *   ctx.render()                 re-render without saving.   ctx.navigate(viewId)
 *   ctx.viewState(id, init)      per-view state bag, created from `init` on first use
 *   ctx.doc(programId?) / ctx.program() / ctx.status()    current progress doc / program / status
 *   ctx.setPrograms(list)        replace the program list (rebuilds ctx.core)
 *   ctx.addBanner({id, kind, text, list?, reset?}) / ctx.removeBanner(id) / ctx.resetSavedData()
 */
(function (root) {
  'use strict';
  const C = root.PensumCore;
  const UI = root.PensumUI;
  const { h } = UI;

  let programs = root.PENSUM_DATA;
  let core = C.buildContext(programs);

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
  if (loaded.problems.length) {
    addBanner({ id: 'storage', kind: 'bad', text: 'Some saved data was unreadable or invalid and was ignored or repaired (a raw copy was kept in browser storage).', list: loaded.problems, reset: true });
  }

  function doc(programId) {
    const id = programId || state.store.current;
    if (!state.store.docs[id]) state.store.docs[id] = C.emptyProgress(id, core.byId.get(id).university);
    return state.store.docs[id];
  }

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
    status: () => C.programStatus(core, state.store.current, C.passedCodes(doc().completed, doc().passingGrade)),
    addBanner, removeBanner,
    update(mutator, opts) {
      if (mutator && mutator(state, ctx) === false) return;
      if (!opts || opts.persist !== false) {
        let ok = UI.store.save(state.store);
        if (state.sectionsRaw !== savedSections) { ok = UI.store.saveSections(state.sectionsRaw) && ok; savedSections = state.sectionsRaw; }
        if (!ok) addBanner({ id: 'save', kind: 'bad', text: 'Could not save to browser storage (full or disabled). Export your progress to keep it.' });
      }
      bus.emit('change', { state });
      if (!opts || opts.render !== false) render();
    },
    render: () => render(),
    navigate(id) { state.view = id; bus.emit('view', { id }); render(); },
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

  function confirmReset() { if (confirm('Delete ALL saved progress and sections in this browser?')) ctx.resetSavedData(); }

  function bannerBox(b) {
    return h('div', { class: 'msg ' + (b.kind || ''), role: 'alert' }, b.text,
      b.list && b.list.length ? h('ul', {}, b.list.slice(0, 10).map((x) => h('li', {}, x))) : null,
      h('div', { class: 'row', style: 'margin-top:.4rem' },
        b.reset ? h('button', { class: 'btn danger', onclick: confirmReset }, 'Reset saved data') : null,
        h('button', { class: 'btn', onclick: () => { removeBanner(b.id); render(); } }, 'Dismiss')));
  }

  function dataMenu() {
    const actions = UI.getDataActions();
    if (!actions.length) return null;
    const menu = h('details', { class: 'menu' }, h('summary', {}, 'Data'),
      h('div', { class: 'menu-items' }, actions.map((a) => h('button', {
        class: 'btn' + (a.danger ? ' danger' : ''),
        onclick: () => { menu.open = false; a.run(ctx); },
      }, a.label))));
    return menu;
  }

  function header() {
    return h('header', { class: 'top' },
      h('h1', {}, 'Pensum Comparator'),
      UI.programPicker ? UI.programPicker(ctx) : null,
      h('span', { class: 'spacer' }),
      dataMenu());
  }

  function renderView(view) {
    const mount = h('div', { class: 'view', 'data-view': view.id });
    try {
      const out = view.render(mount, ctx);
      if (out) UI.append(mount, out);
      return mount;
    } catch (err) {
      // Never leave a blank page: show the error and a way out.
      return h('div', { class: 'msg bad', role: 'alert' }, 'This view could not be displayed (' + (err && err.message) + '). Your saved data may be damaged.',
        h('div', { class: 'row', style: 'margin-top:.4rem' }, h('button', { class: 'btn danger', onclick: confirmReset }, 'Reset saved data')));
    }
  }

  function render() {
    const mountPoint = document.getElementById('app');
    const scroll = root.scrollY;
    const views = UI.getViews();
    const current = views.find((v) => v.id === state.view) || views[0];
    state.view = current ? current.id : null;
    mountPoint.replaceChildren(header(),
      h('main', {}, state.banners.map(bannerBox),
        h('nav', { class: 'tabs', role: 'tablist' }, views.map((v) => h('button', { role: 'tab', 'aria-selected': v.id === state.view ? 'true' : 'false', onclick: () => ctx.navigate(v.id) }, v.label))),
        current ? renderView(current) : h('div', { class: 'msg' }, 'No views registered.')));
    root.scrollTo(0, scroll);
    bus.emit('render', { view: state.view });
  }

  root.PensumApp = { ctx, state, store: state.store, render };
  render();
})(globalThis);
