/*
 * Pensum Comparator core / base: pure logic, no DOM, no I/O.
 *
 * Owner: shared foundation (codes, prerequisite parsing, equivalence, availability,
 * importance, elective slots, credit assignment, convalidation, sections, progress documents).
 * Changes here affect every module: coordinate through the orchestrator.
 *
 * Loading convention (see docs/ARCHITECTURE.md):
 *   - Every file under src/core/ is a classic script wrapped in an IIFE that merges its
 *     exports into `globalThis.PensumCore` (base.js creates it and must load first).
 *   - Tests and Node scripts load them all with `import '../scripts/load-core.mjs'`.
 *   - The build inlines all of them, in order, into one <script> tag.
 */
(function (root) {
  'use strict';

  const CODE_RE = /^[A-Z]{3}\d{4}$/;
  const ALL_RE = /^[A-Z]{3}0000$/;

  /** Normalize a course code to no-dash uppercase ("idi-0230" -> "IDI0230"). */
  function normCode(s) {
    return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  /** "IDI0230" -> "IDI-0230" (display only). */
  function displayCode(code) {
    const c = normCode(code);
    return /^[A-Z]{3}[A-Z0-9]{4}$/.test(c) ? c.slice(0, 3) + '-' + c.slice(3) : c;
  }

  /**
   * Parse a prerequisite string into CNF.
   * "," = AND, "/" = OR (binds tighter than ","). Parentheses are stripped.
   * Tokens that are not /^[A-Z]{3}\d{4}$/ are dropped and reported as warnings.
   * A token XXX0000 sets `all` (all required courses + all elective slots done) only when it
   * stands alone in its AND part. Inside an OR group ("XXX0000 / ABC1234") it has no defined
   * meaning: it is ignored with a warning and the remaining alternatives are kept. If nothing
   * parsable remains ("XXX0000 / bpLEMI-12"), the group would be empty and silently pass, so it
   * fails closed: it is treated as the `all` rule, with a warning.
   * Returns { groups: string[][], all: boolean, warnings: string[] }.
   */
  function parsePrereq(raw) {
    const warnings = [];
    const groups = [];
    const seen = new Set();
    let all = false;
    const text = String(raw == null ? '' : raw).replace(/[()]/g, ' ');
    for (const andPart of text.split(',')) {
      const group = [];
      // Strip spaces and dashes only: lowercase tokens must still fail the regex.
      const strip = (t) => t.replace(/[\s-]/g, '');
      const inOr = andPart.split('/').filter((t) => strip(t)).length > 1;
      let allInOr = false;
      for (const tokenRaw of andPart.split('/')) {
        const token = strip(tokenRaw);
        if (!token) continue;
        if (ALL_RE.test(token)) {
          if (inOr) { warnings.push('Se ignoró "' + token + '" dentro de un grupo de alternativas (O)'); allInOr = true; }
          else all = true;
          continue;
        }
        if (!CODE_RE.test(token)) {
          warnings.push('Se ignoró el elemento de prerrequisito "' + tokenRaw.trim() + '"');
          continue;
        }
        if (!group.includes(token)) group.push(token);
      }
      if (!group.length) {
        if (allInOr) { all = true; warnings.push('El grupo de alternativas (O) no tiene ninguna alternativa utilizable aparte de XXX0000: se trata como "todas las materias obligatorias"'); }
        continue;
      }
      const key = group.slice().sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      groups.push(group);
    }
    return { groups, all, warnings };
  }

  // ---------------------------------------------------------------------
  // Context: programs + equivalence closure
  // ---------------------------------------------------------------------

  const ASSUMED_OTHER_CREDITS = 3; // used when a passed outside course has unknown credits
  const NO_SEMESTER = 99;

  const isSlot = (c) => c.kind === 'elective-slot';
  const semOf = (c) => (typeof c.semester === 'number' ? c.semester : NO_SEMESTER);

  /**
   * Build an immutable lookup context from the loaded programs.
   * Equivalence is symmetric across ALL programs: if A lists B, then A == B and B == A.
   * It is deliberately NOT transitive: the source data has hub codes (e.g. LET0130 is
   * listed as equivalent of both LET0110 and LET0120, PSI1020 of PSI1000/2020/2030), and
   * a transitive closure would wrongly make LET0110 equal LET0120. Passing a hub code
   * therefore satisfies every course that lists it; passing one course does not
   * satisfy its sibling.
   */
  function buildContext(programs) {
    const eq = new Map();
    const link = (a, b) => {
      if (!eq.has(a)) eq.set(a, new Set([a]));
      if (!eq.has(b)) eq.set(b, new Set([b]));
      eq.get(a).add(b);
      eq.get(b).add(a);
    };
    const byId = new Map();
    const infoByCode = new Map();
    for (const p of programs) {
      byId.set(p.id, p);
      for (const c of p.courses) {
        const code = normCode(c.code);
        link(code, code);
        if (!isSlot(c) && !infoByCode.has(code)) infoByCode.set(code, c);
        for (const e of c.equivalents || []) link(code, normCode(e));
      }
    }
    const eqOf = (code) => eq.get(normCode(code)) || new Set([normCode(code)]);
    const courseInfo = (code) => {
      const c = normCode(code);
      if (infoByCode.has(c)) return infoByCode.get(c);
      for (const x of eqOf(c)) if (infoByCode.has(x)) return infoByCode.get(x);
      return null;
    };
    return {
      programs, byId, infoByCode, cache: new Map(),
      eqOf,
      equivalent: (a, b) => eqOf(a).has(normCode(b)),
      /** True if `code` or any of its equivalents is in the set. */
      anyIn: (code, set) => { for (const x of eqOf(code)) if (set.has(x)) return true; return false; },
      /** Known course info (name, credits) for a code or any equivalent, else null. */
      courseInfo,
      isKnownCode: (code) => courseInfo(code) !== null,
    };
  }

  function getProgram(ctx, programId) {
    const p = ctx.byId.get(programId);
    if (!p) throw new Error('Unknown program: ' + programId);
    return p;
  }

  // ---------------------------------------------------------------------
  // Passed courses
  // ---------------------------------------------------------------------

  const DEFAULT_PASSING_GRADE = 70;

  function parseGrade(g) {
    if (g === null || g === undefined || g === '') return null;
    const n = typeof g === 'number' ? g : Number(String(g).replace(',', '.'));
    return Number.isFinite(n) ? n : NaN;
  }

  /** A valid grade is a number in 0..100. Returns the number, or null for empty/invalid input. */
  function parsePassingGrade(v) {
    const g = parseGrade(v);
    return g !== null && Number.isFinite(g) && g >= 0 && g <= 100 ? g : null;
  }

  const effectivePassingGrade = (pg) => { const g = parsePassingGrade(pg); return g === null ? DEFAULT_PASSING_GRADE : g; };

  /**
   * Entries without a grade count as passed (the user marked them).
   * Entries with grade < passingGrade do not; neither do entries flagged `invalid` or whose
   * grade is not a number in 0..100 (fail closed). An invalid passingGrade falls back to 70.
   * Returns Map code -> best entry.
   */
  function passingEntries(entries, passingGrade) {
    const pg = effectivePassingGrade(passingGrade);
    const out = new Map();
    for (const e of entries || []) {
      const obj = e && typeof e === 'object';
      const code = normCode(obj ? e.code : e);
      if (!code) continue;
      if (obj && e.invalid) continue;
      const g = parseGrade(obj ? e.grade : null);
      if (g !== null && !(g >= pg && g <= 100)) continue;
      const term = obj ? e.term : undefined;
      const prev = out.get(code);
      const better = !prev
        || (g !== null && (prev.grade == null || g > prev.grade))
        || (g === prev.grade && String(term || '') > String(prev.term || '')); // deterministic on ties
      if (better) out.set(code, { code, grade: g, term });
    }
    return out;
  }

  function passedCodes(entries, passingGrade) {
    return new Set(passingEntries(entries, passingGrade).keys());
  }

  // ---------------------------------------------------------------------
  // Importance (transitive descendants in the program prerequisite graph)
  // ---------------------------------------------------------------------

  const TIER_CUTS = { critical: 85, high: 50 }; // percentiles (nearest-rank) among scores > 0

  function percentileCut(sortedAsc, p) {
    if (!sortedAsc.length) return Infinity;
    const idx = Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1);
    return sortedAsc[idx];
  }

  /** Sets `tier` on every entry ({score}) from nearest-rank percentiles over scores > 0; returns the cuts. */
  function assignTiers(entries) {
    const list = [...entries];
    const positive = list.map((s) => s.score).filter((s) => s > 0).sort((a, b) => a - b);
    const cuts = {
      critical: percentileCut(positive, TIER_CUTS.critical),
      high: percentileCut(positive, TIER_CUTS.high),
      max: positive.length ? positive[positive.length - 1] : 0,
    };
    for (const s of list) {
      if (s.score <= 0) s.tier = 'terminal';
      else if (s.score >= cuts.critical || s.score === cuts.max) s.tier = 'critical';
      else if (s.score >= cuts.high) s.tier = 'high';
      else s.tier = 'medium';
    }
    return cuts;
  }

  function prereqOf(course) {
    if (course.prereq) return course.prereq;
    const { groups, all } = parsePrereq(course.prereqRaw);
    return { groups, all };
  }

  /**
   * Returns { scores: Map code -> {score, children, tier}, cuts, graph }.
   * Edge: prerequisite token -> course, only for tokens that map (via equivalence)
   * to a course of the SAME program. The `all` (thesis) rule is not an edge.
   * score = number of DISTINCT transitive descendants, every kind counted equally (the static,
   * unweighted base). programStatus() re-ranks with weighImportance(): electives count less.
   * Tiers use percentile cuts over courses with score > 0: critical >= P85
   * (the max-scoring course is always critical), high >= P50, medium below.
   * score 0 = terminal.
   */
  function computeImportance(ctx, programId) {
    const key = 'imp:' + programId;
    if (ctx.cache.has(key)) return ctx.cache.get(key);
    const prog = getProgram(ctx, programId);
    const courses = prog.courses.filter((c) => !isSlot(c));
    const codes = new Set(courses.map((c) => c.code));
    const children = new Map(courses.map((c) => [c.code, new Set()]));
    for (const c of courses) {
      for (const group of prereqOf(c).groups) {
        for (const tok of group) {
          for (const parentCode of ctx.eqOf(tok)) {
            if (codes.has(parentCode) && parentCode !== c.code) children.get(parentCode).add(c.code);
          }
        }
      }
    }
    const descendants = (code) => {
      const seen = new Set();
      const stack = [...(children.get(code) || [])];
      while (stack.length) {
        const n = stack.pop();
        if (seen.has(n)) continue;
        seen.add(n);
        for (const m of children.get(n) || []) stack.push(m);
      }
      seen.delete(code);
      return seen;
    };
    const scores = new Map();
    for (const c of courses) {
      scores.set(c.code, { score: descendants(c.code).size, children: children.get(c.code).size, tier: 'terminal' });
    }
    const cuts = assignTiers(scores.values());
    const result = { scores, cuts, children, descendants };
    ctx.cache.set(key, result);
    return result;
  }

  /** Codes of all distinct transitive descendants of a course within a program. */
  function descendantsOf(ctx, programId, code) {
    const imp = computeImportance(ctx, programId);
    const course = getProgram(ctx, programId).courses.find((c) => ctx.equivalent(c.code, code) && !isSlot(c));
    return course ? [...imp.descendants(course.code)] : [];
  }

  // ---------------------------------------------------------------------
  // Credit assignment: one passed entry credits at most ONE course
  // ---------------------------------------------------------------------

  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  /**
   * Equivalence is not transitive, so a hub source code (LET0130) can match several target
   * courses. Each source entry may credit only one of them and each target is credited by
   * only one source. The assignment is a maximum bipartite matching (as many courses credited
   * as possible). Deterministic and independent of input order: candidate pairs are ranked by
   * exact code match, then target credits (desc), target code, source grade (desc), source
   * code, and that ranking decides among equally large matchings.
   * @param targets non-slot courses of the target program
   * @param sources [{code, grade?}] unique by code
   * @returns { byTarget: Map targetCode -> source, bySource: Map sourceCode -> target course }
   */
  function assignCredits(ctx, targets, sources) {
    const byCode = new Map(targets.map((t) => [normCode(t.code), t]));
    const gv = (g) => (g == null ? -1 : g);
    const pairs = [];
    for (const s of sources) {
      const sc = normCode(s.code);
      for (const x of ctx.eqOf(sc)) {
        const t = byCode.get(x);
        if (t) pairs.push({ s, sc, t, exact: x === sc });
      }
    }
    const prefer = (a, b) => (Number(b.exact) - Number(a.exact)) || (b.t.credits - a.t.credits) || cmp(a.t.code, b.t.code) || (gv(b.s.grade) - gv(a.s.grade)) || cmp(a.sc, b.sc);
    pairs.sort(prefer);
    // Maximum bipartite matching (Kuhn). Sources are tried in order of their best pair and each
    // tries its targets in preference order, so the result is deterministic and, among maximum
    // matchings, favours the preferred pairs. A free target is taken before one is re-routed.
    const adj = new Map(); // source code -> pairs, best first
    const order = []; // source codes, best pair first
    for (const p of pairs) {
      if (!adj.has(p.sc)) { adj.set(p.sc, []); order.push(p.sc); }
      adj.get(p.sc).push(p);
    }
    const owner = new Map(); // target code -> pair
    const augment = (sc, seen) => {
      const list = adj.get(sc);
      for (const p of list) {
        if (!seen.has(p.t.code) && !owner.has(p.t.code)) { seen.add(p.t.code); owner.set(p.t.code, p); return true; }
      }
      for (const p of list) {
        if (seen.has(p.t.code)) continue;
        seen.add(p.t.code);
        if (augment(owner.get(p.t.code).sc, seen)) { owner.set(p.t.code, p); return true; }
      }
      return false;
    };
    for (const sc of order) augment(sc, new Set());
    const byTarget = new Map();
    const bySource = new Map();
    for (const [tc, p] of owner) { byTarget.set(tc, p.s); bySource.set(p.sc, p.t); }
    return { byTarget, bySource };
  }

  // ---------------------------------------------------------------------
  // Weighted importance: electives count less than required courses
  // ---------------------------------------------------------------------

  /** Slot types filled by program electives (the rest are filled by courses outside the program). */
  const PROGRAM_ELECTIVE_SLOTS = ['language', 'generic'];

  /**
   * Weight of a plain (not starred) elective descendant: clamp(remaining / available, 0, 1).
   * remaining = credits still missing in slots filled by program electives; available = credits of
   * program electives not yet passed (equivalents counted once). Either being 0 gives w = 0.
   */
  function electiveWeight(ctx, rows, slots) {
    const remaining = slots.filter((s) => PROGRAM_ELECTIVE_SLOTS.includes(s.slotType)).reduce((a, s) => a + Math.max(0, s.total - s.filled), 0);
    const seen = new Set();
    let available = 0;
    for (const r of rows.filter((x) => x.course.kind === 'elective' && x.status !== 'passed').sort((a, b) => cmp(a.code, b.code))) {
      if (ctx.anyIn(r.code, seen)) continue;
      seen.add(r.code);
      available += Number(r.course.credits) || 0;
    }
    const w = remaining > 0 && available > 0 ? Math.min(1, remaining / available) : 0;
    return { w, remaining, available };
  }

  /**
   * score = (#required/thesis descendants) + w x (#elective descendants not starred) + 1 x (#starred
   * electives). Each descendant counts by its OWN kind; elective-slot pseudo-courses are never
   * nodes. Tiers: assignTiers over the weighted scores.
   * Returns { weight: {w, remaining, available}, byCode: Map code -> {score, tier, children, unlocks} }
   * with unlocks = { required, electives, starred } (starred electives are NOT in `electives`).
   */
  function weighImportance(ctx, programId, rows, slots, interested) {
    const imp = computeImportance(ctx, programId);
    const weight = electiveWeight(ctx, rows, slots);
    const kindOf = new Map(rows.map((r) => [r.code, r.course.kind]));
    const stars = new Set([...(interested || [])].map(normCode).filter(Boolean));
    const byCode = new Map();
    for (const r of rows) {
      const u = { required: 0, electives: 0, starred: 0 };
      for (const d of imp.descendants(r.code)) {
        if (kindOf.get(d) !== 'elective') u.required++;
        else if (ctx.anyIn(d, stars)) u.starred++;
        else u.electives++;
      }
      byCode.set(r.code, { score: u.required + u.starred + weight.w * u.electives, tier: 'terminal', children: imp.scores.get(r.code).children, unlocks: u });
    }
    assignTiers(byCode.values());
    return { weight, byCode };
  }

  // ---------------------------------------------------------------------
  // Program status: passed / available / blocked, slots, credits
  // ---------------------------------------------------------------------

  /**
   * @param passed Set|Array of passed course codes (already grade-filtered)
   * @param opts   { creditsByCode?: {CODE: credits} } for passed courses outside the data
   */
  function programStatus(ctx, programId, passed, opts) {
    const prog = getProgram(ctx, programId);
    const creditsByCode = (opts && opts.creditsByCode) || {};
    const passedList = [...new Set([...passed].map(normCode).filter(Boolean))].sort(); // canonical order
    const passedSet = new Set(passedList);
    const courses = prog.courses.filter((c) => !isSlot(c));
    const programCodes = new Set(courses.map((c) => c.code));
    const isPassed = (code) => ctx.anyIn(code, passedSet);
    // One passed entry credits one course (hub codes); a course can be 'passed' without credit.
    const assign = assignCredits(ctx, courses, passedList.map((code) => ({ code })));
    const isCredited = (code) => assign.byTarget.has(code);

    // Elective slots. Equivalent electives count once (canonical code order).
    const slotDefs = prog.courses.filter(isSlot);
    const langPool = [];
    const seenLang = new Set();
    for (const c of courses.filter((x) => x.kind === 'elective' && isCredited(x.code)).sort((a, b) => cmp(a.code, b.code))) {
      if (ctx.anyIn(c.code, seenLang)) continue;
      seenLang.add(c.code);
      langPool.push({ code: c.code, credits: c.credits });
    }
    const otherPool = [];
    const seenOther = new Set();
    for (const code of passedList) {
      if (ctx.anyIn(code, programCodes) || ctx.anyIn(code, seenOther)) continue;
      seenOther.add(code);
      const info = ctx.courseInfo(code);
      const credits = creditsByCode[code] != null ? creditsByCode[code] : info ? info.credits : ASSUMED_OTHER_CREDITS;
      otherPool.push({ code, credits, assumed: creditsByCode[code] == null && !info });
    }
    // 'generic' slots (unrecognized slot names) draw from the same program-elective pool as 'language'.
    const electivePool = langPool.map((x) => ({ ...x }));
    const pools = { language: electivePool, generic: electivePool, 'other-department': otherPool.map((x) => ({ ...x })) };
    const slots = slotDefs.map((s) => {
      let filled = 0;
      const used = [];
      const pool = pools[s.slotType];
      if (pool) {
        while (pool.length && filled < s.credits) {
          const item = pool.shift();
          filled += item.credits;
          used.push(item.code);
        }
      }
      return { code: s.code, name: s.name, slotType: s.slotType, total: s.credits, filled: Math.min(filled, s.credits), courses: used };
    });

    const requiredPending = courses.filter((c) => c.kind === 'required' && !isPassed(c.code)).map((c) => c.code);
    const slotsPending = slots.filter((s) => s.filled < s.total).map((s) => s.code);
    const allMet = !requiredPending.length && !slotsPending.length;

    const interested = [...new Set(((opts && opts.interested) || []).map(normCode).filter(Boolean))].sort();
    const skeleton = courses.map((c) => ({ course: c, code: c.code, status: isPassed(c.code) ? 'passed' : 'open' }));
    const imp = weighImportance(ctx, programId, skeleton, slots, interested);
    const rows = courses.map((c) => {
      const p = prereqOf(c);
      const passedNow = isPassed(c.code);
      const missingGroups = passedNow ? [] : p.groups.filter((g) => !g.some(isPassed));
      const missingAll = !passedNow && p.all && !allMet;
      const st = imp.byCode.get(c.code);
      return {
        course: c,
        code: c.code,
        status: passedNow ? 'passed' : !missingGroups.length && !missingAll ? 'available' : 'blocked',
        credited: isCredited(c.code),
        missingGroups,
        missingAll,
        allDetail: missingAll ? { requiredPending, slotsPending } : null,
        score: st.score, children: st.children, tier: st.tier, unlocks: st.unlocks,
      };
    });
    // Passed (through an equivalent) but not credited: the shared source credits another course.
    const matchedElsewhere = rows.filter((r) => r.status === 'passed' && !r.credited).map((r) => {
      const via = passedList.filter((s) => ctx.equivalent(r.code, s));
      return { code: r.code, via, creditedTo: via.map((s) => assign.bySource.get(s)).filter(Boolean).map((t) => t.code) };
    });
    const sortAvail = (a, b) => b.score - a.score || semOf(a.course) - semOf(b.course) || a.code.localeCompare(b.code);
    const slotCredits = slots.reduce((a, s) => a + s.total, 0);
    const slotFilled = slots.reduce((a, s) => a + s.filled, 0);
    const credit = (pred) => rows.filter(pred).reduce((a, r) => a + r.course.credits, 0);
    const countable = (r) => r.course.kind !== 'elective';
    return {
      programId,
      rows,
      passed: rows.filter((r) => r.status === 'passed'),
      available: rows.filter((r) => r.status === 'available').sort(sortAvail),
      blocked: rows.filter((r) => r.status === 'blocked').sort(sortAvail),
      slots,
      weight: imp.weight,
      interested,
      allMet,
      requiredPending,
      slotsPending,
      credits: {
        total: credit((r) => countable(r)) + slotCredits,
        passed: credit((r) => countable(r) && r.credited) + slotFilled,
        requiredTotal: credit((r) => r.course.kind === 'required'),
        requiredPassed: credit((r) => r.course.kind === 'required' && r.credited),
      },
      matchedElsewhere,
      assumedCredits: otherPool.filter((x) => x.assumed).map((x) => x.code),
    };
  }

  /** "requiere IDI0240 y (IDI1250 o IDI1210)" for a list of missing OR-groups. */
  function formatMissing(groups, missingAll) {
    const parts = groups.map((g) => (g.length > 1 ? '(' + g.join(' o ') + ')' : g[0]));
    if (missingAll) parts.push('todas las materias obligatorias y los cupos de electivas');
    if (!parts.length) return '';
    return 'requiere ' + parts.join(' y ');
  }

  // ---------------------------------------------------------------------
  // Convalidation (same university): record -> target program
  // ---------------------------------------------------------------------

  /**
   * @param record  { completed: [{code, grade?, term?}] }  (progress format)
   * @param opts    { targetProgramId, sourceProgramId?, passingGrade? }
   */
  function convalidate(ctx, record, opts) {
    const target = getProgram(ctx, opts.targetProgramId);
    const passingGrade = effectivePassingGrade(opts.passingGrade);
    const entries = record.completed || [];
    const best = passingEntries(entries, passingGrade);
    // Failed attempts: one row per code (highest attempt); invalid grades are flagged, grade null.
    const failedBy = new Map();
    for (const e of entries) {
      const obj = e && typeof e === 'object';
      const code = normCode(obj ? e.code : e);
      if (!code || best.has(code)) continue;
      const g = parseGrade(obj ? e.grade : null);
      const invalid = !!(obj && e.invalid) || (g !== null && !(g >= 0 && g <= 100)); // NaN is invalid too
      const row = { code, grade: invalid ? null : g, invalid };
      const prev = failedBy.get(code);
      if (!prev || (prev.invalid && !invalid) || (!invalid && !prev.invalid && row.grade != null && (prev.grade == null || row.grade > prev.grade))) failedBy.set(code, row);
    }
    const entryCredits = creditsFromEntries(entries); // credits recorded on the entry itself
    const srcInfo = (code) => {
      const sp = opts.sourceProgramId && ctx.byId.get(opts.sourceProgramId);
      const own = sp && sp.courses.find((c) => normCode(c.code) === normCode(code));
      const info = own || ctx.courseInfo(code);
      return { name: info ? info.name : null, credits: info ? info.credits : entryCredits[normCode(code)] != null ? entryCredits[normCode(code)] : null };
    };

    const targetCourses = target.courses.filter((c) => !isSlot(c));
    const targetCodes = new Set(targetCourses.map((c) => c.code));
    const convalidated = [];
    const pending = [];
    const sources = [...best.values()].sort((a, b) => cmp(a.code, b.code));
    const assign = assignCredits(ctx, targetCourses, sources);
    for (const c of targetCourses) {
      const src = assign.byTarget.get(c.code);
      if (src) {
        convalidated.push({
          target: c,
          source: { code: src.code, grade: src.grade, term: src.term, ...srcInfo(src.code) },
          exact: normCode(src.code) === normCode(c.code),
        });
      } else if (c.kind === 'required' || c.kind === 'thesis') {
        pending.push(c);
      }
    }
    // Targets left uncredited because every matching source was assigned to another course.
    const matchedElsewhere = [];
    for (const c of targetCourses) {
      if (assign.byTarget.has(c.code)) continue;
      for (const s of sources) {
        const to = assign.bySource.get(s.code);
        if (to && ctx.equivalent(c.code, s.code)) matchedElsewhere.push({ target: c, source: s.code, creditedTo: to.code });
      }
    }
    const failed = [...failedBy.values()]
      .filter((f) => !ctx.anyIn(f.code, new Set(best.keys())) && !convalidated.some((x) => ctx.equivalent(x.target.code, f.code)))
      .sort((a, b) => cmp(a.code, b.code));
    const nonTransferring = [];
    for (const e of sources) {
      if (ctx.anyIn(e.code, targetCodes)) continue;
      const info = srcInfo(e.code);
      nonTransferring.push({ code: e.code, grade: e.grade, name: info.name, credits: info.credits == null ? ASSUMED_OTHER_CREDITS : info.credits, assumed: info.credits == null });
    }
    const status = programStatus(ctx, target.id, new Set(best.keys()), { creditsByCode: entryCredits });
    const totalRequiredCredits = targetCourses.filter((c) => c.kind === 'required').reduce((a, c) => a + c.credits, 0);
    const convalidatedCredits = convalidated.filter((x) => x.target.kind === 'required').reduce((a, x) => a + x.target.credits, 0);
    return {
      targetProgramId: target.id,
      sourceProgramId: opts.sourceProgramId || null,
      passingGrade,
      convalidated,
      pending,
      failed,
      matchedElsewhere,
      nonTransferring,
      convalidatedCredits,
      totalRequiredCredits,
      percentage: totalRequiredCredits ? Math.round((convalidatedCredits / totalRequiredCredits) * 1000) / 10 : 0,
      slots: status.slots,
      status,
      available: status.available,
    };
  }

  // ---------------------------------------------------------------------
  // Sections
  // ---------------------------------------------------------------------

  const DAYS = ['LU', 'MA', 'MI', 'JU', 'VI', 'SA', 'DO'];
  const SECTIONS_SCHEMA = 'pensum-comparator/sections@1';
  const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

  const toMin = (t) => { const m = TIME_RE.exec(String(t || '').trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const pad = (n) => String(n).padStart(2, '0');
  const fmtTime = (min) => pad(Math.floor(min / 60)) + ':' + pad(min % 60);

  /**
   * Validate/normalize a sections file (object or JSON string). Never throws:
   * bad rows are reported in `errors` and skipped.
   * Returns { sections, errors: [{row, message}], warnings, university, term }.
   */
  function normalizeSections(input) {
    const out = { sections: [], errors: [], warnings: [], university: null, term: null };
    let doc = input;
    if (typeof input === 'string') {
      try { doc = JSON.parse(input); } catch (e) { out.errors.push({ row: null, message: 'JSON no válido: ' + e.message }); return out; }
    }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Array.isArray(doc.sections)) {
      out.errors.push({ row: null, message: 'Se esperaba un objeto con un arreglo "sections"' });
      return out;
    }
    if (doc.schema !== SECTIONS_SCHEMA) out.warnings.push('Esquema inesperado "' + doc.schema + '" (se esperaba ' + SECTIONS_SCHEMA + ')');
    out.university = doc.university || null;
    out.term = doc.term || null;
    const ids = new Set();
    doc.sections.forEach((s, row) => {
      const err = (message) => out.errors.push({ row, message });
      if (!s || typeof s !== 'object') return err('La fila no es un objeto');
      const courseCode = normCode(s.courseCode);
      if (!/^[A-Z]{3}[A-Z0-9]{4}$/.test(courseCode)) return err('courseCode no válido "' + s.courseCode + '"');
      const section = String(s.section == null ? '' : s.section).trim();
      if (!section) return err('Falta la sección de ' + courseCode);
      let capacity = null;
      if (s.capacity != null && s.capacity !== '') {
        capacity = Number(s.capacity);
        if (!Number.isFinite(capacity) || capacity < 0) return err('Capacidad no válida para ' + courseCode + '-' + section);
      }
      if (!Array.isArray(s.meetings)) return err('Falta el arreglo meetings de ' + courseCode + '-' + section);
      const meetings = [];
      for (const m of s.meetings) {
        const day = String((m && m.day) || '').toUpperCase();
        const a = toMin(m && m.start), b = toMin(m && m.end);
        if (!DAYS.includes(day)) return err('Día no válido "' + (m && m.day) + '" en ' + courseCode + '-' + section);
        if (a == null || b == null) return err('Hora no válida en ' + courseCode + '-' + section);
        if (a >= b) return err('La hora de inicio debe ser anterior a la de fin en ' + courseCode + '-' + section);
        meetings.push({ day, start: fmtTime(a), end: fmtTime(b), room: (m && m.room) || '' });
      }
      const id = courseCode + '-' + section;
      if (ids.has(id)) return err('Sección duplicada ' + id);
      ids.add(id);
      out.sections.push({
        id, courseCode, section, nrc: s.nrc == null ? '' : String(s.nrc), professor: s.professor || '',
        campus: s.campus || '', modality: s.modality || '', capacity, meetings,
      });
    });
    return out;
  }

  /** Overlapping meetings on the same day between chosen sections (end == start is fine). */
  function detectConflicts(chosen) {
    const conflicts = [];
    for (let i = 0; i < chosen.length; i++) {
      for (let j = i + 1; j < chosen.length; j++) {
        for (const ma of chosen[i].meetings) {
          for (const mb of chosen[j].meetings) {
            if (ma.day !== mb.day) continue;
            const start = Math.max(toMin(ma.start), toMin(mb.start));
            const end = Math.min(toMin(ma.end), toMin(mb.end));
            if (start < end) {
              conflicts.push({ a: chosen[i].id, b: chosen[j].id, courseA: chosen[i].courseCode, courseB: chosen[j].courseCode, day: ma.day, start: fmtTime(start), end: fmtTime(end) });
            }
          }
        }
      }
    }
    return conflicts;
  }

  /** Total credits of a plan; each course (and its equivalents) counts once. */
  function planCredits(ctx, chosen) {
    const seen = new Set();
    let credits = 0;
    const unknown = [];
    // Canonical order: equivalence is not transitive, so the result must not depend on input order.
    const ordered = [...chosen].sort((a, b) => cmp(normCode(a.courseCode), normCode(b.courseCode)));
    for (const s of ordered) {
      const k = normCode(s.courseCode);
      if (ctx.anyIn(k, seen)) continue;
      seen.add(k);
      const info = ctx.courseInfo(s.courseCode);
      if (info) credits += info.credits; else unknown.push(s.courseCode);
    }
    return { credits, unknown };
  }

  // ---------------------------------------------------------------------
  // Progress documents
  // ---------------------------------------------------------------------

  const PROGRESS_SCHEMA = 'pensum-comparator/progress@1';

  function emptyProgress(programId, university) {
    return { schema: PROGRESS_SCHEMA, university: university || 'UASD', programId: programId || null, passingGrade: DEFAULT_PASSING_GRADE, completed: [], plan: { term: null, sections: [] }, interested: [], exams: [] };
  }

  // Entry fields beyond code/grade/term that must survive import, merge and persistence.
  const ENTRY_VIA_VALUES = ['passed', 'convalidated', 'exam'];
  const ENTRY_SOURCE_VALUES = ['manual', 'record', 'exam'];

  /** Copies the optional entry fields (via, source, credits, recordCode, examId, rawGrade) that are valid. */
  function copyEntryExtras(raw, entry) {
    if (ENTRY_VIA_VALUES.includes(raw.via)) entry.via = raw.via;
    if (ENTRY_SOURCE_VALUES.includes(raw.source)) entry.source = raw.source;
    const cr = Number(raw.credits);
    if (raw.credits != null && raw.credits !== '' && Number.isFinite(cr) && cr > 0) entry.credits = cr;
    if (typeof raw.recordCode === 'string' && raw.recordCode) entry.recordCode = raw.recordCode;
    if (typeof raw.examId === 'string' && raw.examId) entry.examId = raw.examId;
    if (raw.rawGrade != null && raw.rawGrade !== '' && entry.rawGrade === undefined) entry.rawGrade = String(raw.rawGrade);
    return entry;
  }

  /** Passed-exam records [{examId, passedAt?, score?}] from untrusted input; invalid items are dropped. */
  function cleanExamRecords(raw) {
    const seen = new Set();
    const out = [];
    for (const x of Array.isArray(raw) ? raw : []) {
      if (!x || typeof x !== 'object' || x.examId == null || x.examId === '' || seen.has(String(x.examId))) continue;
      seen.add(String(x.examId));
      const e = { examId: String(x.examId) };
      if (x.passedAt != null && x.passedAt !== '') e.passedAt = String(x.passedAt);
      if (x.score != null && x.score !== '' && Number.isFinite(Number(x.score))) e.score = Number(x.score);
      out.push(e);
    }
    return out;
  }

  /** {CODE: credits} from entries that carry their own credits (e.g. other-department records). */
  function creditsFromEntries(entries) {
    const out = {};
    for (const e of entries || []) {
      if (!e || typeof e !== 'object') continue;
      const cr = Number(e.credits);
      const code = normCode(e.code);
      if (code && Number.isFinite(cr) && cr > 0) out[code] = cr;
    }
    return out;
  }

  /** Ranks entries for merging/dedup: passing beats failing/invalid, then higher grade. */
  function entryScore(e, pg) {
    if (!e || e.invalid) return [0, -1];
    const g = parseGrade(e.grade);
    if (g === null) return [2, -1]; // marked passed without grade
    if (Number.isNaN(g) || g < 0 || g > 100) return [0, -1];
    return [g >= pg ? 3 : 1, g];
  }
  function betterEntry(a, b, passingGrade) {
    const pg = effectivePassingGrade(passingGrade);
    const x = entryScore(a, pg), y = entryScore(b, pg);
    return x[0] !== y[0] ? x[0] > y[0] : x[1] > y[1];
  }

  /**
   * Merge `incoming` progress into `base` (pure; neither is mutated). Per course the better
   * entry wins (passing beats failing/invalid, then the higher grade; ties keep `base`).
   * Interested courses are unioned, planned sections are unioned (incoming wins per course),
   * base keeps its passingGrade and plan term unless empty.
   */
  function mergeProgress(base, incoming) {
    const b = JSON.parse(JSON.stringify(base));
    const inc = incoming || {};
    const byCode = new Map(b.completed.map((e) => [e.code, e]));
    for (const e of inc.completed || []) {
      const prev = byCode.get(e.code);
      if (!prev || betterEntry(e, prev, b.passingGrade)) byCode.set(e.code, JSON.parse(JSON.stringify(e)));
    }
    b.completed = [...byCode.values()];
    b.exams = cleanExamRecords([...(b.exams || []), ...(inc.exams || [])]); // base wins on the same examId
    b.interested = [...new Set([...(b.interested || []), ...(inc.interested || [])])];
    const sections = new Map((b.plan.sections || []).map((s) => [normCode(s.courseCode), s]));
    for (const s of (inc.plan && inc.plan.sections) || []) sections.set(normCode(s.courseCode), { ...s });
    b.plan = { term: b.plan.term || (inc.plan && inc.plan.term) || null, sections: [...sections.values()] };
    return b;
  }

  // --- progress editing (pure, mutate the given doc) ---

  /** Mark/unmark a course. Unmarking clears every entry that makes the course count (equivalents too). */
  function setPassed(doc, ctx, code, on) {
    const c = normCode(code);
    doc.completed = doc.completed.filter((e) => (on ? e.code !== c : !ctx.equivalent(e.code, c)));
    if (on) doc.completed.push({ code: c });
    return doc;
  }

  /** Set/clear a grade. Returns { ok, error }. Empty clears the grade (course stays marked). */
  function setGrade(doc, code, value) {
    const c = normCode(code);
    const v = String(value == null ? '' : value).trim();
    let e = doc.completed.find((x) => x.code === c);
    if (v === '') {
      if (e) { delete e.grade; delete e.invalid; delete e.rawGrade; }
      return { ok: true, error: null };
    }
    const g = parsePassingGrade(v);
    if (g === null) return { ok: false, error: 'La nota debe ser un número de 0 a 100.' };
    if (!e) { e = { code: c }; doc.completed.push(e); }
    delete e.invalid; delete e.rawGrade;
    e.grade = g;
    return { ok: true, error: null };
  }

  function toggleInterest(doc, code) {
    const c = normCode(code);
    doc.interested = doc.interested.includes(c) ? doc.interested.filter((x) => x !== c) : [...doc.interested, c];
    return doc;
  }

  /**
   * Validate a persisted store ({current, docs}) of unknown shape; never throws.
   * Every doc is re-parsed with parseProgress, so a corrupted doc cannot break rendering.
   * Returns { store, problems: string[] }.
   */
  function sanitizeStore(raw, ctx, fallbackProgramId) {
    const problems = [];
    const first = fallbackProgramId || (ctx.programs[0] && ctx.programs[0].id);
    const store = { current: first, docs: {} };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.docs || typeof raw.docs !== 'object' || Array.isArray(raw.docs)) {
      problems.push('Los datos guardados tienen una estructura inesperada y se ignoraron.');
      return { store, problems };
    }
    for (const [id, d] of Object.entries(raw.docs)) {
      if (!ctx.byId.has(id)) { problems.push('Se ignoró el progreso guardado de una carrera desconocida ("' + id + '").'); continue; }
      const r = parseProgress(d, ctx);
      if (!r.ok) { problems.push('No se pudo leer el progreso guardado de ' + id + ' y se ignoró.'); continue; }
      r.progress.programId = id;
      store.docs[id] = r.progress;
      for (const w of r.warnings) if (!/^Esquema inesperado/.test(w)) problems.push(id + ': ' + w);
    }
    if (typeof raw.current === 'string' && ctx.byId.has(raw.current)) store.current = raw.current;
    return { store, problems };
  }

  /**
   * Tolerant progress import (object or JSON string). Unknown fields are ignored,
   * unknown course codes are kept and reported. Never throws.
   * Returns { ok, progress, warnings, unknownCodes, error }.
   */
  function parseProgress(input, ctx) {
    let doc = input;
    if (typeof input === 'string') {
      try { doc = JSON.parse(input); } catch (e) { return { ok: false, error: 'JSON no válido: ' + e.message, progress: null, warnings: [], unknownCodes: [] }; }
    }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, error: 'Se esperaba un objeto JSON', progress: null, warnings: [], unknownCodes: [] };
    const warnings = [];
    if (doc.schema !== PROGRESS_SCHEMA) warnings.push('Esquema inesperado "' + doc.schema + '" (se esperaba ' + PROGRESS_SCHEMA + ')');
    const progress = emptyProgress(doc.programId || null, doc.university);
    const pg = parsePassingGrade(doc.passingGrade);
    if (pg !== null) progress.passingGrade = pg;
    else if (doc.passingGrade != null && doc.passingGrade !== '') warnings.push('Se ignoró un passingGrade no válido');

    const byCode = new Map();
    for (const e of Array.isArray(doc.completed) ? doc.completed : []) {
      const raw = e && typeof e === 'object' ? e : { code: e };
      const code = normCode(raw.code);
      if (!/^[A-Z]{3}[A-Z0-9]{4}$/.test(code)) { warnings.push('Se ignoró una entrada con código no válido "' + raw.code + '"'); continue; }
      const entry = { code };
      const g = parseGrade(raw.grade);
      if (g === null) {
        // no grade: counts as passed, unless a previous export already flagged it invalid
        if (raw.invalid === true) { entry.invalid = true; if (raw.rawGrade != null) entry.rawGrade = String(raw.rawGrade); }
      } else if (Number.isNaN(g) || g < 0 || g > 100) {
        // Fail closed: keep the entry (so the user can fix it) but never count it as passed.
        entry.invalid = true;
        entry.rawGrade = String(raw.grade);
        warnings.push('Nota no válida "' + raw.grade + '" para ' + code + ' (la entrada se conservó, pero no cuenta como aprobada)');
      } else entry.grade = g;
      if (raw.term) entry.term = String(raw.term);
      copyEntryExtras(raw, entry);
      const prev = byCode.get(code);
      if (!prev || betterEntry(entry, prev, progress.passingGrade)) byCode.set(code, entry);
    }
    progress.completed = [...byCode.values()];
    const plan = doc.plan && typeof doc.plan === 'object' ? doc.plan : {};
    progress.plan = {
      term: plan.term ? String(plan.term) : null,
      sections: (Array.isArray(plan.sections) ? plan.sections : [])
        .filter((s) => s && s.courseCode && s.section != null)
        .map((s) => ({ courseCode: normCode(s.courseCode), section: String(s.section) })),
    };
    progress.exams = cleanExamRecords(doc.exams);
    progress.interested = [...new Set((Array.isArray(doc.interested) ? doc.interested : []).map(normCode).filter(Boolean))];
    const unknownCodes = ctx ? progress.completed.map((e) => e.code).filter((c) => !ctx.isKnownCode(c)) : [];
    return { ok: true, progress, warnings, unknownCodes, error: null };
  }

  /** Quick paste import: one entry per line, "CODE [grade]", separators space/tab/comma/semicolon. */
  function parsePaste(text) {
    const entries = [];
    const errors = [];
    String(text == null ? '' : text).split(/\r?\n/).forEach((line, i) => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return;
      const [codeRaw, gradeRaw] = t.split(/[\s,;]+/).filter(Boolean);
      const code = normCode(codeRaw);
      if (!/^[A-Z]{3}[A-Z0-9]{4}$/.test(code)) { errors.push({ line: i + 1, message: 'Código no válido "' + codeRaw + '"' }); return; }
      const entry = { code };
      if (gradeRaw !== undefined) {
        const g = parseGrade(gradeRaw);
        if (Number.isNaN(g) || g < 0 || g > 100) { errors.push({ line: i + 1, message: 'Nota no válida "' + gradeRaw + '" para ' + code }); return; }
        entry.grade = g;
      }
      entries.push(entry);
    });
    return { entries, errors };
  }

  /**
   * Date shown to the user, in the es-DO locale ("3 de diciembre de 2026"). Accepts "YYYY-MM-DD" or a full
   * ISO timestamp (only the date part is used, so the result never depends on the viewer's time zone).
   * Anything that is not a date comes back unchanged.
   */
  function formatDate(value) {
    const s = String(value == null ? '' : value);
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (!m) return s;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3]) || d.getUTCMonth() !== Number(m[2]) - 1) return s;
    try { return new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d); } catch (_) { return s; }
  }

  Object.assign(root.PensumCore = root.PensumCore || {}, {
    formatDate, CODE_RE, normCode, displayCode, parsePrereq,
    ASSUMED_OTHER_CREDITS, TIER_CUTS, DAYS, SECTIONS_SCHEMA, PROGRESS_SCHEMA,
    buildContext, parseGrade, passingEntries, passedCodes, computeImportance, weighImportance, descendantsOf,
    programStatus, formatMissing, convalidate, normalizeSections, detectConflicts, planCredits,
    emptyProgress, parseProgress, parsePaste, cleanExamRecords, creditsFromEntries,
    DEFAULT_PASSING_GRADE, parsePassingGrade, assignCredits, mergeProgress, setPassed, setGrade, toggleInterest, sanitizeStore,
  });
})(globalThis);
