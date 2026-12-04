/*
 * Pensum Comparator core / normalize: raw pensum extract -> normalized program.
 *
 * Owner: T1u (pensum import/export). ONE implementation shared by the CLI
 * (scripts/normalize.mjs, a thin wrapper) and the in-app importer.
 *
 * Pure: no I/O, no DOM. Exports on PensumCore:
 *   decode(text)                       single- or double-encoded JSON text -> value
 *   toProgramList(value)               one program or an array -> array
 *   validateRawProgram(p, adapter)     -> string[] errors (empty = valid)
 *   normalizeProgram(p, adapter)       -> normalized program
 *   upsertPrograms(existing, incoming) -> programs sorted by id (incoming replaces by id)
 *   summarize(program)                 -> one-line summary
 *   registerAdapter(adapter) / getAdapter(university) / adapterIds()
 * In-app importer helpers (same rules as the CLI; see docs/programs.md):
 *   detectInput(text)                  -> { ok, error, encoding, multiple, format, programs } (raw values)
 *   parseProgramsInput(text, opts?)    -> { ok, errors, encoding, multiple, format, programs } (normalized + source)
 *   withSource(program, kind)          -> program carrying source {kind, extractedAt, plan, sourceUrl, schema}
 *   sourceOf(program) / describeSource(program)
 *   previewSummary(program)            -> { courses, byKind, credits, semesters, thesis, warnings }
 *   diffPrograms(old, new)             -> { added, removed, changed } course codes
 *   uniqueId(id, takenIds)             -> '<id>~N' with the next free suffix
 *   orphanedCodes(progressDoc, program)-> saved codes the program no longer lists
 *
 * University adapters live in src/core/adapters/<id>.js and call registerAdapter
 * (see docs/ARCHITECTURE.md). Contract:
 *   id, codeShape (RegExp), normalizeCode(raw), displayCode(code),
 *   parsePrereq(raw) -> { groups, all, warnings }, inferSlotType(name)
 * Optional: mergeUnsatisfiableGroups (default true; false disables the repair in
 * repairUnsatisfiableGroups, see docs/programs.md).
 */
(function (root) {
  'use strict';
  const Core = root.PensumCore;
  const KINDS = ['required', 'elective-slot', 'thesis', 'elective'];

  /** Decode single- or double-encoded JSON text. */
  function decode(text) {
    let v = JSON.parse(String(text).replace(/^﻿/, ''));
    for (let i = 0; typeof v === 'string' && i < 5; i++) v = JSON.parse(v);
    return v;
  }

  /** A raw extract may be one program object or an array of programs. */
  function toProgramList(v) {
    return Array.isArray(v) ? v : [v];
  }

  /** Validate a raw program. Returns an array of error strings (empty = valid). */
  function validateRawProgram(p, adapter) {
    const errors = [];
    const where = (p && p.id) || '(no id)';
    if (!p || typeof p !== 'object') return ['La carrera no es un objeto'];
    for (const f of ['id', 'name']) if (!p[f] || typeof p[f] !== 'string') errors.push(`${where}: falta "${f}"`);
    if (!Array.isArray(p.courses) || !p.courses.length) return [...errors, `${where}: "courses" debe ser un arreglo no vacío`];
    const seen = new Set();
    p.courses.forEach((c, i) => {
      const tag = `${where}: materia n.º ${i + 1}`;
      const code = adapter.normalizeCode(c && c.code);
      if (!adapter.codeShape.test(code)) errors.push(`${tag}: código no válido "${c && c.code}"`);
      else if (seen.has(code)) errors.push(`${where}: código de materia repetido ${code}`);
      seen.add(code);
      if (!c || typeof c.name !== 'string' || !c.name) errors.push(`${tag} (${code}): falta el nombre`);
      if (!c || !Number.isFinite(c.credits) || c.credits < 0) errors.push(`${tag} (${code}): créditos no válidos`);
      if (!c || !KINDS.includes(c.kind)) errors.push(`${tag} (${code}): kind no válido "${c && c.kind}"`);
      if (c && c.semester == null) errors.push(`${tag} (${code}): falta el semestre`);
      if (c && c.equivalents != null && !Array.isArray(c.equivalents)) errors.push(`${tag} (${code}): equivalents debe ser un arreglo`);
    });
    return errors;
  }

  /**
   * Repair AND groups no token of which can ever be satisfied inside the program.
   * Some sources split a legacy alternative off its OR group with a comma
   * ("A / B / C, D" -> [[A,B,C],[D]]); when D is neither a course of the program nor an
   * equivalent of one, the course could never become available. Such a group is merged as
   * extra OR alternatives into the preceding group (the next one if it is first). A lone
   * group is kept and only warned about. Pure: returns { groups, warnings }.
   */
  function repairUnsatisfiableGroups(groups, known) {
    const dead = groups.map((g) => g.length > 0 && !g.some((t) => known.has(t)));
    if (!dead.some(Boolean)) return { groups, warnings: [] };
    const live = (i) => !dead[i];
    const out = groups.map((g) => [...g]);
    const keep = groups.map(() => true);
    const warnings = [];
    dead.forEach((isDead, i) => {
      if (!isDead) return;
      const label = groups[i].join(' / ');
      let t = i - 1;
      while (t >= 0 && !live(t)) t--;
      const before = t >= 0;
      if (!before) { t = i + 1; while (t < groups.length && !live(t)) t++; }
      if (t >= groups.length) { warnings.push(`El grupo de prerrequisitos "${label}" no tiene ninguna materia en esta carrera; se conserva tal cual`); return; }
      for (const tok of groups[i]) if (!out[t].includes(tok)) out[t].push(tok);
      keep[i] = false;
      warnings.push(`El grupo de prerrequisitos "${label}" no tiene ninguna materia en esta carrera; se trata como alternativa del grupo ${before ? 'anterior' : 'siguiente'}`);
    });
    return { groups: out.filter((_, i) => keep[i]), warnings };
  }

  /** Normalize one raw program with the given adapter. */
  function normalizeProgram(p, adapter) {
    // Program-wide code set: course codes plus their declared equivalents.
    const known = new Set();
    for (const c of p.courses) {
      known.add(adapter.normalizeCode(c.code));
      for (const e of c.equivalents || []) known.add(adapter.normalizeCode(e));
    }
    const repair = adapter.mergeUnsatisfiableGroups !== false;
    return {
      id: p.id,
      number: p.number ?? null,
      university: adapter.id,
      name: p.name,
      school: p.school ?? null,
      plan: p.plan ?? null,
      sourceUrl: p.sourceUrl ?? null,
      extractedAt: p.extractedAt ?? null,
      courses: p.courses.map((c) => {
        const code = adapter.normalizeCode(c.code);
        const parsed = adapter.parsePrereq(c.prereqRaw);
        const { all } = parsed;
        let { groups, warnings } = parsed;
        if (repair) {
          const r = repairUnsatisfiableGroups(groups, known);
          groups = r.groups;
          warnings = [...warnings, ...r.warnings];
        }
        const out = {
          code,
          displayCode: adapter.displayCode(code),
          name: c.name,
          ht: c.ht ?? 0,
          hp: c.hp ?? 0,
          credits: c.credits,
          semester: c.semester,
          kind: c.kind,
          prereqRaw: c.prereqRaw || '',
          prereq: { groups, all },
          equivalents: [...new Set((c.equivalents || []).map(adapter.normalizeCode).filter(Boolean))],
          warnings,
        };
        if (c.kind === 'elective-slot') out.slotType = adapter.inferSlotType(c.name);
        return out;
      }),
    };
  }

  /** Upsert programs by id; result is sorted by id. Pure. */
  function upsertPrograms(existing, incoming) {
    const map = new Map((existing || []).map((p) => [p.id, p]));
    for (const p of incoming) map.set(p.id, p);
    return [...map.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  function summarize(p) {
    const kinds = {};
    for (const c of p.courses) kinds[c.kind] = (kinds[c.kind] || 0) + 1;
    const sum = (k) => p.courses.filter((c) => c.kind === k).reduce((a, c) => a + c.credits, 0);
    const warnings = p.courses.reduce((a, c) => a + c.warnings.length, 0);
    return `${p.id} (${p.university}) "${p.name}": ${p.courses.length} courses [` +
      Object.entries(kinds).map(([k, n]) => `${k}=${n}`).join(', ') +
      `], credits required=${sum('required')} slots=${sum('elective-slot')} thesis=${sum('thesis')} elective=${sum('elective')}, warnings=${warnings}`;
  }

  // --- in-app importer helpers ---
  const SOURCE_SCHEMA = 1;

  /** True when every course already carries a parsed `prereq` object (a normalized program). */
  function isNormalizedProgram(p) {
    return !!p && Array.isArray(p.courses) && p.courses.length > 0 &&
      p.courses.every((c) => c && c.prereq && typeof c.prereq === 'object' && Array.isArray(c.prereq.groups));
  }

  /**
   * Autodetect the shape of pasted/loaded text: plain or double-encoded JSON, one program or an
   * array, raw extract or normalized program. Never throws.
   */
  function detectInput(text) {
    const t = String(text == null ? '' : text).replace(/^﻿/, '').trim();
    if (!t) return { ok: false, error: 'No hay nada que importar.', programs: [] };
    let v;
    let encoding = 'plain';
    try {
      v = JSON.parse(t);
      for (let i = 0; typeof v === 'string' && i < 5; i++) { v = JSON.parse(v); encoding = 'double'; }
    } catch (e) {
      return { ok: false, error: 'JSON no válido (' + e.message + ').', programs: [] };
    }
    const multiple = Array.isArray(v);
    const programs = toProgramList(v);
    if (!programs.length || !programs.every((p) => p && typeof p === 'object' && !Array.isArray(p))) {
      return { ok: false, error: 'Se esperaba un objeto de carrera o un arreglo de carreras.', programs: [] };
    }
    const format = programs.every(isNormalizedProgram) ? 'normalized' : 'raw';
    return { ok: true, encoding, multiple, format, programs };
  }

  /**
   * Detect + validate + normalize. A normalized program is re-normalized from its own fields
   * (prereqRaw), so both formats go through the same rules as the CLI. Returns every error.
   */
  function parseProgramsInput(text, opts) {
    const o = opts || {};
    const d = detectInput(text);
    if (!d.ok) return { ok: false, errors: [d.error], programs: [], encoding: null, multiple: false, format: null };
    const errors = [];
    const programs = [];
    for (const p of d.programs) {
      const ids = adapterIds();
      const uni = o.university || p.university || (ids.length === 1 ? ids[0] : null);
      const adapter = getAdapter(uni);
      if (!adapter) { errors.push(`${p.id || '(sin id)'}: no hay adaptador para la universidad "${uni}" (disponibles: ${ids.join(', ')})`); continue; }
      const errs = validateRawProgram(p, adapter);
      if (errs.length) { errors.push(...errs); continue; }
      const np = normalizeProgram(p, adapter);
      if (programs.some((x) => x.id === np.id)) { errors.push(`id de carrera repetido "${np.id}" en la entrada`); continue; }
      programs.push(withSource(np, 'imported'));
    }
    return { ok: !errors.length, errors, programs: errors.length ? [] : programs, encoding: d.encoding, multiple: d.multiple, format: d.format };
  }

  /** Attach source metadata (a new object; the program is not mutated). */
  function withSource(p, kind) {
    return { ...p, source: { kind, extractedAt: p.extractedAt ?? null, plan: p.plan ?? null, sourceUrl: p.sourceUrl ?? null, schema: SOURCE_SCHEMA } };
  }
  /** Source of any program; programs without one (built-ins from PENSUM_DATA) are 'builtin'. */
  function sourceOf(p) {
    return (p && p.source) || { kind: 'builtin', extractedAt: (p && p.extractedAt) ?? null, plan: (p && p.plan) ?? null, sourceUrl: (p && p.sourceUrl) ?? null, schema: SOURCE_SCHEMA };
  }
  /** "UASD · plan 000012 · extraído el 3 de diciembre de 2026 · importado" */
  function describeSource(p) {
    const s = sourceOf(p);
    return [p.university, s.plan != null && s.plan !== '' ? 'plan ' + s.plan : null,
      s.extractedAt ? 'extraído el ' + Core.formatDate(s.extractedAt) : null,
      s.kind === 'imported' ? 'importado' : 'incluido'].filter(Boolean).join(' · ');
  }

  function previewSummary(p) {
    const byKind = {};
    const credits = { required: 0, 'elective-slot': 0, thesis: 0, elective: 0, total: 0 };
    const sems = new Set();
    let thesis = false;
    const warnings = [];
    for (const c of p.courses) {
      byKind[c.kind] = (byKind[c.kind] || 0) + 1;
      credits[c.kind] += c.credits;
      credits.total += c.credits;
      if (c.semester === 'thesis') thesis = true; else sems.add(c.semester);
      for (const w of c.warnings || []) warnings.push(`${c.code}: ${w}`);
    }
    return { courses: p.courses.length, byKind, credits, semesters: sems.size, thesis, warnings };
  }

  const courseSig = (c) => JSON.stringify([c.name, c.credits, c.semester, c.kind, c.ht ?? 0, c.hp ?? 0, c.prereqRaw || '', [...(c.equivalents || [])].sort()]);
  /** Course-code diff between an existing and an incoming program. */
  function diffPrograms(oldP, newP) {
    const a = new Map(oldP.courses.map((c) => [c.code, c]));
    const b = new Map(newP.courses.map((c) => [c.code, c]));
    const added = [], removed = [], changed = [];
    for (const [code, c] of b) { if (!a.has(code)) added.push(code); else if (courseSig(a.get(code)) !== courseSig(c)) changed.push(code); }
    for (const code of a.keys()) if (!b.has(code)) removed.push(code);
    return { added, removed, changed };
  }

  /** Next free "<base>~N" (N >= 2) for `id`; a trailing ~N on `id` is replaced. */
  function uniqueId(id, taken) {
    const set = taken instanceof Set ? taken : new Set(taken || []);
    const base = String(id).replace(/~\d+$/, '');
    let n = 2;
    while (set.has(base + '~' + n)) n++;
    return base + '~' + n;
  }

  /** Codes saved in a progress doc (completed + interested) that `program` no longer lists. */
  function orphanedCodes(doc, program) {
    if (!doc) return [];
    const known = new Set();
    for (const c of program.courses) { known.add(c.code); for (const e of c.equivalents || []) known.add(e); }
    const saved = [...(doc.completed || []).map((e) => e && e.code), ...(doc.interested || []).map((e) => (e && e.code) || e)];
    return [...new Set(saved.filter((c) => typeof c === 'string' && c && !known.has(c)))].sort();
  }

  // --- adapter registry ---
  const adapters = new Map();
  function registerAdapter(adapter) {
    if (!adapter || !adapter.id || typeof adapter.normalizeCode !== 'function') throw new Error('Invalid adapter');
    adapters.set(String(adapter.id).toUpperCase(), adapter);
  }
  const getAdapter = (university) => adapters.get(String(university || '').toUpperCase()) || null;
  const adapterIds = () => [...adapters.values()].map((a) => a.id);

  Object.assign(Core, { decode, toProgramList, validateRawProgram, normalizeProgram, upsertPrograms, summarize, registerAdapter, getAdapter, adapterIds,
    detectInput, parseProgramsInput, withSource, sourceOf, describeSource, previewSummary, diffPrograms, uniqueId, orphanedCodes });
})(globalThis);
