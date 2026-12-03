# Advisory review findings — T10 backup (2026-12-03)

APPROVED and acknowledged; non-blocking.

## f0543a1..d216ac2 — lineage review-763c2109c637d2e1

- **WARNING R3-restore-partial-wipe** (src/ui/backup.js:281-282): restore() can leave the app's data partly wiped. It first writes another full snapshot of the current state (line 281), which needs extra storage. It then calls restoreRaw, which removes every managed key before rewriting the snapshot's keys one by one. If a quota error hits partway through, the managed keys are already gone and only some are rewritten. There is no rollback, and the user only sees 'Browser storage refused the restore.' This contradicts the 'nothing is ever partially applied' guarantee in docs/backup.md. No test covers a restore failure: tests/backup.test.mjs only checks a missing snapshot.

- **WARNING R3-unvalidated-progress-id** (src/ui/backup.js:150): Program ids taken from the backup's progress object are joined to PROGRESS_PREFIX to form a storage key without any check on their shape. An id ending in a safety-copy suffix, or one that listProgressIds otherwise filters out, gets written to a key outside managedKeys(). The commit rollback (restoreRaw iterates managedKeys) and a later Restore would then never remove that key, so a failed import or a restore can leave stray data behind. No test covers hostile or odd progress ids.

- **SUGGESTION R3-replace-locked-not-previewed** (src/ui/backup.js:173): In Replace mode, plan.removed is built only from cur.progress. Newer-schema ('locked') progress docs are still in managedKeys and get deleted by the commit, but the preview's 'will be removed' list never mentions them, so the user is not warned that unreadable newer data is being dropped.

## e041a9f T10b — lineage review-4153ad87155101ea

- **WARNING R3-rollback-order** (src/ui/backup.js:257-262): rollback() puts keys back in touched order. Because commit() records removals first, rollback re-adds every removed key while keys already overwritten with larger target values still hold those values. The intermediate footprint is prior plus the growth of the already-written keys, which can be larger than both the prior state and the target state. The commit pre-flight only probes net growth, and it skips the probe entirely when large removals make net growth zero or negative. So a Replace or Restore that fails partway on quota can then fail its own rollback when it did not need to. The user would get the 'Restoring your previous data also failed' path even though the prior state plus the safety copy fit before the operation. Fix: restore keys whose prior value is smaller than their current value (shrinking writes) before re-adding removed keys. Also add a test where a mid-commit quota failure follows large removals.

- **SUGGESTION R3-protect-keep-count** (src/ui/backup.js:238): pruneSnapshots() removes the protected key from the list before it counts how many copies to keep. A Restore can therefore leave KEEP+1 safety copies: KEEP unprotected copies plus the protected one. The docs still say 'the latest 2 are kept'. No test asserts the snapshot count after a successful restore that had prior copies.
