# Advisory review findings — layout, T11, T12 (2026-12-04)

Reviewed per slice (full range exceeded lens budget). Index.html build commits excluded (guarded by the build-freshness test).

## 475f6ec..343eb1b layout+T11

APPROVED + acknowledged — review-ac333e4a02fb072a

- **WARNING R3-program-local-known-set** (src/core/normalize.js:104-110): The new repair decides that a group is unsatisfiable using a set built only from the program's own course codes and their declared equivalents. The README describes equivalence as symmetric across all loaded programs, so this set is narrower than real satisfiability. A token that a student can satisfy through another loaded program, or through an equivalence declared only by a course in another program, is still treated as dead. The repair then turns that AND requirement into an extra OR alternative, so the course can show as available with fewer prerequisites than the source requires. The default-on repair applies this to every adapter and to the in-app importer. The only signal is a data note; the docs accept it for prerequisites that legitimately point outside the program. No test covers a token that is satisfiable across programs but absent from the program, so the loosening behaviour in that case is untested.

## 343eb1b..bda7094 i18n shell/map/marker

APPROVED + acknowledged — review-2e3ce341361c7ca6

- **WARNING R3-plural-multiword** (src/ui/progress-io.js:36): The JSON-merge success message calls UI.plural with the two-word phrase 'materia completada'. The helper only pluralizes the end of the whole string, so a merge of more than one course renders 'N materia completadas' instead of 'N materias completadas'. No test asserts this message, so the incorrect output goes undetected.

- **WARNING R3-mixed-blocked-text** (src/ui/map.js:557): The panel now prefixes the blocked reason with the Spanish 'Bloqueada: ', but the missing text built by the map logic is still English. The updated tests lock in the mixed output by asserting the literal 'Bloqueada: needs ', which turns the untranslated fragment into a pinned contract. Meanwhile, marker formatMissing was translated to Spanish, so the two views now describe missing prerequisites in different languages.

- **SUGGESTION R3-plural-untested** (src/ui/dom.js:48-53): The new exported UI.plural helper, including its vowel/consonant rule and the many override, has no direct unit test. It is covered only indirectly through marker and map strings that use vowel-ending words, so the 'es' branch and the override are unproved.

- **SUGGESTION R3-tier-lowercase** (src/ui/map.js:421): The tier label now calls TIER_NAME[card.tier].toLowerCase(). Any truthy tier value not present in TIER_NAME now throws a TypeError during card rendering, where previously it only produced 'undefined importance'. The same pattern is used in the details panel. The renderView guard would contain the error, but the whole map view would fail instead of a single label.

## bda7094..91da3fa i18n overview/plan/sections/convalidation

ESCALATED (unknown causality): R3-stale-import-button-label. Investigated: dashboard button looks up the action by id (no functional bug); the dashboard test clicked the Data-menu entry instead of the Overview button, so the button was untested. Fixed in a36bd03 (mutation-checked).

## 91da3fa..31cce08 i18n exams

APPROVED + acknowledged — review-6eac16ba04bf7a71

- **WARNING R3-001** (src/ui/exams.js:384): The exams view now calls UI.plural, which is used for granted-course, hidden-exam, other-program and import counts. UI.plural is neither defined nor imported anywhere in this candidate, and no updated test asserts the rendered pluralized text. If the helper is missing or has a different signature, the Exams view or the import action will throw at render time. The candidate does not prove this path works.

- **SUGGESTION R3-002** (src/ui/exams.js:113): shortName replaces the old placement-exam regex for the chain and session labels by stripping a trailing parenthetical instead. No test asserts the chain-card or exam-dates label text, so this label change is unproved.

- **SUGGESTION R3-003** (src/ui/exams.js:149): The new mapping of per value 'exam' to 'examen' in the fee text, and the new DEADLINE_LABEL translation of payment-authorization, are not covered by any updated assertion.

## 31cce08..524f1f5 i18n programs/backup

APPROVED + acknowledged — review-40724306df0efb42

- **WARNING R3-formatDate-month-rollover** (src/core/base.js:873-874): The new formatDate only checks that the day survives the Date.UTC round trip, not the month. An out-of-range month rolls over silently: month 13 with day 01 becomes '1 de enero' of the following year, and month 00 becomes December of the previous year. The function's contract says anything that is not a date comes back unchanged, but these inputs are shown as a different, wrong date. This can affect the backup banner and preview label (backupExportedAt comes from an untrusted backup file) and describeSource (extractedAt comes from imported JSON). The fix is to also require d.getUTCMonth() === Number(m[2]) - 1.

- **SUGGESTION R3-formatDate-untested-edges** (src/core/base.js:869-876): formatDate is a new exported core function, and no test calls it directly. Only the happy path is covered, indirectly, through describeSource and the import banner. Nothing proves the fallback branches: a non-date string, null, an invalid day such as Feb 30, an invalid month, or a full ISO timestamp near midnight being independent of time zone. A small unit test in the core test suite would pin down the documented contract. The tests also assume the runtime has full ICU es-DO data. A small-icu runtime would fall back to a non-Spanish month and fail the banner and describeSource assertions with no clear diagnosis.

- **SUGGESTION R3-describeEntry-via-untested** (src/ui/backup.js:129): describeEntry now maps via values to Spanish labels: 'convalidated' becomes 'convalidada', 'exam' becomes 'por examen', and anything else falls through to the raw value. The merge-conflict tests only cover entries with a grade, so the new mapping and its fallback are not exercised by any assertion.

- **SUGGESTION R3-ui-plural-dependency** (src/ui/backup.js:42): The local plural helper now delegates to UI.plural, and programs.js now calls UI.plural directly. UI.plural is not defined or changed anywhere in this candidate, so the candidate relies on a helper outside its scope. The backup dialog tests assert singular and plural forms ('1 materia' and '2 materias'), which gives indirect coverage for the backup paths. No assertion covers the programCard strings that now go through UI.plural (materia, semestre, aviso) or the 'Detectado: ... carrera' line.

## 524f1f5..6afec2e i18n records/core/test

APPROVED + acknowledged — review-49edf0b3a93dbd4e

- **WARNING R3-i18n-progress-test-does-not-mark-progress** (tests/i18n.test.mjs:34-41): The test titled 'views stay Spanish after marking progress (status labels, panels, toasts)' never marks a course as passed. It only single-clicks a card, which selects it; marking passed needs a double-click, Space or Enter. The click is also guarded by `if (card)`, so the test passes vacuously when no card is found. Passed-state labels, toasts and the recommendation reasons it claims to cover (the newly translated tierLabel and slot text in src/core/status.js) are not exercised.

- **WARNING R3-i18n-dialog-lookup-body-accessor** (tests/i18n.test.mjs:53): The dialog lookup uses `b.body`. The existing harness usage in tests/build.test.mjs finds dialogs through `b.doc.body`. If the harness does not expose a top-level `body`, this line fails, and the Spanish-text assertions for the import dialogs are never reached. The harness is not part of this candidate, so whether `body` exists is unproved.

- **SUGGESTION R3-summarize-singular-branches-untested** (src/core/records.js:462-465): summarizeRecordImport gained new singular/plural branches: n===1, fuzzy===1 and kept===1. The only updated test covers the all-plural path with kept 0. The singular wording and the 'kept' clause are unasserted, so a regression in those branches would go unnoticed.

## 817fb42..0d13dde T13 weighted electives — review-cf6ba202e6a5b948

APPROVED + acknowledged. R3-index-html-partial-build: candidate ends before build commit 1877cb5; build-freshness test passes at HEAD.

- **WARNING R3-index-html-partial-build** (index.html:1003): The built single-file index.html inlines the src modules. It shows the formatDate change from src/core/base.js and both src/ui/progress-io.js changes. It does not show any of this candidate's weighted-importance changes: weighImportance and assignTiers in src/core/base.js, reweigh and describeUnlocks in src/core/status.js, the interested option in src/app.js, the elective badge in src/ui/dom.js, src/ui/map.js, src/ui/dashboard.js and src/ui/views/progress.js, and the CSS rule. Either the artifact was only partly regenerated, or these hunks were edited by hand. The shipped index.html then lacks the T13 behaviour that the README documents and the tests check against src. The build-freshness check mentioned in the advisory notes would also be expected to fail against this candidate.

- **SUGGESTION R3-criticalpath-weighted-tiebreak-unproved** (src/core/status.js:90-92): criticalPath now breaks ties by the weighted score from status.rows instead of the static unweighted computeImportance score. That changes which chain is reported when chains are equally long. The only new criticalPath test checks that no elective appears in the path. Electives were already excluded as nodes before this change, so the new tie-break is not exercised by any assertion.

- **SUGGESTION R3-weight-text-no-electives-branch-untested** (src/ui/views/progress.js:92): electiveWeightText has three branches. Tests cover the w>0 sentence and the remaining=0 sentence. The branch for no weight object or available=0 ('No quedan optativas por aprobar') has no assertion.
