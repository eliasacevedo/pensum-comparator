# Advisory review findings — G2 (2026-12-03)

All APPROVED and acknowledged; non-blocking follow-ups.

## 5c81fb2 T6u — lineage review-4982fb273091774b

- **WARNING R3-exam-limits-unproved** (src/ui/dashboard.js:210-211): warningsCard reads examLimits through `ctx.C` and passes `ctx.core`. gradeCard instead reads `root.PensumCore` directly. If the shell context does not expose `C`, the guard skips the call without any error, and the try/catch would also hide a wrong call signature. Either way, the Exam limits group can never render. docs/dashboard.md promises this group, but no rendered-view test produces an exam-limit warning. Only the pure warningGroups helper is tested, so the integration path is unproved and a regression would go unnoticed.

- **SUGGESTION R3-sample-completed-unguarded** (src/ui/dashboard.js:231): The sample-progress handler calls `d.completed.filter` without checking that `completed` exists. The empty state appears precisely when completed is empty or missing, and render guards that case with `(doc && doc.completed) || []`. If completed is missing, clicking the sample button after confirming throws inside ctx.update and nothing is written.

- **SUGGESTION R3-weak-sample-assertion** (tests/dashboard.test.mjs:121): The test asserts `/80/` against the whole rendered text. That pattern also matches unrelated numbers such as credit totals containing 80 or 180, so it does not prove that the Average grade card shows 80. Assert on the grade card's own text, for example by matching 'Average grade' followed by 80 within that section.

- **SUGGESTION R3-navigate-map-unproved** (tests/dashboard.test.mjs:131-132): The 'Go to the Map' test only asserts that the view stays 'overview'. That outcome is the same whether the handler calls ctx.navigate('map') or does nothing, so the button's behavior is not observably proved. Spy on ctx.navigate or register a stub map view and assert that state.view becomes 'map'.

## bbb14c4 T7u — lineage review-899ec542ca39e2cb

- **WARNING R3-undo-missing-doc-throws** (src/ui/marker.js:176): undo() and redo() can throw when the current program has no doc. JavaScript evaluates the argument clone(s.last.get(id) || docs(s)[id]) before the history's empty-stack check runs. When store.current points at a program with no loaded doc (for example null before a program is chosen), clone(undefined) calls JSON.parse(undefined), which throws a SyntaxError. A Ctrl/Cmd+Z or Ctrl+Y press then throws out of the document keydown listener instead of returning false. The same pattern is at src/ui/marker.js:185. No test covers undo or redo without a current doc.

- **WARNING R3-toggle-equivalent-not-unmarked** (src/ui/marker.js:296): The toggle's unmark branch only runs when an entry with the exact code exists (entryOf compares e.code === code). Suppose a course is shown as passed only because an equivalent course is in doc.completed. examCredit returns null because an equivalent entry exists, entryOf finds nothing, and the click falls through to markNow, which adds a new entry instead of unmarking. This contradicts docs/marker.md:21, which says passed -> none removes the entry and its equivalents. No test exercises equivalent codes.

## 1918ff3 T5u — lineage review-5d5d928d75fa0fd0

- **WARNING R3-blur-focus-steal** (src/ui/map.js:366-370): The onblur handler only clears focusInside and vs.hasFocus when the grid is still connected after a setTimeout(0). If focus leaves a card because the user clicks something that synchronously replaces the map, such as switching views, the grid is already detached when the timeout runs. The flag is never cleared, so vs.hasFocus stays true in the persisted view state. The next map render then calls focus() on the roving card, which steals focus from wherever the user is. No test covers the blur path or that focus is not restored after a real blur. The fake DOM has no activeElement, and the focus-survival test only fires the focus listener.

- **SUGGESTION R3-style-once-unproved** (tests/map.test.mjs:216): The 'style injected once' assertion does not exercise the dedupe branch. Each mount creates a fresh fakeDom whose head starts empty. The fake document also has no querySelector, so the duplicate-style guard in injectStyle is skipped entirely. A regression that injects a style element on every render would still pass. Re-rendering into the same dom, with a querySelector stub, would make the assertion meaningful.

## a86ea4f..3d405d8 F2 — lineage review-4842ab7dc21ec811

- **WARNING R3-001** (src/ui/exams.js:41): load() writes a new raw copy under the exams key plus an '.invalid-' timestamp suffix every time it runs while the stored definitions are invalid. The stored key is only rewritten by save(), which runs only when the user edits or imports. On every page boot with the same invalid text, another full copy is added. These copies accumulate without bound and push browser storage toward its quota, and a full store is what the store module's storage-full path is meant to prevent. Before writing, it should check whether an identical copy already exists, or it should write the copy only once per distinct text. The tests call load() repeatedly but only check that at least one copy exists, so this accumulation is not covered.

- **WARNING R3-002** (src/core/status.js:159-161): recommendNextTerm uses Number() on course credits, so null credits and empty-string credits become 0. These pass the finite and non-negative check, so such courses are recommended as 0-credit items instead of being added to `skipped`. This contradicts docs/status.md, which says courses with missing credits are never recommended. The new test only covers undefined, a non-numeric string, and a negative value, so the documented behavior for null and empty credits is unproved.

## 6e83f80 G2 integration — lineage review-7e7a77c311d400f8

- **WARNING R3-dashboard-conditional-assert** (tests/dashboard.test.mjs:131): The 'Go to the Map' check now picks its expected value from whatever views are registered at runtime ('map' if a Map view exists, otherwise 'overview'). That means it passes whether the button reaches the Map or the shell silently falls back. This candidate now registers a Map view and adds the dashboard-to-map flow, so the test should expect 'map' and fail if navigation goes anywhere else.

- **WARNING R3-marker-attach-unproved** (tests/build.test.mjs:530-539): The test is titled 'the marker is attached explicitly by the shell before the first render', but it would still pass without the new shell line. The code comment says the marker also attaches itself, and the attach assertion only checks the return value is not false. Nothing here proves the explicit attach in src/app.js happens, or that it happens before the first render.

- **SUGGESTION R3-showcritical-integration** (src/ui/map.js:320-328): The map:showCriticalPath listener is only added the first time the Map renders, so it depends on the event arriving after ctx.navigate('map') has rendered synchronously. The new map test uses a stubbed ctx.on and ctx.render, and no test drives the real flow (dashboard 'Show on map', then the real ctx, then the Map showing the critical path). If that ordering changes, or the event fires before the Map has ever rendered, the event would be dropped silently and no test would catch it.

- **SUGGESTION R3-navigate-persist-failure** (src/app.js:133): navigate() now reads and writes settings storage before it calls render(). If saving fails, for example when storage is full, nothing tests whether navigation still renders or whether every later navigate retries the write and re-raises the 'storage full' banner. Add a test that boots with a failing storage and checks navigation still updates the view.

## ddf99e3 official exams — lineage review-27510c5efe44b478

- **WARNING R3-levelrule-not-clearable** (src/ui/exams.js:304): Regression: the edit form now spreads the stored definition into the saved definition so that sessions, fee and chain survive an edit. That spread also carries the old levelRule, and levelRule is only reassigned when the bands textarea parses to at least one band. If a user clears the bands while editing an existing exam, the old score bands are silently kept and keep deciding grants. Before this change, clearing the bands removed them. No test covers the form save path, so this behavior is unproved.

- **WARNING R3-requirements-hidden** (src/ui/exams.js:216-218): The card used to always show requirements. Now they appear only through official(e), which needs kind official, minScore, fee or sessions, or through the sessionsOnly branch. A non-official exam that has contact, deadlines or eligibility notes but none of those other fields matches neither branch. This applies to imported exam@2 user definitions, and its requirements text is no longer rendered at all. A user exam that has a minScore gets its own requirements shown under the heading 'Requirements (from the official notice)', which mislabels them as official. No UI render test covers this.

- **SUGGESTION R3-score-scale-hardcoded** (src/ui/exams.js:146): The pass form rejects any score outside 0-100 whenever minScore is set, and also sets the input max to 100. The core validator accepts any minScore of at least 0. A user-defined exam with a minScore above 100, or one on a different scale, therefore can never be recorded as passed with a score through the UI. Consider validating minScore against the same range, or deriving the bound from the exam.
