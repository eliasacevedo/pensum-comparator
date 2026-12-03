# Advisory review findings (2026-12-03)

All four commit reviews APPROVED and acknowledged. Findings below are non-blocking follow-ups.

## ec407b6 (data) — lineage review-c85b8926ba7983bb

- **WARNING R3-normalize-untested-side-effect** (scripts/normalize-uasd.mjs:57-60, deterministic): The exported normalize() function has no tests, and no test could easily call it. The module reads raw-extract.json and writes programs.json as soon as it is imported, so importing normalize in a test would try to read the raw file and overwrite the committed programs.json. As a result, the field mapping, the slotType derivation (including the 'other' fallback) and the check that prereq is copied correctly are only proved indirectly through the committed output. The raw input is not part of this candidate, so nothing shows that programs.json can be regenerated. Fix: put the I/O behind an import.meta.url === process.argv[1] check, and add a small unit test that runs normalize() on an inline raw fixture.

- **SUGGESTION R3-all-token-in-or-group** (src/core.js:47, undefined): An XXX0000 token inside an OR group (for example 'IDI0000 / ABC1234') sets the global all flag, which makes everything required. The rest of the group is still kept as a separate AND edge. So an alternative becomes stricter than either option. Nothing defines or tests this behavior. Either reject it with a warning when the token appears inside an OR group, or document the intended meaning and add a test for it.

- **SUGGESTION R3-build-script-missing** (package.json:8, undefined): The npm script 'build' points to scripts/build.mjs, which this candidate does not add. Running 'npm run build' will fail with a module-not-found error until T3 lands. Either remove the entry or add a stub for now.

## 9dafcd3 (core) — lineage review-2947ee73d9ab5c3b

- **WARNING R3-invalid-grade-counts-as-passed** (src/core.js:553-555, deterministic): parseProgress has a problem with bad grades. When a completed entry has a grade that is out of range or not a number (for example 'abc', 150, -5 or a letter like 'F'), it only adds a warning and keeps the entry with no grade. passingEntries treats an entry with no grade as passed. So a value that may be a failing mark gets saved as an unconditional pass, and the same data reaches programStatus and convalidate as passed. parsePaste does the opposite: it rejects the whole line when the grade is invalid. The two import paths disagree, and the progress-file path fails open. The test at tests/core.test.mjs:331 asserts this behavior (MAT0140 with grade 'abc' ends up with no grade, so it counts as passed) instead of guarding against it.

- **WARNING R3-hub-code-double-credit** (src/core.js:382-393, inferential): Equivalence is symmetric but not transitive, so one passed hub course (for example LET0130) counts for every target course that lists it. convalidate pushes a separate convalidated entry for each of those target courses, and convalidatedCredits/percentage add up each target's credits. One source course can therefore produce credit for two required target courses, which inflates the convalidation percentage. programStatus credits.passed is inflated the same way. The tests assert the double 'passed' status but never check credit totals or percentage when one source course matches several targets, so whether that over-credit is intended is not proved.

- **SUGGESTION R3-order-dependent-dedup** (src/core.js:509-515, inferential): planCredits removes duplicates with anyIn against the codes already seen. Because equivalence is not transitive, the result depends on input order. The order LET0110, LET0130, LET0120 counts two courses, but LET0130, LET0110, LET0120 counts one. The language and other-department slot pools in programStatus use the same pattern, so they are order-sensitive too. Sort the input or define a canonical code per course, and add a test that shows the total does not change with order.

- **SUGGESTION R3-failed-duplicates** (src/core.js:366-370, deterministic): convalidate's failed list adds one row for every failing entry of a code, so a course failed twice appears twice. A failed code is also listed even when a passing equivalent code has already convalidated the target course. No test covers repeated attempts.

## 46b67e6 (normalizer) — lineage review-f1608e670c9de748

- **WARNING R3-cli-missing-option-value** (scripts/normalize.mjs:145-146, deterministic): If '--out' or '--university' is the last argument, parseArgs sets the option to undefined and does not throw. For '--out', run() then calls resolve(undefined), which throws a TypeError that nothing catches. The CLI crashes with a stack trace instead of exiting with status 2 and the usage message, which is what other bad arguments get.

- **WARNING R3-existing-output-shape-unchecked** (scripts/normalize.mjs:131-133, inferential): The existing output file is only checked for valid JSON, not for being an array. If programs.json holds a JSON object or a string that decodes to a non-array, upsertPrograms calls .map on it and throws an uncaught TypeError. The output should be rejected with an ok:false result instead. Also, when two inputs in one run share a program id, the later one silently replaces the earlier one and nothing reports it.

- **WARNING R3-extractor-empty-row-crash** (scripts/extractors/uasd-pensum.js:48-49, deterministic): parseCourseRow calls text(cells[0]) before checking cells.length. A table row with no td or th cells (cells.length is 0, so it skips the header branch) makes text(undefined) throw a TypeError. That stops the whole multi-program extraction instead of skipping the row.

- **SUGGESTION R3-extractor-unguarded-final-check** (scripts/extractors/uasd-pensum.js:113, undefined): Inside the polling loop, access to w.document is wrapped in try/catch because it can be cross-origin or null. The check after the timeout is not wrapped. A popup that is still cross-origin (for example a Cloudflare challenge) or was closed by the user throws a SecurityError or TypeError instead of the intended 'Timed out waiting for table' message.

- **SUGGESTION R3-extractor-number-heuristic** (scripts/extractors/uasd-pensum.js:92, undefined): The program number is the first leaf text of 4 to 6 digits. The plan value '000012' is also 6 digits, so if it appears as page text it can be captured as the number. The wrong value would pass validation unnoticed.

- **WARNING R3-extractor-parse-untested** (tests/normalize.test.mjs:136-144, undefined): The only extractor test covers semesterFromHeader and checks that the exports exist. parsePensumDocument has no test. That leaves its main behavior unproved: assigning a kind to each row, detecting elective slots, moving elective-table courses into the slot semester, skipping tables after the second, and picking the name, school and number. A small fixture DOM (or a minimal fake querySelectorAll) would be enough to test it.

- **SUGGESTION R3-run-result-unasserted** (tests/normalize.test.mjs:95, undefined): In the run/upsert test, the result of the second run(), and of both later idempotency runs, is never checked for ok. A failing run that writes nothing would leave the file unchanged, and the idempotency check would still pass.

## aa92f7e (ui) — lineage review-cbbcfe280079cab3

- **WARNING R3-passing-grade-empty-input** (src/app.js:177, undefined): Clearing the passing-grade field silently sets the passing grade to 0. Number('') is 0, and the range check v >= 0 && v <= 100 accepts it. Every graded entry, including failing grades, then counts as passed. The new value is persisted through commit().

- **WARNING R3-conv-passing-grade-empty-input** (src/app.js:401, undefined): The Convalidation passing-grade input has the same defect. An empty value becomes 0 and passes validation, so failing grades are counted as convalidated. The excluded-courses card then disappears without any warning.

- **WARNING R3-unvalidated-localstorage-bricks-app** (src/app.js:34, undefined): loadStore checks only that the stored object has a truthy docs field. It does not validate each doc's shape (completed, interested, plan.sections). A stale or corrupted doc makes render() throw on calls like d.interested.includes before root.replaceChildren runs. The page then stays blank on every load. The Reset button lives in the header that never renders, so the user has no in-app way to recover. Imported docs go through parseProgress, but stored docs bypass it.

- **WARNING R3-json-import-replaces-not-merges** (src/app.js:134, undefined): A JSON import replaces the target program's whole progress document. This also happens when the file's programId is unknown, because the import then falls back to store.current. The dialog text tells the user that imports are merged into the current program. There is no confirmation, so existing grades and plan can be lost silently.

- **WARNING R3-checkbox-ignores-equivalent-pass** (src/app.js:229-232, undefined): The Done checkbox uses an exact-code lookup (entryOf), but the row status uses equivalence (anyIn). A course passed through an equivalent code is shown green with status 'passed' while its checkbox is unchecked. Unchecking it cannot clear the pass, because setPassed only removes the exact code.

- **SUGGESTION R3-weekgrid-empty-meetings** (src/app.js:354-359, undefined): weekGrid assumes at least one meeting. If every chosen section has an empty meetings array (for example, an online section), Math.min and Math.max over an empty list give Infinity and -Infinity. The grid is then built with a non-finite height style and no hour rows, instead of showing a meaningful empty state.

- **WARNING R3-ui-paths-unproved** (tests/build.test.mjs:63-66, undefined): The fake-DOM smoke test renders the Sections tab only with no sections loaded, so it exercises just the early-return path. Several paths never run: section listing, toggleSection, conflict display, weekGrid, doImport, setGrade, and the passing-grade handlers. The test changes progress to an IDI0230 grade but asserts nothing about the resulting status or credits. The candidate's interactive behavior is therefore unproved by any externally observable assertion.
