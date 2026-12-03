# Overview dashboard (`src/ui/dashboard.js`)

Registers the `overview` view (order 10, first tab, therefore the default landing view). All metrics come
from `ctx.summary()` (`PensumCore.progressSummary`, see `docs/status.md`); the view never recomputes them
and never reads `doc.completed` for pass state.

## Sections

- **Credits**: passed / total + %, segmented bar (passed / in plan / remaining, always with text labels),
  semesters completed / total.
- **Average grade (0-100)**: credit-weighted. The 4-point index shows "pending official UASD conversion
  table" until a scale is registered with `PensumCore.registerGradeScale`; then the first scale in
  `listGradeScales()` converts the average and its id is shown.
- **Semesters left**: `estimate` with a tooltip (by chain vs by credits) and the critical path list.
  "Show on map" calls `ctx.navigate('map')` then `ctx.emit('map:showCriticalPath')` (the Map view may listen).
- **Next term recommendation**: credit cap input (whole number 1-30, else 18, saved with
  `store.saveSettings({creditCap})`), items with reason, tier badge and credits. "Add" / "Add all to plan"
  add codes to `doc.interested` only, de-duplicated. `doc.plan` holds sections (not bare courses), so
  nothing is written there. Elective-slot placeholders cannot be added.
- **Elective slots**: filled / total bar per slot (from `ctx.status().slots`).
- **Warnings**: one collapsed `<details>` grouping parse warnings, assumed credits, invalid grades, orphaned
  codes and `PensumCore.examLimits` warnings (level `warn` only).
- **Empty state** (no entries and 0 passed credits): card with "Go to the Map", "Import grade record" (runs
  the registered Data action `import-grade-record`, hidden if absent) and "Try with sample progress".
  The sample asks for confirmation, then marks the first-semester required courses with grade 80 in the
  real doc (no separate demo doc); Reset progress (Data menu) removes it.

## First-run onboarding

A first run (`isFirstRun(ctx)`: `settings.onboardingDone` is not true and no program, loaded or saved, has completed courses,
exams, interests or plan sections) shows a card above the rest of Overview with three steps: pick your program, mark passed
courses on the Map (select + Space, or double-click) or import the grade record, and check Exams if you study Lenguas
Modernas. Buttons: Choose program (focuses the header selector), Open the Map, Import grade record, Open Exams, and
"Got it, hide this", which saves `settings.onboardingDone = true` (merged into the other settings). If the save fails
(returns false or throws) the card still hides for the session and a notice says the choice was not remembered.
It also disappears by itself once any progress exists. `isFirstRun` is a pure read: loaded docs come from
`ctx.state.store.docs`, saved-but-unloaded ones from `UI.store.loadProgress`; it never calls `ctx.doc(id)` (which
would create and cache empty docs), and a failing probe returns false.

## Pure helpers (`PensumUI.dashboard`)

`parseCap`, `barSegments`, `addToInterested`, `warningGroups`, `sampleCodes`, `indexValue`, `isFirstRun`.

## Styling and a11y

A scoped `<style data-module="dashboard">` is injected once; it reuses the shell CSS variables (light/dark)
and disables transitions under `prefers-reduced-motion`. Each card is a `<section>` labelled by its `<h2>`;
bars carry `role="img"` with an `aria-label`; colour is never the only signal.
