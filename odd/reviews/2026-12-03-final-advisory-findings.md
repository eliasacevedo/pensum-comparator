# Advisory review findings — F3 + T8u (2026-12-03)

All APPROVED and acknowledged; non-blocking follow-ups.

## c94bee6..4bf6f29 F3 — lineage review-087aefc3d95e616b

- **WARNING R3-001** (src/core/exams.js:413-414): isInternalExam exempts any definition whose source.kind is 'official' and whose university matches the program. That label is not trustworthy. In the exam form, only built-in ids are demoted from 'official' to 'user', so a user-created or imported definition can mark itself 'official' and silently bypass the 49% cap. No test covers a user-authored definition with source.kind 'official'.

- **WARNING R3-002** (src/core/exams.js:411): INTERNAL_EXEMPT_NOTE hardcodes 'UASD'. isInternalExam, however, matches any university that equals the program's university. A non-UASD program with its own official exams would therefore show a note naming the wrong university.

- **WARNING R3-003** (src/app.js:136-138): lastViewTried is updated whether the save fails or succeeds. If settings are later replaced so that lastView differs (for example by importAll or a settings reset), navigating again to the same view will not persist it until the user visits a different view first. The retry suppression was meant for failures only, but it also suppresses writes after a success. The navigate test only exercises the failing path.

- **SUGGESTION R3-004** (src/ui/dashboard.js:210): The new fallback to root.PensumCore when ctx.C is missing is not exercised by any test. The integration test asserts that ctx.C equals PensumCore, which means it always takes the primary branch. The behavior the change adds is therefore unproved.

## 504de42 mobile sheet — lineage review-824813de958d37b9

- **WARNING R3-untested-focus-retention** (src/ui/map.js:638-644): No test covers the rule that focus stays on the Mark passed button after a re-render, even though docs/map.md promises it. The deferred focus path (requestAnimationFrame or setTimeout, the isConnected check, the focusIsFree guard) never runs in tests. The resize listener's new panelCurrent() call, which switches between the sheet and the side panel when the viewport crosses the breakpoint, is also untested. Both behaviors are new in this candidate and remain unproved.

- **WARNING R3-stale-sheetfocus** (src/ui/map.js:561): vs.sheetFocus is set to 'mark' before the toggle is emitted, and it is only cleared on the next render(). If the toggle does not trigger a re-render (for example, the host refuses or ignores it), the flag lingers. The next unrelated render with the sheet open on mobile will then move focus to the Mark passed button without the user asking for it.

- **WARNING R3-tab-trap-nonmodal** (src/ui/map.js:517): While the sheet is open on mobile, Tab is trapped inside it, but the sheet is described as non-modal and docs/map.md says 'the map stays usable'. Keyboard and switch users on narrow viewports cannot Tab back to the map without closing the sheet first. The code and the documented contract disagree, and no test covers the trap.

- **SUGGESTION R3-card-toggle-closes-sheet** (src/ui/map.js:450): vs.sheetOpen is now recomputed on every select(). The card's existing toggle-state click path calls select() without opts.sheet, so on mobile tapping a card's toggle control while the sheet is open closes the sheet. This side effect is not documented or tested.

- **SUGGESTION R3-stale-labelledby** (src/ui/map.js:535-538): When the panel closes, renderPanel returns early without removing aria-labelledby. The aside then still points at an id whose heading has been removed. Name computation falls back to aria-label, so the effect is small, but the attribute is stale.

- **SUGGESTION R3-fixed-title-id** (src/ui/map.js:539): The heading id is the fixed string 'pm-sheet-title'. If two map views are rendered into the same document, the ids collide and aria-labelledby can resolve to the wrong heading.

- **SUGGESTION R3-vacuous-motion-assert** (tests/map.test.mjs:501): The test title says the sheet respects reduced motion, but the assertion only matches a prefers-reduced-motion string that already existed in the base. It proves nothing about the sheet's swipe transform.

## e3c53ef onboarding — lineage review-ca400791fccd582d

- **WARNING R3-dismiss-save-throw** (src/ui/dashboard.js:267-271): The dismiss handler is not guarded. If UI.store.saveSettings throws (for example on a localStorage quota or security error), ctx.render() is never reached, so the onboarding card stays on screen after the user clicks 'Got it, hide this'. The session flag onboardingHidden is set first, so the card only disappears on some later unrelated render. The docs claim it 'hides it for the session even if the save fails', which only holds if saveSettings fails silently. Wrap the save in try/catch, or call render in a finally block.

- **WARNING R3-settings-partial-save** (src/ui/dashboard.js:269): saveSettings is called with only { onboardingDone: true }. If saveSettings replaces the stored settings object instead of merging into it, dismissing onboarding wipes every other persisted setting. The candidate does not show saveSettings merge semantics, and no test proves the other settings are preserved.

- **SUGGESTION R3-isfirstrun-doc-sideeffects** (src/ui/dashboard.js:257-259): isFirstRun runs on every Overview render and calls ctx.doc(id) for every saved progress id. If ctx.doc lazily loads, parses or creates docs, this either materializes docs for every saved program or costs O(programs) storage reads on each render. Any exception falls back to false and silently suppresses onboarding. Prefer a read-only probe of saved progress, or short-circuit before loading when settings already exist.

- **WARNING R3-missing-tests** (src/ui/dashboard.js:303): isFirstRun is exported as a pure helper, but the candidate adds no tests. Several branches are left unproved: the onboardingDone setting, the session onboardingHidden flag, progress found only in a saved but unloaded program, each hasProgress field (completed, exams, interested, plan.sections), and the catch-to-false path. The render integration, where the card appears and the dismiss handler hides it, is also unproved.

## 2020074 a11y — lineage review-f185f3d5d421f25b

- **WARNING R3-internal-exam-cap-unproved** (index.html:1445-1452): The candidate now drops official internal exams from the 49% external-convalidation cap and emits an 'internal-exempt' info note. No test in this candidate exercises examLimits, isInternalExam or that note. Nothing here shows that validated or merged official definitions keep a `university` field. isInternalExam compares exam.university with program.university, so if validateExam drops that field the exemption silently never applies. If the case-insensitive match is too broad, user exams could escape the cap. Add a core-level test: an official exam with the same university is excluded and produces the info note. A user exam and an official exam from another university still count toward the cap.

- **WARNING R3-generated-only-behavior** (index.html:1135-1137): Several behavior changes appear only in the generated index.html. Their authored sources (core exams, store, dashboard, map, marker) are not among the changed paths. The changes are: maxScore validation, isInternalExam, missing-credit skipping in recommendations, onboardingDone in cleanSettings, onboarding card, mobile sheet and marker baselining. This candidate cannot show that rebuilding from src reproduces them. Some also lack tests here, such as maxScore bounds and rejection of null, empty or boolean credits. A rebuild could silently revert them, or they may already exist in base sources. Confirm that the build output matches src and add direct assertions for maxScore validation and credit skipping.

- **WARNING R3-equivalent-unmark-unproved** (index.html:5219): Toggling now treats a course as marked when an equivalent entry exists (entryOrEquivalent), then calls C.setPassed(doc, core, code, false) with the course's own code. The candidate shows neither a change to setPassed nor a test of this path. If setPassed only removes exact-code entries, the user gets an 'Unmarked X' toast while the course stays passed through its equivalent. The semester menu's 'marked' list has the same dependency. docs/marker.md asserts the equivalent is unmarked, but nothing in the candidate proves it.

- **SUGGESTION R3-sheet-gestures-untested** (index.html:4731-4751): The bottom sheet's swipe-to-close (70px threshold, scrollTop gate, touchcancel reset) and its Tab trap are new stateful input paths. The only mobile test checks tap, Mark passed, focus and Esc, so a regression in the swipe threshold or trap would go unnoticed. A cheap test would dispatch touchstart, touchmove and touchend through the harness listeners and assert the sheet closes past the threshold and stays open below it.

- **SUGGESTION R3-audit-coverage-overclaim** (tests/polish.test.mjs:163): The test comment says the open semester popover is audited, and docs/a11y.md says every dialog is walked. The test only audits the exam form and a selected map card on desktop. The marker popover and the mobile sheet (role=dialog) never go through auditNames, so those claims are unproved.

- **SUGGESTION R3-aria-controls-dangling** (src/app.js:226): Every tab sets aria-controls to its panel id, but render only mounts the current view's tabpanel. Non-selected tabs therefore reference ids that are not in the DOM, and auditNames would not catch this. Either set aria-controls only on the selected tab, or test that referenced ids resolve.
