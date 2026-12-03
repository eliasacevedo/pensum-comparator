// Normalizes data/uasd/raw-extract.json (double-encoded JSON string) into
// data/uasd/programs.json (pretty JSON) with parsed prerequisites.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import '../src/core.js';

const { parsePrereq } = globalThis.PensumCore;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rawPath = join(root, 'data/uasd/raw-extract.json');
const outPath = join(root, 'data/uasd/programs.json');

function decode(text) {
  let v = JSON.parse(text);
  while (typeof v === 'string') v = JSON.parse(v); // tolerate single or double encoding
  return v;
}

function slotTypeOf(name) {
  if (/idiomas/i.test(name)) return 'language';
  if (/otro departamento/i.test(name)) return 'other-department';
  return 'other';
}

export function normalize(raw) {
  return raw.map((p) => ({
    id: p.id,
    number: p.number,
    university: p.university,
    name: p.name,
    school: p.school,
    plan: p.plan,
    sourceUrl: p.sourceUrl,
    extractedAt: p.extractedAt,
    courses: p.courses.map((c) => {
      const { groups, all, warnings } = parsePrereq(c.prereqRaw);
      const out = {
        code: c.code,
        displayCode: c.displayCode,
        name: c.name,
        ht: c.ht,
        hp: c.hp,
        credits: c.credits,
        semester: c.semester,
        kind: c.kind,
        prereqRaw: c.prereqRaw,
        prereq: { groups, all },
        equivalents: [...c.equivalents],
        warnings,
      };
      if (c.kind === 'elective-slot') out.slotType = slotTypeOf(c.name);
      return out;
    }),
  }));
}

const programs = normalize(decode(readFileSync(rawPath, 'utf8')));
writeFileSync(outPath, JSON.stringify(programs, null, 2) + '\n');
const nWarn = programs.reduce((a, p) => a + p.courses.reduce((b, c) => b + c.warnings.length, 0), 0);
console.log(`Wrote ${outPath}: ${programs.length} programs, ${programs.reduce((a, p) => a + p.courses.length, 0)} courses, ${nWarn} warnings`);
