# Architecture

Vanilla JS, no dependencies, one self-contained `index.html` built from `src/` by `scripts/build.mjs`.
Every source file is a **classic script** (an IIFE) that merges its exports into a global
namespace, so the same files run in the browser, in Node tests and in the CLI.

## Module map

```
src/core/                 pure logic, no DOM, no I/O        namespace: globalThis.PensumCore
  base.js                 codes, prereq parsing, equivalence, availability, importance (weighImportance: electives weighted), slots,
                          credit assignment, convalidation, sections, progress documents
  normalize.js            raw pensum -> normalized program (+ adapter registry)   [T1u]
  adapters/uasd.js        UASD adapter (registers itself)                          [T1u]
  migrate.js              v1 -> v2 progress/store migration                        [T3u]
  status.js               critical path, semesters left, next term, average        [T4u]
  records.js              grade-record parsers, matching, merge policy             [T2u]
  exams.js                convalidation exams: validation, effectiveCompleted      [T9u]
src/ui/                   DOM code                           namespace: globalThis.PensumUI
  dom.js                  h(), append(), download(), readFile(), msgBox(), TIER_LABEL
  a11y.js                 showModal (dialog contract), trapTab, focusables, auditNames   [T8u]
  registry.js             registerView, registerDataAction, createBus  (extension points)
  store.js                localStorage persistence, schema v2                      [T3u]
  programs.js             program picker, Import pensum, Manage programs           [T1u]
  exams.js                "Exams" view (order 45) + exam definition import/export  [T9u]
  progress-io.js          Data actions: import / export / reset progress           [T3u]
  backup.js               Data actions: Export everything / Import everything      [T10]
  importers.js            grade-record importer dialog                             [T2u]
  map.js                  "Map" view (order 20): semester columns, links, critical path [T5u]
  dashboard.js            "Overview" view (order 10, default landing view)         [T6u]
  marker.js               marking interactions, global undo/redo, toasts           [T7u]
  views/progress.js       "Plan" view, id `progress` (order 30)
  views/sections.js       "Sections" view      (order 40)
  views/convalidation.js  "Convalidation" view (order 50)
src/app.js                shell / router: builds ctx, renders header, tabs, banners, the current view
src/styles.css, src/index.template.html
scripts/                  build.mjs, normalize.mjs (thin CLI over core/normalize.js),
                          sources.mjs (ordered file lists), load-core.mjs (loads core in Node),
                          extractors/uasd-pensum.js (browser snippet)
data/<university>/        raw-extract.json, programs.json
tests/                    node --test (npm test)
```

## Build and load order

`scripts/sources.mjs` is the single source of file lists, used by `build.mjs`, `load-core.mjs` and
the tests. **Adding a file under `src/core/` or `src/ui/` needs no edit to the build.**

- core: `base.js` first, then every other file ordered by folder depth, then path
  (so `normalize.js` loads before `adapters/uasd.js`).
- ui: `dom.js`, `registry.js`, `store.js` first, then every other file (depth, then path),
  and `src/app.js` always last.
- The page has three inline scripts: all of core, `window.PENSUM_DATA`, then all of ui + app.js.
- Node/tests: `import '../scripts/load-core.mjs'` then read `globalThis.PensumCore`.

Rules for a module file: wrap in an IIFE `(function (root) { ... })(globalThis)`, create or reuse its
namespace with `root.PensumCore = root.PensumCore || {}` / `root.PensumUI = ...`, export with
`Object.assign`, depend only on files that load earlier, and put a header comment with owner and
exports.

## Registration APIs (src/ui/registry.js)

```js
PensumUI.registerView({ id, label, order, render(root, ctx) })
// Top-level tab. render appends to `root` and/or returns a node/array. Same id replaces.
// Order slots: Overview 10, Map 20, Plan 30 (view id `progress`, kept for compatibility),
// Sections 40, Exams 45, Convalidation 50.
// Landing view: settings.lastView if it is still registered, else `overview`, else the first by order.
// ctx.navigate(id) saves it as settings.lastView (best effort: a failed save is not retried for the same view until another save succeeds).

PensumUI.registerDataAction({ id, label, order, danger?, run(ctx) })
// Entry in the header "Data" menu.

PensumUI.programPicker = (ctx) => element    // optional header slot, owned by ui/programs.js
```

`ctx` (built in `src/app.js`, passed to every view and action):

| Member | Meaning |
| --- | --- |
| `ctx.C` / `ctx.UI` | `PensumCore` / `PensumUI` |
| `ctx.core` | core context (programs, equivalence lookups); rebuilt by `ctx.setPrograms(list)` |
| `ctx.state` | `{ store: {current, docs}, view, message, sectionsRaw, banners, views }` |
| `ctx.update(mutator, opts?)` | `mutator(state, ctx)` mutates state, then save + emit `change` + render. Return `false` to abort. `opts: { persist = true, render = true }` |
| `ctx.on(event, fn)` -> off | events `change`, `render`, `view`; `ctx.emit(event, payload)` for your own |
| `ctx.render()` / `ctx.navigate(id)` | re-render without saving / switch view |
| `ctx.viewState(id, init)` | your private per-view state bag |
| `ctx.doc(id?)` / `ctx.program()` | progress doc (hydrated from storage if not loaded at boot) / program |
| `ctx.completed(id?)` | `doc.completed` plus the entries granted by passed exams (`via:'exam'`). **Use this, never `doc.completed`, to build a passed set** |
| `ctx.passed(id?)` / `ctx.creditsByCode(id?)` | passed-code Set over `ctx.completed`; `{CODE: credits}` from entries that carry credits |
| `ctx.status(id?)` / `ctx.summary(opts?)` | `programStatus` over those; `progressSummary` for dashboards (credit cap from settings) |
| `ctx.addBanner` / `removeBanner` / `resetSavedData` | banners and the reset path |

### Onboarding, mobile sheet and accessibility (T8u)

- **Onboarding**: `UI.dashboard.isFirstRun(ctx)` (no `settings.onboardingDone`, no progress in any program) shows a 3-step
  card on Overview; "Got it" saves `settings.onboardingDone` (store `cleanSettings` keeps it as a strict boolean; `saveSettings` merges the patch into the stored settings). `isFirstRun` is a pure read (it never creates docs); if the save fails the card still hides for the session and a notice says so.
- **Mobile sheet**: below 720px the Map's info panel becomes a bottom sheet (dialog, close button, Esc, swipe down, focus
  management; "Mark passed" re-uses the `course:activate` `toggle` intent, "Details" the `details` intent). See `docs/map.md`.
- **Accessibility**: skip link, tablist with roving tabindex, every `<dialog>` opened through `UI.a11y.showModal`, live
  regions for toasts/banners, focus rings, `prefers-reduced-motion`, contrast >= 4.5:1 in both themes, inline favicon.
  `UI.a11y.auditNames(root)` is the automated "every control has a name" check used by the tests. See `docs/a11y.md`.
- **49% rule**: official exams of the program's own university are internal and skip the external-convalidation cap
  (`PensumCore.isInternalExam`, only for built-in ids the UI vouches for: a self-labelled `official` user exam still counts);
  `examLimits` emits an info note (naming the program's university) instead. See `docs/exams.md`.

### Exams hook and store keys

`scripts/build.mjs` inlines `data/*/exams.json` as `window.PENSUM_EXAMS` (official, read-only). Core gates grants through `examState`: `passed`, `attempted` (score below `minScore`) or `locked` (a `requiresExams` exam not passed). Hidden official exams live in `pc/v2/exams.hidden`.

`src/ui/exams.js` merges built-in and user exam definitions by id and loads them into `PensumCore.setExamDefs` at boot (`app.js` calls
`UI.exams.load()` before the first render); `ctx.completed()` then merges the exam-granted entries via
`PensumCore.effectiveCompleted`. Exam entries are synthetic: never written to `doc.completed`, no grade, and
`averageGrade` skips `via` `exam`/`convalidated`. Persistence (`docs/store.md`): `pc/v2/settings`,
`pc/v2/progress/<programId>`, `pc/v2/programs`, `pc/v2/exams`, `pensum-comparator/sections@1`. The shell
starts from `UI.programs.merged()` (built-ins + imported) and `UI.store.setNotifier(addBanner)` surfaces quota
errors. The render guard covers header, banners, tabs and the view.

### Event contract between modules (`ctx.emit` / `ctx.on`)

| Event | Emitted by | Payload | Consumer |
| --- | --- | --- | --- |
| `course:activate` | map | `{code, shiftKey, altKey, source:'map', intent:'select'\|'details'\|'toggle', key?}` | marker acts on `toggle` (mark/unmark) and `details` (popover); `select` is ignored |
| `semester:menu` | map (column header button) | `{semester, codes, anchor}` | marker: "Mark semester passed" / "Unmark semester" |
| `map:showCriticalPath` | dashboard, after `ctx.navigate('map')` | none | map: turns the critical path on, clears the selection and re-renders |

The shell calls `PensumUI.marker.attach(ctx)` right before the first render (idempotent; the marker also
self-attaches on the next tick). **Undo/redo is global and lives in the marker**: on every `change` event each
loaded progress doc is fingerprinted (ignoring `updatedAt`) and the previous snapshot is pushed on that program's
stack (50 steps, memory only), so any module's change (imports, exams, Plan checkboxes) is undoable without touching
that module. Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y; ignored while a form control has focus. See `docs/marker.md`.

### Store keys and safety copies (`docs/store.md`)

| Key | Content |
| --- | --- |
| `pc/v2/settings` | `passingGrade`, `creditCap` (Overview next-term cap, 1-60, default 18), `lastView`, `theme`, `currentProgram`, `onboardingDone` |
| `pc/v2/progress/<programId>` | one progress doc per program |
| `pc/v2/programs`, `pc/v2/exams`, `pc/v2/exams.hidden`, `pensum-comparator/sections@1` | imported programs, user exam definitions, hidden official exams, sections |
| `pc/v2/backup.pre-import-<ts>` | safety snapshot of all data taken before "Import everything" (latest 2 kept; never exported; see `docs/backup.md`) |
| `pc/v2/backup.notice` | remembers the last import so the next boot shows "Imported backup ... Restore previous data" |
| `pc/v2/migration-pending` | set while a v1 -> v2 migration is unfinished; retried on the next load |
| `<key>.v1-backup` | the v1 store, kept after a successful migration |
| `<key>.corrupt-<ts>` | raw copy of unreadable data, kept before any overwrite |
| `<key>.future-<ts>` | raw copy of data written by a newer schema, kept before any overwrite |
| `pc/v2/exams.invalid-<ts>` | raw copy of exam definitions that failed validation (see `UI.exams.problems`) |

Backups survive "Reset saved data". Full backup/restore across browsers: `docs/backup.md` (`store.managedKeys()` is the list of keys that belong to the app's data). `UI.exams.problems` is the list of load problems for the exam definitions;
the shell shows it as the `exams-load` banner.

### Core details other modules rely on

- `PensumCore.registerGradeScale({id, toPoints})` / `unregisterGradeScale(id)` / `listGradeScales()`: the registry is
  module-global, so a registered scale affects every later caller; unregister it (tests do) when done. The Overview
  shows the 4-point index only once a scale is registered.
- `PensumCore.RECORD_AUTO_ACCEPT` / `RECORD_FUZZY_THRESHOLD` (`core/records.js`): fuzzy matches of grade-record rows at
  or above the auto-accept score are accepted without asking, but every auto-accepted row is listed in the importer
  preview and can be toggled off before confirming.

Views must change progress only through `ctx.update` (pure editing helpers live in core:
`setPassed`, `setGrade`, `toggleInterest`, `mergeProgress`).

## How to add things

- **A view**: new file `src/ui/<name>.js` (or `src/ui/views/<name>.js`) that calls
  `PensumUI.registerView(...)`. Nothing else to edit.
- **A Data menu action**: `PensumUI.registerDataAction(...)` in your file.
- **A grade-record parser** (T2u): in `src/core/records.js`, push `{ id, detect(text), parse(text) }`
  to the parser list it exposes; the importer UI iterates it.
- **A university adapter**: new `src/core/adapters/<id>.js` calling `PensumCore.registerAdapter({ id,
  codeShape, normalizeCode, displayCode, parsePrereq, inferSlotType })` (contract in the header of
  `src/core/normalize.js`; `adapters/uasd.js` is the reference). The CLI and the in-app importer both
  use it; `programs.json` entries carry `university: '<id>'`.
- **A new program**: see README ("Adding a new program").

## Rule: one task = own files + own tests file

Each task edits only the files it owns (see the header comment of each file) and adds its own
`tests/<name>.test.mjs`. Shared files (`core/base.js`, `ui/dom.js`, `ui/registry.js`, `src/app.js`,
`scripts/*`) change only through the orchestrator. If a task needs something from a shared file, it
asks for it instead of editing it. Extending behaviour goes through the registration APIs above, never
by editing the shell or another module.
