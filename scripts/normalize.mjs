#!/usr/bin/env node
// Generic pensum normalizer.
//
//   node scripts/normalize.mjs <input.json...> [--out data/uasd/programs.json] [--university UASD]
//
// Inputs: raw extracts, double-encoded (a JSON string containing JSON) or plain JSON,
// a single program object or an array of programs. Programs are UPSERTED by id into the
// output file (other programs are kept), sorted by id; running twice yields no diff.
// The normalization itself lives in src/core/normalize.js (shared with the in-app importer);
// university-specific parsing is delegated to an adapter (src/core/adapters/). This file only
// does file I/O and argument parsing.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import './load-core.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const { decode, toProgramList, validateRawProgram, normalizeProgram, upsertPrograms, summarize, getAdapter, adapterIds } = globalThis.PensumCore;

// Re-exported for tests and callers that used the previous module layout.
export { decode, toProgramList, validateRawProgram, normalizeProgram, upsertPrograms, summarize };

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
