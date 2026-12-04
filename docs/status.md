# Status metrics (`src/core/status.js`)

Pure functions on `PensumCore` (no DOM). Every function takes the normalized `program` and either a
`PensumCore.programStatus()` result or a Set/Array of passed codes. `opts.ctx` is the core context
(`ctx.core` in the app); without it a single-program context is built.

## Importance score (weighted)

`programStatus(ctx, programId, passed, {interested})` ranks every course with
`score = #required/thesis descendants + w x #plain elective descendants + 1 x #starred elective descendants`
(descendants: the transitive set over the importance edges; each descendant counts by its own kind;
slot placeholders never count). `w = clamp(remaining / available, 0, 1)`: `remaining` = credits missing
in slots filled by program electives (`language`, `generic`), `available` = credits of program
electives not yet passed (equivalent electives once); 0 when either is 0. Result fields:
`status.weight = {w, remaining, available}`, `status.interested` (normalized, sorted), and per row
`score`, `tier` (nearest-rank P85/P50 over the weighted scores > 0, 0 = terminal), `children` and
`unlocks = {required, electives, starred}` (starred electives are not in `electives`).
`describeUnlocks(unlocks, withNoun)` renders `"5 + 3 optativas"`. `recommendNextTerm` re-ranks with its
`opts.interested` when it differs from the status.

## criticalPath(program, passed|status, opts) -> `{length, courses}`

Longest chain of not-yet-passed courses. Nodes are non-elective, non-thesis courses not passed (electives never lengthen the path: it measures
required progress, and elective credit only reaches `semestersLeft` through the slot credits).
Edges are the importance edges (prerequisite token -> course through equivalence, same program).
Groups already satisfied by a passed course add no edge. The thesis (`all` rule) is never an edge;
if not passed it is appended as the final step. `length` is the minimum number of semesters the
chains still need (a course whose prerequisites are all passed counts 1). `courses` is ordered
prerequisite first. Ties: higher (weighted) importance score, then semester, then code.
Limitation: for an unsatisfied OR group every unpassed alternative is an edge, so `length` is an
upper bound when alternatives have different depths.

## semestersLeft(program, passed|status, {creditCap = 18, ctx}) -> `{byChain, byCredits, estimate}`

`byChain` = critical path length; `byCredits` = ceil((credits.total - credits.passed) / cap), where
remaining covers required courses and unfilled elective slots; `estimate` = max of both.

## recommendNextTerm(program, passed|status, {creditCap = 18, interested = [], ctx}) -> `{items, credits, cap, skipped}`

Greedy over AVAILABLE non-elective courses, ordered by tier (critical > high > medium > terminal),
weighted score desc, interested first, credits desc, semester asc, code. A course that would
exceed the cap is skipped and smaller ones are still tried. Unfilled elective slots are appended as
placeholder items sized `min(open credits, room left)`. A missing, non-numeric or negative `creditCap` (also 0, NaN) falls back to 18. Courses whose own credits are missing or not a non-negative number are never recommended and are listed in `skipped`, so the cap cannot be bypassed.
Item: `{code, name, credits, reason, tier, score, interested}` or, for slots,
`{code, name, credits, reason, placeholder: true, slotType}`. Specific elective courses are never
recommended directly. Interest only breaks ties inside the same tier and score.

## averageGrade(program, doc, {ctx?, creditsByCode?}) -> object | null

Credit-weighted average (0-100) over graded entries whose `via` is not `convalidated` or `exam`
(no `via` counts as `passed`). Only the final attempt per code counts: the best passing attempt
(higher grade, then later term); if the course was never passed, the latest attempt (later term,
then higher grade). Entries without a valid 0-100 grade, or flagged `invalid`, are skipped.
Credits come from the program (code or equivalent), then `creditsByCode`, then `ctx.courseInfo`,
else 3 (reported in `assumedCredits`). Returns `null` when nothing is graded, otherwise
`{weighted, simple, count, credits, assumedCredits, excluded: {via, invalid, ungraded}, indexPending}`. A course with an explicit 0 credits carries no weight (and is not reported as assumed); when every graded course has 0 credits, `weighted` equals `simple`.

### 4-point index (pending)

The UASD index scale is unverified, so nothing is converted. `PensumCore.indexPending` is `true`;
`registerGradeScale({id, toPoints(grade)})`, `getGradeScale(id)`, `listGradeScales()` and
`isIndexPending()` (false once a scale is registered) let the UI add it later. The registry is module-global (one per loaded core): registering a scale changes `indexPending` for every caller, and `unregisterGradeScale(id)` removes it (tests must clean up).

## progressSummary(program, status, doc, {ctx, creditCap, parseWarnings, creditsByCode}) -> object

```
credits:   {passed, inPlan, remaining, total, pct}      pct: one decimal; inPlan: planned, unpassed, once per course
semesters: {completed, total, list: [{semester, passed, total, done}]}   required courses only
average, criticalPath, semestersLeft, nextTerm          as above (nextTerm uses doc.interested)
slots:     {filled, total, pending: [{code, slotType, open}]}
warnings:  {parse, assumedCredits, invalidGrades, orphaned, count}
```

All outputs are deterministic and independent of the order of input codes or entries.
