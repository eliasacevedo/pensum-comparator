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
 * Exam definition (schema 'pensum-comparator/exam@2'; 'exam@1' definitions are accepted and are
 * normalized to @2, every @2 field below the source is optional):
 *   { schema, id, university, programIds: ['P-LEMI'] | ['*'], name,
 *     grants: [{ code, credits? }],                 // courses always exempted
 *     levelRule?: { type: 'score-bands', bands: [{ min, max?, grants: [code] }] },
 *     requirements?, maxAttempts?,
 *     minScore?,                                    // recorded score below it = attempted, grants nothing
 *     maxScore?,                                    // top of the score scale (default 100); recorded scores must stay within 0..maxScore
 *     requiresExams?: [examId],                     // sequential chain: those must be passed first
 *     eligibility?: { notes?: [text], blockedIfEnrolledIn?: [code] },   // advisory (see enrollmentConflicts)
 *     sessions?: [{ date: 'YYYY-MM-DD', time?: 'HH:MM', place?, note? }],
 *     fee?: { amount, currency?, per? }, deadlines?: [{ kind, date, note? }], contact?: { email?, note? },
 *     mappingConfidence?: 'official'|'inferred', mappingNote?,   // how sure we are about grants
 *     source: { kind: 'official'|'student-reported'|'user', url?, file?, note?, verifiedAt? } }
 * Passed exams live in the progress doc: doc.exams = [{ examId, passedAt?, score? }].
 *
 * Exports (PensumCore):
 *   EXAM_SCHEMA, EXAMS_FILE_SCHEMA, EXAM_SOURCE_KINDS, BUILTIN_EXAMS, EXTERNAL_CAP
 *   validateExam(def, ctx?) -> { ok, exam, errors, warnings }
 *   validateExams(list, ctx?) -> { exams, errors, warnings }       (reports duplicate ids)
 *   examAppliesTo(exam, programId) -> boolean
 *   grantedCodes(exam, passedRecord?) -> [{ code, credits?, via }]  (honours score bands)
 *   setExamDefs(list, { trustedIds? }) / getExamDefs()             (active definitions registry; trustedIds = the
 *       built-in official ids the caller vouches for, see isInternalExam)
 *   examEntries(program, doc, examDefs?, ctx?) -> [{ code, via:'exam', source:'exam', examId }]
 *   effectiveCompleted(program, doc, examDefs?, ctx?) -> doc.completed + exam entries (hook for base)
 *   statusWithExams(ctx, programId, doc, examDefs?) -> { status, base, entries, newlyAvailable }
 *   examLimits(program, doc, examDefs?, entries?, ctx?, { trustedIds? }?) -> [{ level, kind, message }]
 *       trusted official exams of the program's own university are internal (isInternalExam): they skip the 49% cap
 *       and produce one 'internal-exempt' info note (naming the program's university) instead
 *   examMaxScore(exam) -> number (maxScore or 100)
 *   isInternalExam(exam, program, trustedIds?) -> boolean   (official + same university + id vouched for by the
 *       built-in data: a definition that merely labels itself 'official' is NOT exempt)
 *   internalExemptNote(university) -> string
 *   examState(exam, doc, examDefs?) -> { state: 'none'|'passed'|'attempted'|'locked', scoreMissing?, missing? }
 *   examStates(doc, examDefs?) -> Map(examId -> state object)       (chain + minScore gating)
 *   enrollmentConflicts(exam, doc) -> [code]                         (advisory, from plan/interested)
 *   upcomingSessions(examDefs, today?) -> [{ exam, session }] sorted; isPast(session, today?) -> boolean
 *   setExamPassed(doc, examId, { passedAt?, score? }) / clearExamPassed(doc, examId)
 *   serializeExams(list) / parseExamsFile(text, ctx?) / mergeExams(existing, incoming)
 *   parseBandsText(text) -> { bands, errors } / formatBandsText(levelRule) -> string   (form helpers)
 */
(function (root) {
  'use strict';
  const C = root.PensumCore = root.PensumCore || {};
  const { normCode, CODE_RE } = C;

  const EXAM_SCHEMA = 'pensum-comparator/exam@2';
  /** Accepted on input; everything is normalized to EXAM_SCHEMA. */
  const EXAM_SCHEMAS = ['pensum-comparator/exam@1', 'pensum-comparator/exam@2'];
  /** The share-file container is unchanged; exams@2 is accepted too, exams@1 is always written. */
  const EXAMS_FILE_SCHEMA = 'pensum-comparator/exams@1';
  const EXAMS_FILE_SCHEMAS = ['pensum-comparator/exams@1', 'pensum-comparator/exams@2'];
  const MAPPING_CONFIDENCE = ['official', 'inferred'];
  const EXAM_SOURCE_KINDS = ['official', 'student-reported', 'user'];
  /** External-convalidation cap (UASD DVET): max share of the pensum credits. */
  const EXTERNAL_CAP = 0.49;
  const DVET_URL = 'https://uasd.edu.do/revalida/proceso-de-revalida/';

  /**
   * Built-in exam definitions in the core: intentionally EMPTY. The official ones live in
   * data/uasd/exams.json, are inlined by the build as window.PENSUM_EXAMS and merged by the UI
   * (src/ui/exams.js) before it calls setExamDefs. We never ship invented exams.
   */
  const BUILTIN_EXAMS = [];

  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const str = (v) => (v == null ? '' : String(v).trim());
  const validDate = (v) => {
    const t = str(v);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
    const d = new Date(t + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t;
  };
  const num = (v) => (v === '' || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : NaN);

  function normGrant(g, errors, where) {
    const raw = isObj(g) ? g.code : g;
    const code = normCode(raw);
    if (!CODE_RE.test(code)) { errors.push(where + ': código de materia no válido "' + str(raw) + '"'); return null; }
    const out = { code };
    if (isObj(g) && g.credits != null && g.credits !== '') {
      const cr = num(g.credits);
      if (!(cr > 0)) errors.push(where + ': los créditos de ' + code + ' deben ser un número positivo'); else out.credits = cr;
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
    if (!isObj(def)) return { ok: false, exam: null, errors: ['La definición del examen debe ser un objeto.'], warnings };
    const id = str(def.id);
    if (!id) errors.push('Se requiere el id del examen.');
    const name = str(def.name);
    const label = 'Examen "' + (id || name || '?') + '"';
    if (!name) errors.push(label + ': el nombre es obligatorio.');
    let programIds = Array.isArray(def.programIds) ? def.programIds.map(str).filter(Boolean) : [];
    if (!programIds.length) errors.push(label + ': programIds debe incluir al menos un id de carrera o "*".');
    if (programIds.includes('*')) programIds = ['*'];
    const grants = [];
    const seen = new Set();
    for (const g of Array.isArray(def.grants) ? def.grants : []) {
      const n = normGrant(g, errors, label);
      if (!n) continue;
      if (seen.has(n.code)) { warnings.push(label + ': materia duplicada ' + n.code + ' (se ignoró).'); continue; }
      seen.add(n.code); grants.push(n);
    }
    let levelRule = null;
    if (def.levelRule != null) {
      const lr = def.levelRule;
      if (!isObj(lr) || lr.type !== 'score-bands' || !Array.isArray(lr.bands) || !lr.bands.length) {
        errors.push(label + ': levelRule debe ser { type: "score-bands", bands: [...] } con al menos una banda.');
      } else {
        const bands = [];
        lr.bands.forEach((b, i) => {
          const where = label + ' banda ' + (i + 1);
          const min = isObj(b) ? num(b.min) : null, max = isObj(b) ? num(b.max) : null;
          if (min === null || Number.isNaN(min)) { errors.push(where + ': min debe ser un número.'); return; }
          if (Number.isNaN(max)) { errors.push(where + ': max debe ser un número.'); return; }
          if (max !== null && max < min) { errors.push(where + ': max es menor que min.'); return; }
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
    if (!grants.length && !levelRule) errors.push(label + ': el examen debe eximir al menos una materia (grants) o definir bandas en levelRule.');
    const maxAttempts = def.maxAttempts == null || def.maxAttempts === '' ? null : num(def.maxAttempts);
    if (maxAttempts !== null && !(Number.isInteger(maxAttempts) && maxAttempts > 0)) errors.push(label + ': maxAttempts debe ser un entero positivo.');
    if (def.schema != null && def.schema !== '' && !EXAM_SCHEMAS.includes(def.schema)) errors.push(label + ': esquema no compatible "' + str(def.schema) + '".');
    const minScore = def.minScore == null || def.minScore === '' ? null : num(def.minScore);
    if (minScore !== null && !(Number.isFinite(minScore) && minScore >= 0)) errors.push(label + ': minScore debe ser un número mayor o igual que 0.');
    const maxScore = def.maxScore == null || def.maxScore === '' ? null : num(def.maxScore);
    if (maxScore !== null && !(Number.isFinite(maxScore) && maxScore > 0)) errors.push(label + ': maxScore debe ser un número mayor que 0.');
    else if (maxScore !== null && minScore !== null && Number.isFinite(minScore) && minScore > maxScore) errors.push(label + ': minScore no puede ser mayor que maxScore.');
    let requiresExams = [];
    if (def.requiresExams != null) {
      if (!Array.isArray(def.requiresExams)) errors.push(label + ': requiresExams debe ser una lista de ids de exámenes.');
      else requiresExams = [...new Set(def.requiresExams.map(str).filter(Boolean))];
      if (requiresExams.includes(id)) errors.push(label + ': requiresExams no puede incluir el propio examen.');
    }
    const eligibility = {};
    if (def.eligibility != null) {
      if (!isObj(def.eligibility)) errors.push(label + ': eligibility debe ser un objeto.');
      else {
        const notes = Array.isArray(def.eligibility.notes) ? def.eligibility.notes.map(str).filter(Boolean) : [];
        if (notes.length) eligibility.notes = notes;
        const blocked = [];
        for (const raw of Array.isArray(def.eligibility.blockedIfEnrolledIn) ? def.eligibility.blockedIfEnrolledIn : []) {
          const code = normCode(raw);
          if (!CODE_RE.test(code)) errors.push(label + ': código de materia no válido en blockedIfEnrolledIn "' + str(raw) + '"');
          else if (!blocked.includes(code)) blocked.push(code);
        }
        if (blocked.length) eligibility.blockedIfEnrolledIn = blocked;
      }
    }
    const sessions = [];
    if (def.sessions != null && !Array.isArray(def.sessions)) errors.push(label + ': sessions debe ser una lista.');
    (Array.isArray(def.sessions) ? def.sessions : []).forEach((s, i) => {
      const where = label + ' sesión ' + (i + 1);
      if (!isObj(s) || !validDate(s.date)) { errors.push(where + ': date debe ser una fecha real con formato AAAA-MM-DD.'); return; }
      const out = { date: str(s.date) };
      if (str(s.time)) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(str(s.time))) { errors.push(where + ': time debe tener el formato HH:MM (24 h).'); return; } out.time = str(s.time); }
      for (const k of ['place', 'note']) if (str(s[k])) out[k] = str(s[k]);
      sessions.push(out);
    });
    sessions.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
    let fee = null;
    if (def.fee != null) {
      const amount = isObj(def.fee) ? num(def.fee.amount) : null;
      if (!(Number.isFinite(amount) && amount >= 0)) errors.push(label + ': fee.amount debe ser un número mayor o igual que 0.');
      else { fee = { amount }; for (const k of ['currency', 'per']) if (str(def.fee[k])) fee[k] = str(def.fee[k]); }
    }
    const deadlines = [];
    if (def.deadlines != null && !Array.isArray(def.deadlines)) errors.push(label + ': deadlines debe ser una lista.');
    (Array.isArray(def.deadlines) ? def.deadlines : []).forEach((d, i) => {
      const where = label + ' fecha límite ' + (i + 1);
      if (!isObj(d) || !str(d.kind)) { errors.push(where + ': kind es obligatorio.'); return; }
      if (!validDate(d.date)) { errors.push(where + ': date debe ser una fecha real con formato AAAA-MM-DD.'); return; }
      const out = { kind: str(d.kind), date: str(d.date) };
      if (str(d.note)) out.note = str(d.note);
      deadlines.push(out);
    });
    let contact = null;
    if (def.contact != null) {
      if (!isObj(def.contact)) errors.push(label + ': contact debe ser un objeto.');
      else {
        contact = {};
        const email = str(def.contact.email);
        if (email) { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push(label + ': contact.email no es una dirección válida.'); else contact.email = email; }
        if (str(def.contact.note)) contact.note = str(def.contact.note);
        if (!Object.keys(contact).length) contact = null;
      }
    }
    let mappingConfidence = str(def.mappingConfidence);
    if (mappingConfidence && !MAPPING_CONFIDENCE.includes(mappingConfidence)) { warnings.push(label + ': mappingConfidence desconocido "' + mappingConfidence + '", se ignoró.'); mappingConfidence = ''; }
    const sIn = isObj(def.source) ? def.source : {};
    let kind = str(sIn.kind) || 'user';
    if (!EXAM_SOURCE_KINDS.includes(kind)) { warnings.push(label + ': tipo de fuente desconocido "' + kind + '", se usará "user".'); kind = 'user'; }
    const source = { kind };
    for (const k of ['url', 'file', 'note', 'verifiedAt']) if (str(sIn[k])) source[k] = str(sIn[k]);
    if (kind === 'official' && !source.url && !source.file) warnings.push(label + ': un examen "official" debe citar una url o un archivo de fuente.');

    if (errors.length) return { ok: false, exam: null, errors, warnings };
    const exam = { schema: EXAM_SCHEMA, id, university: str(def.university) || 'UASD', programIds, name, grants };
    if (levelRule) exam.levelRule = levelRule;
    if (str(def.requirements)) exam.requirements = str(def.requirements);
    if (maxAttempts !== null) exam.maxAttempts = maxAttempts;
    if (minScore !== null) exam.minScore = minScore;
    if (maxScore !== null) exam.maxScore = maxScore;
    if (requiresExams.length) exam.requiresExams = requiresExams;
    if (Object.keys(eligibility).length) exam.eligibility = eligibility;
    if (sessions.length) exam.sessions = sessions;
    if (fee) exam.fee = fee;
    if (deadlines.length) exam.deadlines = deadlines;
    if (contact) exam.contact = contact;
    if (mappingConfidence) exam.mappingConfidence = mappingConfidence;
    if (str(def.mappingNote)) exam.mappingNote = str(def.mappingNote);
    exam.source = source;

    if (ctx && ctx.programs) {
      const progs = programIds.includes('*') ? ctx.programs : programIds.map((p) => ctx.byId.get(p)).filter(Boolean);
      for (const pid of programIds) if (pid !== '*' && !ctx.byId.has(pid)) warnings.push(label + ': carrera desconocida "' + pid + '".');
      const allCodes = [...grants.map((g) => g.code), ...(levelRule ? levelRule.bands.flatMap((b) => b.grants) : [])];
      for (const code of new Set(allCodes)) {
        if (!ctx.isKnownCode(code)) { warnings.push(label + ': ' + code + ' no es una materia conocida en ninguna carrera cargada.'); continue; }
        if (programIds.includes('*')) continue;
        for (const p of progs) if (!programCourse(ctx, p, code)) warnings.push(label + ': ' + code + ' no forma parte de ' + p.id + ' (se ignorará allí).');
      }
    }
    return { ok: true, exam, errors, warnings };
  }

  function hasCycle(exam, byId) {
    const walk = (e, path) => (e.requiresExams || []).some((id) => path.has(id) || (byId.has(id) && walk(byId.get(id), new Set([...path, id]))));
    return walk(exam, new Set([exam.id]));
  }

  /** Validate a list: invalid ones are dropped with errors; duplicate ids keep the first. */
  function validateExams(list, ctx) {
    const exams = [], errors = [], warnings = [];
    const ids = new Set();
    for (const def of Array.isArray(list) ? list : []) {
      const r = validateExam(def, ctx);
      warnings.push(...r.warnings);
      if (!r.ok) { errors.push(...r.errors); continue; }
      if (ids.has(r.exam.id)) { errors.push('Id de examen duplicado "' + r.exam.id + '": se ignoró la definición posterior.'); continue; }
      ids.add(r.exam.id); exams.push(r.exam);
    }
    const byId = new Map(exams.map((x) => [x.id, x]));
    for (const e of exams) {
      for (const req of e.requiresExams || []) if (!ids.has(req)) warnings.push('Examen "' + e.id + '" requiere un examen desconocido "' + req + '"; nunca se podrá acreditar hasta que exista esa definición.');
      if (hasCycle(e, byId)) warnings.push('Examen "' + e.id + '" forma parte de un ciclo de requiresExams; nunca se podrá acreditar.');
    }
    return { exams, errors, warnings };
  }

  const DEFAULT_MAX_SCORE = 100;
  /** Top of the exam's score scale (default 100): the bound for recorded scores. */
  const examMaxScore = (exam) => (exam && Number.isFinite(Number(exam.maxScore)) && Number(exam.maxScore) > 0 ? Number(exam.maxScore) : DEFAULT_MAX_SCORE);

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
  let trustedOfficial = new Set(BUILTIN_EXAMS.map((e) => e.id));
  /**
   * `opts.trustedIds`: ids of the built-in official definitions (data/<university>/exams.json) that were not
   * replaced by a user definition. Only those may be treated as internal exams; the `source.kind` label of a
   * user-created or imported definition proves nothing.
   */
  function setExamDefs(list, opts) {
    activeDefs = validateExams([...BUILTIN_EXAMS, ...(list || [])]).exams;
    trustedOfficial = new Set([...BUILTIN_EXAMS.map((e) => e.id), ...((opts && opts.trustedIds) || [])]);
    return activeDefs;
  }
  const getExamDefs = () => activeDefs;

  // ---- entries ----

  const passedRecords = (doc) => (doc && Array.isArray(doc.exams) ? doc.exams : []).filter((r) => r && str(r.examId));

  const scoreOf = (rec) => (rec && rec.score != null && rec.score !== '' && Number.isFinite(Number(rec.score)) ? Number(rec.score) : NaN);

  /**
   * State of one exam for a progress doc: 'none' (no record), 'attempted' (score below minScore:
   * grants nothing), 'locked' (a requiresExams exam is not passed: grants nothing) or 'passed'.
   * A pass without a recorded score still counts when minScore is set, flagged scoreMissing.
   */
  function examState(exam, doc, examDefs) {
    const byId = new Map((examDefs || activeDefs).map((e) => [e.id, e]));
    return stateOf(exam, doc, byId, new Set());
  }
  function stateOf(exam, doc, byId, stack) {
    const rec = passedRecords(doc).find((r) => str(r.examId) === exam.id);
    if (!rec) return { state: 'none' };
    const score = scoreOf(rec);
    if (exam.minScore != null && Number.isFinite(score) && score < exam.minScore) return { state: 'attempted', score, minScore: exam.minScore };
    if (stack.has(exam.id)) return { state: 'locked', missing: [...(exam.requiresExams || [])] };
    const missing = [];
    for (const id of exam.requiresExams || []) {
      const req = byId.get(id);
      if (!req || stateOf(req, doc, byId, new Set([...stack, exam.id])).state !== 'passed') missing.push(id);
    }
    if (missing.length) return { state: 'locked', missing };
    return exam.minScore != null && !Number.isFinite(score) ? { state: 'passed', scoreMissing: true } : { state: 'passed' };
  }
  /** examId -> state for every definition (including the ones with no record). */
  function examStates(doc, examDefs) {
    const defs = examDefs || activeDefs;
    const byId = new Map(defs.map((e) => [e.id, e]));
    return new Map(defs.map((e) => [e.id, stateOf(e, doc, byId, new Set())]));
  }

  /** Advisory: codes from exam.eligibility.blockedIfEnrolledIn that the plan or interest list contains. */
  function enrollmentConflicts(exam, doc) {
    const blocked = (exam && exam.eligibility && exam.eligibility.blockedIfEnrolledIn) || [];
    if (!blocked.length || !doc) return [];
    const have = new Set([...(doc.interested || []).map(normCode), ...((doc.plan && doc.plan.sections) || []).map((s) => normCode(s && s.courseCode))]);
    return blocked.filter((c) => have.has(c));
  }

  // ---- sessions ----

  const pad = (n) => String(n).padStart(2, '0');
  function todayText(today) {
    if (typeof today === 'string') return today.slice(0, 10);
    const d = today instanceof Date ? today : new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  /** A session is past once its calendar day is before today (day granularity, local date). */
  const isPast = (session, today) => !!session && str(session.date) < todayText(today);
  /** Sessions of the definitions that are today or later, soonest first. */
  function upcomingSessions(examDefs, today) {
    const out = [];
    for (const exam of examDefs || []) for (const session of exam.sessions || []) if (!isPast(session, today)) out.push({ exam, session });
    return out.sort((a, b) => (a.session.date + (a.session.time || '')).localeCompare(b.session.date + (b.session.time || '')));
  }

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
      if (stateOf(exam, doc, byId, new Set()).state !== 'passed') continue;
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

  const internalExemptNote = (university) => 'Exámenes internos de ' + (str(university) || 'la universidad') + '; no se aplica el tope de 49% de convalidación externa.';
  /**
   * Official exam of the program's own university: an internal exam, outside the external-convalidation cap.
   * The id must be vouched for (`trustedIds`, default: those registered by setExamDefs): a user-created or
   * imported definition can label itself 'official', so the label alone is not trusted.
   */
  const isInternalExam = (exam, program, trustedIds) => !!exam && !!program && !!exam.source && exam.source.kind === 'official'
    && (trustedIds || trustedOfficial).has(exam.id)
    && str(exam.university).toLowerCase() === str(program.university).toLowerCase() && str(program.university) !== '';

  const programCreditTotal = (program) => program.courses.reduce((a, c) => a + (c.kind === 'elective' ? 0 : Number(c.credits) || 0), 0);

  /**
   * Warnings about exam grants. `entries` = the exam entries (default: computed). Entries of the doc
   * flagged via/source 'convalidation' count as "other convalidations" toward the cap.
   * Levels: 'warn' | 'info'.
   */
  function examLimits(program, doc, examDefs, entries, ctx, opts) {
    const trusted = (opts && opts.trustedIds) || trustedOfficial;
    const defs = examDefs || activeDefs;
    const cx = ctx || C.buildContext([program]);
    const out = [];
    const byId = new Map(defs.map((e) => [e.id, e]));
    const all = entries || examEntries(program, doc, defs, cx);
    const credits = (code) => { const c = programCourse(cx, program, code); return c ? Number(c.credits) || 0 : 0; };

    const claimed = new Map(); // program course code -> [exam names]
    for (const rec of passedRecords(doc)) {
      const exam = byId.get(str(rec.examId));
      if (!exam) { out.push({ level: 'warn', kind: 'unknown-exam', message: 'Examen aprobado "' + rec.examId + '" no tiene definición (impórtala o créala de nuevo).' }); continue; }
      if (!examAppliesTo(exam, program.id)) { out.push({ level: 'warn', kind: 'not-applicable', message: '"' + exam.name + '" no está definido para ' + program.id + '; sus materias se ignoran aquí.' }); continue; }
      const st = stateOf(exam, doc, byId, new Set());
      if (st.state === 'attempted') { out.push({ level: 'warn', kind: 'attempted', message: '"' + exam.name + '": el puntaje ' + st.score + ' está por debajo del mínimo de ' + st.minScore + ', por lo que cuenta como intentado y no exime nada.' }); continue; }
      if (st.state === 'locked') {
        for (const id of st.missing) out.push({ level: 'warn', kind: 'requires', message: '"' + exam.name + '" requiere "' + ((byId.get(id) || {}).name || id) + '" primero; no exime nada hasta que se apruebe ese.' });
        continue;
      }
      if (st.scoreMissing) out.push({ level: 'warn', kind: 'score-not-recorded', message: '"' + exam.name + '" tiene un puntaje mínimo de ' + exam.minScore + ' pero no hay puntaje registrado: se cuenta como aprobado, sin puntaje registrado.' });
      if (exam.levelRule && (rec.score == null || rec.score === '')) out.push({ level: 'info', kind: 'score-missing', message: '"' + exam.name + '" define las materias según el puntaje; registra el puntaje para aplicar sus bandas.' });
      for (const g of grantedCodes(exam, rec)) {
        const course = programCourse(cx, program, g.code);
        if (!course) continue;
        const k = normCode(course.code);
        claimed.set(k, [...(claimed.get(k) || []), exam.name]);
      }
    }
    for (const [code, names] of claimed) {
      if (names.length > 1) out.push({ level: 'warn', kind: 'granted-twice', message: code + ' es eximida por más de un examen (' + names.join(', ') + '); se cuenta una sola vez.' });
    }
    const realPassed = new Set(C.passingEntries(doc.completed || [], doc.passingGrade).keys());
    for (const code of claimed.keys()) {
      if (cx.anyIn(code, realPassed)) out.push({ level: 'info', kind: 'already-passed', message: code + ' ya está aprobada con un registro real; la exención del examen no aporta nada.' });
    }

    const isConv = (e) => e && (e.via === 'convalidation' || e.source === 'convalidation');
    // Official exams of the program's own university are internal: the external-convalidation cap does not apply to them.
    const internalNote = [];
    const countsTowardCap = (e) => {
      const ex = byId.get(e.examId);
      if (ex && isInternalExam(ex, program, trusted)) { if (!internalNote.includes(ex.id)) internalNote.push(ex.id); return false; }
      return true;
    };
    const examCredits = all.filter((e) => e.via === 'exam' || e.source === 'exam').filter(countsTowardCap).reduce((a, e) => a + credits(e.code), 0);
    const otherCredits = [...(doc.completed || []), ...all].filter(isConv).reduce((a, e) => a + credits(e.code), 0);
    const total = programCreditTotal(program);
    const cap = Math.floor(total * EXTERNAL_CAP);
    const used = examCredits + otherCredits;
    const pct = Math.round(EXTERNAL_CAP * 100);
    if (internalNote.length) out.push({ level: 'info', kind: 'internal-exempt', message: internalExemptNote(program.university) });
    if (total && used > cap) {
      out.push({ level: 'warn', kind: 'cap', message: used + ' créditos por examen o convalidación superan el ' + pct + '% del pensum (' + cap + ' de ' + total + '). Regla de convalidación externa (DVET de la UASD, ' + DVET_URL + '); puede no aplicar a los exámenes internos.' });
    } else if (total && used > 0) {
      out.push({ level: 'info', kind: 'cap-usage', message: used + ' de ' + cap + ' créditos (' + pct + '% de ' + total + ') usados por examen o convalidación. Regla de convalidación externa (DVET de la UASD); puede no aplicar a los exámenes internos.' });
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
    try { data = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return { ok: false, exams: [], errors: ['JSON no válido: ' + e.message], warnings: [] }; }
    if (!isObj(data) || !EXAMS_FILE_SCHEMAS.includes(data.schema)) return { ok: false, exams: [], errors: ['No es un archivo de definiciones de exámenes (se esperaba el esquema "' + EXAMS_FILE_SCHEMA + '").'], warnings: [] };
    if (!Array.isArray(data.exams)) return { ok: false, exams: [], errors: ['"exams" debe ser una lista.'], warnings: [] };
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
      if (!m) { errors.push('La línea de banda ' + (i + 1) + ' debe tener la forma "50-79: IDI0230, IDI0240" o "80+: IDI0230".'); return; }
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
    EXAM_SCHEMA, EXAM_SCHEMAS, EXAMS_FILE_SCHEMA, EXAMS_FILE_SCHEMAS, EXAM_SOURCE_KINDS, BUILTIN_EXAMS, EXTERNAL_CAP,
    DEFAULT_MAX_SCORE, examMaxScore, isInternalExam, internalExemptNote,
    examState, examStates, enrollmentConflicts, upcomingSessions, isPast,
    validateExam, validateExams, examAppliesTo, grantedCodes, setExamDefs, getExamDefs,
    examEntries, effectiveCompleted, statusWithExams, examLimits,
    setExamPassed, clearExamPassed, serializeExams, parseExamsFile, mergeExams,
  });
})(globalThis);
