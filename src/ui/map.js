/*
 * Pensum Comparator UI / map: the "Map" view (order 20), the visual pensum.
 *
 * Owner: T5u. Docs: docs/map.md. Tests: tests/map.test.mjs. Load order: after dom/registry/store, before app.js.
 * Registers PensumUI.registerView({ id: 'map', label: 'Mapa', order: 20 }).
 * Exports PensumUI.map: the DOM-free logic (buildModel, linkSets, navigate, filterMatch, panelInfo,
 * creditsStrip, stateOf, ...) so it can be tested in Node, plus `render`.
 *
 * Contract with the marker (T7u): the map never changes pass state. It emits on ctx:
 *   'course:activate' {code, shiftKey, altKey, source:'map', intent:'select'|'toggle'|'details', key?}
 *   'semester:menu'   {semester, codes, anchor}
 * Cards: [data-code] [data-state] role="gridcell", inside [data-semester] role="row", inside
 * [data-map-grid] role="grid". Roving tabindex (one card has tabindex 0).
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};

  // ---------------------------------------------------------------------------------------------
  // Pure logic (no DOM)
  // ---------------------------------------------------------------------------------------------

  const STATE_LABEL = {
    passed: 'Aprobada', convalidated: 'Convalidada', exam: 'Aprobada por examen', available: 'Disponible',
    blocked: 'Bloqueada', 'in-plan': 'En el plan', failed: 'Reprobada',
  };
  const STATE_ICON = { passed: '✓', convalidated: '⇄', exam: '✎', available: '▶', blocked: '⊘', 'in-plan': '◆', failed: '!' };
  const STATES = Object.keys(STATE_LABEL);
  const DONE_STATES = ['passed', 'convalidated', 'exam'];
  const isDone = (s) => DONE_STATES.includes(s);
  const TIER_LETTER = { critical: 'C', high: 'H', medium: 'M', terminal: 'T' };
  const TIER_NAME = { critical: 'Crítica', high: 'Alta', medium: 'Media', terminal: 'Terminal' };
  const FILTERS = [['all', 'Todas'], ['available', 'Disponibles'], ['blocked', 'Bloqueadas'], ['remaining', 'Pendientes']];

  const isSlot = (c) => c.kind === 'elective-slot';
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  /** All|Available|Blocked|Remaining filter. Slots count as remaining while open. */
  function filterMatch(card, filter) {
    if (!filter || filter === 'all') return true;
    if (filter === 'available') return !isDone(card.state) && !!card.available;
    if (filter === 'blocked') return card.state === 'blocked';
    if (filter === 'remaining') return !isDone(card.state);
    return true;
  }

  /**
   * Visible state of a course. Priority: done (passed / convalidated / exam) > failed > in-plan > available > blocked.
   * `entries` must be the effective completed list (ctx.completed(), exam grants included).
   */
  function stateOf(row, ctx) {
    const { C, coreCtx, entries, passingGrade, planned } = ctx;
    const code = row.code;
    const equiv = (e) => coreCtx.equivalent(e.code, code);
    if (row.status === 'passed') {
      const own = entries.filter((e) => equiv(e) && C.passingEntries([e], passingGrade).size > 0);
      const via = new Set(own.map((e) => e.via || 'passed'));
      if (via.has('passed')) return 'passed';
      if (via.has('convalidated')) return 'convalidated';
      if (via.has('exam')) return 'exam';
      return 'passed';
    }
    const attempted = entries.some((e) => equiv(e) && e.via !== 'exam' && e.via !== 'convalidated' && (e.invalid || (e.grade !== null && e.grade !== undefined && e.grade !== '')));
    if (attempted) return 'failed';
    if (planned.has(code)) return 'in-plan';
    return row.status === 'available' ? 'available' : 'blocked';
  }

  function prereqGroups(C, course) {
    if (course.prereq) return course.prereq;
    return C.parsePrereq(course.prereqRaw);
  }

  /**
   * Builds everything the view needs from the program and its status.
   * input: { C, coreCtx, program, status, entries, plan, interested, passingGrade, critical? }
   * Returns { columns, cards (Map code -> card), edges, parents, children, critical:{courses,length}, strip }.
   */
  function buildModel(input) {
    const { C, coreCtx, program, status } = input;
    const entries = input.entries || [];
    const passingGrade = input.passingGrade;
    const planned = new Set();
    for (const s of (input.plan && input.plan.sections) || []) if (s && s.courseCode) planned.add(C.normCode(s.courseCode));
    if (!planned.size) for (const c of input.interested || []) planned.add(C.normCode(c));
    const sctx = { C, coreCtx, entries, passingGrade, planned };

    const rowByCode = new Map(status.rows.map((r) => [r.code, r]));
    const cards = new Map();
    for (const r of status.rows) {
      const c = r.course;
      cards.set(r.code, {
        code: r.code, displayCode: c.displayCode || C.displayCode(r.code), name: c.name, credits: c.credits,
        kind: c.kind, semester: c.semester, tier: r.tier, state: stateOf(r, sctx), available: r.status === 'available',
        slot: false, row: r,
      });
    }

    // Edges: prerequisite token -> course (through equivalence, same program).
    const parents = new Map(), children = new Map();
    for (const code of rowByCode.keys()) { parents.set(code, new Set()); children.set(code, new Set()); }
    const edges = [];
    for (const r of status.rows) {
      for (const group of prereqGroups(C, r.course).groups) {
        for (const tok of group) {
          for (const p of coreCtx.eqOf(tok)) {
            if (p === r.code || !rowByCode.has(p) || parents.get(r.code).has(p)) continue;
            parents.get(r.code).add(p); children.get(p).add(r.code);
            edges.push({ from: p, to: r.code });
          }
        }
      }
    }

    // Columns: numeric semesters, then electives (slots + touched electives), thesis, other.
    const numeric = new Map(), electives = [], thesis = [], other = [];
    for (const card of cards.values()) {
      if (card.kind === 'thesis' || card.semester === 'thesis') thesis.push(card);
      else if (card.kind === 'elective') { if (card.state !== 'available' && card.state !== 'blocked') electives.push(card); }
      else if (typeof card.semester === 'number') { if (!numeric.has(card.semester)) numeric.set(card.semester, []); numeric.get(card.semester).push(card); }
      else other.push(card);
    }
    const order = (a, b) => cmp(a.code, b.code);
    const columns = [...numeric.keys()].sort((a, b) => a - b).map((n) => ({
      key: 's' + n, semester: n, label: 'Semestre ' + n, cards: numeric.get(n).sort(order),
    }));
    const slotCards = (status.slots || []).map((s) => ({
      code: s.code, displayCode: C.displayCode(s.code), name: s.name, credits: s.total, kind: 'elective-slot', semester: 'electives',
      tier: null, state: s.filled >= s.total ? 'passed' : 'available', available: s.filled < s.total, slot: true,
      filled: s.filled, slotType: s.slotType, courses: s.courses, row: null,
    }));
    for (const s of slotCards) cards.set(s.code, s);
    const elective = [...slotCards, ...electives.sort(order)];
    if (elective.length) columns.push({ key: 'electives', semester: 'electives', label: 'Electivas', cards: elective });
    if (other.length) columns.push({ key: 'other', semester: 'other', label: 'Otras', cards: other.sort(order) });
    if (thesis.length) columns.push({ key: 'thesis', semester: 'thesis', label: 'Tesis', cards: thesis.sort(order) });

    let critical = input.critical;
    if (!critical && C.criticalPath) critical = C.criticalPath(program, status, { ctx: coreCtx });
    critical = critical || { length: 0, courses: [] };

    return { columns, cards, edges, parents, children, critical, strip: creditsStrip(columns) };
  }

  /** Credits per column: passed-ish vs total. Slots contribute their filled credits. */
  function creditsStrip(columns) {
    return columns.map((col) => {
      let total = 0, passed = 0;
      for (const c of col.cards) {
        total += c.credits || 0;
        if (c.slot) passed += Math.min(c.filled || 0, c.credits || 0);
        else if (isDone(c.state)) passed += c.credits || 0;
      }
      return { key: col.key, label: col.label, passed, total, remaining: total - passed };
    });
  }

  /** Ancestors (transitive prerequisites), descendants (transitive unlocks) and the edges between them. */
  function linkSets(model, code) {
    const walk = (map) => {
      const seen = new Set(), stack = [...(map.get(code) || [])];
      while (stack.length) {
        const n = stack.pop();
        if (seen.has(n) || n === code) continue;
        seen.add(n);
        for (const m of map.get(n) || []) stack.push(m);
      }
      return seen;
    };
    const ancestors = walk(model.parents), descendants = walk(model.children);
    const edges = [];
    for (const e of model.edges) {
      if (ancestors.has(e.from) && (ancestors.has(e.to) || e.to === code)) edges.push({ ...e, kind: 'anc' });
      else if (descendants.has(e.to) && (descendants.has(e.from) || e.from === code)) edges.push({ ...e, kind: 'desc' });
    }
    return { ancestors, descendants, edges };
  }

  /** Consecutive pairs of the critical path as edges. */
  function criticalEdges(model) {
    const cs = model.critical.courses || [];
    const out = [];
    for (let i = 1; i < cs.length; i++) out.push({ from: cs[i - 1], to: cs[i], kind: 'crit' });
    return out;
  }

  /**
   * Keyboard navigation over visible columns. `grid` is an array of arrays of codes (visible cards only).
   * Left/Right change column (row index clamped), Up/Down move inside it, Home/End jump in the column.
   */
  function navigate(grid, from, key) {
    const cols = grid.filter((c) => c.length);
    let ci = cols.findIndex((c) => c.includes(from));
    if (ci < 0) return cols.length ? cols[0][0] : null;
    let ri = cols[ci].indexOf(from);
    if (key === 'ArrowLeft') ci = Math.max(0, ci - 1);
    else if (key === 'ArrowRight') ci = Math.min(cols.length - 1, ci + 1);
    else if (key === 'ArrowUp') ri = Math.max(0, ri - 1);
    else if (key === 'ArrowDown') ri = Math.min(cols[ci].length - 1, ri + 1);
    else if (key === 'Home') ri = 0;
    else if (key === 'End') ri = cols[ci].length - 1;
    else return from;
    return cols[ci][Math.min(ri, cols[ci].length - 1)];
  }

  /** Human-readable data for the info panel of one card. */
  function panelInfo(model, code, ctx) {
    const { C, coreCtx, passed } = ctx;
    const card = model.cards.get(code);
    if (!card) return null;
    const nameOf = (c) => { const i = coreCtx.courseInfo(c); return i ? i.name : ''; };
    const info = { code, displayCode: card.displayCode, name: card.name, state: card.state, credits: card.credits, tier: card.tier, slot: card.slot, prereqs: [], all: false, missing: '', unlocks: [], unlocksTotal: 0 };
    if (card.slot) {
      info.slotText = card.filled + ' / ' + card.credits + ' créditos' + (card.courses && card.courses.length ? ' (' + card.courses.join(', ') + ')' : '');
      return info;
    }
    const row = card.row;
    const course = row.course;
    const p = prereqGroups(C, course);
    info.all = !!p.all;
    info.prereqs = p.groups.map((g) => g.map((tok) => ({ code: tok, name: nameOf(tok), done: coreCtx.anyIn(tok, passed) })));
    info.missing = C.formatMissing(row.missingGroups, row.missingAll);
    const isElec = (c) => (model.cards.get(c) || {}).kind === 'elective';
    info.elective = course.kind === 'elective';
    info.prereqs.forEach((g) => g.forEach((t) => { t.elective = [...coreCtx.eqOf(t.code)].some(isElec); }));
    info.unlocks = [...(model.children.get(code) || [])].sort().map((c) => ({ code: c, name: (model.cards.get(c) || {}).name || '', elective: isElec(c) }));
    const desc = linkSets(model, code).descendants;
    info.unlocksTotal = desc.size;
    info.unlocksElective = [...desc].filter(isElec).length;
    return info;
  }

  const cardLabel = (card) => card.displayCode + ' ' + card.name + (card.kind === 'elective' ? ' (optativa)' : '') + ', ' + STATE_LABEL[card.state] + ', ' + card.credits + ' créditos';

  // ---------------------------------------------------------------------------------------------
  // Styles (injected once, scoped under .pm)
  // ---------------------------------------------------------------------------------------------

  const CSS = `
.pm{--pm-col:11.5rem;--pm-gap:.7rem;--pm-sel:var(--accent);--pm-crit:var(--accent);display:flex;gap:1rem;align-items:flex-start}
.pm-main{flex:1;min-width:0}
.pm-bar{display:flex;flex-wrap:wrap;gap:.5rem 1rem;align-items:center;margin:0 0 .6rem}
.pm-chips{display:flex;gap:.3rem;flex-wrap:wrap}
.pm-chip,.pm-toggle{font:inherit;font-size:.85rem;padding:.25rem .65rem;border:1px solid var(--border);background:var(--panel);color:var(--text);border-radius:999px;cursor:pointer}
.pm-chip[aria-pressed=true],.pm-toggle[aria-pressed=true]{background:var(--accent);color:var(--accent-text);border-color:var(--accent)}
.pm-chip:focus-visible,.pm-toggle:focus-visible,.pm-card:focus-visible,.pm-menu:focus-visible,.pm-close:focus-visible,.pm-actions button:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.pm-legend{display:flex;flex-wrap:wrap;gap:.25rem .9rem;font-size:.8rem;color:var(--muted);margin:0 0 .6rem;padding:0;list-style:none}
.pm-legend .pm-ico{margin-right:.25rem}
.pm-board{overflow-x:auto;padding:.25rem .25rem .5rem;border:1px solid var(--border);border-radius:10px;background:var(--panel)}
.pm-canvas{position:relative;display:inline-block;min-width:100%}
.pm-grid{display:flex;gap:var(--pm-gap);align-items:flex-start;position:relative;z-index:1}
.pm-col{min-width:var(--pm-col);flex:1 0 var(--pm-col);display:flex;flex-direction:column;gap:.5rem}
.pm-head{display:flex;align-items:center;justify-content:space-between;font-weight:600;font-size:.85rem;padding:.1rem .2rem}
.pm-menu{font:inherit;border:1px solid transparent;background:transparent;color:var(--muted);border-radius:6px;cursor:pointer;padding:.05rem .4rem;line-height:1.2}
.pm-menu:hover{border-color:var(--border);color:var(--text)}
.pm-card{position:relative;display:block;text-align:left;padding:.4rem .5rem .4rem .55rem;border:1px solid var(--border);border-left-width:5px;border-radius:8px;background:var(--panel);color:var(--text);cursor:pointer;min-height:4.4rem;transition:opacity .15s,box-shadow .15s}
.pm-top{display:flex;align-items:center;gap:.35rem;font-size:.78rem}
.pm-code{font-weight:700;font-size:.85rem;letter-spacing:.01em}
.pm-cr{margin-left:auto;color:var(--muted)}
.pm-badge{display:inline-block;min-width:1.3rem;text-align:center;font-size:.7rem;font-weight:700;border-radius:4px;border:1px solid currentColor;padding:0 .2rem}
.pm-tag{font-size:.65rem;color:var(--muted);border:1px solid var(--border);border-radius:4px;padding:0 .25rem}
.pm-badge.critical{color:var(--critical)}.pm-badge.high{color:var(--high)}.pm-badge.medium{color:var(--medium)}.pm-badge.terminal{color:var(--terminal)}
.pm-name{font-size:.8rem;line-height:1.25;margin:.2rem 0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.pm-st{display:flex;align-items:center;gap:.3rem;font-size:.74rem;color:var(--muted)}
.pm-ico{display:inline-flex;align-items:center;justify-content:center;width:1.15rem;height:1.15rem;border-radius:50%;border:1.5px solid currentColor;font-size:.7rem;font-weight:700;line-height:1}
.pm-sbtn{cursor:pointer}
.pm-card[data-state=passed]{border-left-color:var(--ok);background:var(--ok-bg)}.pm-card[data-state=passed] .pm-st{color:var(--ok)}
.pm-card[data-state=convalidated]{border-left-color:var(--ok);background:var(--ok-bg);border-style:solid dashed solid solid}.pm-card[data-state=convalidated] .pm-st{color:var(--ok)}
.pm-card[data-state=exam]{border-left-color:var(--ok);background:var(--ok-bg);border-style:solid double solid solid;border-right-width:4px}.pm-card[data-state=exam] .pm-st{color:var(--ok)}
.pm-card[data-state=available]{border-left-color:var(--accent)}.pm-card[data-state=available] .pm-st{color:var(--accent)}
.pm-card[data-state=blocked]{border-left-color:var(--muted);background:repeating-linear-gradient(135deg,transparent 0 6px,var(--border) 6px 7px),var(--panel);color:var(--muted)}
.pm-card[data-state=in-plan]{border-left-color:var(--warn);background:var(--warn-bg)}.pm-card[data-state=in-plan] .pm-st{color:var(--warn)}
.pm-card[data-state=failed]{border-left-color:var(--bad);background:var(--bad-bg)}.pm-card[data-state=failed] .pm-st{color:var(--bad)}
.pm-card.pm-off{opacity:.3}
.pm-card.pm-dim{background:var(--bg);border-color:var(--border);color:var(--muted);box-shadow:none}
.pm-card.pm-dim .pm-st,.pm-card.pm-dim .pm-cr{color:var(--muted)}
.pm-card.pm-anc{box-shadow:0 0 0 2px var(--accent)}
.pm-card.pm-desc{outline:2px dashed var(--accent);outline-offset:1px}
.pm-card.pm-sel{box-shadow:0 0 0 3px var(--pm-sel)}
.pm-card.pm-crit{box-shadow:0 0 0 2px var(--pm-crit)}
.pm-strip{display:flex;gap:var(--pm-gap);margin-top:.6rem;font-size:.72rem;color:var(--muted)}
.pm-strip>div{min-width:var(--pm-col);flex:1 0 var(--pm-col)}
.pm-meter{height:.5rem;border-radius:4px;background:var(--border);overflow:hidden;margin-bottom:.15rem}
.pm-meter>span{display:block;height:100%;background:var(--ok)}
.pm-links{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;overflow:visible}
.pm-links path{fill:none;stroke-width:2;stroke:var(--accent)}
.pm-links path.desc{stroke-dasharray:6 4;opacity:.85}
.pm-links path.crit{stroke:var(--pm-crit);stroke-width:3}
.pm-side{flex:0 0 17rem;position:sticky;top:.5rem;border:1px solid var(--border);border-radius:10px;background:var(--panel);padding:.7rem .8rem;font-size:.85rem}
.pm-side h3{margin:0 0 .3rem;font-size:1rem}
.pm-side ul{margin:.2rem 0 .5rem;padding-left:1.1rem}
.pm-side .pm-hint{color:var(--muted)}
.pm-side .done{color:var(--ok)}
.pm-grip,.pm-actions{display:none}
.pm-close{float:right;font:inherit;border:1px solid var(--border);background:transparent;color:var(--text);border-radius:6px;cursor:pointer;padding:0 .45rem}
@media (max-width:719px){
.pm{flex-direction:column;align-items:stretch}
.pm-main{width:100%}
.pm-board{scroll-snap-type:x mandatory;width:100%}
.pm-col{scroll-snap-align:start;--pm-col:78vw}
.pm-grid,.pm-strip{--pm-col:78vw}
.pm-col,.pm-strip>div{flex:0 0 var(--pm-col)}
.pm-links{display:none}
.pm-side{position:fixed;left:0;right:0;bottom:0;top:auto;flex:none;border-radius:12px 12px 0 0;max-height:45vh;overflow:auto;z-index:20;box-shadow:0 -4px 16px rgba(0,0,0,.25);padding-bottom:calc(.7rem + env(safe-area-inset-bottom,0px));touch-action:pan-y;overscroll-behavior:contain}
.pm-side:focus{outline:none}
.pm-side.pm-empty{display:none}
.pm.pm-sheet-open{padding-bottom:46vh}
.pm-grip{display:block;width:2.5rem;height:.28rem;border-radius:99px;background:var(--border);margin:0 auto .5rem}
.pm-close{min-width:2.75rem;min-height:2.75rem;font-size:1.2rem}
.pm-actions{display:flex;gap:.5rem;flex-wrap:wrap;margin:.6rem 0 0}
.pm-actions button{font:inherit;min-height:2.75rem;padding:.4rem .9rem;border:1px solid var(--border);background:var(--panel);color:var(--text);border-radius:8px;cursor:pointer}
.pm-actions button.pm-primary{background:var(--accent);color:var(--accent-text);border-color:var(--accent)}
.pm-actions button:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
}
@media (prefers-reduced-motion:reduce){.pm-card{transition:none}}
`;

  /** True when no real element holds focus (the focused node was just removed), so restoring focus cannot steal it. */
  function focusIsFree() {
    if (typeof document === 'undefined') return true;
    const a = document.activeElement;
    return !a || a === document.body || a === document.documentElement;
  }

  function injectStyle() {
    if (typeof document === 'undefined' || !document.head || !document.head.appendChild) return;
    if (document.querySelector && document.querySelector('style[data-module="map"]')) return;
    const st = document.createElement('style');
    st.setAttribute('data-module', 'map');
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  // ---------------------------------------------------------------------------------------------
  // View
  // ---------------------------------------------------------------------------------------------

  const SVGNS = 'http://www.w3.org/2000/svg';
  let observer = null;     // ResizeObserver of the current render
  let redrawCurrent = null; // window-resize hook of the current render
  let resizeBound = false;
  const bound = new WeakSet(); // contexts already listening for map:showCriticalPath
  let panelCurrent = null;     // re-renders the info panel of the current render (viewport changes)
  /** Below 720px the info panel is a bottom sheet (same breakpoint as the CSS). */
  const isMobile = () => !!(root.matchMedia && root.matchMedia('(max-width: 719px)').matches);
  const SWIPE_CLOSE_PX = 70;
  let mapInstances = 0;     // distinguishes the ids of separate map renders

  /** The dashboard navigates to the map and then emits this: switch the critical path on and re-render. */
  function bindShowCritical(ctx) {
    if (typeof ctx.on !== 'function' || bound.has(ctx)) return;
    bound.add(ctx);
    ctx.on('map:showCriticalPath', () => {
      const vs = ctx.viewState('map', { programId: null, selected: null, filter: 'all', showCritical: false, focusCode: null, hasFocus: false });
      vs.showCritical = true; vs.selected = null;
      if (typeof ctx.render === 'function') ctx.render();
    });
  }

  function render(rootEl, ctx) {
    const { h } = UI;
    injectStyle();
    bindShowCritical(ctx);
    const program = ctx.program();
    const vs = ctx.viewState('map', { programId: null, selected: null, filter: 'all', showCritical: false, focusCode: null, hasFocus: false });
    if (vs.programId !== program.id) Object.assign(vs, { programId: program.id, selected: null, focusCode: null, hasFocus: false });

    const C = ctx.C, coreCtx = ctx.core;
    const status = ctx.status();
    const doc = ctx.doc();
    const passed = ctx.passed();
    const model = buildModel({
      C, coreCtx, program, status, entries: ctx.completed(), plan: doc.plan, interested: doc.interested, passingGrade: doc.passingGrade,
    });
    const pinfo = { C, coreCtx, passed };
    if (vs.selected && !model.cards.has(vs.selected)) vs.selected = null;

    const instanceId = ++mapInstances;
    let titleSeq = 0;
    const els = new Map();   // code -> card element
    let hover = null;
    let focusInside = false;
    const emit = (code, intent, e) => {
      const card = model.cards.get(code);
      if (!card || card.slot) return;
      const p = { code, shiftKey: !!(e && e.shiftKey), altKey: !!(e && e.altKey), source: 'map', intent };
      if (e && e.key) p.key = e.key;
      if (e && e.anchor) p.anchor = e.anchor;
      ctx.emit('course:activate', p);
    };

    const visibleGrid = () => model.columns.map((col) => col.cards.filter((c) => filterMatch(c, vs.filter)).map((c) => c.code));
    const activeCode = () => hover || (focusInside ? vs.focusCode : null) || vs.selected;

    // ---- card ----
    function cardEl(card) {
      const slot = card.slot;
      const stateBtn = h('span', { class: 'pm-ico pm-sbtn', 'data-action': 'toggle-state', 'aria-hidden': 'true', title: slot ? '' : 'Alternar aprobada' }, STATE_ICON[card.state]);
      const stateText = slot ? (card.state === 'passed' ? 'Completo' : 'Abierto') + ' ' + card.filled + '/' + card.credits : STATE_LABEL[card.state];
      const el = h('div', {
        class: 'pm-card', role: 'gridcell', tabindex: '-1', 'data-code': card.code, 'data-state': card.state,
        'aria-label': cardLabel(card), 'aria-selected': 'false',
        onclick: (e) => {
          // the state toggle is a quick action: it must not open or close the bottom sheet
          if (e.target && e.target.closest && e.target.closest('[data-action="toggle-state"]') && !slot) { select(card.code, { sheet: !!vs.sheetOpen, quick: true }); emit(card.code, 'toggle', e); return; }
          vs.focusCode = card.code;
          select(card.code, { sheet: true });
          emit(card.code, e.shiftKey ? 'details' : 'select', e);
        },
        ondblclick: (e) => emit(card.code, 'toggle', e),
        onmouseenter: () => { hover = card.code; refresh(); },
        onmouseleave: () => { if (hover === card.code) { hover = null; refresh(); } },
        onfocus: () => { focusInside = true; vs.hasFocus = true; vs.focusCode = card.code; refresh(); },
        onblur: () => {
          // Re-rendering removes the focused node; keep the flag then so focus can be restored.
          const g = gridEl;
          if (typeof setTimeout === 'function') setTimeout(() => {
            if (g.isConnected !== false) {
              if (!(g.contains && g.contains(document.activeElement))) { focusInside = false; vs.hasFocus = false; refresh(); }
            } else if (!focusIsFree()) { focusInside = false; vs.hasFocus = false; } // grid replaced because focus moved elsewhere (e.g. a view switch)
          }, 0);
        },
        onkeydown: (e) => onKey(card, e),
      },
        h('div', { class: 'pm-top' },
          h('span', { class: 'pm-code' }, card.displayCode),
          card.tier ? h('span', { class: 'pm-badge ' + card.tier, title: 'Importancia ' + TIER_NAME[card.tier].toLowerCase(), 'aria-hidden': 'true' }, TIER_LETTER[card.tier]) : null,
          card.kind === 'elective' ? h('span', { class: 'pm-tag' }, 'Optativa') : null,
          h('span', { class: 'pm-cr' }, card.credits + ' cr')),
        h('div', { class: 'pm-name', title: card.name }, card.name),
        h('div', { class: 'pm-st' }, stateBtn, h('span', { class: 'pm-stt' }, stateText)));
      els.set(card.code, el);
      return el;
    }

    function onKey(card, e) {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown' || k === 'Home' || k === 'End') {
        e.preventDefault && e.preventDefault();
        const next = navigate(visibleGrid(), card.code, k);
        if (next && next !== card.code) focusCard(next);
      } else if (k === ' ' || k === 'Spacebar' || k === 'Enter') {
        e.preventDefault && e.preventDefault();
        select(card.code);
        emit(card.code, 'toggle', { key: k === 'Spacebar' ? ' ' : k, shiftKey: e.shiftKey, altKey: e.altKey });
      } else if (k === 'Escape' || k === 'Esc') {
        select(null);
      }
    }

    function focusCard(code) {
      vs.focusCode = code;
      const el = els.get(code);
      if (!el) return;
      refresh();
      if (el.focus) el.focus({ preventScroll: false });
    }

    // opts.sheet: a tap/click on a card; on small screens that opens the bottom sheet (keyboard navigation never does).
    // opts.quick: the card's state toggle; it keeps the sheet as it is and does not move focus.
    function select(code, opts) {
      vs.selected = code;
      vs.sheetOpen = !!code && !!(opts && opts.sheet);
      refresh();
      renderPanel();
      if (vs.sheetOpen && isMobile() && !(opts && opts.quick) && side.focus) side.focus(); // screen readers land on the sheet
    }
    /** Close the details (sheet or side panel) and give focus back to the card that was open. */
    function closeDetails() {
      const code = vs.selected;
      select(null);
      if (code && els.get(code)) focusCard(code);
    }

    // ---- structure ----
    const columnEls = model.columns.map((col) => {
      const numeric = typeof col.semester === 'number';
      const head = h('div', { class: 'pm-head', role: 'rowheader' },
        h('span', {}, col.label),
        numeric ? h('button', {
          type: 'button', class: 'pm-menu', 'data-action': 'semester-menu', 'aria-label': 'Acciones de ' + col.label, 'aria-haspopup': 'menu', title: 'Acciones del semestre',
          onclick: (e) => ctx.emit('semester:menu', { semester: col.semester, codes: col.cards.filter((c) => !c.slot).map((c) => c.code), anchor: e.currentTarget || e.target }),
        }, '⋯') : null);
      return h('div', { class: 'pm-col', role: 'row', 'data-semester': String(col.semester), 'aria-label': col.label }, head, col.cards.map(cardEl));
    });
    const gridEl = h('div', { class: 'pm-grid', role: 'grid', 'data-map-grid': '', 'aria-label': 'Mapa del pensum, ' + program.name }, columnEls);
    const svg = typeof document.createElementNS === 'function' ? document.createElementNS(SVGNS, 'svg') : h('svg', {});
    svg.setAttribute('class', 'pm-links'); svg.setAttribute('aria-hidden', 'true');
    const canvas = h('div', { class: 'pm-canvas' }, svg, gridEl,
      h('div', { class: 'pm-strip', 'aria-label': 'Créditos por semestre' }, model.strip.map((s) => h('div', { title: s.label + ': ' + s.passed + ' de ' + s.total + ' créditos aprobados' },
        h('div', { class: 'pm-meter' }, h('span', { style: 'width:' + (s.total ? Math.round((s.passed / s.total) * 100) : 0) + '%' })),
        s.passed + ' / ' + s.total + ' cr'))));
    const board = h('div', { class: 'pm-board', onclick: (e) => { if (e.target === board || e.target === canvas || e.target === gridEl) select(null); } }, canvas);

    // ---- toolbar ----
    const chips = FILTERS.map(([id, label]) => h('button', {
      type: 'button', class: 'pm-chip', 'data-filter': id, 'aria-pressed': String(vs.filter === id),
      onclick: () => { vs.filter = id; syncChips(); refresh(); },
    }, label));
    const syncChips = () => FILTERS.forEach(([id], i) => chips[i].setAttribute('aria-pressed', String(vs.filter === id)));
    const critLabel = 'Mostrar ruta crítica' + (model.critical.length ? ' (' + UI.plural(model.critical.length, 'semestre') + ')' : '');
    const critBtn = h('button', {
      type: 'button', class: 'pm-toggle', 'data-action': 'critical-path', 'aria-pressed': String(vs.showCritical),
      title: 'Cadena más larga de prerrequisitos que aún faltan por aprobar: el mínimo de semestres restantes',
      onclick: () => { vs.showCritical = !vs.showCritical; critBtn.setAttribute('aria-pressed', String(vs.showCritical)); refresh(); },
    }, critLabel);
    const legend = h('ul', { class: 'pm-legend', 'aria-label': 'Leyenda' },
      STATES.map((s) => h('li', {}, h('span', { class: 'pm-ico' }, STATE_ICON[s]), STATE_LABEL[s])),
      Object.keys(TIER_LETTER).map((t) => h('li', {}, h('span', { class: 'pm-badge ' + t }, TIER_LETTER[t]), ' ' + TIER_NAME[t])));
    const side = h('aside', { class: 'pm-side pm-empty', 'aria-live': 'polite', 'aria-label': 'Detalles de la materia', tabindex: '-1' });
    // Swipe down closes the sheet (small screens only; only when the sheet content is scrolled to the top).
    let swipeY = null, swipeDy = 0;
    const sheetOn = () => isMobile() && !!vs.selected && !!vs.sheetOpen;
    side.addEventListener('touchstart', (e) => { if (!sheetOn() || (side.scrollTop || 0) > 0 || !(e.touches && e.touches[0])) { swipeY = null; return; } swipeY = e.touches[0].clientY; swipeDy = 0; });
    side.addEventListener('touchmove', (e) => {
      if (swipeY === null || !(e.touches && e.touches[0])) return;
      swipeDy = Math.max(0, e.touches[0].clientY - swipeY);
      if (side.style) side.style.transform = swipeDy ? 'translateY(' + swipeDy + 'px)' : '';
    });
    const endSwipe = () => {
      if (swipeY === null) return;
      const far = swipeDy >= SWIPE_CLOSE_PX;
      swipeY = null; swipeDy = 0;
      if (side.style) side.style.transform = '';
      if (far) closeDetails();
    };
    side.addEventListener('touchend', endSwipe);
    side.addEventListener('touchcancel', () => { swipeY = null; swipeDy = 0; if (side.style) side.style.transform = ''; });
    side.addEventListener('keydown', (e) => {
      // Non-modal on purpose (the map stays usable): Esc closes it, Tab is NOT trapped and leaves it naturally.
      if (e.key === 'Escape' || e.key === 'Esc') { if (e.stopPropagation) e.stopPropagation(); if (vs.selected) closeDetails(); }
    });
    const main = h('div', { class: 'pm-main' },
      h('div', { class: 'pm-bar' }, h('div', { class: 'pm-chips', role: 'group', 'aria-label': 'Filtrar materias' }, chips), critBtn),
      legend, board);
    const wrap = h('div', { class: 'pm' }, main, side);

    // ---- info panel ----
    function renderPanel() {
      const mobile = isMobile();
      const info = vs.selected ? panelInfo(model, vs.selected, pinfo) : null;
      const open = !!info && (!mobile || !!vs.sheetOpen);
      side.className = 'pm-side' + (open ? '' : ' pm-empty');
      wrap.className = 'pm' + (open && mobile ? ' pm-sheet-open' : '');
      // Small screens: the panel is a bottom sheet (a dialog that does not block the map). Larger: a plain side panel.
      side.setAttribute('role', mobile ? 'dialog' : 'complementary');
      side.setAttribute('aria-live', mobile ? 'off' : 'polite');
      if (mobile) side.setAttribute('aria-modal', 'false'); else side.removeAttribute('aria-modal');
      if (!info || !open) {
        side.removeAttribute('aria-labelledby'); // the heading is gone; the aria-label names the aside
        side.replaceChildren(h('p', { class: 'pm-hint' }, 'Selecciona una materia para ver sus prerrequisitos y lo que desbloquea. Pasa el cursor o enfoca una materia para dibujar sus enlaces.'));
        return;
      }
      const titleId = 'pm-sheet-title-' + instanceId + '-' + (++titleSeq); // unique per open and per map view (two views in one document must not collide)
      const parts = [
        h('div', { class: 'pm-grip', 'aria-hidden': 'true' }),
        h('button', { type: 'button', class: 'pm-close', 'aria-label': 'Cerrar detalles', onclick: closeDetails }, '×'),
        h('h3', { id: titleId }, info.displayCode + ' ' + info.name, info.elective ? h('span', { class: 'pm-tag', style: 'margin-left:.4rem;font-weight:400' }, 'Optativa') : null),
        h('p', {}, STATE_LABEL[info.state] + ' · ' + info.credits + ' créditos' + (info.tier ? ' · Importancia ' + TIER_NAME[info.tier].toLowerCase() : '')),
      ];
      side.setAttribute('aria-labelledby', titleId);
      if (info.slot) parts.push(h('p', {}, 'Cupo de electiva: ' + info.slotText));
      else {
        if (info.state === 'blocked' && info.missing) parts.push(h('p', { class: 'pm-miss' }, 'Bloqueada: ' + info.missing + '.'));
        parts.push(h('b', {}, 'Prerrequisitos'));
        parts.push(info.prereqs.length || info.all
          ? h('ul', {}, info.prereqs.map((g) => h('li', {}, g.map((t, i) => [i ? ' o ' : '', h('span', { class: t.done ? 'done' : '' }, (t.done ? '✓ ' : '') + t.code + (t.name ? ' ' + t.name : '')), t.elective ? h('span', { class: 'pm-tag', style: 'margin-left:.3rem' }, 'Optativa') : null]))),
            info.all ? h('li', {}, 'Todas las materias obligatorias y los cupos de electivas') : null)
          : h('p', { class: 'pm-hint' }, 'Ninguno'));
        const unlockReq = info.unlocksTotal - info.unlocksElective;
        const totalText = info.unlocksElective ? info.unlocksTotal + ' en total: ' + unlockReq + (unlockReq === 1 ? ' obligatoria' : ' obligatorias') + ' y ' + info.unlocksElective + (info.unlocksElective === 1 ? ' optativa' : ' optativas') : info.unlocksTotal + ' en total';
        parts.push(h('b', {}, 'Desbloquea' + (info.unlocksTotal ? ' (' + info.unlocks.length + (info.unlocks.length === 1 ? ' directa' : ' directas') + ', ' + totalText + ')' : '')));
        const unlockItem = (u) => h('li', {}, u.code + ' ' + u.name);
        const directReq = info.unlocks.filter((u) => !u.elective), directElec = info.unlocks.filter((u) => u.elective);
        if (!info.unlocks.length) parts.push(h('p', { class: 'pm-hint' }, 'Ninguna materia depende de ella'));
        else if (!directElec.length) parts.push(h('ul', {}, directReq.map(unlockItem)));
        else {
          if (directReq.length) parts.push(h('div', { class: 'pm-hint' }, 'Obligatorias (' + directReq.length + ')'), h('ul', {}, directReq.map(unlockItem)));
          parts.push(h('div', { class: 'pm-hint' }, 'Optativas (' + directElec.length + ')'), h('ul', {}, directElec.map(unlockItem)));
        }
        // Actions: same intents as double-click and Shift+click, as real buttons (touch has neither).
        const done = isDone(info.state);
        const markBtn = h('button', {
          type: 'button', class: 'pm-primary', 'data-action': 'sheet-toggle',
          onclick: (e) => {
            // the toggle re-renders synchronously and render() consumes the flag; clear it either way so a
            // refused/ignored toggle cannot leave it behind to steal focus on a later unrelated render
            vs.sheetFocus = 'mark';
            try { emit(info.code, 'toggle', e); } finally { vs.sheetFocus = null; }
          },
        }, done ? 'Desmarcar aprobada' : 'Marcar como aprobada');
        const detailsBtn = h('button', { type: 'button', 'data-action': 'sheet-details', onclick: (e) => emit(info.code, 'details', { anchor: e.currentTarget || e.target }) }, 'Detalles');
        parts.push(h('div', { class: 'pm-actions' }, markBtn, detailsBtn));
        markEl = markBtn;
      }
      side.replaceChildren(...parts);
    }
    let markEl = null;

    // ---- highlight, filter, roving tabindex, links ----
    function refresh() {
      const code = activeCode();
      const sets = code && model.cards.has(code) && !model.cards.get(code).slot ? linkSets(model, code) : null;
      const crit = vs.showCritical && !sets ? new Set(model.critical.courses) : null;
      const visible = visibleGrid();
      const visSet = new Set([].concat(...visible));
      let rove = vs.focusCode && visSet.has(vs.focusCode) ? vs.focusCode : (vs.selected && visSet.has(vs.selected) ? vs.selected : (visible.find((c) => c.length) || [])[0]);
      for (const [c, el] of els) {
        const off = !visSet.has(c);
        const cls = ['pm-card'];
        if (off) cls.push('pm-off');
        if (sets) {
          if (c === code) cls.push('pm-focus');
          else if (sets.ancestors.has(c)) cls.push('pm-anc');
          else if (sets.descendants.has(c)) cls.push('pm-desc');
          else cls.push('pm-dim');
        } else if (crit && crit.has(c)) cls.push('pm-crit');
        if (c === vs.selected) cls.push('pm-sel');
        el.className = cls.join(' ');
        el.setAttribute('tabindex', c === rove && !off ? '0' : '-1');
        el.setAttribute('aria-selected', String(c === vs.selected));
        el.setAttribute('aria-hidden', String(off)); // filtered-out cards are dimmed below 4.5:1 and skipped by the keyboard: hide them from assistive tech too
      }
      vs.rove = rove;
      const edges = sets ? sets.edges : vs.showCritical ? criticalEdges(model) : [];
      scheduleDraw(edges);
    }

    // Measure everything first, then write the paths (no interleaved reads/writes).
    let pendingEdges = [];
    let frame = 0;
    function scheduleDraw(edges) {
      pendingEdges = edges;
      if (typeof requestAnimationFrame !== 'function') return;
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; draw(pendingEdges); });
    }
    function draw(edges) {
      if (!canvas.getBoundingClientRect || canvas.isConnected === false) return;
      const base = canvas.getBoundingClientRect();
      const rects = new Map();
      const need = new Set();
      edges.forEach((e) => { need.add(e.from); need.add(e.to); });
      for (const c of need) {
        const el = els.get(c);
        if (el && !String(el.className).includes('pm-off')) { const r = el.getBoundingClientRect(); rects.set(c, { l: r.left - base.left, r: r.right - base.left, t: r.top - base.top, b: r.bottom - base.top }); }
      }
      const paths = [];
      for (const e of edges) {
        const a = rects.get(e.from), b = rects.get(e.to);
        if (!a || !b) continue;
        paths.push({ d: linkPath(a, b), kind: e.kind });
      }
      svg.replaceChildren(...paths.map((p) => {
        const el = document.createElementNS(SVGNS, 'path');
        el.setAttribute('d', p.d); el.setAttribute('class', p.kind);
        return el;
      }));
    }
    const redraw = () => scheduleDraw(pendingEdges);

    // ---- mount ----
    rootEl.appendChild(wrap);
    refresh();
    renderPanel();
    panelCurrent = renderPanel;
    if (vs.sheetFocus && isMobile() && vs.sheetOpen) {
      // the sheet was rebuilt by a state change (Mark passed): keep focus on its action button
      // (deferred: the view is attached to the page only after render() returns)
      const want = vs.sheetFocus, target = markEl; vs.sheetFocus = null;
      const later = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f) => setTimeout(f, 0);
      later(() => { if (want === 'mark' && target && target.focus && target.isConnected !== false && focusIsFree()) target.focus({ preventScroll: true }); });
    } else vs.sheetFocus = null;
    if (observer) { observer.disconnect(); observer = null; }
    if (typeof ResizeObserver === 'function') { observer = new ResizeObserver(redraw); observer.observe(canvas); }
    redrawCurrent = redraw;
    if (!resizeBound && typeof window !== 'undefined' && window.addEventListener) {
      resizeBound = true;
      window.addEventListener('resize', () => { if (redrawCurrent) redrawCurrent(); if (panelCurrent) panelCurrent(); });
    }
    if (vs.hasFocus && vs.rove && els.get(vs.rove) && els.get(vs.rove).focus && focusIsFree()) {
      const el = els.get(vs.rove);
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => el.focus({ preventScroll: true }));
      else el.focus({ preventScroll: true });
    }
    return null;
  }

  /** Cubic path between two card rects: right edge -> left edge, or bottom -> top when not left-to-right. */
  function linkPath(a, b) {
    const f = (n) => Math.round(n * 10) / 10;
    if (b.l > a.r + 4) {
      const x1 = a.r, y1 = (a.t + a.b) / 2, x2 = b.l, y2 = (b.t + b.b) / 2;
      const dx = Math.max(30, (x2 - x1) / 2);
      return 'M' + f(x1) + ' ' + f(y1) + ' C' + f(x1 + dx) + ' ' + f(y1) + ' ' + f(x2 - dx) + ' ' + f(y2) + ' ' + f(x2) + ' ' + f(y2);
    }
    const down = b.t >= a.t;
    const x1 = (a.l + a.r) / 2, y1 = down ? a.b : a.t, x2 = (b.l + b.r) / 2, y2 = down ? b.t : b.b;
    const dy = Math.max(30, Math.abs(y2 - y1) / 2) * (down ? 1 : -1);
    return 'M' + f(x1) + ' ' + f(y1) + ' C' + f(x1) + ' ' + f(y1 + dy) + ' ' + f(x2) + ' ' + f(y2 - dy) + ' ' + f(x2) + ' ' + f(y2);
  }

  Object.assign(UI.map = UI.map || {}, {
    STATE_LABEL, STATE_ICON, STATES, FILTERS, isDone,
    stateOf, buildModel, creditsStrip, linkSets, criticalEdges, navigate, filterMatch, panelInfo, linkPath, cardLabel, render,
  });

  if (typeof UI.registerView === 'function') UI.registerView({ id: 'map', label: 'Mapa', order: 20, render });
})(globalThis);
