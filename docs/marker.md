# Marker, undo/redo (T7u)

`src/ui/marker.js` owns every progress-marking interaction. It listens to events from the map and edits
progress only through `ctx.update`.

## Events it handles

| Event (emitted by the map) | Payload | Action |
| --- | --- | --- |
| `course:activate` | `{code, intent:'toggle'}` | toggle passed |
| `course:activate` | `{code, intent:'details', anchor?}` | open the details popover |
| `course:activate` | `intent:'select'` | ignored |
| `semester:menu` | `{semester, codes, anchor?}` | menu: Mark semester passed (confirm "Mark N courses as passed?") / Unmark semester |

`anchor` may be an element or a rect (`{left, top, bottom}` / `{x, y}`); without it the course card
`[data-code]` is used, then the viewport centre.

## Toggle rules

- none -> passed writes `{code, via:'passed', source:'manual'}`; passed -> none removes the entry (and its equivalents).
- Credited only by an exam (in `ctx.passed()` but not in `doc.completed`): no change, toast
  "Credited by exam NAME - unmark the exam in Exams".
- Blocked (missing prerequisites): shake (skipped under `prefers-reduced-motion`) and a toast naming the
  missing courses with a "Mark anyway" action.

## Details popover

Grade (0-100, empty = no grade), term, "Convalidated" (sets `via:'convalidated'`, drops the grade,
disables the grade field), Save / Cancel. Saving a course that is not marked marks it. `role="dialog"`,
focus trap, Esc and Cancel close and return focus to the card, Enter in a text field saves.

## Undo / redo

Docs are created lazily by the views, so the marker baselines every doc on attach and on each `render` event: the first
edit of a fresh session is undoable and shows its toast. `undo()` / `redo()` return `false` (never throw) when the current
program has no doc. Toggling a course that is passed only through an equivalent unmarks that equivalent entry.

- On every `ctx.on('change')` each loaded progress doc is compared (ignoring `updatedAt`) with the last
  snapshot; if it differs the previous snapshot goes on that program's undo stack and redo is cleared. So
  imports (grade record, pensum, exams, progress file) are undoable without touching those modules.
- 50 steps per program, memory only (never persisted). Switching program switches stacks.
- Undo/redo call `ctx.update(state => state.store.docs[id] = snapshot)` with history recording suppressed.
- Keys: Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z and Ctrl+Y redo; ignored while an input, textarea or select has focus.
- Toasts (`aria-live="polite"` region appended to `body`, so it survives re-renders) with an Undo button
  follow each marker action and any external change touching 2 or more entries ("Changed 7 courses").

## API

`PensumUI.marker = { attach(ctx), detach(), undo(), redo(), canUndo(), canRedo(), createHistory(limit),
formatMissing(groups, missingAll, nameOf), docFingerprint(doc), changedCodes(a, b) }`.

`attach` is idempotent. The module attaches itself on the next tick after load to `PensumApp.ctx` (published
by `app.js`); the shell may instead call `PensumUI.marker.attach(ctx)` right before its first `render()`.

## Known limits

- History snapshots whole docs, so undo reverts everything that changed in the doc since the previous step.
- A doc first seen mid-session (program imported, then edited in the same change) only gets a baseline.
