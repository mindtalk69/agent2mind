# T12 round-five independent review

**Verdict — reject.** Apply can still report success with a stale removal marker, and the new fallback can truncate the saved strategy when a temporary write fails.

- Reviewer `codex/gpt-6.2-sol`
- Reviewed `agent/claude/t12-assignment-source` at `031d74e`, with parent `1855390`.
- Compared only `git show 031d74e` with `tasks/T12-assignment-source.task.json` at head and the round-four Codex (`5571583`) and dsh (`0075e6d`) reports.

## Findings

### B1 (blocking) — Apply still reports success when the strategy read fails

At `src/strategy.mjs:739`, `read(file)` turns a read error into `null`. `JSON.parse(null)` yields `null` and the prune returns `false` without clearing the marker. Invalid JSON also returns `false`. The catch in `applyPlan` at `src/strategy.mjs:757` only handles thrown errors, so both cases can reach `applied: true` at line 760.

In a temporary project, I built an Apply plan with `grok` pending removal and then changed `strategy.json` to `0200` before applying. The fleet write removed `grok` and Apply returned `applied: true` with no errors. After restoring file permissions, the on-disk marker was still `["grok"]`. I restored the lane before another load and the next plan removed it again. This is the same stale-marker failure as round-four B1. Propagate strategy read and parse failures when clearing a completed removal, so Apply reports that cleanup is incomplete.

### B3 (blocking) — An unrelated temporary write failure can corrupt the saved strategy

At `src/strategy.mjs:725`, the catch retries in place after any failure creating or writing the temporary file, setting its mode, or renaming it. The write at `src/strategy.mjs:727` opens the existing file with truncation. A temporary write failure such as `EFBIG` therefore turns a failed prune into loss of the saved strategy.

I applied a real fleet change with an 8,288-byte strategy and a 2,048-byte process file-size limit. The base left the strategy intact. At head, the temporary and in-place writes both failed, Apply reported `EFBIG`, and the strategy was reduced to 2,048 bytes of invalid JSON. The next `loadStrategy` can replace it with defaults (`src/strategy.mjs:119`). Restrict in-place fallback to the directory permission case and report other temporary write failures without opening the strategy for truncation. This regression is in the prune writer covered by dsh N1, which still has no backup for recovery.

### N8 (note) — The new regression test still bypasses `applyPlan`

At `test/strategy-removed.test.mjs:116`, the new test calls `pruneRemovedAfterApply` directly. If a future change removes the call at `src/strategy.mjs:757`, this test still passes while Apply leaves the marker pending after the fleet write. The temporary end-to-end probes exercised this path during review. A persistent `applyPlan` test remains a coverage improvement.

## Round-four follow-up

- **Codex B1.** With the directory at `0555` and the strategy at `0600`, head cleared the marker in place and the next plan kept the restored lane. With the same directory and the file at `0400`, head correctly returned `applied: false` and a strategy cleanup error after writing the fleet. The unreadable-strategy case remains open above.
- **Codex B2.** With umask `022`, both Apply and load-time pruning now preserve `0600` and replace the inode when the directory is writable. The same probes on `1855390` produced `0644`. The newly added test passed at head and failed against the base implementation on the mode assertion.
- **dsh N1/N8.** The writable-directory path still uses a same-directory rename. The new fallback reintroduces the partial-write problem on the error path described in B3. N8 remains open. dsh N5–N7 concern behavior outside the round-five diff.

## Checks performed

- Confirmed the reviewed ref, its parent, and the two changed paths. Both paths are in the task brief’s allowlist. Checked the shared prune writer and the Apply result returned to the CLI and API against the brief and the repository’s Karpathy guidelines.
- Ran the brief’s full verification chain on a temporary Git archive of `031d74e` with Node v22.23.3. The focused tests passed **27/27** and `npm test` passed **1,361/1,361** with zero failures, skips, or cancellations. `node src/cli.mjs plan` exited 0 and previewed two fixture changes. Git emitted a branch lookup warning for the temporary fixture without `.git`.
- The default sandbox blocked loopback listeners. A confined retry with the state directory outside the fixture home tripped a provider-registry path check. The passing run put the state directory under the fixture home, confined writes to temporary files, restricted networking to loopback, and blocked ports 7317 and 7417.
- Ran `test/strategy-removed.test.mjs` at head with Node test isolation disabled (**9/9**) and ran the new test against the base implementation (expected `0600`, got `0644`). `node --check` passed for both changed files and `git diff --check 1855390 031d74e` passed. The package defines no lint script.
- Ran the permission and file-size-limit probes with real strategy and fleet files in `/tmp` on both revisions. Verified the on-disk marker, preserved notes, file mode and size, fleet result, and the next plan after restoring the lane for the relevant scenarios.

## Unverified

- Live dashboard and production Apply. The review used the same Apply code against isolated on-disk fixtures and inspected the CLI and API callers.
- Power-loss durability and simultaneous strategy writes by multiple processes.
