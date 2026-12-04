/*
 * Pensum Comparator core / status.
 *
 * Owner: T4u (status metrics). Pure functions on PensumCore, no DOM. Docs: docs/status.md.
 * Exports (merged into PensumCore):
 *   criticalPath(program, passed|status, opts)      longest chain of unpassed courses
 *   semestersLeft(program, passed|status, opts)     { byChain, byCredits, estimate }
 *   recommendNextTerm(program, passed|status, opts) greedy next-term plan under a credit cap
 *   describeUnlocks(unlocks, withNoun)              "5 + 3 optativas" text for a row's `unlocks`
 *   averageGrade(program, doc, opts)                credit-weighted average (0-100) or null
 *   progressSummary(program, status, doc, settings) everything the dashboard needs
 *   registerGradeScale({id, toPoints}), unregisterGradeScale(id), getGradeScale(id), listGradeScales(), isIndexPending(),
 *   indexPending (always true as an export: the 4-point index is not implemented yet)
 * `passed|status` is either a programStatus() result or a Set/Array of passed codes.
 * `opts.ctx` is the PensumCore context; when missing (or lacking the program) a single-program
 * context is built. Load order: after base.js.
 */
(function (root) {
  'use strict';
  const Core = root.PensumCore;
  const { normCode, parsePrereq, buildContext, weighImportance, programStatus, parseGrade, ASSUMED_OTHER_CREDITS } = Core;

  const DEFAULT_CREDIT_CAP = 18;
  const NO_SEMESTER = 99;
  const TIER_RANK = { critical: 0, high: 1, medium: 2, terminal: 3 };
  const EXCLUDED_VIA = ['convalidated', 'exam'];

  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const isSlot = (c) => c.kind === 'elective-slot';
  const semOf = (c) => (typeof c.semester === 'number' ? c.semester : NO_SEMESTER);
  const capOf = (opts) => {
    const n = Number(opts && opts.creditCap);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_CREDIT_CAP;
  };
  const safeCredits = (c) => { const n = Number(c && c.credits); return Number.isFinite(n) && n >= 0 ? n : 0; };
  const prereqOf = (c) => c.prereq || parsePrereq(c.prereqRaw);
  const isThesis = (c) => c.kind === 'thesis' || !!prereqOf(c).all;
  const validGrade = (v) => {
    const g = parseGrade(v);
    return g !== null && Number.isFinite(g) && g >= 0 && g <= 100 ? g : null;
  };

  function ctxFor(program, opts) {
    const c = opts && opts.ctx;
    return c && c.byId && c.byId.get(program.id) === program ? c : buildContext([program]);
  }

  /** Accept a programStatus result or a Set/Array of passed codes; always return a status. */
  function resolveStatus(program, input, opts) {
    if (input && !Array.isArray(input) && !(input instanceof Set) && Array.isArray(input.rows)) return input;
    return programStatus(ctxFor(program, opts), program.id, input || [], opts);
  }

  const passedProgramCodes = (status) => new Set(status.rows.filter((r) => r.status === 'passed').map((r) => r.code));

  // ---------------------------------------------------------------------
  // Critical path
  // ---------------------------------------------------------------------

  /**
   * Longest chain of not-yet-passed courses following prerequisite edges.
   * Nodes: required courses (kind other than elective/slot) that are not passed; the thesis
   * (`all` rule) is not part of the graph and is appended as the final step if not passed.
   * Electives never count: the path measures required progress only (elective credit is tracked
   * through the elective slots and semestersLeft.byCredits).
   * Edges: same as computeImportance (prerequisite token -> course, via equivalence, same
   * program), restricted to nodes. A prerequisite group already satisfied by a passed course
   * adds no edge. For an unsatisfied OR group every unpassed alternative is an edge, so the
   * result is an upper bound when alternatives have different depths.
   * Returns { length, courses: [codes, prerequisite first] }.
   * Tie-break among equally long chains: higher (weighted) importance score, then semester, then code.
   */
  function criticalPath(program, passedOrStatus, opts) {
    const status = resolveStatus(program, passedOrStatus, opts);
    const ctx = ctxFor(program, opts);
    const passed = passedProgramCodes(status);
    const real = program.courses.filter((c) => !isSlot(c));
    const thesis = real.filter((c) => c.kind !== 'elective' && isThesis(c) && !passed.has(c.code));
    const nodes = real.filter((c) => c.kind !== 'elective' && !isThesis(c) && !passed.has(c.code));
    const byCode = new Map(nodes.map((c) => [c.code, c]));
    const children = new Map(nodes.map((c) => [c.code, new Set()]));
    for (const c of nodes) {
      for (const group of prereqOf(c).groups) {
        if (group.some((tok) => ctx.anyIn(tok, passed))) continue;
        for (const tok of group) {
          for (const p of ctx.eqOf(tok)) if (byCode.has(p) && p !== c.code) children.get(p).add(c.code);
        }
      }
    }
    // Tie-break by the weighted importance carried by the status rows (graph nodes are required courses only).
    const scores = new Map(status.rows.map((r) => [r.code, r.score]));
    const score = (code) => scores.get(code) || 0;
    const better = (a, b) => (score(b) - score(a)) || (semOf(byCode.get(a)) - semOf(byCode.get(b))) || cmp(a, b);

    // up(code) = longest chain length starting at code (cycles in bad data: back-edges ignored)
    const up = new Map();
    const visiting = new Set();
    const nextOf = new Map();
    const walk = (code) => {
      if (up.has(code)) return up.get(code);
      visiting.add(code);
      let best = 0;
      let next = null;
      for (const ch of [...children.get(code)].sort(better)) {
        if (visiting.has(ch)) continue;
        const l = walk(ch);
        if (l > best) { best = l; next = ch; }
      }
      visiting.delete(code);
      up.set(code, best + 1);
      nextOf.set(code, next);
      return best + 1;
    };
    for (const c of nodes) walk(c.code);
    const starts = nodes.map((c) => c.code).sort((a, b) => (up.get(b) - up.get(a)) || better(a, b));
    const courses = [];
    for (let cur = starts[0] || null; cur; cur = nextOf.get(cur)) courses.push(cur);
    for (const t of thesis.sort((a, b) => cmp(a.code, b.code))) courses.push(t.code);
    return { length: courses.length, courses };
  }

  // ---------------------------------------------------------------------
  // Semesters left
  // ---------------------------------------------------------------------

  /** byChain = critical path length; byCredits = ceil(remaining credits / cap); estimate = max. */
  function semestersLeft(program, passedOrStatus, opts) {
    const status = resolveStatus(program, passedOrStatus, opts);
    const cap = capOf(opts);
    const byChain = criticalPath(program, status, opts).length;
    const remaining = Math.max(0, status.credits.total - status.credits.passed);
    const byCredits = Number.isFinite(remaining) ? Math.ceil(remaining / cap) : 0;
    return { byChain, byCredits, estimate: Math.max(byChain, byCredits) };
  }

  // ---------------------------------------------------------------------
  // Next-term recommendation
  // ---------------------------------------------------------------------

  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  /**
   * Text for a row's `unlocks` ({required, electives, starred}): "5 materias + 3 optativas" with
   * nouns, "5 + 3 optativas" without. Electives (starred or not) are listed together; zero parts are omitted.
   */
  function describeUnlocks(u, withNoun) {
    const e = u.electives + u.starred;
    const req = withNoun ? plural(u.required, 'materia', 'materias') : String(u.required);
    if (!e) return req;
    return u.required ? req + ' + ' + plural(e, 'optativa', 'optativas') : plural(e, 'optativa', 'optativas');
  }

  /** Same status re-ranked for another set of starred courses (scores, tiers, unlocks, order). */
  function reweigh(program, status, interested, opts) {
    const key = [...new Set(interested.map(normCode).filter(Boolean))].sort();
    if (status.interested && status.interested.join('|') === key.join('|')) return status;
    const w = weighImportance(ctxFor(program, opts), program.id, status.rows, status.slots, key);
    const rows = status.rows.map((r) => { const x = w.byCode.get(r.code); return { ...r, score: x.score, tier: x.tier, unlocks: x.unlocks }; });
    const sortRows = (a, b) => b.score - a.score || semOf(a.course) - semOf(b.course) || cmp(a.code, b.code);
    return {
      ...status, rows, interested: key, weight: w.weight,
      passed: rows.filter((r) => r.status === 'passed'),
      available: rows.filter((r) => r.status === 'available').sort(sortRows),
      blocked: rows.filter((r) => r.status === 'blocked').sort(sortRows),
    };
  }

  const SLOT_LABEL = { language: 'idiomas', 'other-department': 'otro departamento', generic: 'general' };
  const tierLabel = { critical: 'crítica', high: 'de alta importancia', medium: 'de importancia media', terminal: 'terminal' };

  /**
   * Greedy selection over AVAILABLE required courses (electives only via slot placeholders).
   * Order: tier (critical > high > medium > terminal), weighted importance score desc, interested first,
   * credits desc, semester asc, code. Courses that would exceed the cap are skipped and smaller
   * ones are still tried. Unfilled elective slots are appended as placeholder items
   * ({placeholder: true, slotType}) sized min(unfilled credits, remaining cap).
   * Courses whose credits are missing or not a non-negative number are never recommended (listed in `skipped`).
 * Returns { items: [{code, credits, reason, ...}], credits, cap, skipped }.
   */
  function recommendNextTerm(program, passedOrStatus, opts) {
    let status = resolveStatus(program, passedOrStatus, opts);
    if (opts && Array.isArray(opts.interested)) status = reweigh(program, status, opts.interested, opts);
    const cap = capOf(opts);
    const interested = new Set(((opts && opts.interested) || []).map(normCode));
    const rows = status.available.filter((r) => r.course.kind !== 'elective' && !isSlot(r.course));
    const rank = (r) => (r.tier in TIER_RANK ? TIER_RANK[r.tier] : 9);
    rows.sort((a, b) => (rank(a) - rank(b)) || (b.score - a.score) || (Number(interested.has(b.code)) - Number(interested.has(a.code)))
      || (safeCredits(b.course) - safeCredits(a.course)) || (semOf(a.course) - semOf(b.course)) || cmp(a.code, b.code));
    const items = [];
    let used = 0;
    const skipped = [];
    for (const r of rows) {
      const raw = r.course.credits;
      const cr = Number(raw);
      // missing (null/empty) or malformed credits are never recommended: Number(null) and Number('') are 0, and NaN would disable the cap
      if (raw == null || (typeof raw === 'string' && raw.trim() === '') || typeof raw === 'boolean' || !Number.isFinite(cr) || cr < 0) { skipped.push(r.code); continue; }
      if (used + cr > cap) continue;
      used += cr;
      const star = interested.has(r.code) ? ', marcada como de interés' : '';
      const u = r.unlocks;
      const unlocks = u && (u.required || u.electives || u.starred) ? 'desbloquea ' + describeUnlocks(u, true) : 'no desbloquea nada más';
      items.push({ code: r.code, name: r.course.name, kind: r.course.kind, credits: cr, tier: r.tier, score: r.score, unlocks: r.unlocks, interested: interested.has(r.code), reason: (tierLabel[r.tier] || r.tier || 'otra') + ': ' + unlocks + star });
    }
    for (const s of status.slots) {
      const open = s.total - s.filled;
      const room = cap - used;
      if (open <= 0 || room <= 0) continue;
      const cr = Math.min(open, room);
      used += cr;
      items.push({ code: s.code, name: s.name, credits: cr, placeholder: true, slotType: s.slotType, reason: 'completar cupo de electiva (' + (SLOT_LABEL[s.slotType] || s.slotType) + '), ' + open + (open === 1 ? ' crédito pendiente' : ' créditos pendientes') });
    }
    return { items, credits: used, cap, skipped };
  }

  // ---------------------------------------------------------------------
  // Average grade
  // ---------------------------------------------------------------------

  const gradeScales = new Map(); // module-global: a registered scale affects every later caller (see unregisterGradeScale)
  /** Hook for a future grade-point conversion: { id, toPoints(grade 0..100) -> number }. */
  function registerGradeScale(scale) {
    if (!scale || !scale.id || typeof scale.toPoints !== 'function') throw new Error('Grade scale needs { id, toPoints(grade) }');
    gradeScales.set(String(scale.id), scale);
    return scale;
  }
  /** Remove a registered scale (tests and hot-swapping UIs). The registry is module-global, shared by every caller. */
  function unregisterGradeScale(id) { return gradeScales.delete(String(id)); }
  const getGradeScale = (id) => gradeScales.get(String(id)) || null;
  const listGradeScales = () => [...gradeScales.values()];
  const isIndexPending = () => gradeScales.size === 0;

  /**
   * Credit-weighted average over graded entries, `via` not in convalidated/exam (no `via` = passed).
   * Per course code only the final attempt counts: the best passing one (higher grade, then later
   * term); if the course was never passed, the latest attempt (later term, then higher grade).
   * Entries without a valid 0-100 grade (or flagged invalid) are skipped. Credits come from the
   * program (code or equivalent), then opts.creditsByCode, then opts.ctx.courseInfo, then
   * ASSUMED_OTHER_CREDITS (reported in `assumedCredits`).
   * Returns null without graded entries, else
   * { weighted, simple, count, credits, assumedCredits, excluded: {via, invalid, ungraded}, indexPending }.
   */
  function averageGrade(program, doc, opts) {
    const pgv = validGrade(doc && doc.passingGrade);
    const pg = pgv === null ? Core.DEFAULT_PASSING_GRADE : pgv;
    const entries = (doc && Array.isArray(doc.completed) ? doc.completed : []).filter((e) => e && typeof e === 'object');
    const excluded = { via: [], invalid: [], ungraded: [] };
    const byCode = new Map();
    for (const e of entries) {
      const code = normCode(e.code);
      if (!code) continue;
      if (EXCLUDED_VIA.includes(e.via)) { excluded.via.push(code); continue; }
      if (e.invalid) { excluded.invalid.push(code); continue; }
      const g = validGrade(e.grade);
      if (g === null) { (parseGrade(e.grade) === null ? excluded.ungraded : excluded.invalid).push(code); continue; }
      if (!byCode.has(code)) byCode.set(code, []);
      byCode.get(code).push({ grade: g, term: String(e.term || '') });
    }
    const finalOf = (list) => {
      const pass = list.filter((x) => x.grade >= pg).sort((a, b) => (b.grade - a.grade) || cmp(b.term, a.term));
      if (pass.length) return pass[0];
      return list.slice().sort((a, b) => cmp(b.term, a.term) || (b.grade - a.grade))[0];
    };
    const own = new Map();
    for (const c of program.courses) {
      if (isSlot(c)) continue;
      for (const k of [c.code, ...(c.equivalents || [])]) {
        const key = normCode(k);
        if (!own.has(key) || key === c.code) own.set(key, c);
      }
    }
    const by = (opts && opts.creditsByCode) || {};
    const info = opts && opts.ctx ? opts.ctx.courseInfo : null;
    let sumW = 0, sumG = 0, credits = 0, count = 0;
    const assumed = [];
    for (const code of [...byCode.keys()].sort()) {
      const fin = finalOf(byCode.get(code));
      const prog = own.get(code);
      const ci = !prog && by[code] == null && info ? info(code) : null;
      const cr = prog ? prog.credits : by[code] != null ? Number(by[code]) : ci ? ci.credits : null;
      const known = Number.isFinite(cr) && cr >= 0; // an explicit 0 is a stated value: no weight, not "assumed"
      const w = known ? cr : ASSUMED_OTHER_CREDITS;
      if (!known) assumed.push(code);
      sumW += fin.grade * w; sumG += fin.grade; credits += w; count += 1;
    }
    if (!count) return null;
    return {
      weighted: credits > 0 ? sumW / credits : sumG / count, simple: sumG / count, count, credits, assumedCredits: assumed,
      excluded: { via: excluded.via.sort(), invalid: excluded.invalid.sort(), ungraded: excluded.ungraded.sort() },
      indexPending: isIndexPending(),
    };
  }

  // ---------------------------------------------------------------------
  // Dashboard summary
  // ---------------------------------------------------------------------

  /**
   * settings: { ctx?, creditCap?, parseWarnings?: string[], creditsByCode? }.
   * Returns { credits: {passed, inPlan, remaining, total, pct}, semesters: {completed, total, list},
   * average, criticalPath, semestersLeft, nextTerm, slots: {filled, total, pending}, warnings }.
   * `inPlan` = credits of planned sections whose course is not yet passed (each course once).
   * warnings = { parse, assumedCredits, invalidGrades, orphaned, count }.
   */
  function progressSummary(program, passedOrStatus, doc, settings) {
    const st = settings || {};
    const status = resolveStatus(program, passedOrStatus, st);
    const ctx = ctxFor(program, st);
    const opts = { ...st, ctx };
    const total = status.credits.total;
    const passed = status.credits.passed;
    const real = program.courses.filter((c) => !isSlot(c));
    const passedCodes = passedProgramCodes(status);
    const planned = new Set();
    let inPlan = 0;
    for (const s of (doc && doc.plan && doc.plan.sections) || []) {
      const code = normCode(s.courseCode);
      const c = real.find((x) => ctx.equivalent(x.code, code));
      if (!c || passedCodes.has(c.code) || planned.has(c.code)) continue;
      planned.add(c.code);
      inPlan += c.credits;
    }
    const sems = [...new Set(real.filter((c) => c.kind === 'required').map(semOf))].sort((a, b) => a - b);
    const list = sems.map((k) => {
      const req = real.filter((c) => c.kind === 'required' && semOf(c) === k);
      const p = req.filter((c) => passedCodes.has(c.code)).length;
      return { semester: k, passed: p, total: req.length, done: p === req.length };
    });
    const entries = (doc && Array.isArray(doc.completed) ? doc.completed : []).filter((e) => e && typeof e === 'object');
    const invalidGrades = [...new Set(entries.filter((e) => e.invalid || (e.grade != null && e.grade !== '' && validGrade(e.grade) === null)).map((e) => normCode(e.code)))].sort();
    const orphaned = [...new Set(entries.map((e) => normCode(e.code)).filter((c) => c && !ctx.isKnownCode(c)))].sort();
    const parse = Array.isArray(st.parseWarnings) ? st.parseWarnings.slice() : [];
    const warnings = {
      parse, assumedCredits: [...status.assumedCredits], invalidGrades, orphaned,
      count: parse.length + status.assumedCredits.length + invalidGrades.length + orphaned.length,
    };
    return {
      credits: { passed, inPlan, remaining: Math.max(0, total - passed), total, pct: total ? Math.round((passed / total) * 1000) / 10 : 0 },
      semesters: { completed: list.filter((x) => x.done).length, total: list.length, list },
      average: averageGrade(program, doc, opts),
      criticalPath: criticalPath(program, status, opts),
      semestersLeft: semestersLeft(program, status, opts),
      nextTerm: recommendNextTerm(program, status, { ...opts, interested: (doc && doc.interested) || [] }),
      slots: {
        filled: status.slots.reduce((a, s) => a + s.filled, 0),
        total: status.slots.reduce((a, s) => a + s.total, 0),
        pending: status.slots.filter((s) => s.filled < s.total).map((s) => ({ code: s.code, slotType: s.slotType, open: s.total - s.filled })),
      },
      warnings,
    };
  }

  Object.assign(Core, {
    criticalPath, semestersLeft, recommendNextTerm, describeUnlocks, averageGrade, progressSummary,
    registerGradeScale, unregisterGradeScale, getGradeScale, listGradeScales, isIndexPending,
    indexPending: true,
  });
})(globalThis);
