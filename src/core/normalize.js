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
 *
 * University adapters live in src/core/adapters/<id>.js and call registerAdapter
 * (see docs/ARCHITECTURE.md). Contract:
 *   id, codeShape (RegExp), normalizeCode(raw), displayCode(code),
 *   parsePrereq(raw) -> { groups, all, warnings }, inferSlotType(name)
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
    if (!p || typeof p !== 'object') return ['Program is not an object'];
    for (const f of ['id', 'name']) if (!p[f] || typeof p[f] !== 'string') errors.push(`${where}: missing "${f}"`);
    if (!Array.isArray(p.courses) || !p.courses.length) return [...errors, `${where}: "courses" must be a non-empty array`];
    const seen = new Set();
    p.courses.forEach((c, i) => {
      const tag = `${where}: course #${i + 1}`;
      const code = adapter.normalizeCode(c && c.code);
      if (!adapter.codeShape.test(code)) errors.push(`${tag}: invalid code "${c && c.code}"`);
      else if (seen.has(code)) errors.push(`${where}: duplicate course code ${code}`);
      seen.add(code);
      if (!c || typeof c.name !== 'string' || !c.name) errors.push(`${tag} (${code}): missing name`);
      if (!c || !Number.isFinite(c.credits) || c.credits < 0) errors.push(`${tag} (${code}): invalid credits`);
      if (!c || !KINDS.includes(c.kind)) errors.push(`${tag} (${code}): invalid kind "${c && c.kind}"`);
      if (c && c.semester == null) errors.push(`${tag} (${code}): missing semester`);
      if (c && c.equivalents != null && !Array.isArray(c.equivalents)) errors.push(`${tag} (${code}): equivalents must be an array`);
    });
    return errors;
  }

  /** Normalize one raw program with the given adapter. */
  function normalizeProgram(p, adapter) {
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
        const { groups, all, warnings } = adapter.parsePrereq(c.prereqRaw);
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

  // --- adapter registry ---
  const adapters = new Map();
  function registerAdapter(adapter) {
    if (!adapter || !adapter.id || typeof adapter.normalizeCode !== 'function') throw new Error('Invalid adapter');
    adapters.set(String(adapter.id).toUpperCase(), adapter);
  }
  const getAdapter = (university) => adapters.get(String(university || '').toUpperCase()) || null;
  const adapterIds = () => [...adapters.values()].map((a) => a.id);

  Object.assign(Core, { decode, toProgramList, validateRawProgram, normalizeProgram, upsertPrograms, summarize, registerAdapter, getAdapter, adapterIds });
})(globalThis);
