# Store (v2 persistence) and migration

Files: `src/ui/store.js` (`PensumUI.store`), `src/core/migrate.js` (`PensumCore.migrate`).

## Keys
| Key | Content |
|---|---|
| `pc/v2/settings` | `{schema:2, passingGrade, creditCap=18, theme:'auto'\|'light'\|'dark', currentProgram, lastView?, onboardingDone?, migratedAt?}` |
| `pc/v2/progress/<programId>` | `{schema:2, programId, completed[], plan, interested[], exams[], updatedAt}` (+ `university`, `passingGrade` kept per doc) |
| `pc/v2/programs` | owned by the programs module; only copied by `exportAll`/`importAll` |
| `pensum-comparator/sections@1` | unchanged |
| `<key>.v1-backup` | the v1 store, kept for one release |
| `<key>.corrupt-<ts>`, `<key>.future-<ts>` | raw copies of unreadable / newer-schema data |

Entry: `{code, grade?, term?, via:'passed'|'convalidated'|'exam', source?:'manual'|'record'|'exam', invalid?, rawGrade?}`. Missing `via` migrates to `'passed'`.
Exam: `{examId, passedAt?, score?}` (persisted and round-tripped only).

## migrate
`PensumCore.migrate(doc)` is pure: v1 progress doc -> v2 doc, v1 store `{current, docs}` -> bundle `{schema:2, settings, progress}`, v2 -> same object (idempotent), anything else (future schema, junk) -> same object. `PensumCore.migrateInfo(doc)` returns `{doc, kind, migrated, warning}`; `kind:'unsupported'` carries the warning.

## Safety
- `load()` never throws. Corrupt JSON/shape: raw kept under `.corrupt-<ts>`, defaults used, a problem string returned (the shell shows its banner).
- Newer-schema docs are never touched on load; before being overwritten (by any write path, whether or not this session read them) they are copied to `.future-<ts>`; an unreadable value is copied to `.corrupt-<ts>` first.
- Quota errors: writes return `false`, nothing throws, and the notifier (`setNotifier(fn)`) receives `{id:'storage-full', kind:'bad', text:'Storage full — export your progress'}`.
- The v1 migration runs while the old key exists and no settings key does (or after a failed run, recorded in `pc/v2/migration-pending`). It is retried on the next load, never overwrites docs already stored under a v2 key, and renames the old key to `.v1-backup` only after all v2 writes succeeded.
- Docs of programs not in the context (e.g. imported programs not loaded yet) stay in storage and raise no banner.

## API
Shell-compatible: `load(core, firstId)`, `save(store)`, `backupCorrupt`, `loadSections`, `saveSections`, `clear`.
v2: `loadSettings()`, `saveSettings(patch)`, `loadProgress(id)` (v2 doc or null), `saveProgress(doc)`, `listProgressIds()`, `exportAll()`, `importAll(objOrJson) -> {ok, imported, problems}`, `setNotifier(fn)`, `lastProblems`.
`save(store)` skips unchanged docs, stamps `updatedAt` on change, and keeps `exams` already in storage when the shell's doc has none or has not changed its exams since `load()`/the last `save()` (so exams written by another module in between are not clobbered). Docs that are not objects are skipped.
