/*
 * Pensum Comparator core: pure logic, no DOM, no I/O.
 *
 * Loading convention (one approach, used everywhere):
 *   - This file is a classic script. It assigns `globalThis.PensumCore`.
 *   - Tests and Node scripts load it with `import '../src/core.js'` (side effect)
 *     and read `globalThis.PensumCore`.
 *   - The build inlines this file verbatim into a <script> tag.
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
   * A token XXX0000 sets `all` (all required courses + all elective slots done).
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
      for (const tokenRaw of andPart.split('/')) {
        // Strip spaces and dashes only: lowercase tokens must still fail the regex.
        const token = tokenRaw.replace(/[\s-]/g, '');
        if (!token) continue;
        if (ALL_RE.test(token)) { all = true; continue; }
        if (!CODE_RE.test(token)) {
          warnings.push('Ignored prerequisite token "' + tokenRaw.trim() + '"');
          continue;
        }
        if (!group.includes(token)) group.push(token);
      }
      if (!group.length) continue;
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

  function parseGrade(g) {
    if (g === null || g === undefined || g === '') return null;
    const n = typeof g === 'number' ? g : Number(String(g).replace(',', '.'));
    return Number.isFinite(n) ? n : NaN;
  }

  /**
   * Entries without a grade count as passed (the user marked them).
   * Entries with grade < passingGrade do not. Returns Map code -> best entry.
   */
  function passingEntries(entries, passingGrade) {
    const pg = passingGrade == null ? 70 : passingGrade;
    const out = new Map();
    for (const e of entries || []) {
      const code = normCode(e && typeof e === 'object' ? e.code : e);
      if (!code) continue;
      const g = parseGrade(e && typeof e === 'object' ? e.grade : null);
      if (g !== null && !(g >= pg)) continue;
      const prev = out.get(code);
      if (!prev || (g !== null && (prev.grade == null || g > prev.grade))) {
        out.set(code, { code, grade: g, term: e && e.term });
      }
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

  function prereqOf(course) {
    if (course.prereq) return course.prereq;
    const { groups, all } = parsePrereq(course.prereqRaw);
    return { groups, all };
  }

  /**
   * Returns { scores: Map code -> {score, children, tier}, cuts, graph }.
   * Edge: prerequisite token -> course, only for tokens that map (via equivalence)
   * to a course of the SAME program. The `all` (thesis) rule is not an edge.
   * score = number of DISTINCT transitive descendants.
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
    const positive = [...scores.values()].map((s) => s.score).filter((s) => s > 0).sort((a, b) => a - b);
    const cuts = {
      critical: percentileCut(positive, TIER_CUTS.critical),
      high: percentileCut(positive, TIER_CUTS.high),
      max: positive.length ? positive[positive.length - 1] : 0,
    };
    for (const s of scores.values()) {
      if (s.score <= 0) s.tier = 'terminal';
      else if (s.score >= cuts.critical || s.score === cuts.max) s.tier = 'critical';
      else if (s.score >= cuts.high) s.tier = 'high';
      else s.tier = 'medium';
    }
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
  // Program status: passed / available / blocked, slots, credits
  // ---------------------------------------------------------------------

  /**
   * @param passed Set|Array of passed course codes (already grade-filtered)
   * @param opts   { creditsByCode?: {CODE: credits} } for passed courses outside the data
   */
  function programStatus(ctx, programId, passed, opts) {
    const prog = getProgram(ctx, programId);
    const creditsByCode = (opts && opts.creditsByCode) || {};
    const passedList = [...passed].map(normCode);
    const passedSet = new Set(passedList);
    const courses = prog.courses.filter((c) => !isSlot(c));
    const programCodes = new Set(courses.map((c) => c.code));
    const isPassed = (code) => ctx.anyIn(code, passedSet);

    // Elective slots
    const slotDefs = prog.courses.filter(isSlot);
    const langPool = [];
    const seenLang = new Set();
    for (const c of courses) {
      if (c.kind === 'elective' && isPassed(c.code) && !ctx.anyIn(c.code, seenLang)) { seenLang.add(c.code); langPool.push({ code: c.code, credits: c.credits }); }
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

    const imp = computeImportance(ctx, programId);
    const rows = courses.map((c) => {
      const p = prereqOf(c);
      const passedNow = isPassed(c.code);
      const missingGroups = passedNow ? [] : p.groups.filter((g) => !g.some(isPassed));
      const missingAll = !passedNow && p.all && !allMet;
      const st = imp.scores.get(c.code);
      return {
        course: c,
        code: c.code,
        status: passedNow ? 'passed' : !missingGroups.length && !missingAll ? 'available' : 'blocked',
        missingGroups,
        missingAll,
        allDetail: missingAll ? { requiredPending, slotsPending } : null,
        score: st.score, children: st.children, tier: st.tier,
      };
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
      allMet,
      requiredPending,
      slotsPending,
      credits: {
        total: credit((r) => countable(r)) + slotCredits,
        passed: credit((r) => countable(r) && r.status === 'passed') + slotFilled,
        requiredTotal: credit((r) => r.course.kind === 'required'),
        requiredPassed: credit((r) => r.course.kind === 'required' && r.status === 'passed'),
      },
      assumedCredits: otherPool.filter((x) => x.assumed).map((x) => x.code),
    };
  }

  /** "needs IDI0240 and (IDI1250 or IDI1210)" for a list of missing OR-groups. */
  function formatMissing(groups, missingAll) {
    const parts = groups.map((g) => (g.length > 1 ? '(' + g.join(' or ') + ')' : g[0]));
    if (missingAll) parts.push('all required courses and elective slots');
    if (!parts.length) return '';
    return 'needs ' + parts.join(' and ');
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
    const passingGrade = opts.passingGrade == null ? 70 : opts.passingGrade;
    const entries = record.completed || [];
    const best = passingEntries(entries, passingGrade);
    const bestFor = (code) => {
      let found = null;
      for (const x of ctx.eqOf(code)) {
        const e = best.get(x);
        if (!e) continue;
        if (!found || (e.grade != null && (found.grade == null || e.grade > found.grade))) found = e;
      }
      return found;
    };
    const failed = [];
    for (const e of entries) {
      const code = normCode(e && typeof e === 'object' ? e.code : e);
      if (code && !best.has(code)) failed.push({ code, grade: parseGrade(e.grade) });
    }
    const srcInfo = (code) => {
      const sp = opts.sourceProgramId && ctx.byId.get(opts.sourceProgramId);
      const own = sp && sp.courses.find((c) => normCode(c.code) === normCode(code));
      const info = own || ctx.courseInfo(code);
      return { name: info ? info.name : null, credits: info ? info.credits : null };
    };

    const targetCourses = target.courses.filter((c) => !isSlot(c));
    const targetCodes = new Set(targetCourses.map((c) => c.code));
    const convalidated = [];
    const pending = [];
    for (const c of targetCourses) {
      const src = bestFor(c.code);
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
    const nonTransferring = [];
    for (const e of best.values()) {
      if (ctx.anyIn(e.code, targetCodes)) continue;
      const info = srcInfo(e.code);
      nonTransferring.push({ code: e.code, grade: e.grade, name: info.name, credits: info.credits == null ? ASSUMED_OTHER_CREDITS : info.credits, assumed: info.credits == null });
    }
    const status = programStatus(ctx, target.id, new Set(best.keys()));
    const totalRequiredCredits = targetCourses.filter((c) => c.kind === 'required').reduce((a, c) => a + c.credits, 0);
    const convalidatedCredits = convalidated.filter((x) => x.target.kind === 'required').reduce((a, x) => a + x.target.credits, 0);
    return {
      targetProgramId: target.id,
      sourceProgramId: opts.sourceProgramId || null,
      passingGrade,
      convalidated,
      pending,
      failed,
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
      try { doc = JSON.parse(input); } catch (e) { out.errors.push({ row: null, message: 'Invalid JSON: ' + e.message }); return out; }
    }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Array.isArray(doc.sections)) {
      out.errors.push({ row: null, message: 'Expected an object with a "sections" array' });
      return out;
    }
    if (doc.schema !== SECTIONS_SCHEMA) out.warnings.push('Unexpected schema "' + doc.schema + '" (expected ' + SECTIONS_SCHEMA + ')');
    out.university = doc.university || null;
    out.term = doc.term || null;
    const ids = new Set();
    doc.sections.forEach((s, row) => {
      const err = (message) => out.errors.push({ row, message });
      if (!s || typeof s !== 'object') return err('Row is not an object');
      const courseCode = normCode(s.courseCode);
      if (!/^[A-Z]{3}[A-Z0-9]{4}$/.test(courseCode)) return err('Invalid courseCode "' + s.courseCode + '"');
      const section = String(s.section == null ? '' : s.section).trim();
      if (!section) return err('Missing section for ' + courseCode);
      let capacity = null;
      if (s.capacity != null && s.capacity !== '') {
        capacity = Number(s.capacity);
        if (!Number.isFinite(capacity) || capacity < 0) return err('Invalid capacity for ' + courseCode + '-' + section);
      }
      if (!Array.isArray(s.meetings)) return err('Missing meetings array for ' + courseCode + '-' + section);
      const meetings = [];
      for (const m of s.meetings) {
        const day = String((m && m.day) || '').toUpperCase();
        const a = toMin(m && m.start), b = toMin(m && m.end);
        if (!DAYS.includes(day)) return err('Invalid day "' + (m && m.day) + '" in ' + courseCode + '-' + section);
        if (a == null || b == null) return err('Invalid time in ' + courseCode + '-' + section);
        if (a >= b) return err('Start must be before end in ' + courseCode + '-' + section);
        meetings.push({ day, start: fmtTime(a), end: fmtTime(b), room: (m && m.room) || '' });
      }
      const id = courseCode + '-' + section;
      if (ids.has(id)) return err('Duplicate section ' + id);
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
    for (const s of chosen) {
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
    return { schema: PROGRESS_SCHEMA, university: university || 'UASD', programId: programId || null, passingGrade: 70, completed: [], plan: { term: null, sections: [] }, interested: [] };
  }

  /**
   * Tolerant progress import (object or JSON string). Unknown fields are ignored,
   * unknown course codes are kept and reported. Never throws.
   * Returns { ok, progress, warnings, unknownCodes, error }.
   */
  function parseProgress(input, ctx) {
    let doc = input;
    if (typeof input === 'string') {
      try { doc = JSON.parse(input); } catch (e) { return { ok: false, error: 'Invalid JSON: ' + e.message, progress: null, warnings: [], unknownCodes: [] }; }
    }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, error: 'Expected a JSON object', progress: null, warnings: [], unknownCodes: [] };
    const warnings = [];
    if (doc.schema !== PROGRESS_SCHEMA) warnings.push('Unexpected schema "' + doc.schema + '" (expected ' + PROGRESS_SCHEMA + ')');
    const progress = emptyProgress(doc.programId || null, doc.university);
    const pg = parseGrade(doc.passingGrade);
    if (pg !== null && Number.isFinite(pg) && pg >= 0 && pg <= 100) progress.passingGrade = pg;
    else if (doc.passingGrade != null) warnings.push('Ignored invalid passingGrade');

    const byCode = new Map();
    for (const e of Array.isArray(doc.completed) ? doc.completed : []) {
      const raw = e && typeof e === 'object' ? e : { code: e };
      const code = normCode(raw.code);
      if (!/^[A-Z]{3}[A-Z0-9]{4}$/.test(code)) { warnings.push('Ignored entry with invalid code "' + raw.code + '"'); continue; }
      const entry = { code };
      const g = parseGrade(raw.grade);
      if (g === null) { /* no grade: counts as passed */ } else if (Number.isNaN(g) || g < 0 || g > 100) warnings.push('Ignored invalid grade for ' + code);
      else entry.grade = g;
      if (raw.term) entry.term = String(raw.term);
      const prev = byCode.get(code);
      if (!prev || (entry.grade != null && (prev.grade == null || entry.grade > prev.grade))) byCode.set(code, entry);
    }
    progress.completed = [...byCode.values()];
    const plan = doc.plan && typeof doc.plan === 'object' ? doc.plan : {};
    progress.plan = {
      term: plan.term ? String(plan.term) : null,
      sections: (Array.isArray(plan.sections) ? plan.sections : [])
        .filter((s) => s && s.courseCode && s.section != null)
        .map((s) => ({ courseCode: normCode(s.courseCode), section: String(s.section) })),
    };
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
      if (!/^[A-Z]{3}[A-Z0-9]{4}$/.test(code)) { errors.push({ line: i + 1, message: 'Invalid code "' + codeRaw + '"' }); return; }
      const entry = { code };
      if (gradeRaw !== undefined) {
        const g = parseGrade(gradeRaw);
        if (Number.isNaN(g) || g < 0 || g > 100) { errors.push({ line: i + 1, message: 'Invalid grade "' + gradeRaw + '" for ' + code }); return; }
        entry.grade = g;
      }
      entries.push(entry);
    });
    return { entries, errors };
  }

  root.PensumCore = {
    CODE_RE, normCode, displayCode, parsePrereq,
    ASSUMED_OTHER_CREDITS, TIER_CUTS, DAYS, SECTIONS_SCHEMA, PROGRESS_SCHEMA,
    buildContext, parseGrade, passingEntries, passedCodes, computeImportance, descendantsOf,
    programStatus, formatMissing, convalidate, normalizeSections, detectConflicts, planCredits,
    emptyProgress, parseProgress, parsePaste,
  };
})(globalThis);
