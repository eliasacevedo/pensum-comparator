# Pensum import / export (T1u)

Files: `src/core/normalize.js` (pure logic), `src/ui/programs.js` (storage + dialogs), `tests/programs.test.mjs`.

## Data actions
- **Import pensum**: paste, choose a file or drop a `.json`. Autodetects plain or double-encoded JSON, one program or an array, raw extract or normalized program. It then runs the shared `parseProgramsInput` (same validate + normalize as `scripts/normalize.mjs`) and shows a preview per program (courses by kind, semesters, credits, warnings). Any validation error blocks the whole import and is listed.
- **Manage programs**: Export JSON (`<id>-plan<plan>.json`), Remove (imported only, confirm, optional "also delete my saved progress"), Restore built-in (when an imported program overrides a built-in).

## Id conflicts
For an id that already exists the preview shows `+added -removed ~changed` course codes and the codes in saved progress that the new program no longer lists ("orphaned"). Choose **Replace**, **Keep both** (new id `<id>~N`, next free suffix; ids that still have saved progress are skipped; this is the default) or **Cancel**. Progress is stored per program id and is never deleted by an import. Built-ins can be overridden, never deleted.

## Storage and boot
Imported programs are stored under `pc/v2/programs` (full normalized programs, each with `source`). `programs.js` publishes built-ins + imported programs (imported wins on equal id) to `window.PENSUM_DATA` when it loads, so the shell starts with them and progress for imported ids survives a reload. Built-ins remain available via `PensumUI.programs.builtins()`. After a change the dialogs call `ctx.setPrograms(PensumUI.programs.merged())`.

`source = { kind: 'builtin'|'imported', extractedAt, plan, sourceUrl, schema: 1 }`; programs without it (from `PENSUM_DATA`) count as built-in. The picker shows `UASD · plan 000012 · extracted 2026-12-03 · imported`.

## Guided extract
The import dialog has a 3-step guide and a "Copy snippet" button (clipboard with select-all fallback). `PensumUI.extractorSnippet` is `scripts/extractors/uasd-pensum.js` verbatim plus a tail (`copyUasdPensums()`) that prompts for program codes, runs the extractor and copies the JSON with `copy()` (DevTools) or `navigator.clipboard`, and returns it.

The snippet is embedded in `src/ui/programs.js` (`EXTRACTOR_LINES`) because the build cannot read the extractor file. When you edit the extractor, re-embed it; `tests/programs.test.mjs` fails ("out of date") until you do. Regenerate by replacing the `EXTRACTOR_LINES` array with `JSON.stringify(line)` of every line of the extractor file.

## Public API (core, `PensumCore`)
`detectInput`, `parseProgramsInput`, `withSource`, `sourceOf`, `describeSource`, `previewSummary`, `diffPrograms`, `uniqueId`, `orphanedCodes` (see the header of `normalize.js`).

## Unsatisfiable prerequisite groups

Some sources split a legacy alternative off its OR group with a comma, for example `BIO0110 / BIO0140 / BIO0170, BIO0180` parses to `[[BIO0110, BIO0140, BIO0170], [BIO0180]]`. When the second code is neither a course of the program nor an equivalent of one, the course could never become available. `normalizeProgram` (src/core/normalize.js, after the program-wide code set is known) merges every AND group with no in-program token into the nearest preceding group as extra OR alternatives (the next group when it is first) and adds a per-course warning, shown as a data note: `Prerequisite group "BIO0180" has no course in this program; treated as an alternative of the previous group`. A group that is the only one is kept and warned about, so a course never silently becomes prerequisite-free. `prereqRaw` is untouched.

The step lives in the generic normalizer, not in an adapter, because the symptom (a code outside the program) is detectable without university syntax and the in-app importer, the CLI and every adapter share it. It is on by default; an adapter sets `mergeUnsatisfiableGroups: false` to opt out. Prerequisites that legitimately point outside the program inside a multi-group string are merged the same way (the data note makes it visible).
