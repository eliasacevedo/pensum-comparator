/*
 * Pensum Comparator UI / registry: the extension points of the shell.
 * Owner: shared foundation. Feature modules PLUG IN here; they never edit app.js.
 *
 *   PensumUI.registerView({ id, label, order, render(root, ctx) })
 *       Top-level view (a tab). `render` appends its DOM to `root` (an empty element) and/or
 *       returns a node or array of nodes (appended for you). Re-registering an id replaces it.
 *       Views are listed by ascending `order` (ties: id). Reserved order slots:
 *       Overview 10, Map 20, Plan 30 (view id "progress"), Sections 40, Convalidation 50.
 *
 *   PensumUI.registerDataAction({ id, label, order, danger?, run(ctx) })
 *       Entry of the header "Data" menu, ascending `order`.
 *
 *   PensumUI.createBus() -> { on(event, fn) -> off, emit(event, payload) }
 *       Used by the shell to build `ctx.on / ctx.emit`. Listener errors are caught and logged.
 *
 * The `ctx` handed to render/run is documented in docs/ARCHITECTURE.md (built in src/app.js).
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};

  const views = new Map();
  const dataActions = new Map();
  const byOrder = (a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  function check(def, kind, fn) {
    if (!def || typeof def.id !== 'string' || !def.id) throw new Error(kind + ': "id" must be a non-empty string');
    if (typeof def.label !== 'string' || !def.label) throw new Error(kind + ' "' + def.id + '": "label" must be a non-empty string');
    if (typeof def[fn] !== 'function') throw new Error(kind + ' "' + def.id + '": "' + fn + '" must be a function');
    if (def.order != null && !Number.isFinite(def.order)) throw new Error(kind + ' "' + def.id + '": "order" must be a number');
  }

  function registerView(def) {
    check(def, 'registerView', 'render');
    views.set(def.id, { order: 100, ...def });
  }
  function registerDataAction(def) {
    check(def, 'registerDataAction', 'run');
    dataActions.set(def.id, { order: 100, ...def });
  }
  const getViews = () => [...views.values()].sort(byOrder);
  const getDataActions = () => [...dataActions.values()].sort(byOrder);

  function createBus() {
    const handlers = new Map();
    return {
      on(event, fn) {
        if (!handlers.has(event)) handlers.set(event, new Set());
        handlers.get(event).add(fn);
        return () => handlers.get(event).delete(fn);
      },
      emit(event, payload) {
        for (const fn of [...(handlers.get(event) || [])]) {
          try { fn(payload); } catch (err) { console.error('PensumUI listener for "' + event + '" failed:', err); }
        }
      },
    };
  }

  Object.assign(UI, { registerView, registerDataAction, getViews, getDataActions, createBus });
})(globalThis);
