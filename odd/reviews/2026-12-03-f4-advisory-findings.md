# Advisory review findings — F4 (2026-12-03)

APPROVED and acknowledged; non-blocking.

## 36c6162..700c003 — lineage review-9cd88116bcf16cc8

- **WARNING R3-trustedids-shape** (src/core/exams.js:443): The trustedIds input accepts two different shapes. setExamDefs accepts an array and converts it to a Set, and the UI passes an array to it. examLimits(..., { trustedIds }) and isInternalExam(exam, program, trustedIds) use the caller value directly and call .has on it. Passing an array to either one, which is the shape setExamDefs accepts and docs/exams.md describes without a type, throws a TypeError for the first official exam of the program's university. The internal-exempt check then fails instead of applying. No test covers an array passed to examLimits.

- **WARNING R3-unbacked-sheet-claims** (docs/map.md:51-54): The new docs and tests describe three behaviours: a deferred focus that never steals moved focus or targets a detached button, a window-resize listener that swaps the sheet and the side panel, and the related harness support (isConnected detach and window addEventListener). This candidate's src/ui/map.js hunks contain none of that code. The behaviours depend entirely on base code that is not in this candidate. If the base lacks either guard, the new polish tests fail and the docs overstate the behaviour. The candidate does not prove these behaviours itself.

- **SUGGESTION R3-flag-cleared-async** (src/ui/map.js:568-573): The finally block clears vs.sheetFocus as soon as emit returns. If the toggle path re-renders asynchronously, for example after a confirmation step for an unmark with dependents, focus is not restored to the action button. The degradation is safe because focus is never stolen. Consider a test that pins the confirm-then-render path.

- **SUGGESTION R3-navigate-alternating** (src/app.js:137-141): lastFailedView stores only one view. If saves keep failing while the user alternates between two views, every navigation retries the save and re-raises the storage-full banner. That contradicts the new note in docs/ARCHITECTURE.md that a failed save is not retried until another save succeeds. The base single-value memory had the same weakness, so this is not worse.
