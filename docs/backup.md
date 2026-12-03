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
1. **Validate.** Accepts the envelope or a raw `exportAll()` object. Anything else is rejected with a specific message (not JSON, not an object, a single progress file, an exam definitions file, a different backup version, no `schema`). Unknown keys only warn. Unreadable parts (a damaged progress doc, invalid exam definitions, a non-list of pensums) are skipped with a warning; the rest imports.
2. **Preview.** What the file holds ("Progress: P-LEMI (24 courses), P-PSIC (6 courses); Imported pensums: 1; Your exams: 2; Sections: yes; Settings: yes"), a per-program comparison ("P-LEMI: current 10 courses -> backup 24 (after merge: 24 courses)"), conflicts and notes, and **Download current data first**.
3. **Mode.**
   - **Merge** (default): progress docs are merged per program with `PensumCore.mergeProgress` (higher grade wins, passing beats failing, `interested` and `exams` unioned, plan sections from the backup win). Imported pensums and user exams are merged by `id`, settings and sections kept: the current ones win unless **prefer the backup** is ticked. Hidden official exams are unioned. A progress doc written by a newer app version is never overwritten. Docs that do not change are not rewritten.
   - **Replace all**: after an explicit confirm step, every managed key is removed and the backup is written (settings the backup does not carry fall back to defaults).

## Safety
- Before anything is written the current state is stored raw as `pc/v2/backup.pre-import-<ts>` (the latest 2 are kept; never exported). If that copy cannot be stored (quota) nothing is imported.
- The final state is computed in memory first (a key -> text map), then committed key by key. Any storage error puts the snapshot back and drops it: nothing is ever partially applied. The error banner says so.
- `pc/v2/backup.notice` remembers the last import; on the next boot the shell shows **"Imported backup from <date>."** with **Restore previous data** (confirm, then the snapshot is put back; the state being replaced is snapshotted first) and Dismiss. That is the undo of the whole multi-program operation.

## Why a controlled reload
After a successful import (or restore) the page calls `location.reload()` once everything is persisted. Choice: far simpler and more robust than refreshing every module (program registry and `ctx.core`, exam definitions in `PensumCore.setExamDefs`, per-view state, settings, theme) in place, and it makes the marker's per-program undo history start clean (it is memory only), so Ctrl+Z cannot fight the restore. The banner survives the reload through `pc/v2/backup.notice`. `PensumUI.backup.configure({reload})` replaces the reload in tests.

## API
`build()`, `parse(input) -> {ok, error | backup, warnings}`, `plan(input, {mode, preferBackup})` (pure), `apply(input, {mode, preferBackup}) -> {ok, error?, snapshotKey?, plan?}` (does not reload), `restore(snapshotKey)`, `snapshots()`, `attach(ctx)` (called by the shell before the first render), `configure({reload})`.
The shell banner API gained `actions: [{label, run}]` and `onDismiss` for this.
