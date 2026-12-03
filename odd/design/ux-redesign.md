# UX redesign (accepted by product owner 2026-12-03)

## Information architecture
Top bar + five views (bottom nav on mobile):
```
[Program ▾ LEMF·plan 000012]  [Data ▾]                     [☾]
 Overview | Map | Plan | Sections | Convalidation
```
- **Overview** = dashboard. **Map** = visualizer + primary marking surface. **Plan** = next-term picker, available/blocked lists, electives; the old checkbox table stays as a "List" toggle (keyboard/screen-reader fallback). **Data menu** = Import pensum, Import grade record, Export/Import progress, Manage programs.
- Mobile: map scrolls horizontally with snap-per-semester columns; tapping a card opens a bottom sheet (state, grade, prereq info); link lines hidden, highlight mode on tap.

## A. Pensum import/export (in-app)
- Import dialog (paste / file / drop) → autodetect raw extract vs normalized program → shared `normalizeProgram` + validation from core (same rules as `scripts/normalize.mjs`, single source of truth) → preview (courses, semesters, credits, warnings) → confirm.
- Each program carries `source: {kind: 'builtin'|'imported', extractedAt, plan, sourceUrl, schema}`; picker shows "UASD · plan 000012 · extracted 2026-12-03 · imported".
- Id conflict: Replace / Keep both (`<id>~2`) / Cancel, with diff summary (+added −removed ~changed courses); progress for that id kept; codes no longer present flagged "orphaned". Built-ins can be overridden (with "restore built-in") but not deleted.
- Manage programs: Export JSON, Remove (imported only; confirm; optional delete progress).
- Guided extract flow: 3-step modal (open app.uasd.edu.do → open the program/planesgrado page → "Copy snippet", paste in DevTools console, result copied to clipboard → paste here). Snippet = `scripts/extractors/uasd-pensum.js` inlined at build time with a clipboard copy at the end; fallback select-all textarea.

## B. Map visualizer
- Semester columns of course cards: code, short name, credits, importance badge (C/H/M/T), state color + icon/pattern (never color-only). States: passed, convalidated, available, blocked, in-plan, failed.
- Prereq links: inline SVG cubic paths between card anchors (DOM rects after layout), drawn only for hovered/focused/selected course; ancestors highlighted, descendants outlined; sticky selection on click, Esc clears.
- Critical path: longest prerequisite chain over unpassed courses = minimum semesters remaining; "Show critical path" toggle draws it in accent color.
- "Credits by semester" strip under columns.

## C. Grade-record importer
- paste → parse → preview → confirm. Pluggable parsers `recordParsers = [{id, detect(text), parse(text)}]`; ship a generic line-based parser (tab/CSV/multi-space; code regex `[A-Z]{3}-?\d{4}`; grade = last 0–100 number; credits/term best-effort); per-column mapping override in preview.
- Preview groups: Matched (code or equivalent), Fuzzy (normalized name, confidence badge, accept/reject), Unmatched (not in program → offered as elective/other-department credit), Failed (unparseable, raw shown). Grades below passing flagged failed. Retakes: keep latest passing attempt.
- Merge policy toggle: keep existing grades vs overwrite. Apply only on confirm; registers Undo.
- Real record format unknown (sample pending from product owner).

## D. Marker
- Click card cycles none → passed → none; Shift-click opens popover (grade, convalidated toggle). Roving tabindex grid: arrows move, Space toggles, Enter popover, Esc clears.
- Column header menu "Mark semester passed" (confirm "N courses"). Undo/redo 50-step snapshot stack, toast "Marked 7 courses · Undo", Ctrl-Z / Ctrl-Shift-Z.
- Entry schema `{code, grade?, via: 'passed'|'convalidated', term?}`; convalidated counts for credits but not for average.
- Blocked cards: shake + tooltip naming missing prereqs, with "mark anyway" override.

## E. Overview
- Credits passed/total + %, segmented bar passed / in-plan / remaining.
- "Average grade (0–100)" credit-weighted; 4-point índice labelled "pending verification" (no invented conversion table).
- Semesters left = max(critical path length, ceil(remaining credits / credit cap)).
- Next-term recommendation: available sorted by tier → descendants → credits, greedy up to credit cap (default 18, configurable); "Add to plan".
- Elective slot bars; one expandable warnings list.

## Persistence (v2)
- `pc/v2/settings` `{passingGrade, creditCap, theme, currentProgram}`; `pc/v2/progress/<programId>` `{schema, completed[], plan[], interested[], updatedAt}`; `pc/v2/programs` imported programs; sections keep their own key.
- One-time migration from v1 keys, old key kept as backup. Every doc has integer `schema`; `migrate(doc)` in core. Validate on load — corrupt storage must never brick the app (banner + reset option). Quota errors show a banner.

## Onboarding / a11y
- First run empty state: "Pick your program → mark what you've passed (or import your grade record)" + "Try with sample progress".
- Visible focus rings; map `role="grid"`, cards `aria-label="CODE name, state, N credits"`; live region for toasts; ≥4.5:1 contrast both themes; `prefers-reduced-motion`.

## Module boundaries (build.mjs concatenates in order)
`src/core/{base,normalize,status,records}.js`, `src/ui/{dom,store,map,dashboard,marker,importers,programs}.js`, `src/app.js` shell/router.

## Task groups
- G0 (serial): F1 advisory fixes; T0 module split, no behavior change.
- G1 (parallel): T1 core/normalize + ui/programs; T2 core/records + ui/importers; T3 ui/store + migration; T4 core/status metrics.
- G2 (parallel): T5 ui/map; T6 ui/dashboard; T7 ui/marker.
- G3: T8 onboarding, empty states, mobile sheet, a11y pass, extractor-copy flow.

## Open questions (product owner)
1. UASD official 0–100 → 4-point índice table.
2. Real grade-record sample (HTML table or PDF text).
3. Is passing grade 70 for every program?
