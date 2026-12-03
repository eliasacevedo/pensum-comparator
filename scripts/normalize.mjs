#!/usr/bin/env node
// Generic pensum normalizer.
//
//   node scripts/normalize.mjs <input.json...> [--out data/uasd/programs.json] [--university UASD]
//
// Inputs: raw extracts, double-encoded (a JSON string containing JSON) or plain JSON,
// a single program object or an array of programs. Programs are UPSERTED by id into the
// output file (other programs are kept), sorted by id; running twice yields no diff.
// University-specific parsing is delegated to an adapter (scripts/adapters/).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { getAdapter, adapterIds } from './adapters/index.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const KINDS = ['required', 'elective-slot', 'thesis', 'elective'];

/** Decode single- or double-encoded JSON text. */
export function decode(text) {
  let v = JSON.parse(String(text).replace(/^﻿/, ''));
  for (let i = 0; typeof v === 'string' && i < 5; i++) v = JSON.parse(v);
  return v;
}

/** A raw extract may be one program object or an array of programs. */
export function toProgramList(v) {
  return Array.isArray(v) ? v : [v];
}

/** Validate a raw program. Returns an array of error strings (empty = valid). */
export function validateRawProgram(p, adapter) {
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
export function normalizeProgram(p, adapter) {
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
export function upsertPrograms(existing, incoming) {
  const map = new Map((existing || []).map((p) => [p.id, p]));
  for (const p of incoming) map.set(p.id, p);
  return [...map.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function summarize(p) {
  const kinds = {};
  for (const c of p.courses) kinds[c.kind] = (kinds[c.kind] || 0) + 1;
  const sum = (k) => p.courses.filter((c) => c.kind === k).reduce((a, c) => a + c.credits, 0);
  const warnings = p.courses.reduce((a, c) => a + c.warnings.length, 0);
  return `${p.id} (${p.university}) "${p.name}": ${p.courses.length} courses [` +
    Object.entries(kinds).map(([k, n]) => `${k}=${n}`).join(', ') +
    `], credits required=${sum('required')} slots=${sum('elective-slot')} thesis=${sum('thesis')} elective=${sum('elective')}, warnings=${warnings}`;
}

/**
 * Run the normalizer. Returns { ok, errors, summaries, programs, outPath }.
 * Writes the output only when every input program is valid.
 */
export function run({ inputs, out, university, write = true }) {
  const errors = [];
  const incoming = [];
  const summaries = [];
  if (!inputs.length) errors.push('No input files given');
  for (const file of inputs) {
    let raw;
    try { raw = toProgramList(decode(readFileSync(file, 'utf8'))); } catch (e) { errors.push(`${file}: cannot read/parse (${e.message})`); continue; }
    for (const p of raw) {
      const uni = university || (p && p.university);
      const adapter = getAdapter(uni);
      if (!adapter) { errors.push(`${file}: ${(p && p.id) || '(no id)'}: no adapter for university "${uni}" (available: ${adapterIds().join(', ')})`); continue; }
      const errs = validateRawProgram(p, adapter);
      if (errs.length) { errors.push(...errs.map((e) => `${file}: ${e}`)); continue; }
      const np = normalizeProgram(p, adapter);
      if (incoming.some((x) => x.id === np.id)) { errors.push(`${file}: duplicate program id "${np.id}" in the inputs`); continue; }
      incoming.push(np);
      summaries.push(summarize(np));
    }
  }
  const outPath = resolve(out);
  if (errors.length) return { ok: false, errors, summaries, programs: [], outPath };
  let existing = [];
  if (existsSync(outPath)) {
    try { existing = decode(readFileSync(outPath, 'utf8')); } catch (e) { return { ok: false, errors: [`${outPath}: existing output is not valid JSON (${e.message})`], summaries, programs: [], outPath }; }
    if (!Array.isArray(existing) || !existing.every((p) => p && typeof p === 'object' && typeof p.id === 'string')) {
      return { ok: false, errors: [`${outPath}: existing output must be a JSON array of programs with an "id"`], summaries, programs: [], outPath };
    }
  }
  const programs = upsertPrograms(existing, incoming);
  if (write) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(programs, null, 2) + '\n');
  }
  return { ok: true, errors, summaries, programs, outPath };
}

export function parseArgs(argv) {
  const opts = { inputs: [], out: join(repoRoot, 'data/uasd/programs.json'), university: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' || a === '--university') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`Option ${a} requires a value`);
      if (a === '--out') opts.out = v; else opts.university = v;
    } else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else opts.inputs.push(a);
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  const r = run(opts);
  for (const s of r.summaries) console.log(s);
  if (!r.ok) {
    for (const e of r.errors) console.error('ERROR: ' + e);
    console.error('Usage: node scripts/normalize.mjs <input.json...> [--out data/uasd/programs.json] [--university UASD]');
    process.exit(1);
  }
  console.log(`Wrote ${r.outPath}: ${r.programs.length} programs`);
}
