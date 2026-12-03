/*
 * Pensum Comparator core / status (STUB).
 *
 * Owner: T4u (status metrics). Future contents, pure functions on PensumCore:
 *   - critical path: longest prerequisite chain over unpassed courses (= minimum semesters left)
 *   - semesters left = max(critical path length, ceil(remaining credits / credit cap))
 *   - next-term recommendation: available courses sorted by tier -> descendants -> credits,
 *     greedy up to the credit cap (default 18)
 *   - credit-weighted average grade (0-100); convalidated courses count for credits, not average
 * Tests live in tests/status.test.mjs. Load order: after base.js (see docs/ARCHITECTURE.md).
 */
(function (root) {
  'use strict';
  const Core = root.PensumCore; // eslint-disable-line no-unused-vars
  // Object.assign(Core, { ... });
})(globalThis);
