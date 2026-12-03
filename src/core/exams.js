/*
 * Pensum Comparator core / exams: convalidation exams (pure logic, no DOM, no I/O).
 *
 * Owner: T9u. Loads after base.js (uses PensumCore.normCode, buildContext, passingEntries,
 * passedCodes, programStatus).
 *
 * A student can record which convalidation exams they passed. Exam definitions are DATA and
 * USER-DEFINED: no official UASD source was found for P-LEMI / P-LEMF / P-PSIC, so the built-in
 * list is empty and every definition carries a source/confidence field.
 *
 * Exam definition (schema 'pensum-comparator/exam@1'):
 *   { schema, id, university, programIds: ['P-LEMI'] | ['*'], name,
 *     grants: [{ code, credits? }],                 // courses always exempted
 *     levelRule?: { type: 'score-bands', bands: [{ min, max?, grants: [code] }] },
 *     requirements?, maxAttempts?,
 *     source: { kind: 'official'|'student-reported'|'user', url?, note?, verifiedAt? } }
 * Passed exams live in the progress doc: doc.exams = [{ examId, passedAt?, score? }].
 *
 * Exports (PensumCore):
 *   EXAM_SCHEMA, EXAMS_FILE_SCHEMA, EXAM_SOURCE_KINDS, BUILTIN_EXAMS, EXTERNAL_CAP
 *   validateExam(def, ctx?) -> { ok, exam, errors, warnings }
 *   validateExams(list, ctx?) -> { exams, errors, warnings }       (reports duplicate ids)
 *   examAppliesTo(exam, programId) -> boolean
 *   grantedCodes(exam, passedRecord?) -> [{ code, credits?, via }]  (honours score bands)
 *   setExamDefs(list) / getExamDefs()                              (active definitions registry)
 *   examEntries(program, doc, examDefs?, ctx?) -> [{ code, via:'exam', source:'exam', examId }]
 *   effectiveCompleted(program, doc, examDefs?, ctx?) -> doc.completed + exam entries (hook for base)
 *   statusWithExams(ctx, programId, doc, examDefs?) -> { status, base, entries, newlyAvailable }
 *   examLimits(program, doc, examDefs?, entries?, ctx?) -> [{ level, kind, message }]
 *   setExamPassed(doc, examId, { passedAt?, score? }) / clearExamPassed(doc, examId)
 *   serializeExams(list) / parseExamsFile(text, ctx?) / mergeExams(existing, incoming)
 *   parseBandsText(text) -> { bands, errors } / formatBandsText(levelRule) -> string   (form helpers)
 */
(function (root) {
  'use strict';
  const C = root.PensumCore = root.PensumCore || {};
  const { normCode, CODE_RE } = C;

  const EXAM_SCHEMA = 'pensum-comparator/exam@1';
  const EXAMS_FILE_SCHEMA = 'pensum-comparator/exams@1';
  const EXAM_SOURCE_KINDS = ['official', 'student-reported', 'user'];
  /** External-convalidation cap (UASD DVET): max share of the pensum credits. */
  const EXTERNAL_CAP = 0.49;
  const DVET_URL = 'https://uasd.edu.do/revalida/proceso-de-revalida/';

  /**
   * Built-in exam definitions: intentionally EMPTY. Research (2026-12-03) found no official UASD
   * source describing convalidation exams for P-LEMI / P-LEMF / P-PSIC, and we never ship invented
   * exams. Students add their own (or import a shared file); each carries a source field.
   */
  const BUILTIN_EXAMS = [];

  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const str = (v) => (v == null ? '' : String(v).trim());
  const num = (v) => (v === '' || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : NaN);

  function normGrant(g, errors, where) {
    const raw = isObj(g) ? g.code : g;
    const code = normCode(raw);
    if (!CODE_RE.test(code)) { errors.push(where + ': invalid course code "' + str(raw) + '"'); return null; }
    const out = { code };
    if (isObj(g) && g.credits != null && g.credits !== '') {
      const cr = num(g.credits);
      if (!(cr > 0)) errors.push(where + ': credits of ' + code + ' must be a positive number'); else out.credits = cr;
    }
    return out;
  }

  /** Course of `program` that `code` maps to (same code or an equivalent), else null. */
  function programCourse(ctx, program, code) {
    const eq = ctx.eqOf(code);
    return program.courses.find((c) => c.kind !== 'elective-slot' && eq.has(normCode(c.code))) || null;
  }

  /** Validate and normalize one definition. Unknown codes in a program are warnings, bad shape is an error. */
  function validateExam(def, ctx) {
    const errors = [], warnings = [];
    if (!isObj(def)) return { ok: false, exam: null, errors: ['Exam definition must be an object.'], warnings };
    const id = str(def.id);
    if (!id) errors.push('Exam id is required.');
    const name = str(def.name);
    const label = 'Exam "' + (id || name || '?') + '"';
    if (!name) errors.push(label + ': name is required.');
    let programIds = Array.isArray(def.programIds) ? def.programIds.map(str).filter(Boolean) : [];
    if (!programIds.length) errors.push(label + ': programIds must list at least one program id or "*".');
    if (programIds.includes('*')) programIds = ['*'];
    const grants = [];
    const seen = new Set();
    for (const g of Array.isArray(def.grants) ? def.grants : []) {
      const n = normGrant(g, errors, label);
      if (!n) continue;
      if (seen.has(n.code)) { warnings.push(label + ': duplicate grant ' + n.code + ' ignored.'); continue; }
      seen.add(n.code); grants.push(n);
    }
    let levelRule = null;
    if (def.levelRule != null) {
      const lr = def.levelRule;
      if (!isObj(lr) || lr.type !== 'score-bands' || !Array.isArray(lr.bands) || !lr.bands.length) {
        errors.push(label + ': levelRule must be { type: "score-bands", bands: [...] } with at least one band.');
      } else {
        const bands = [];
        lr.bands.forEach((b, i) => {
          const where = label + ' band ' + (i + 1);
          const min = isObj(b) ? num(b.min) : null, max = isObj(b) ? num(b.max) : null;
          if (min === null || Number.isNaN(min)) { errors.push(where + ': min must be a number.'); return; }
          if (Number.isNaN(max)) { errors.push(where + ': max must be a number.'); return; }
          if (max !== null && max < min) { errors.push(where + ': max is lower than min.'); return; }
          const gs = [];
          for (const code of Array.isArray(b.grants) ? b.grants : []) {
            const n = normGrant(code, errors, where);
            if (n && !gs.includes(n.code)) gs.push(n.code);
          }
          bands.push(max === null ? { min, grants: gs } : { min, max, grants: gs });
        });
        if (bands.length) levelRule = { type: 'score-bands', bands: bands.sort((a, b) => a.min - b.min) };
      }
    }
    if (!grants.length && !levelRule) errors.push(label + ': the exam must grant at least one course (grants) or define levelRule bands.');
    const maxAttempts = def.maxAttempts == null || def.maxAttempts === '' ? null : num(def.maxAttempts);
    if (maxAttempts !== null && !(Number.isInteger(maxAttempts) && maxAttempts > 0)) errors.push(label + ': maxAttempts must be a positive integer.');
    const sIn = isObj(def.source) ? def.source : {};
    let kind = str(sIn.kind) || 'user';
    if (!EXAM_SOURCE_KINDS.includes(kind)) { warnings.push(label + ': unknown source kind "' + kind + '", using "user".'); kind = 'user'; }
    const source = { kind };
    for (const k of ['url', 'note', 'verifiedAt']) if (str(sIn[k])) source[k] = str(sIn[k]);
    if (kind === 'official' && !source.url) warnings.push(label + ': an "official" exam should cite a source url.');

    if (errors.length) return { ok: false, exam: null, errors, warnings };
    const exam = { schema: EXAM_SCHEMA, id, university: str(def.university) || 'UASD', programIds, name, grants };
    if (levelRule) exam.levelRule = levelRule;
    if (str(def.requirements)) exam.requirements = str(def.requirements);
    if (maxAttempts !== null) exam.maxAttempts = maxAttempts;
    exam.source = source;

    if (ctx && ctx.programs) {
      const progs = programIds.includes('*') ? ctx.programs : programIds.map((p) => ctx.byId.get(p)).filter(Boolean);
      for (const pid of programIds) if (pid !== '*' && !ctx.byId.has(pid)) warnings.push(label + ': unknown program "' + pid + '".');
      const allCodes = [...grants.map((g) => g.code), ...(levelRule ? levelRule.bands.flatMap((b) => b.grants) : [])];
      for (const code of new Set(allCodes)) {
        if (!ctx.isKnownCode(code)) { warnings.push(label + ': ' + code + ' is not a known course in any loaded program.'); continue; }
        if (programIds.includes('*')) continue;
        for (const p of progs) if (!programCourse(ctx, p, code)) warnings.push(label + ': ' + code + ' is not part of ' + p.id + ' (it will be ignored there).');
      }
    }
    return { ok: true, exam, errors, warnings };
  }

  /** Validate a list: invalid ones are dropped with errors; duplicate ids keep the first. */
  function validateExams(list, ctx) {
    const exams = [], errors = [], warnings = [];
    const ids = new Set();
    for (const def of Array.isArray(list) ? list : []) {
      const r = validateExam(def, ctx);
      warnings.push(...r.warnings);
      if (!r.ok) { errors.push(...r.errors); continue; }
      if (ids.has(r.exam.id)) { errors.push('Duplicate exam id "' + r.exam.id + '": the later definition was ignored.'); continue; }
      ids.add(r.exam.id); exams.push(r.exam);
    }
    return { exams, errors, warnings };
  }

  const examAppliesTo = (exam, programId) => !!exam && (exam.programIds.includes('*') || exam.programIds.includes(programId));

  /** Codes an exam grants for a passed record. Score bands apply only when a score is recorded. */
  function grantedCodes(exam, rec) {
    const out = [];
    const seen = new Set();
    const add = (code, credits, via) => { if (!seen.has(code)) { seen.add(code); out.push(credits != null ? { code, credits, via } : { code, via }); } };
    for (const g of exam.grants || []) add(g.code, g.credits, 'grant');
    if (exam.levelRule) {
      const score = rec && rec.score != null && rec.score !== '' ? Number(rec.score) : NaN;
      if (Number.isFinite(score)) {
        // The highest band whose range contains the score decides.
        const hit = exam.levelRule.bands.filter((b) => score >= b.min && (b.max == null || score <= b.max)).pop();
        if (hit) for (const code of hit.grants) add(code, undefined, 'band');
      }
    }
    return out;
  }

  // ---- active definitions registry (set by the UI, read by the base hook) ----

  let activeDefs = BUILTIN_EXAMS.slice();
  function setExamDefs(list) { activeDefs = validateExams([...BUILTIN_EXAMS, ...(list || [])]).exams; return activeDefs; }
  const getExamDefs = () => activeDefs;

  // ---- entries ----

  const passedRecords = (doc) => (doc && Array.isArray(doc.exams) ? doc.exams : []).filter((r) => r && str(r.examId));

  /**
   * Synthetic progress entries for the courses granted by passed exams. A real passed entry (or an
   * equivalent) wins; the first exam granting a course wins; codes outside the program are skipped.
   * `entry.code` is the program's own course code.
   */
  function examEntries(program, doc, examDefs, ctx) {
    const defs = examDefs || activeDefs;
    const cx = ctx || C.buildContext([program]);
    const real = new Set(C.passingEntries((doc && doc.completed) || [], doc && doc.passingGrade).keys());
    const byId = new Map(defs.map((e) => [e.id, e]));
    const out = [];
    const taken = new Set();
    for (const rec of passedRecords(doc)) {
      const exam = byId.get(str(rec.examId));
      if (!exam || !examAppliesTo(exam, program.id)) continue;
      for (const g of grantedCodes(exam, rec)) {
        const course = programCourse(cx, program, g.code);
        if (!course) continue;
        const code = normCode(course.code);
        if (cx.anyIn(code, real) || cx.anyIn(code, taken)) continue;
        taken.add(code);
        out.push({ code, via: 'exam', source: 'exam', examId: exam.id });
      }
    }
    return out;
  }

  /** doc.completed plus the exam-granted entries. Exam entries carry no grade (not in the average). */
  function effectiveCompleted(program, doc, examDefs, ctx) {
    return [...((doc && doc.completed) || []), ...examEntries(program, doc, examDefs, ctx)];
  }

  /** Program status with exam entries merged in, and what the exams newly unlock. */
  function statusWithExams(ctx, programId, doc, examDefs) {
    const program = ctx.byId.get(programId);
    const cr = { creditsByCode: C.creditsFromEntries(doc.completed) };
    const base = C.programStatus(ctx, programId, C.passedCodes(doc.completed, doc.passingGrade), cr);
    const entries = examEntries(program, doc, examDefs, ctx);
    const status = C.programStatus(ctx, programId, C.passedCodes([...doc.completed, ...entries], doc.passingGrade), cr);
    const before = new Set(base.available.map((r) => r.code));
    return { status, base, entries, newlyAvailable: status.available.filter((r) => !before.has(r.code)) };
  }

  // ---- limits ----

  const programCreditTotal = (program) => program.courses.reduce((a, c) => a + (c.kind === 'elective' ? 0 : Number(c.credits) || 0), 0);

  /**
   * Warnings about exam grants. `entries` = the exam entries (default: computed). Entries of the doc
   * flagged via/source 'convalidation' count as "other convalidations" toward the cap.
   * Levels: 'warn' | 'info'.
   */
  function examLimits(program, doc, examDefs, entries, ctx) {
    const defs = examDefs || activeDefs;
    const cx = ctx || C.buildContext([program]);
    const out = [];
    const byId = new Map(defs.map((e) => [e.id, e]));
    const all = entries || examEntries(program, doc, defs, cx);
    const credits = (code) => { const c = programCourse(cx, program, code); return c ? Number(c.credits) || 0 : 0; };

    const claimed = new Map(); // program course code -> [exam names]
    for (const rec of passedRecords(doc)) {
      const exam = byId.get(str(rec.examId));
      if (!exam) { out.push({ level: 'warn', kind: 'unknown-exam', message: 'Passed exam "' + rec.examId + '" has no definition (import or re-create it).' }); continue; }
      if (!examAppliesTo(exam, program.id)) { out.push({ level: 'warn', kind: 'not-applicable', message: '"' + exam.name + '" is not defined for ' + program.id + '; its courses are ignored here.' }); continue; }
      if (exam.levelRule && (rec.score == null || rec.score === '')) out.push({ level: 'info', kind: 'score-missing', message: '"' + exam.name + '" decides courses by score; record the score to apply its bands.' });
      for (const g of grantedCodes(exam, rec)) {
        const course = programCourse(cx, program, g.code);
        if (!course) continue;
        const k = normCode(course.code);
        claimed.set(k, [...(claimed.get(k) || []), exam.name]);
      }
    }
    for (const [code, names] of claimed) {
      if (names.length > 1) out.push({ level: 'warn', kind: 'granted-twice', message: code + ' is granted by more than one exam (' + names.join(', ') + '); it counts once.' });
    }
    const realPassed = new Set(C.passingEntries(doc.completed || [], doc.passingGrade).keys());
    for (const code of claimed.keys()) {
      if (cx.anyIn(code, realPassed)) out.push({ level: 'info', kind: 'already-passed', message: code + ' is already passed with a real record; the exam grant adds nothing.' });
    }

    const isConv = (e) => e && (e.via === 'convalidation' || e.source === 'convalidation');
    const examCredits = all.filter((e) => e.via === 'exam' || e.source === 'exam').reduce((a, e) => a + credits(e.code), 0);
    const otherCredits = [...(doc.completed || []), ...all].filter(isConv).reduce((a, e) => a + credits(e.code), 0);
    const total = programCreditTotal(program);
    const cap = Math.floor(total * EXTERNAL_CAP);
    const used = examCredits + otherCredits;
    const pct = Math.round(EXTERNAL_CAP * 100);
    if (total && used > cap) {
      out.push({ level: 'warn', kind: 'cap', message: used + ' credits by exam/convalidation exceed ' + pct + '% of the pensum (' + cap + ' of ' + total + '). External convalidation rule (UASD DVET, ' + DVET_URL + ') - may not apply to internal exams.' });
    } else if (total && used > 0) {
      out.push({ level: 'info', kind: 'cap-usage', message: used + ' of ' + cap + ' credits (' + pct + '% of ' + total + ') used by exam/convalidation. External convalidation rule (UASD DVET) - may not apply to internal exams.' });
    }
    return out;
  }

  // ---- progress doc editing ----

  function setExamPassed(doc, examId, info) {
    const id = str(examId);
    doc.exams = (Array.isArray(doc.exams) ? doc.exams : []).filter((r) => isObj(r) && str(r.examId) !== id);
    const rec = { examId: id };
    if (info && str(info.passedAt)) rec.passedAt = str(info.passedAt);
    if (info && info.score != null && info.score !== '' && Number.isFinite(Number(info.score))) rec.score = Number(info.score);
    doc.exams.push(rec);
    return doc;
  }
  function clearExamPassed(doc, examId) {
    doc.exams = (Array.isArray(doc.exams) ? doc.exams : []).filter((r) => isObj(r) && str(r.examId) !== str(examId));
    return doc;
  }

  // ---- import / export ----

  const serializeExams = (list) => ({ schema: EXAMS_FILE_SCHEMA, exams: validateExams(list).exams });

  function parseExamsFile(text, ctx) {
    let data;
    try { data = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return { ok: false, exams: [], errors: ['Not valid JSON: ' + e.message], warnings: [] }; }
    if (!isObj(data) || data.schema !== EXAMS_FILE_SCHEMA) return { ok: false, exams: [], errors: ['Not an exam definitions file (expected schema "' + EXAMS_FILE_SCHEMA + '").'], warnings: [] };
    if (!Array.isArray(data.exams)) return { ok: false, exams: [], errors: ['"exams" must be a list.'], warnings: [] };
    const r = validateExams(data.exams, ctx);
    return { ok: r.exams.length > 0 || !r.errors.length, ...r };
  }

  /** Incoming definitions replace existing ones with the same id. */
  function mergeExams(existing, incoming) {
    const map = new Map((existing || []).map((e) => [e.id, e]));
    const replaced = [];
    for (const e of incoming || []) { if (map.has(e.id)) replaced.push(e.id); map.set(e.id, e); }
    return { exams: [...map.values()], replaced };
  }

  /** Form helper: one band per line, "min-max: CODE, CODE" or "min+: CODE" (open-ended). */
  function parseBandsText(text) {
    const bands = [], errors = [];
    String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
      const m = /^(\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?)|\+)?\s*:\s*(.*)$/.exec(line);
      if (!m) { errors.push('Band line ' + (i + 1) + ' must look like "50-79: IDI0230, IDI0240" or "80+: IDI0230".'); return; }
      const grants = m[3].split(/[\s,;]+/).filter(Boolean);
      bands.push(m[2] != null ? { min: Number(m[1]), max: Number(m[2]), grants } : { min: Number(m[1]), grants });
    });
    return { bands, errors };
  }
  function formatBandsText(levelRule) {
    return ((levelRule && levelRule.bands) || []).map((b) => b.min + (b.max != null ? '-' + b.max : '+') + ': ' + b.grants.join(', ')).join('\n');
  }

  Object.assign(C, {
    parseBandsText, formatBandsText,
    EXAM_SCHEMA, EXAMS_FILE_SCHEMA, EXAM_SOURCE_KINDS, BUILTIN_EXAMS, EXTERNAL_CAP,
    validateExam, validateExams, examAppliesTo, grantedCodes, setExamDefs, getExamDefs,
    examEntries, effectiveCompleted, statusWithExams, examLimits,
    setExamPassed, clearExamPassed, serializeExams, parseExamsFile, mergeExams,
  });
})(globalThis);
