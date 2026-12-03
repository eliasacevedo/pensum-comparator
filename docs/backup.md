# Full backup (Export everything / Import everything)

File: `src/ui/backup.js` (`PensumUI.backup`). Tests: `tests/backup.test.mjs`. Store support: `docs/store.md`.

Goal: move everything from one browser to another in one step.

## File format
`{ schema: 'pensum-comparator/backup@1', app: 'pensum-comparator', exportedAt, ...store.exportAll() }`

| Field | Content |
|---|---|
| `progress` | `{ <programId>: progress doc }` for every program |
| `settings` | `pc/v2/settings` |
| `programs` | imported pensums (`pc/v2/programs`) |
| `exams` | user exam definitions (`pc/v2/exams`) |
| `examsHidden` | hidden official exams (`pc/v2/exams.hidden`) |
| `sections` | `pensum-comparator/sections@1` |

Not exported: built-in pensums and official exams (they ship in the HTML), `.corrupt-` / `.future-` / `.invalid-` / `.v1-backup` copies, `pc/v2/migration-pending`, and the import snapshots / notice (`pc/v2/backup.*`).
The envelope's `schema` replaces the `schema: 2` of `exportAll()`; the inner `kind: 'pensum-comparator/backup'` stays, so a raw `exportAll()` object (`schema: 2` + that `kind`) is also accepted on import.

## Import
1. **Validate.** Accepts the envelope or a raw `exportAll()` object. Anything else is rejected with a specific message (not JSON, not an object, a single progress file, an exam definitions file, a different backup version, no `schema`). Unknown keys only warn. **Program ids** in `progress` must match `/^[A-Za-z0-9][A-Za-z0-9._~-]{0,63}$/` and must not contain a reserved safety-copy marker (`.corrupt-`, `.future-`, `.invalid-`, `.v1-backup`, `backup.pre-import-`; `store.isValidProgramId`): invalid ids are skipped, never turned into storage keys, and listed in the preview as **Rejected**. Unreadable parts (a damaged progress doc, invalid exam definitions, a non-list of pensums) are skipped with a warning; the rest imports.
2. **Preview.** What the file holds ("Progress: P-LEMI (24 courses), P-PSIC (6 courses); Imported pensums: 1; Your exams: 2; Sections: yes; Settings: yes"), a per-program comparison ("P-LEMI: current 10 courses -> backup 24 (after merge: 24 courses)"), conflicts and notes, and **Download current data first**. In Replace mode the preview also names everything that will be deleted: progress only present here, progress written by a newer app version ("kept in the safety copy"), and any other managed key the backup lacks (settings, imported pensums, your exams, hidden official exams, saved sections).
3. **Mode.**
   - **Merge** (default): progress docs are merged per program with `PensumCore.mergeProgress` (higher grade wins, passing beats failing, `interested` and `exams` unioned, plan sections from the backup win). Imported pensums and user exams are merged by `id`, settings and sections kept: the current ones win unless **prefer the backup** is ticked. Hidden official exams are unioned. A progress doc written by a newer app version is never overwritten. Docs that do not change are not rewritten.
   - **Replace all**: after an explicit confirm step, every managed key is removed and the backup is written (settings the backup does not carry fall back to defaults).

## Safety
- Before anything is removed the current state is stored raw as `pc/v2/backup.pre-import-<ts>` (the latest 2 are kept; never exported). If that copy cannot be stored (quota) nothing is imported **and nothing is restored**: Restore shows "Not enough space to keep a safety copy ... Download your current data first" with a **Download current data** button.
- The final state is computed in memory first (a key -> text map). A pre-flight checks that every value is text and that a probe write as large as the net growth fits, so a hopeless commit is refused before any key is removed. The commit then removes and writes key by key; any storage error rolls every touched key back from the **in-memory copy** of the state before the operation (it does not depend on a second storage snapshot succeeding). Applies to import (Merge and Replace) and to Restore: after a failure the data equals the data before. The error banner says so; if even the rollback is refused, it says that instead.
- `pc/v2/backup.notice` remembers the last import; on the next boot the shell shows **"Imported backup from <date>."** with **Restore previous data** (confirm, then the snapshot is put back; the state being replaced is snapshotted first, and the snapshot being restored is never pruned by that step) and Dismiss. That is the undo of the whole multi-program operation.

## Why a controlled reload
After a successful import (or restore) the page calls `location.reload()` once everything is persisted. Choice: far simpler and more robust than refreshing every module (program registry and `ctx.core`, exam definitions in `PensumCore.setExamDefs`, per-view state, settings, theme) in place, and it makes the marker's per-program undo history start clean (it is memory only), so Ctrl+Z cannot fight the restore. The banner survives the reload through `pc/v2/backup.notice`. `PensumUI.backup.configure({reload})` replaces the reload in tests.

## API
`build()`, `parse(input) -> {ok, error | backup, warnings}`, `plan(input, {mode, preferBackup})` (pure), `apply(input, {mode, preferBackup}) -> {ok, error?, snapshotKey?, plan?}` (does not reload), `restore(snapshotKey)`, `snapshots()`, `attach(ctx)` (called by the shell before the first render), `configure({reload})`.
The shell banner API gained `actions: [{label, run}]` and `onDismiss` for this.
