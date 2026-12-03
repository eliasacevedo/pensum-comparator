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
- [ ] F1 Fix the 21 advisory review findings in `odd/reviews/2026-12-03-advisory-findings.md` (priority: invalid grade counted as passed, hub-code double credit, unvalidated localStorage, JSON import replaces instead of merging). Route: delegated writer.
- [ ] T0 Module split (src/core/*, src/ui/*, app shell; build concatenates) — no behavior change. Route: delegated writer (G0, serial after F1).
- [ ] T1u Pensum import/export in-app (core/normalize shared with CLI, ui/programs). Route: parallel writer G1.
- [ ] T2u Grade-record importer (core/records, ui/importers). Route: parallel writer G1.
- [ ] T3u v2 store + migration + corrupt-storage safety (ui/store, core migrate). Route: parallel writer G1.
- [ ] T4u Status metrics: critical path, semesters left, next-term recommendation, average (core/status). Route: parallel writer G1.
- [ ] T5u Map visualizer (ui/map). Route: parallel writer G2.
- [ ] T6u Overview dashboard (ui/dashboard). Route: parallel writer G2.
- [ ] T7u Marker: click cycle, bulk semester, undo/redo, keyboard (ui/marker). Route: parallel writer G2.
- [ ] T8u Onboarding, empty states, mobile sheet, a11y pass, extractor-copy flow. Route: writer G3.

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

## Next step
G0: F1 + T0 (one writer, serial).
