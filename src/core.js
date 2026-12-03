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

  // @@MORE@@

  root.PensumCore = {
    CODE_RE, normCode, displayCode, parsePrereq,
    // @@EXPORTS@@
  };
})(globalThis);
