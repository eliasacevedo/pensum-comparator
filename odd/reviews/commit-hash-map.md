# Commit hash map (author-email rewrite, 2026-12-03)

History was rewritten before publishing to change the author email. Hashes cited in odd/** refer to the OLD commits; this table maps old -> new (same content, same order).

| old | new | subject |
|---|---|---|
| d10c55d | 9509a26 | chore: scaffold pensum comparator with extracted UASD pensum data |
| ec407b6 | 9466f8f | feat(data): normalize UASD pensum extract with parsed prerequisites |
| 9dafcd3 | 0f663fb | feat(core): add pure pensum logic with tests |
| 46b67e6 | 70602a2 | refactor(data): generic pensum normalizer with adapters and browser extractor |
| aa92f7e | a290459 | feat(ui): add single-page app and build script |
| fc109d1 | e3048c6 | docs: document domain rules, data formats and build |
| 5f37841 | 3c9c360 | docs(odd): record review outcomes, advisory findings and next tasks |
| c659129 | 027bb58 | docs(odd): add accepted UX redesign and task breakdown |
| 566073c | fd7f7d7 | fix(scripts): harden normalizer CLI and extractor row parsing |
| e9189af | 1f7cf09 | fix(core,ui): fail closed on invalid grades and credit each source once |
| 4102c17 | c058ab2 | refactor: split core and ui into modules |
| 1dc8440 | 692632f | docs(odd): record G0 completion (F1, T0) |
| 565215f | 9986ad2 | feat(core): add status metrics (critical path, next term, average) |
| 4843f14 | e7e52c4 | merge: T4u status metrics |
| bd5e467 | bf73a45 | feat(store): v2 persistence, v1 migration and storage safety |
| 0addba8 | 0b159ee | feat(programs): in-app pensum import, manage programs and guided extract |
| 163cbc6 | fa40910 | chore: ignore agent worktrees directory |
| 920ca41 | 1f36fa9 | merge: T3u v2 store and migration |
| 431b74a | 3a7dc3b | merge: T1u pensum import/export |
| 06258a0 | 309894f | feat(records): grade-record importer with pluggable parsers, matching and merge policy |
| be997fe | f5483a2 | merge: T2u grade-record importer |
| 46e482b | 00ec3a8 | feat(exams): add user-defined convalidation exams (core, view, import/export) |
| c241e1a | ee075c4 | merge: T9u convalidation exams |
| f49f199 | 08a6df1 | fix(core): fail closed on all-token OR groups and match credits with a maximum matching |
| 85759fb | 887b5ec | feat(core): keep exam records and entry fields through parse, merge and the v2 store |
| 5a95c72 | eb280c1 | feat(app): wire exams, imported programs and store v2 into the shell |
| 7752fc6 | 8998bec | test(normalize): assert that importing the CLI module leaves the data files untouched |
| bb575ce | 517c6fa | build: regenerate index.html |
| d92e61b | d5bff24 | docs: document G1 integration (ctx helpers, exams hook, store v2 keys, new data formats) and update the feature doc |
| 6fd92c9 | 955b049 | docs(odd): record G1 review outcomes and advisory findings |
| a86ea4f | fe0afd1 | fix(store): keep other modules' exams, back up future docs on every write, retry partial v1 migration, skip non-object docs |
| 405caba | 283932b | fix(app): surface unparsable saved docs on hydration and honour creditCap 0 override |
| 5c81fb2 | 9eab62f | feat(ui): add Overview dashboard view (T6u) |
| 84c5aa8 | a0f54ff | merge: T6u overview dashboard |
| e3095b0 | f5960bc | fix(programs): validate saved programs one by one, keep a raw copy before overwriting, surface file-read errors |
| bbb14c4 | 629a18f | feat(marker): toggle/details/semester marking with global undo-redo and toasts |
| e82a273 | 040f09a | merge: T7u marker and undo |
| 70e1341 | 823b215 | fix(exams): surface failed saves and dropped definitions, match exam records like the readers |
| 1918ff3 | d2ee27c | feat(ui): map view with semester columns, prerequisite links, critical path and info panel |
| 6e347f6 | e327090 | merge: T5u map visualizer |
| 2a0deca | dd0d4b6 | fix(records): keep later letter-graded passes, show every auto-accepted fuzzy row, import into a missing doc |
| 3d405d8 | 413518a | fix(status): guard malformed credits and cap, weight zero-credit courses as zero, scope the grade-scale registry |
| 68240ad | 10abb74 | merge: F2 advisory fixes |
| 6e83f80 | 401db3e | feat(app): land on Overview, remember last view, attach marker, wire Map critical path |
| b70937d | 2239605 | docs: views and event contract, store keys and backups, README features |
| 865d0a7 | 2c2ec7b | build: regenerate index.html |
| 0af5334 | 2d7ffdd | docs(odd): record G2 integration, E2E evidence and next step |
| ddf99e3 | f3077e8 | feat(exams): official UASD language-level exams with chain, minimum score and sessions |
| 774e9eb | 2c36cfd | merge: official UASD level exams |
| 03e9a4c | a0f7f6b | docs: document official UASD level exams and rebuild index.html |
| 02c1fba | 13ecb47 | docs(odd): record G2 and official-exams review outcomes |
| c94bee6 | ac2b693 | fix(marker): unmark courses passed via an equivalent; undo/redo safe without a doc |
| 0cf0a12 | 75eb237 | fix(map): never steal focus after a view switch; prove style dedupe |
| 6b6fa86 | ae0c9a6 | fix(exams): internal official exams skip the 49% cap; per-exam maxScore |
| 4bf6f29 | e1076d6 | fix(ui): remaining G2 advisory findings |
| 504de42 | 87fb5e3 | feat(ui): mobile bottom sheet for the Map with Mark passed, Details, swipe and Esc close |
| e3c53ef | 40a6fe5 | feat(ui): first-run onboarding card on Overview, remembered in settings |
| 2020074 | 8c0887f | feat(ui): accessibility pass, dialog focus contract, extractor instructions, favicon |
| b1275d9 | a18ad70 | docs(odd): record final review outcomes |
| 36c6162 | cb39253 | fix(exams): only vouched built-in official exams skip the 49% cap; note names the program's university |
| 80ef9c8 | a6731cb | fix(map): non-modal sheet without Tab trap, unique title ids, no stale labelledby/focus flag, card toggle keeps the sheet |
| a99bd5d | 63d0f2f | fix(dashboard): pure isFirstRun, guarded onboarding dismiss with banner, test the PensumCore fallback |
| 70afd2e | 58e6b2f | fix(app): aria-controls only on the selected tab; retry lastView save after a success |
| f17ca47 | 1bac144 | test(polish): sheet focus, resize, gestures, ids, onboarding dismiss, isFirstRun branches, wider name audit |
| 15cb43a | 8bcb683 | test(marker): equivalent unmark through the semester menu and real passed state |
| 700c003 | 3364d98 | test(status): boolean credits are skipped by the recommendation |
| fb09491 | e291f3d | build: regenerate index.html |
| f0be2e5 | 493b8b7 | docs(odd): record F4 outcome |
| 1c3201b | 2fa69fb | docs(odd): record F4 review outcome |
| f0543a1 | 0d7016e | feat(store): export and import user exams and hidden official exams |
| 4930128 | d8f6a64 | feat(app): banner actions and onDismiss hook |
| d216ac2 | 568c89b | feat(backup): export and import everything with preview, merge/replace, snapshot and restore |
| 470e830 | 19c5427 | build: regenerate index.html |
| dee1d66 | 7b0a9f6 | docs(odd): record T10 outcome |
| d5e79f4 | 1651599 | docs(odd): record T10 review outcome |
| e041a9f | 9074692 | fix(backup): never partly wipe data on restore/import; validate backup program ids; preview locked docs in Replace |
| 3ffe6da | 6eb31f3 | build: regenerate index.html |
| 9ce20d2 | 7b718f9 | docs(odd): record T10b backup safety fixes |
| 5ea5b4b | 90d07bc | docs(odd): record T10b review outcome |
