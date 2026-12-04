# Pensum Comparator

Offline, single-file tool for UASD students. The user interface is in Spanish (the documentation stays in English). Open `index.html` directly (file://, no network, no frameworks, no npm dependencies). It lets you:

1. **Overview** (landing view) - credits passed / in plan / remaining, credit-weighted average, semesters left with the critical path ("Show on map"), a next-term recommendation with an adjustable credit cap, and elective-slot progress. With no progress yet it offers "Go to the Map", "Import grade record" and "Try with sample progress".
2. **Map** - the pensum as semester columns of course cards. Hover or focus a card to draw its prerequisite links (ancestors solid, descendants dashed); click selects, double-click / Space / Enter marks a course passed. Each semester has a menu to mark or unmark the whole semester.
3. **Marking and undo** - every change shows a toast with Undo; Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes, including imports and exam changes. Blocked courses explain what is missing and can be marked anyway.
4. **Plan** - the full list: mark completed courses with optional grades, see which courses are available now ranked by importance, which are blocked and why, and elective-slot progress.
5. **Sections** - load a sections JSON, pick at most one section per course, see the weekly grid with conflicts highlighted and the total credits.
6. **Exams** - official UASD level exams (English/French 1-2, 3-4, 5-6 for Lenguas Modernas, min score 85, chained) ship built in; you can also define your own. Mark the ones you passed; the exempted courses count as passed for credits and prerequisites, never for the grade average. Official exams are internal to UASD, so the 49% external-convalidation cap is not applied to them (only an info note); it still applies to your own exam definitions and other convalidations.
7. **Convalidation** - for two programs of the same university, see which target courses a grade record covers.
8. **Imports (Data menu)** - Import pensum / Manage programs (add a program from a raw UASD extract or an exported program JSON), Import grade record (paste or load a portal record, preview, then confirm), Import / Export progress, Import / Export exam definitions, **Export everything / Import everything** (full backup, see below).

The first time you open it (no progress yet) Overview shows a short 3-step introduction; hiding it is remembered (`settings.onboardingDone`). On a phone-sized screen (under 720px) selecting a course on the Map opens a bottom sheet with its prerequisites, what it unlocks, a "Mark passed" button and "Details"; swipe down, the close button or Esc closes it. The page has a skip link, keyboard-operable tabs (arrow keys), dialogs that trap and restore focus, visible focus rings and text contrast of at least 4.5:1 in light and dark mode (`docs/a11y.md`).

The app reopens on the last view you used (`settings.lastView`).

Progress autosaves to `localStorage` (one document per program id, keys `pc/v2/progress/<id>`; see `docs/store.md`).

## Build and run

```
node scripts/build.mjs     # writes index.html (inlines src/styles.css, src/core/**, data/uasd/programs.json, src/ui/** and src/app.js)
open index.html            # or double-click it
npm test                   # same as: node --test
```

Layout: `src/core/` (pure logic, `globalThis.PensumCore`, classic scripts; tests load them with `import '../scripts/load-core.mjs'`), `src/ui/` + `src/app.js` (UI modules and shell, `globalThis.PensumUI`), `scripts/normalize.mjs` (thin CLI over `src/core/normalize.js`), `scripts/extractors/` (browser extractor), `tests/`. See `docs/ARCHITECTURE.md`.

## Domain rules

- **Prerequisites**: `,` = AND, `/` = OR, and OR binds tighter than AND. `IDI0230 / IDI0210, IDI0240` = (IDI0230 or IDI0210) and IDI0240. Parsed to CNF (array of OR-groups, duplicates removed). Parentheses are stripped; tokens that are not `AAA9999` (for example `bpLEMI-12`) are dropped and shown as data notes. An `XXX0000` token inside an OR group (`IDI0000 / ABC1234`) is ignored with a warning. **Unsatisfiable groups**: when the source splits a legacy alternative off its OR group with a comma (`BIO0110 / BIO0140 / BIO0170, BIO0180`) and an AND group has no token that is a course of the program or an equivalent of one, the normalizer merges it as extra OR alternatives into the preceding group (the next one if it is first), with a data note; a lone such group is kept and only warned about. `prereqRaw` is never changed. Adapters can opt out with `mergeUnsatisfiableGroups: false`.
- **All rule**: a token `XXX0000` (thesis) means all required courses passed and all elective-slot credits filled. It is not a graph edge.
- **Codes** are normalized to uppercase without dash (`IDI-0230` and `idi 0230` become `IDI0230`).
- **Equivalence**: if course A lists B as equivalent, A and B satisfy each other (courses, prerequisites, convalidation) across all loaded programs. It is symmetric but deliberately **not transitive**: the source data has hub codes (LET0130 is listed by both LET0110 and LET0120), and a transitive closure would wrongly make those two the same course.
- **Passing grade**: default 70 (0-100), configurable. An entry without a grade counts as passed; a grade below the passing grade does not. A grade that is not a number in 0-100 is **invalid**: the entry is kept (flagged `invalid`, with a warning) but never counts as passed. An empty or invalid passing-grade input falls back to 70.
- **Elective slots**: `language` (and `generic`) slots are filled by passed `elective` courses of the program (equivalent electives count once); `other-department` slots by any passed course that is not part of the program (credits taken from the data, else assumed 3 and flagged). Filled credits are capped at the slot size.
- **Availability**: not passed and every OR-group has a satisfied token (and the all rule when present). Blocked courses list their missing groups, for example "needs IDI0240 and (IDI1250 or IDI1210)".
- **Importance**: a course's score weighs its distinct transitive descendants in the program graph (tokens that map, via equivalence, to courses of the same program), each classified by its OWN kind: `score = #required/thesis descendants + w x #elective descendants (not starred) + 1 x #starred elective descendants`. Elective-slot placeholders never count. **w** = clamp(remaining / available, 0, 1), where remaining = credits still missing in the slots filled by program electives (`language`/`generic`) and available = credits of program electives not yet passed (equivalents once); w = 0 when either is 0. It is recomputed from the progress, so it shrinks as electives are passed (LEMI fresh: 12 / 100 = 0.12). Starred = the courses marked with the star (`interested`); starring re-ranks immediately. Tiers use nearest-rank percentiles over the weighted scores > 0: **critical** >= P85 (the max-scoring course is always critical), **high** >= P50, **medium** otherwise; score 0 is **terminal**. Available courses sort by score desc, semester asc, code. The critical path and semesters-left chain only follow required courses; electives affect them through the slot credits.
- **One credit per source**: a passed entry credits at most ONE course, even when equivalence matches several (hub codes). Assignment is deterministic and independent of input order: exact code match first, then the target with the most credits, then code order. The other matching courses are reported as "matched elsewhere". This applies to progress credit totals and to convalidation.
- **Convalidation**: a target course is convalidated when the record has a passing entry with the same code or an equivalent. Percentage = convalidated required credits / total required credits of the target. Source courses not in the target are reported as non-transferring (they can only fill its other-department slot). The target's availability is recomputed after convalidation.

## Data formats

All files are JSON; unknown fields are ignored on import and unknown course codes are kept and reported.

**Progress** (`pensum-comparator/progress@1`), also used as the grade record for convalidation:

```json
{"schema":"pensum-comparator/progress@1","university":"UASD","programId":"P-LEMI","passingGrade":70,
 "completed":[{"code":"IDI-0230","grade":85,"term":"2025-1"}],
 "plan":{"term":"2027-1","sections":[{"courseCode":"IDI0240","section":"01"}]},
 "interested":["IDI0240"]}
```

`grade` and `term` are optional. Quick paste import (Import dialog): one entry per line, `CODE [grade]`, separated by space, tab, comma or semicolon; `#` starts a comment line. Importing a progress JSON file **merges** into the saved progress of its program (the higher grade wins on conflicts; passing beats failing); tick "Replace" in the dialog to overwrite instead (asks for confirmation). Corrupted browser storage never blocks the app: it is ignored, a raw copy is kept under `pensum-comparator/progress@1/corrupt-backup`, and a banner offers a reset.

Entries may also carry `via` (`passed`, `convalidated`, `exam`), `source`, `credits`, `recordCode`, `examId`, `rawGrade`; the document may carry `exams: [{examId, passedAt?, score?}]`. Docs: `docs/store.md`, `docs/exams.md`.

**Exam definitions** (`pensum-comparator/exams@1`): `{"schema":"pensum-comparator/exams@1","exams":[{"schema":"pensum-comparator/exam@1","id":"english-placement","programIds":["P-LEMI"],"name":"English placement","grants":[{"code":"IDI0230"}],"source":{"kind":"user"}}]}`. Official exams: `data/uasd/exams.json` (UASD Escuela de Idiomas notice, Oct 2026; source photo in `data/uasd/sources/`) is inlined as `window.PENSUM_EXAMS` and shown read-only in the Exams view (hide per program, edit a copy, restore official). The level-to-course mapping is inferred; confirm with the Escuela de Idiomas. Definitions are `exam@2` (`exam@1` still accepted): `minScore`, `maxScore` (top of the score scale, default 100), `requiresExams`, `sessions`, `fee`, `deadlines`, `contact`, `mappingConfidence`. See `docs/exams.md`.

**Grade record import** (Data menu): free text or tab/CSV/HTML lines such as `CODE<TAB>name<TAB>credits<TAB>term<TAB>grade`; parsers are auto-detected, nothing is saved until you confirm. See `docs/records.md`.

**Pensum import** (Data menu): a raw extract (plain or double-encoded JSON, one program or an array) or a normalized program JSON; imported programs are stored under `pc/v2/programs`. See `docs/programs.md`.

**Sections** (`pensum-comparator/sections@1`). Days: `LU MA MI JU VI SA DO`; times `HH:MM`. A meeting ending exactly when another starts is not a conflict. Bad rows are reported and skipped, never fatal.

```json
{"schema":"pensum-comparator/sections@1","university":"UASD","term":"2027-1",
 "sections":[{"courseCode":"IDI-0230","section":"01","nrc":"12345","professor":"...","campus":"Sede Central",
   "modality":"presencial","capacity":30,
   "meetings":[{"day":"LU","start":"08:00","end":"10:00","room":"..."}]}]}
```

A converter for the real UASD offering will come later.

**Convalidation result** export: `pensum-comparator/convalidation@1` with source, target, passing grade, credits, percentage, convalidated/pending/non-transferring courses, slots and available codes.

**Program data** (`data/<university>/programs.json`, produced by the normalizer): programs with `id, name, school, plan, university` and `courses[]` of `{ code, displayCode, name, ht, hp, credits, semester, kind, prereqRaw, prereq: {groups, all}, equivalents, warnings, slotType? }`. `kind` is `required | elective | elective-slot | thesis`.

## Moving to another browser

Everything you entered (progress of every program, settings, imported pensums, your exams, saved sections) travels in one file:

1. In the old browser: **Data → Export everything** (downloads `pensum-comparator-backup-YYYY-MM-DD.json`).
2. Open `index.html` in the other browser.
3. **Data → Import everything**, choose the file, read the preview, pick **Merge** (default) or **Replace all**, and confirm.

A safety copy of the previous data is stored first; the banner shown after the import has **Restore previous data**. Details: `docs/backup.md`.

## Adding a new program

1. Open any page on `https://app.uasd.edu.do/` in your normal browser (needed for Cloudflare and JS rendering) and allow popups.
2. Open the DevTools console, paste the contents of `scripts/extractors/uasd-pensum.js`, then run:
   ```js
   const raw = await extractUasdPensums(['P-LEMI', 'P-PSIC'], { plan: '000012' });
   copy(JSON.stringify(raw));
   ```
   To discover program codes, open the planesgrado tree page and run `listUasdPrograms()`.
3. Save the clipboard to a file, e.g. `data/uasd/new.json` (plain or double-encoded JSON, one program or an array, both work).
4. Normalize and upsert: `node scripts/normalize.mjs data/uasd/new.json` (default output `data/uasd/programs.json`; options `--out FILE`, `--university UASD`). Existing programs are kept, programs are upserted by `id` and sorted; reruns produce no diff. It prints a per-program summary and exits non-zero (writing nothing) on invalid input.
5. Rebuild the page: `node scripts/build.mjs`.

## Adding a university adapter

University-specific parsing lives in `src/core/adapters/<id>.js`, which calls `PensumCore.registerAdapter({...})`; the build and the CLI pick the file up automatically (no registry edit). An adapter provides:

| Member | Purpose |
| --- | --- |
| `id` | university id, matches the program's `university` field |
| `codeShape` | RegExp for a normalized course code |
| `normalizeCode(raw)` / `displayCode(code)` | code normalization / display form |
| `parsePrereq(raw)` | returns `{ groups: string[][], all: boolean, warnings: string[] }` (CNF: array of OR-groups) |
| `inferSlotType(name)` | slot type for `elective-slot` courses (`language`, `other-department`, `generic`) |
| `mergeUnsatisfiableGroups` | optional; `false` disables the generic repair of prerequisite groups with no course in the program (default on) |

The UASD adapter (`src/core/adapters/uasd.js`) reuses `PensumCore.parsePrereq` so the prerequisite grammar has a single source of truth. The generic `XXX0000` rule ("all required courses and elective slots") works for any 3-letter prefix. See `docs/ARCHITECTURE.md` for the module layout and how to add views and Data actions.
