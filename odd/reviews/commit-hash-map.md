# Commit hash map (author-email rewrite, 2026-12-03)

History was rewritten before publishing to change the author email. Hashes cited in odd/** refer to the OLD commits; this table maps old -> new (same content, same order).

| old | new | subject |
|---|---|---|
| d10c55d | f8c9c2c | chore: scaffold pensum comparator with extracted UASD pensum data |
| ec407b6 | 76acf94 | feat(data): normalize UASD pensum extract with parsed prerequisites |
| 9dafcd3 | f721d0b | feat(core): add pure pensum logic with tests |
| 46b67e6 | 1a1ef85 | refactor(data): generic pensum normalizer with adapters and browser extractor |
| aa92f7e | 7d0d120 | feat(ui): add single-page app and build script |
| fc109d1 | 4659816 | docs: document domain rules, data formats and build |
| 5f37841 | 703ba4f | docs(odd): record review outcomes, advisory findings and next tasks |
| c659129 | 685c049 | docs(odd): add accepted UX redesign and task breakdown |
| 566073c | 626857d | fix(scripts): harden normalizer CLI and extractor row parsing |
| e9189af | edac60e | fix(core,ui): fail closed on invalid grades and credit each source once |
| 4102c17 | 82d7fbd | refactor: split core and ui into modules |
| 1dc8440 | c7fefe8 | docs(odd): record G0 completion (F1, T0) |
| 565215f | 33fe66b | feat(core): add status metrics (critical path, next term, average) |
| 4843f14 | 2e2355e | merge: T4u status metrics |
| bd5e467 | 0a07932 | feat(store): v2 persistence, v1 migration and storage safety |
| 0addba8 | 565eeb1 | feat(programs): in-app pensum import, manage programs and guided extract |
| 163cbc6 | dcd11a7 | chore: ignore agent worktrees directory |
| 920ca41 | f447c47 | merge: T3u v2 store and migration |
| 431b74a | 11ddce9 | merge: T1u pensum import/export |
| 06258a0 | d9f0cb5 | feat(records): grade-record importer with pluggable parsers, matching and merge policy |
| be997fe | 32a82b2 | merge: T2u grade-record importer |
| 46e482b | ed217e1 | feat(exams): add user-defined convalidation exams (core, view, import/export) |
| c241e1a | b1468ea | merge: T9u convalidation exams |
| f49f199 | 51c187d | fix(core): fail closed on all-token OR groups and match credits with a maximum matching |
| 85759fb | f91dbf0 | feat(core): keep exam records and entry fields through parse, merge and the v2 store |
| 5a95c72 | 99170f4 | feat(app): wire exams, imported programs and store v2 into the shell |
| 7752fc6 | 6b84527 | test(normalize): assert that importing the CLI module leaves the data files untouched |
| bb575ce | fc130f5 | build: regenerate index.html |
| d92e61b | a389866 | docs: document G1 integration (ctx helpers, exams hook, store v2 keys, new data formats) and update the feature doc |
| 6fd92c9 | a342d79 | docs(odd): record G1 review outcomes and advisory findings |
| a86ea4f | 2c8450f | fix(store): keep other modules' exams, back up future docs on every write, retry partial v1 migration, skip non-object docs |
| 405caba | 5ec2424 | fix(app): surface unparsable saved docs on hydration and honour creditCap 0 override |
| 5c81fb2 | edede16 | feat(ui): add Overview dashboard view (T6u) |
| 84c5aa8 | d44286a | merge: T6u overview dashboard |
| e3095b0 | a891cc6 | fix(programs): validate saved programs one by one, keep a raw copy before overwriting, surface file-read errors |
| bbb14c4 | 3c63dcf | feat(marker): toggle/details/semester marking with global undo-redo and toasts |
| e82a273 | 53bd6c1 | merge: T7u marker and undo |
| 70e1341 | fc976fc | fix(exams): surface failed saves and dropped definitions, match exam records like the readers |
| 1918ff3 | b580541 | feat(ui): map view with semester columns, prerequisite links, critical path and info panel |
| 6e347f6 | 086cdb5 | merge: T5u map visualizer |
| 2a0deca | 7b3b362 | fix(records): keep later letter-graded passes, show every auto-accepted fuzzy row, import into a missing doc |
| 3d405d8 | 467e2a9 | fix(status): guard malformed credits and cap, weight zero-credit courses as zero, scope the grade-scale registry |
| 68240ad | f1891a1 | merge: F2 advisory fixes |
| 6e83f80 | fd374dc | feat(app): land on Overview, remember last view, attach marker, wire Map critical path |
| b70937d | 40a70a9 | docs: views and event contract, store keys and backups, README features |
| 865d0a7 | 98669b4 | build: regenerate index.html |
| 0af5334 | 11b5a0a | docs(odd): record G2 integration, E2E evidence and next step |
| ddf99e3 | 58bc78f | feat(exams): official UASD language-level exams with chain, minimum score and sessions |
| 774e9eb | 7bf526b | merge: official UASD level exams |
| 03e9a4c | 87813a9 | docs: document official UASD level exams and rebuild index.html |
| 02c1fba | 62c5dc8 | docs(odd): record G2 and official-exams review outcomes |
| c94bee6 | 87decdd | fix(marker): unmark courses passed via an equivalent; undo/redo safe without a doc |
| 0cf0a12 | a8b8234 | fix(map): never steal focus after a view switch; prove style dedupe |
| 6b6fa86 | 27e23c3 | fix(exams): internal official exams skip the 49% cap; per-exam maxScore |
| 4bf6f29 | 23c2259 | fix(ui): remaining G2 advisory findings |
| 504de42 | eefa4a7 | feat(ui): mobile bottom sheet for the Map with Mark passed, Details, swipe and Esc close |
| e3c53ef | ed0171a | feat(ui): first-run onboarding card on Overview, remembered in settings |
| 2020074 | f3dc31c | feat(ui): accessibility pass, dialog focus contract, extractor instructions, favicon |
| b1275d9 | c864301 | docs(odd): record final review outcomes |
| 36c6162 | fef06ea | fix(exams): only vouched built-in official exams skip the 49% cap; note names the program's university |
| 80ef9c8 | 7c82f7f | fix(map): non-modal sheet without Tab trap, unique title ids, no stale labelledby/focus flag, card toggle keeps the sheet |
| a99bd5d | d359fd2 | fix(dashboard): pure isFirstRun, guarded onboarding dismiss with banner, test the PensumCore fallback |
| 70afd2e | 9d437f6 | fix(app): aria-controls only on the selected tab; retry lastView save after a success |
| f17ca47 | 2444bbb | test(polish): sheet focus, resize, gestures, ids, onboarding dismiss, isFirstRun branches, wider name audit |
| 15cb43a | fcad6c4 | test(marker): equivalent unmark through the semester menu and real passed state |
| 700c003 | e731fd5 | test(status): boolean credits are skipped by the recommendation |
| fb09491 | 92e88d9 | build: regenerate index.html |
| f0be2e5 | 14cc113 | docs(odd): record F4 outcome |
| 1c3201b | 948b999 | docs(odd): record F4 review outcome |
| f0543a1 | c720ee2 | feat(store): export and import user exams and hidden official exams |
| 4930128 | 18cb01e | feat(app): banner actions and onDismiss hook |
| d216ac2 | 8439a83 | feat(backup): export and import everything with preview, merge/replace, snapshot and restore |
| 470e830 | e7c26b2 | build: regenerate index.html |
| dee1d66 | cf0b47f | docs(odd): record T10 outcome |
| d5e79f4 | 1c685b7 | docs(odd): record T10 review outcome |
| e041a9f | 13dc7e8 | fix(backup): never partly wipe data on restore/import; validate backup program ids; preview locked docs in Replace |
| 3ffe6da | 7bbebc6 | build: regenerate index.html |
| 9ce20d2 | a1f6c84 | docs(odd): record T10b backup safety fixes |
| 5ea5b4b | 3cfd227 | docs(odd): record T10b review outcome |
