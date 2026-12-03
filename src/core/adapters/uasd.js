/*
 * University adapter: UASD. Registers itself with PensumCore.registerAdapter.
 *
 * An adapter encapsulates everything university-specific so the generic normalizer
 * (src/core/normalize.js) stays free of hardcoded ids/codes/syntax. Contract: see the
 * header of src/core/normalize.js. Add another university as src/core/adapters/<id>.js
 * (the build and the CLI pick it up automatically).
 */
(function (root) {
  'use strict';
  const Core = root.PensumCore;
  Core.registerAdapter({
    id: 'UASD',
    codeShape: /^[A-Z]{3}[A-Z0-9]{4}$/,
    normalizeCode: Core.normCode,
    displayCode: Core.displayCode,
    parsePrereq: Core.parsePrereq, // one prerequisite grammar for the whole app
    inferSlotType(name) {
      const n = String(name || '');
      if (/otro\s+departamento/i.test(n)) return 'other-department';
      if (/idiomas?/i.test(n)) return 'language';
      return 'generic';
    },
  });
})(globalThis);
