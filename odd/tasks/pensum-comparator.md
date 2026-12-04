# Feature: pensum-comparator

## Objective
Single-page HTML tool (opens from disk, no backend) for UASD students to:
1. Track completed courses (JSON import/export + localStorage) and see which courses are available next, ranked by importance.
2. Plan sections for the next enrollment (import section offerings as JSON, pick sections, detect schedule conflicts).
3. Compare two programs of the same university: given a grade record, show which courses convalidate when switching careers.

## Problem / Why
UASD pensums are published as HTML tables behind Cloudflare; there is no tool to compute prerequisite chains, importance, or career-change convalidations.

## Scope (authorized)
- Programs: UASD P-LEMI (Lenguas Modernas Inglés), P-LEMF (Lenguas Modernas Francés), P-PSIC (Psicología Clínica), plan 000012.
- Section data format: generic JSON now; converter from the user's real source comes later.

## Constraints
- One self-contained `index.html` (data + JS + CSS inlined by `scripts/build.mjs`).
- Pure logic in `src/core.js`, tested with `node --test`.
- UI copy in English (artifact language default); course names stay as published.
- Data cannot be fetched live (Cloudflare + CORS + JS-rendered table): extracted via real browser to `data/uasd/raw-extract.json`.

## Domain rules (verified from source data)
- Prereq string: `,` = AND, `/` = OR (binds tighter). Example `IDI0230 / IDI0210, IDI0240` = (IDI0230 | IDI0210) & IDI0240.
- Parentheses are noise (`(IDI2240)`); tokens not matching `^[A-Z]{3}\d{4}$` (e.g. `bpLEMI-12`) are ignored and surfaced as warnings.
- `XXX0000` prereq (thesis `IDI-6000`) = all other required courses + elective-slot credits done. Excluded from importance counting.
- Codes: displayed `IDI-0230`, referenced `IDI0230`; normalize to no-dash.
- Elective slots (`IDI-Z120`, `IDI-ZZ90`, `IDI-Z090`, `IDI-Z060`) are credit buckets filled by courses in the "Asignaturas Optativas" table (or another department).
- Equivalencias column lists equivalent codes → used for prereq satisfaction and convalidation.
- Passing grade: configurable, default 70 (assumption — confirm with user).

## Importance
Score = number of distinct transitive descendants (children, grandchildren, ...) in the program's prerequisite graph. Tiers relative to the program distribution; 0 descendants = terminal.

## TDD
Mode: off (no project/session configuration). Source: default. Runner: `node --test tests/`. Ordinary functional checks still run.

## Delivery
Strategy: ask-on-risk. Forecast: ~1200 authored lines (core ~350, tests ~300, UI ~500, build/docs ~100) → exceeds 400; chain strategy to be asked before PR (no PR planned yet; local commits only).

## Tasks
- [x] T1 Normalize extracted data → `data/uasd/programs.json` (script `scripts/normalize-uasd.mjs`). Route: delegated (writer, part of 2+ file unit).
- [x] T2 Core logic + tests: prereq parser, equivalence closure, availability, importance tiers, elective-slot credits, convalidation, section conflicts. Route: delegated writer.
- [x] T3 Single-page UI (Progress / Sections / Convalidation tabs) + `scripts/build.mjs` → `index.html`. Route: delegated writer.
- [x] T1b Generic normalizer (`scripts/normalize.mjs` + `scripts/adapters/`) and browser extractor (`scripts/extractors/uasd-pensum.js`). Done, see evidence.
- [x] T4 README with data formats (progress, sections, grade record). Route: delegated writer.
- [x] F1 Fix the 21 advisory review findings (`odd/reviews/2026-12-03-advisory-findings.md`). Route: delegated writer (G0). Commits 566073c, e9189af. 19 fixed, 2 already resolved (see Evidence).
- [x] T0 Module split (src/core/*, src/ui/*, app shell; build concatenates) — no behavior change. Route: delegated writer (G0). Commit 4102c17. See `docs/ARCHITECTURE.md`.
- [x] T1u Pensum import/export in-app (core/normalize shared with CLI, ui/programs). Route: parallel writer G1. Merge 4843f14; integrated in G1 integration commits. Merge 920ca41; integrated in G1 integration commits. Merge be997fe; integrated in G1 integration commits. Merge 431b74a; integrated in G1 integration commits.
- [x] T2u Grade-record importer (core/records, ui/importers). Route: parallel writer G1.
- [x] T3u v2 store + migration + corrupt-storage safety (ui/store, core migrate). Route: parallel writer G1.
- [x] T4u Status metrics: critical path, semesters left, next-term recommendation, average (core/status). Route: parallel writer G1.
- [x] T9u Convalidation exams (user-defined, empty by default; no official UASD credit-by-exam source found, see docs/exams.md; core/exams, ui/exams). Route: parallel writer G1. Merge c241e1a.
- [x] T5u Map visualizer (ui/map). Route: parallel writer G2. Merge 6e347f6.
- [x] T6u Overview dashboard (ui/dashboard). Route: parallel writer G2. Merge 84c5aa8.
- [x] T7u Marker: click cycle, bulk semester, undo/redo, keyboard (ui/marker). Route: parallel writer G2. Merge e82a273.
- [x] T8u Onboarding, mobile sheet, a11y pass, extractor-copy flow review, favicon. Route: delegated writer G3. See Evidence.

## Acceptance criteria
- `node --test tests/` passes.
- `node scripts/build.mjs` produces a working `index.html` that opens via file:// with no network.
- Progress import/export round-trips; available list respects AND/OR prereqs and equivalences.
- Convalidation LEMI→PSIC credits shared courses (13 shared codes) when passed.

## Progress / Evidence
- 2026-12-03: data extracted (LEMI 47 req + 33 opt, LEMF 48 + 25, PSIC 53 req + thesis).

- T1 done: programs.json (3 programs, 213 courses, 1 prereq warning); `node --test` 12/12 pass. Note: `node --test tests/` fails on Node 25 (dir treated as module); use `node --test` or `npm test`. Commit: see git log (feat(data)).

- T2 done: core.js (context/equivalence, prereq, availability, importance, slots, convalidation, sections, progress); `node --test` 39/39 pass. Decision: equivalence is symmetric but NOT transitive (hub codes LET0130 / PSI1020 would otherwise merge LET0110==LET0120 and PSI1000==PSI2020==PSI2030).

- T1b done: generic normalize CLI (upsert by id, sorted, idempotent, validation + exit code), adapter registry, extractor, tests; `node --test` 49/49. Runner is `npm test` / `node --test` (not `node --test tests/` on Node 25). programs.json now sorted by id (LEMF, LEMI, PSIC).

- T3 done: UI (src/app.js, styles.css, template) + scripts/build.mjs -> index.html (119.6 KiB). `node --test` 53/53. Smoke: Playwright MCP blocks file: URLs, so (not circumvented) the real inline scripts were executed in a node vm fake DOM rendering all three tabs, plus syntax check and embedded-data assertions (tests/build.test.mjs). No real-browser visual check done.

- T4 done: README complete (what/build/domain rules/formats/adding a program/adapters).

- Orchestrator checks: `npm test` 53/53 re-run; real-browser smoke via localhost http server (Playwright): 3 programs load, LEMF 22 available, IDI0510 critical (27 descendants); only console error favicon 404.
- Review (RDD on): whole range exceeded lens context budget (`lens_context_budget_exceeded`, programs.json 5k lines) → split per commit via detached worktrees, 4 parallel reviews, all consent granted by user, all APPROVED and acknowledged: ec407b6 review-c85b8926ba7983bb, 9dafcd3 review-2947ee73d9ab5c3b, 46b67e6 review-f1608e670c9de748, aa92f7e review-cbbcfe280079cab3. fc109d1 docs-only (passive). Reviewed boundary → fc109d1. 21 advisory findings recorded.
- Engram mirror: PENDING (ambiguous_project from server cwd).

- 2026-12-03: UX redesign accepted by product owner ("Dale"); design in `odd/design/ux-redesign.md`.

- G0 done (2026-12-03): F1 `566073c` fix(scripts) + `e9189af` fix(core,ui); T0 `4102c17` refactor. `npm test` 95/95 (was 53). `node scripts/normalize.mjs data/uasd/raw-extract.json` leaves `git diff data/` empty (idempotent). Real-browser smoke (Playwright over localhost http.server): 3 views render, Data menu has 3 actions, marking IDI-0230 -> 6/192 credits and persisted, 0 console errors from the app. Findings not fixed: R3-normalize-untested-side-effect and R3-build-script-missing were already resolved by T1b/T3 (import guard + inline-fixture tests; scripts/build.mjs exists).
- Decisions: invalid grade -> entry kept with `invalid:true` + `rawGrade`, never passed; one source credits one course (exact, then credits desc, then code); programStatus keeps both hub courses `passed` for prerequisites but credits only one (`row.credited`, `matchedElsewhere`); `XXX0000` inside an OR group is ignored with a warning; JSON import merges by default with a "Replace" checkbox guarded by confirm; adapters moved to `src/core/adapters/` (scripts/adapters removed).

- G1 done (2026-12-03): merges 431b74a (T1u), be997fe (T2u), 920ca41 (T3u), 4843f14 (T4u), c241e1a (T9u). Integration commits: f49f199 fix(core) (all-token OR fail-closed, maximum-matching assignCredits), 85759fb feat(core) (exams[] and entry fields preserved, entry credits into programStatus), 5a95c72 feat(app) (ctx.completed/passed/status/summary, imported programs hydrate, quota banner, render guard, v2 build tests), 7752fc6 test(normalize), bb575ce build, plus docs commit. `npm test` 210/210 (was 192 pass / 4 fail). `node scripts/normalize.mjs data/uasd/raw-extract.json` leaves `git diff data/` empty. Real-browser smoke (Playwright, localhost): fresh load, IDI-0230 (6 credits), user exam granting IDI0240 -> 12 credits and IDI-1250 available, reload persists exam and progress, Data menu lists all 8 actions, 3-line tab record preview + confirm (+7 credits); no console errors on the scenario (favicon 404 at first load only).
- G0 review: 566073c and e9189af approved+acknowledged (review-e31709a7439e5bb2, review-2412ab4ad0f2165a); 4102c17 unreviewed (lens_context_budget_exceeded; behavior-preserving refactor; would need history rewrite to split).
- Decisions (G1): an OR group of XXX0000 plus only unparsable tokens is the `all` rule (fail closed, warned); assignCredits is a maximum bipartite matching (Kuhn) with the old preference as tie-break; `doc()` reads saved progress before creating an empty doc; unmarking an exam-credited course explains how to remove it; T7u undo hook left as a TODO in importers.js.

- G1 review (RDD, per-commit worktrees, all consent granted, all APPROVED + acknowledged): 565215f review-e02db09cfdd84cdb, bd5e467 review-01df86160e0255f7, 0addba8 review-9776d159c8662256, 06258a0 review-4c4bbbc8df3ebfdd, 46e482b review-7a89aeac07fc3d4a, c241e1a..7752fc6 review-b6b4d8ca23e038f7. bb575ce (generated index.html) and d92e61b (docs) not separately reviewed. Reviewed boundary → d92e61b. Advisory findings: odd/reviews/2026-12-03-g1-advisory-findings.md.
- [x] F2 Fix G0+G1 advisory findings (store/programs/records/exams/status/app). Route: parallel writer alongside G2 (file-disjoint). Merge 68240ad.

- G2 done (2026-12-03): merges 84c5aa8 (T6u), e82a273 (T7u), 6e347f6 (T5u), 68240ad (F2). Integration (G2, single writer, direct): default landing view `overview` + `settings.lastView` (store cleanSettings keeps it), shell attaches the marker explicitly, Map listens to `map:showCriticalPath`, Progress view relabelled "Plan" (id `progress` kept), build tests navigate to `progress` explicitly, docs (ARCHITECTURE event contract, store keys, README features). `npm test` 288/288 (was 273 pass / 10 fail). `node scripts/normalize.mjs data/uasd/raw-extract.json` leaves `git diff data/` empty.
- G2 real-browser E2E (Playwright over localhost http.server, localStorage cleared): Overview empty state -> "Try with sample progress" (24/192 credits) -> Map hover draws 27 link paths (2 ancestors, 16 descendants) -> Space on a focused available card marked it with toast + Undo -> Ctrl+Z reverted -> semester 2 menu "Mark semester passed" (inline confirm "Mark 6 courses as passed?") 24 -> 47 credits -> Overview "Show on map" opened Map with the critical path on (7 cards, 6 crit links) -> user exam added in Exams and marked passed: its course shows state `exam` on the Map -> reload restored the Map view, progress and exam -> Data menu lists 8 actions -> dark mode (body rgb(18,21,27)) renders -> 390px viewport. Found and fixed at 390px: (1) the Map page scrolled sideways (3168px) because the column flex layout kept `align-items:flex-start`; (2) the header program select forced a 484px page; (3) Plan table and Convalidation selects overflowed. All tabs now <= viewport width; the Map board scrolls inside itself. Console: no errors. Screenshots (outside the repo): /tmp/pc-overview-desktop-light.png, /tmp/pc-map-links-desktop.png, /tmp/pc-map-critical-desktop.png, /tmp/pc-map-dark-desktop.png, /tmp/pc-map-mobile.png, /tmp/pc-overview-mobile.png.
- Review (RDD): not run for G2 integration commits by this writer (parent orchestrates native review per work-unit commit).

- [x] T9b Official UASD level exams (EN/FR 1-2, 3-4, 5-6; min 85; chained; fee/sessions/deadlines/contact) from the Escuela de Idiomas notice photographed by the product owner (data/uasd/sources/2026-10-examenes-nivel-ingles-frances.png). Level→course mapping inferred (EN 0230/0240, 1250/1260, 2230/2240; FR 0510/0520, 1510/1520, 2510/2520). Commit ddf99e3, merge 774e9eb. `npm test` 305/305 after rebuild.
- G2 review (per-commit worktrees, all consent granted, all APPROVED + acknowledged): 5c81fb2 review-4982fb273091774b, bbb14c4 review-899ec542ca39e2cb, 1918ff3 review-5d5d928d75fa0fd0, a86ea4f..3d405d8 review-4842ab7dc21ec811, 6e83f80 review-7e7a77c311d400f8, ddf99e3 review-27510c5efe44b478. Generated index.html and docs commits not separately reviewed. Reviewed boundary → 03e9a4c. Findings: odd/reviews/2026-12-03-g2-advisory-findings.md (17).
- [x] F3 Fix G2 advisory findings (+ product decision: 49% cap exempts official internal exams). Route: delegated writer G3. See Evidence.

- G3 done (2026-12-03, single writer). F3: all 17 findings addressed (commits: marker, map, exams/status/store, shell/dashboard/exams UI fixes; see git log `fix(...)`). Beyond the list, found and fixed a real defect: docs are created lazily, so the first edit of a fresh session was not undoable (marker now baselines on attach and on every render). Product decision applied: the 49% external-convalidation cap skips official exams of the program's own university (`isInternalExam`), shows an info note only; user exams keep it. maxScore per exam (default 100). Tests are behavioural through the real shell (`tests/helpers/app-harness.mjs`, `tests/exams-view.test.mjs`, `tests/polish.test.mjs`).
  - Declined / test-only: R3-showcritical-integration (listener bound on first Map render): ordering is deterministic (dashboard navigates, then emits), so no code change; a real-shell test now proves the flow. Everything else got a code or test change.
  - T8u: onboarding card (`settings.onboardingDone`), mobile bottom sheet (<720px, Mark passed / Details, swipe, Esc, focus management), `src/ui/a11y.js` (dialog contract, `auditNames`), tablist with roving tabindex, skip link, live-region roles, focus rings, contrast fixes (`--high` light, `--hl` dark, star colour, dimmed cards without opacity, filtered cards aria-hidden), reduced motion, extractor instructions (app.uasd.edu.do/planesgrado, same-site requirement, `listUasdPrograms()`), clipboard + select-all fallback tested, inline SVG favicon.
  - Verification: `npm test` 354/354 (was 305). `node scripts/normalize.mjs data/uasd/raw-extract.json && git diff --stat data/` empty. Real browser (Playwright over `python3 -m http.server 8795`, localStorage cleared): onboarding shown with 3 steps, hidden by "Got it" and still hidden after reload; P-LEMI Exams, en-1-2 with 90: info note shown, no 49% warning; 390px Map: tap opens the sheet (role dialog, page width 375, no sideways scroll), Mark passed marked DOP1000 and focus stayed on "Unmark passed", Esc closed it and returned focus to the card; dialog (Import progress): role/aria-modal/label, Tab wraps inside; dark mode renders (body rgb(18,21,27)); focus ring 3px on Tab; 0 console messages and no favicon 404. Found in the browser: focus did not return to the opener when it lived in the closed Data menu; fixed (falls back to the menu summary) with a test. Screenshots: /tmp/pc-final-onboarding.png, /tmp/pc-final-mobile-sheet.png, /tmp/pc-final-exams.png.
  - Not covered by automation: real screen-reader announcements, rendered contrast over gradients (blocked-card stripes), a real touch swipe on a device.

- [x] T10 Full backup export/import (Data -> Export everything / Import everything). Commits: f0543a1 feat(store), 4930128 feat(app), d216ac2 feat(backup) (+docs/backup.md, ARCHITECTURE, README), 470e830 build. `npm test` 395/395 (was 376). Route: direct inline by a single writer (delegated).
  - Real browser (Playwright, http.server 8797, new tab): seeded P-LEMI + P-PSIC progress, a user exam, an imported pensum and creditCap 15 -> Export everything (file captured, all keys present) -> localStorage cleared -> Import everything with Replace all through the file picker and confirm step -> progress, exam, imported pensum (registry shows IMP-X) and creditCap 15 restored, banner "Imported backup from 2026-12-03" -> modified a course and re-imported with Merge: IDI0230 kept 95 (current higher), IDI0240 60 -> 90 (backup higher), 2 conflicts listed, settings kept (20) -> Restore previous data returned the exact pre-merge state, notice cleared. 0 console errors.
  - Decisions: after apply/restore a controlled `location.reload()` (simpler and more robust than refreshing registries; resets marker undo history); envelope `schema` overrides exportAll's `schema:2` (inner `kind` kept, so raw exportAll is accepted); backups are commit-staged and rolled back from the snapshot on any storage error; shell banners gained `actions` / `onDismiss`.

- [x] T10b backup safety fixes (advisory findings R3-restore-partial-wipe, R3-unvalidated-progress-id, R3-replace-locked-not-previewed). Route: direct inline, single writer. Commits: e041a9f fix(backup) (store.isValidProgramId + commit/rollback + restore + preview + tests + docs/backup.md), 3ffe6da build. `npm test` 401/401 (was 395; 5 of the 6 new tests fail on the old code, verified by reverting src/ui/backup.js + store.js).
  - Restore/import commit = in-memory target map + pre-flight (probe write of the net growth) + key-by-key write with rollback from the in-memory pre-state; the safety copy is taken before any removal and a failure aborts with a banner + Download button. Program ids validated via `store.isValidProgramId` (rejected ids listed in the preview). Replace preview lists locked docs and other deleted managed keys.
  - Real browser (Playwright, http.server 8798, new tab): P-LEMI + settings seeded, export with an injected `x.corrupt-5` progress id -> Import everything preview -> Replace all + confirm -> banner shown, no `x.corrupt-5` key in localStorage -> Restore previous data (confirm) -> creditCap 15 and P-LEMI back, notice cleared. 0 console errors. (The preview's Rejected line was asserted in the unit test; the run's own check of it was lost to a native-dialog stall.)

- [x] T11 unsatisfiable prerequisite groups (P-PSIC BIO1300, PSI1130, PSI5400 were permanently blocked by a legacy code split off an OR group with a comma). Route: direct inline, single writer. Commits: 563f399 fix(normalize) (generic `repairUnsatisfiableGroups` in src/core/normalize.js + regenerated programs.json + tests + README/docs/programs.md), 2037fe9 build. `npm test` 409/409 (was 401); 7 of the 8 new tests fail on the old code (verified by reverting normalize.js / programs.json; the 8th, the adapter opt-out, passes trivially); LEMI/LEMF prereq groups equal the plain parse of prereqRaw (data test).
  - Rule: an AND group with no token that is a program course or equivalent is merged as OR alternatives into the preceding group (next if first; a lone group is kept + warned), per-course warning, `prereqRaw` untouched. Generic normalizer step on by default (shared by CLI and in-app importer, no hardcoded codes); adapter opt-out `mergeUnsatisfiableGroups: false`. Only 3 P-PSIC courses changed in programs.json.
  - Real browser (Playwright, http.server 8800, new tab): P-PSIC, double-click BIO0140 -> PSI1130 Blocked -> Available; side panel shows one OR group (BIO0110 or BIO0140 or BIO0170 or BIO0180); Plan tab "Data notes (3)" lists the three notes; 0 console errors.
- [x] T12 Spanish UI (all user-facing text, lang=es, es-DO dates, plurals). Route: direct inline, single writer. Commits: 8 feat(i18n) commits by module group, 6afec2e test(i18n) denylist + README, 817fb42 build. Evidence: npm test 413/413 (new tests/i18n.test.mjs); Playwright 1440px and 390px over 6 views, Data menu and Importar todo dialog: no leftover English, 0 console errors. Left in English on purpose: code, comments, docs, CLI messages in scripts/normalize.mjs, developer-only throws.
- [x] T13 weighted elective importance (score = required + w x plain electives + 1 x starred; w = clamp(remaining program-elective slot credits / available elective credits, 0, 1); Optativa tags, grouped unlock lists, explanatory line). Route: direct inline, single writer. Commits: 0d13dde feat(status) (base.js weighImportance, status.js describeUnlocks/reweigh, UI, docs, tests/importance.test.mjs), 1877cb5 build. Evidence: node --test tests/*.test.mjs 429/429 (was 415); 12 of 14 new tests fail on the old code (verified by stashing src; the 2 invariant guards, deterministic order and critical path ignoring electives, pass on both). Playwright P-LEMI: IDI1350 row 'desbloquea 5 + 3 optativas', grouped list, star IDI3410 adds '★ cuenta completa', Map 'Optativa' tags, 0 console errors. w fresh: LEMI 12/100, LEMF 9/69, PSIC 0 (no slots).

## Open product-owner inputs
1. A real grade-record sample (HTML table or PDF text) to tune the importer.
2. The UASD 4-point academic index conversion table (Overview shows it as pending until a scale is registered).
3. Passing grade per program (default 70 is an assumption).
4. Confirm the inferred exam level-to-course mapping with the Escuela de Idiomas (EN 0230/0240, 1250/1260, 2230/2240; FR 0510/0520, 1510/1520, 2510/2520).
5. Confirm defaults: "Keep both" on pensum import id conflict; fuzzy auto-accept at 90% or above in the grade-record importer; highest score band wins for placement exams.

- Final review (all consent granted, all APPROVED + acknowledged): c94bee6..4bf6f29 review-087aefc3d95e616b, 504de42 review-824813de958d37b9, e3c53ef review-ca400791fccd582d, 2020074 review-f185f3d5d421f25b. Reviewed boundary → 2020074. 21 advisory findings: odd/reviews/2026-12-03-final-advisory-findings.md.
- [x] F4 Fix final advisory findings (21). Commits: 36c6162 fix(exams), 80ef9c8 fix(map), a99bd5d fix(dashboard), 70afd2e fix(app), f17ca47 test(polish), 15cb43a test(marker), 700c003 test(status), fb09491 build. `npm test` 376/376 (was 354); `normalize` + `git diff --stat data/` empty. Real browser (Playwright, 390px, localhost:8796): onboarding dismiss persisted across reload; sheet role=dialog aria-modal=false; Mark passed kept focus on the new "Unmark passed" and changed the labelledby id; Tab left the sheet; Esc closed it and focus returned to the card; 0 console errors.
  - Decisions: sheet is non-modal (no Tab trap); 49% cap exemption only for built-in official ids the UI vouches for (`setExamDefs(list,{trustedIds})`); note names the program's university.
  - Declined: R3-equivalent-unmark-unproved and R3-internal-exam-cap/maxScore/credit-skip (already implemented and tested in source; added the missing semester-menu and boolean-credit cases); R3-sheet-gestures swipe handler was already unit-tested in tests/map.test.mjs (added touchcancel/threshold/upward cases); R3-generated-only-behavior: behavior is in src and the build freshness test guards it.
- Engram mirror: still PENDING (ambiguous_project: Engram server runs from parent dir and cannot resolve this repo).

- F4 review: 36c6162..700c003 review-9cd88116bcf16cc8 APPROVED + acknowledged. Reviewed boundary → f0be2e5. Findings: odd/reviews/2026-12-03-f4-advisory-findings.md.

- T10 review: f0543a1..d216ac2 review-763c2109c637d2e1 APPROVED + acknowledged. Findings: odd/reviews/2026-12-03-t10-advisory-findings.md.

- T10b review: e041a9f review-4153ad87155101ea APPROVED + acknowledged.

- 2026-12-03: history rewritten (author email → personal) before publishing to GitHub; commit hashes cited above are pre-rewrite — see odd/reviews/commit-hash-map.md.

- Layout/T11/T12 reviews (2026-12-04): full range exceeded lens budget; reviewed in 6 slices, 5 APPROVED + acknowledged, 1 escalated (R3-stale-import-button-label: untested Overview button, fixed a36bd03). Follow-up fixes: plural phrase, formatDate month rollover, vacuous i18n test. Findings: odd/reviews/2026-12-04-advisory-findings.md.

- T13 review: 817fb42..0d13dde review-cf6ba202e6a5b948 APPROVED + acknowledged.

## Next step
Product-owner inputs above. Delivery (push, PR strategy for the ~2k-line chain) is the user's decision; nothing has been pushed.
