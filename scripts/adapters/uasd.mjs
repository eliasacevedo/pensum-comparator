// University adapter: UASD.
//
// An adapter encapsulates everything that is university-specific so the generic
// normalizer (scripts/normalize.mjs) stays free of hardcoded ids/codes/syntax.
//
// Adapter contract:
//   id                        string, matches the program's `university` field
//   codeShape                 RegExp for a normalized course code (no dash, uppercase)
//   normalizeCode(raw)        -> normalized code ("IDI-0230" -> "IDI0230")
//   displayCode(code)         -> human code ("IDI0230" -> "IDI-0230")
//   parsePrereq(raw)          -> { groups: string[][], all: boolean, warnings: string[] }
//   inferSlotType(name)       -> slot type for kind 'elective-slot' courses
//
// Prereq parsing is shared with the browser: ONE source of truth lives in src/core.js.
import '../../src/core.js';

const core = globalThis.PensumCore;

export default {
  id: 'UASD',
  codeShape: /^[A-Z]{3}[A-Z0-9]{4}$/,
  normalizeCode: core.normCode,
  displayCode: core.displayCode,
  parsePrereq: core.parsePrereq,
  inferSlotType(name) {
    const n = String(name || '');
    if (/otro\s+departamento/i.test(n)) return 'other-department';
    if (/idiomas?/i.test(n)) return 'language';
    return 'generic';
  },
};
