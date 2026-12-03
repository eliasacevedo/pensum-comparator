# Architecture

Vanilla JS, no dependencies, one self-contained `index.html` built from `src/` by `scripts/build.mjs`.
Every source file is a **classic script** (an IIFE) that merges its exports into a global
namespace, so the same files run in the browser, in Node tests and in the CLI.

## Module map

```
src/core/                 pure logic, no DOM, no I/O        namespace: globalThis.PensumCore
  base.js                 codes, prereq parsing, equivalence, availability, importance, slots,
                          credit assignment, convalidation, sections, progress documents
  normalize.js            raw pensum -> normalized program (+ adapter registry)   [T1u]
  adapters/uasd.js        UASD adapter (registers itself)                          [T1u]
  migrate.js              v1 -> v2 progress/store migration                        [T3u]
  status.js               critical path, semesters left, next term, average        [T4u]
  records.js              grade-record parsers, matching, merge policy             [T2u]
  exams.js                convalidation exams: validation, effectiveCompleted      [T9u]
src/ui/                   DOM code                           namespace: globalThis.PensumUI
  dom.js                  h(), append(), download(), readFile(), msgBox(), TIER_LABEL
  registry.js             registerView, registerDataAction, createBus  (extension points)
  store.js                localStorage persistence, schema v2                      [T3u]
  programs.js             program picker, Import pensum, Manage programs           [T1u]
  exams.js                "Exams" view (order 45) + exam definition import/export  [T9u]
  progress-io.js          Data actions: import / export / reset progress           [T3u]
  importers.js            grade-record importer dialog                             [T2u]
  map.js                  map visualizer (stub)                                    [T5u]
  dashboard.js            overview dashboard (stub)                                [T6u]
  marker.js               marking interactions, undo/redo (stub)                   [T7u]
  views/progress.js       "Progress" view      (order 30)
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
// Order slots: Overview 10, Map 20, Plan 30, Sections 40, Convalidation 50.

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

### Exams hook and store keys

`src/ui/exams.js` loads the exam definitions into `PensumCore.setExamDefs` at boot (`app.js` calls
`UI.exams.load()` before the first render); `ctx.completed()` then merges the exam-granted entries via
`PensumCore.effectiveCompleted`. Exam entries are synthetic: never written to `doc.completed`, no grade, and
`averageGrade` skips `via` `exam`/`convalidated`. Persistence (`docs/store.md`): `pc/v2/settings`,
`pc/v2/progress/<programId>`, `pc/v2/programs`, `pc/v2/exams`, `pensum-comparator/sections@1`. The shell
starts from `UI.programs.merged()` (built-ins + imported) and `UI.store.setNotifier(addBanner)` surfaces quota
errors. The render guard covers header, banners, tabs and the view.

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
