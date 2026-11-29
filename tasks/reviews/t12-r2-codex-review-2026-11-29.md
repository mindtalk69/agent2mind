# T12 round-two independent review

**Verdict — reject.** A completed removal can still delete a restored lane, a failed fleet read can erase a pending removal, and Rescan docs can leave both lane tables out of sync with the fleet it writes.

Reviewer `codex/gpt-6.2-sol`. Reviewed `caf5585..a962b50` on `agent/claude/t12-assignment-source` against the branch brief, the round-one Codex report at `7ccc484`, the dsh findings at `de8b883`, AGENTS.md Current direction, and PRD T12. The review covered the round-two diff and the callers needed to verify it.

## Findings

### B1 — blocking — Apply leaves the removal active until a later scan sees the lane absent

`src/strategy.mjs:94` prunes the marker only when a later strategy load sees the lane absent. Projects → Remove saves the marker at `src/server.mjs:773` and writes the fleet at `src/server.mjs:785`. The Apply writer at `src/strategy.mjs:709` leaves the marker in the persisted strategy.

In a temporary project I removed `codex` through the same assignment, strategy-save, and Apply functions. Apply succeeded and the fleet contained only `opencode`. I restored the original fleet before the next scan. The next Apply plan still carried the old marker and proposed deleting the restored `codex` lane. The new unit test inserts a strategy load while the lane is absent, so it misses this sequence.

Consume the removal when its fleet write succeeds. Preserve the marker if that write fails so Apply can retry.

### B2 — blocking — Rescan docs generates tables from the fleet before its own merge

`src/scaffold.mjs:310` reads the pre-rescan fleet for the lane tables even though `src/scaffold.mjs:272` prepares a merged replacement. Projects → Rescan docs uses this plan and writes its entries through `src/server.mjs:1062` and `src/server.mjs:1065`.

In a temporary project, the saved fleet contained `codex` and the strategy listed `opencode`. I ran `bootstrapPlan({ docsOnly: true })` and `bootstrapApply`. The resulting fleet contained both agents and stored `maxConcurrent: 2`. Both documents listed only `codex` and said `Max 1 concurrent`.

Render both tables from the same fleet object that Rescan will write, including its computed concurrency. The CLI policy writer can use the saved fleet because that command only updates the documents.

### B3 — blocking — A failed fleet read permanently consumes pending removals

`src/strategy.mjs:93` treats any array of scanned agent IDs as evidence that the fleet was read. `src/scan.mjs:411` initializes an empty array and keeps it when JSON parsing fails at `src/scan.mjs:417`. The new write at `src/strategy.mjs:106` then persists the prune.

In a temporary project with a pending `codex` removal, I made `fleet.json` temporarily malformed and ran the project scanner and strategy loader. The load deleted the pending marker on disk without an Apply. After I restored the valid fleet, the next Apply plan kept `codex` and the operator’s removal was lost.

Preserve pending removals across unreadable or invalid fleet state. Use a successful fleet write as evidence of completion and require a valid fleet before reconciling older markers.

### S1 — should-fix — An explicit null drops legacy usage history

`src/strategy.mjs:441` migrates `dispatches: true` only when `usedHere` is undefined. The capability reader at `src/capabilities.mjs:62` also falls back to `dispatches` for a null value. I merged an unlisted lane with `usedHere: null` and `dispatches: true`. The reader’s expression returned true before the merge and false afterward. Match the reader’s nullish fallback and preserve an explicit false.

## Checks performed

- Confirmed the branch ref and review worktree resolved to `a962b50`. Inspected all six changed files and the surrounding Apply, scan, rescan, policy, and capability code. The paths fit the updated implementation brief. `git diff --check caf5585 a962b50` and `node --check` on the four changed JavaScript files passed. The package declares no lint script.
- Ran the brief’s complete verification chain on a pinned archive. The focused tests passed **27/27** and `npm test` passed **1,347/1,347**, with zero failures, skips, or cancellations. The suite passed all three tests in `test/strategy-removed.test.mjs`. The default sandbox initially blocked required shell subprocesses with EPERM. The passing run used an isolated archive, temporary-directory write confinement, and a loopback guard that blocked binds on 7317 and 7417.
- `node src/cli.mjs plan` exited 0 and reported three temporary-home config changes and one privileged item. The archive emitted a Git metadata diagnostic. The checked-in project has Apply disabled, so the separate fixture probes above exercised the project write paths.
- Ran the CLI policy writer in a temporary project seeded with the pinned ten-lane fleet. Both generated tables matched all ten lane IDs in order and the fixture fleet was byte-identical afterward. AGENTS.md now states the intended fleet-source rule.
- Ran `node src/cli.mjs assign agent2mind --task tasks/T12-assignment-source.task.json --no-record --json` in the pinned archive. The backend returned `orchestrator-exception` for the reserved integration with the 30-minute limit and the expected exit code 5. The local assignment log contained the matching decision at `2026-11-28T19:43:52.722Z`, after both implementation commits.

## Areas unverified

- Live dashboard clicks and production config writes. The review used the pinned CLI and temporary project fixtures.
- Approval before implementation began. The observed backend record is retrospective.
- Live provider calls and worker dispatch.
