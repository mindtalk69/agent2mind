# Independent review: t12-test-hardening (`5a51141..b6308ab`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t12-test-hardening`
- **Base:** `5a51141` (`briefs: T4+ follow-ups (codex), T12 test hardening (copilot)`)
- **Head:** `b6308ab` (`agent(copilot): agent/copilot/t12-test-hardening`, branch `agent/copilot/t12-test-hardening`)
- **Brief:** `tasks/agent-copilot-t12-test-hardening.md` (committed on main)
- **Verdict:** **ACCEPT** — both brief items are implemented inside the one allowlisted test file. B3 now snapshots the strategy backups before `applyPlan` and requires exactly one new backup, mode `0600`, equal to the pre-Apply strategy bytes; a mutation that skips `backupFile(file)` turns that test red even with earlier backups present. B4 is a real regression test for the no-backup guard, not merely a mock artifact: a mutation that makes `backupFile` create a backup for a missing file turns it red. The focused file is 13/13 and the full suite is 1437/1437. Two non-blocking notes record (B1) that B4 reaches the branch only through a mocked precondition and (B2) that the new file's `0600` mode is not asserted.
- Read-only review. Only the two report files were written. Mutation probes ran on a `/tmp` copy of head, not on this worktree; no implementation file, no `data/`, no server on 7317/7417, no external network.

## Scope and diff

`git diff --stat 5a51141 b6308ab` = **1 file, +31/−5**, `test/strategy-removed.test.mjs` — the brief's only `Files:` entry. `git diff --numstat` = `31 5 test/strategy-removed.test.mjs`. No `src/` change, no new dependency, no lockfile/package change, no `data/` change, no secret. `git diff --check 5a51141 b6308ab` is clean; `node --check test/strategy-removed.test.mjs` passes. The file has 13 tests at head vs 12 at base (one new test).

The commit is two changes in that file:

1. The end-to-end Apply/prune test (`test/strategy-removed.test.mjs:153-180`) writes a named `strategyBefore` string, snapshots the `strategy.json.agent2mind.bak.*` names in `$TMP/data` before `applyPlan` (`:163-166`), then requires exactly one new name, mode `0600`, and bytes equal to `strategyBefore` (`:174-178`).
2. A new test (`:182-200`) drives `pruneRemovedAfterApply` to the new-file branch by mocking `fs.readFileSync` for that one path so the helper's precondition read succeeds while the target is genuinely absent; it asserts the file did not exist, the call returns `true`, the file now exists with the pruned content, and the directory contains no `.agent2mind.bak.*` file.

## Brief verification

| Brief item | Result | Evidence |
|---|---|---|
| B3: list backups before `applyPlan` | **pass** | `test/strategy-removed.test.mjs:160-166` writes `strategyBefore`, then snapshots a `Set` of matching backup names immediately before `applyPlan`. |
| B3: exactly one new backup after Apply | **pass** | `:174-175` filters the post-Apply listing by `!backupsBefore.has(name)` and asserts `newBackups.length === 1`. A `/tmp` mutation that removes `backupFile(file)` makes this test fail (`ok` count 11/13), so old backups cannot satisfy it. |
| B3: mode `0600` | **pass** | `:177` asserts `fs.statSync(backup).mode & 0o777 === 0o600`; `backupFile` chmods the copy (`src/backup.mjs:14`). |
| B3: content equals the pre-Apply strategy | **pass** | `:178` compares the backup to `strategyBefore`, the exact bytes written before Apply. The strategy file is rewritten in pretty-printed form after Apply, so this also proves the backup was taken *before* the write. |
| B4: test exists for the new-file/no-backup branch | **pass** | `:182-200`; `fs.existsSync(file)` is `false` before the call, `true` after, the written content is the pruned object, and `readdirSync` shows zero backups. |
| Temp dirs cleaned up; nothing written into the repo's `data/` | **pass** | The new test registers `t.after(() => fs.rmSync(dir, …))` (`:199`); the existing top-level `after` removes `$TMP`; `git status --short data/` was empty before and after `npm test`; no `*.agent2mind.bak.*` exists anywhere in the tree. |
| `npm test` green | **pass** | `npm test` exit 0: tests 1437, pass 1437, fail 0, cancelled 0, skipped 0, todo 0, 19.5 s (matches the lead's 1437/1437). |
| Brief's `node --test test/strategy-removed.test.mjs` | **pass** | 13 tests, 13 pass, 0 fail; five consecutive runs were stable. |

## Lead note 1 — B3 exact count/mode/content

B3 is exact as the brief asks. The snapshot is taken immediately before `applyPlan` (`:166`), after the
strategy file is written and chmodded but before Apply, so backups left by the earlier tests in the
shared `$TMP/data` are excluded. Apply calls `writeStrategyAtomic` once (`src/strategy.mjs:761`), so
`exactly one` is the correct cardinality; a backup created for the wrong file would not match the
`strategy.json.agent2mind.bak.` prefix. The content check is the strongest part: `strategyBefore` is
the compact pre-Apply JSON, while the post-Apply file is pretty-printed, so a regression that backed
up after the rewrite would fail the equality, not just the count.

The test does not assert that *no* pre-existing backup was touched, but nothing in the Apply path
deletes a backup, so that is not a gap. Collision risk is pre-existing and recorded under
Unverified.

## Lead note 2 — does B4 prove the no-backup branch, or only the mock?

**It proves the branch, but it reaches it through a fabricated precondition.** The test mocks
`fs.readFileSync` for one path (`:189-191`) because `pruneRemovedAfterApply` reads the strategy
before writing (`src/strategy.mjs:749-750`) and throws if it is absent; without the mock the helper
never reaches `writeStrategyAtomic` on a missing file. The file is genuinely absent at the moment of
the write, and the branch that matters — `backupFile`'s `statSync` failure returning `null`
(`src/backup.mjs:10`) — runs against the real filesystem because only `readFileSync` is mocked, not
`statSync`/`copyFileSync`. The assertion at `:198` inspects the real directory listing.

Two `/tmp` mutations of a copy of head confirm the test has teeth:

- Making `backupFile` create an empty backup when the source is missing → the B4 test fails (12/13
  pass). So a regression in the no-backup guard is caught; this is not a mock-only assertion.
- Removing the `backupFile(file)` call entirely → the B4 test still passes (expected: a missing file
  now gets no backup), but the B3 test and the r4 fail-closed test fail (11/13). The pair therefore
  covers both the existing-file and missing-file sides.

What the test does **not** prove is a live production path: both real callers read the strategy first
(`loadStrategy` returns early when `read()` is null at `src/strategy.mjs:72-73`; `pruneRemovedAfterApply`
throws on a missing file at `:749-750`), so the missing-file branch is only reachable if the file is
deleted between the read and the write (a TOCTOU window). The test fabricates that state instead of
demonstrating it. That is acceptable for this brief: it explicitly allows "the exported path that
reaches it" and forbids new `src/` exports, and the guard still catches a real regression. Recorded as
B1 rather than a gate failure.

## Findings

### B1 — note — B4 proves the no-backup guard, but only through a mocked read of an otherwise unreachable branch

**File:** `test/strategy-removed.test.mjs:189`

**Concrete scenario.** `writeStrategyAtomic` is called only after a successful read of the strategy:
`loadStrategy` returns early when `read(P.DATA_FILE)` is null (`src/strategy.mjs:72-73`), and
`pruneRemovedAfterApply` throws `cannot read …` when its read fails (`:749-750`). The B4 test fakes
that read with `t.mock.method(fs, 'readFileSync', …)`, so it does not exercise a live Apply/new-file
path; it models the file disappearing between the read and the write. The mutation evidence above
shows the assertion is real (creating a backup on a missing file turns it red), so this is a
test-reach note, not a claim that the test is vacuous. A future direct seam for
`writeStrategyAtomic`, or a caller that intentionally creates a NEW strategy, would make the coverage
direct; the brief forbids adding exports, so the mock is a reasonable workaround.

### B2 — note — the B4 test does not assert the new file's `0600` mode or the atomic write path

**File:** `test/strategy-removed.test.mjs:194-198`

**Concrete scenario.** The test asserts existence, content and absence of a backup. `writeStrategyAtomic`
defaults a new file to `0600` (`src/strategy.mjs:720-721`) and writes via a `.tmp` + rename; a regression
that created a brand-new strategy with mode `0644`, or wrote it in place, would stay green because no
assertion observes the mode or the temp-file path. Concrete check: change the `mode` initialization in
`writeStrategyAtomic` to `0o644` and the B4 test still passes (I did this in the `/tmp` copy as a probe).
The brief's B4 acceptance only requires "file written, zero backups", so this is a residual coverage
gap, not a gate failure; adding `assert.equal(fs.statSync(file).mode & 0o777, 0o600)` would close the
mode half.

## Karpathy guidelines check (AGENTS.md "Current direction", rule 10)

1. **Think before coding.** The implementer kept to the brief's two items and made the awkward B4
   precondition explicit in a comment (`:188-189`) instead of hiding it. Scope was not widened.
2. **Simplicity first.** No new dependency or abstraction; B3 reuses the existing temp-file pattern and
   B4 adds one small mock plus four assertions. The mock is the minimum needed to reach the named
   branch without a `src/` export.
3. **Surgical changes.** One file, the brief's only `Files:` entry; the 13 tests keep the base's 12 and
   add one; no adjacent tests or production code were rewritten. `git diff --check` is clean.
4. **Goal-driven execution with a verify step.** The goal is a verifiable assertion, and it is: the
   brief's focused file is 13/13, the full suite is 1437/1437, and the mutation probes show the new
   assertions fail on the regressions they target.

## Checks performed

- `git rev-parse`/`git log`: base `5a51141`, head `b6308ab` on `agent/copilot/t12-test-hardening`;
  this review worktree is at `b6308ab`, tree clean before writing the reports.
- `git diff 5a51141 b6308ab` read in full; `--stat`/`--numstat` = 1 file, +31/−5, the brief's only
  `Files:` entry; no `src/`, dependency, lockfile, secret, or `data/` change; `git diff --check` clean.
- Read `writeStrategyAtomic` (`src/strategy.mjs:719-736`), `pruneRemovedAfterApply` (`:738-763`),
  `applyPlan` (`:765-776`), `loadStrategy` (`:71-121`), `backupFile` (`src/backup.mjs:8-16`), and both
  `writeStrategyAtomic` callers (`src/strategy.mjs:109`, `:761`).
- `node --check test/strategy-removed.test.mjs` → OK; no linter config exists in the repo (no
  `eslint`/`prettier` config, `package.json` has no lint script).
- `node --test test/strategy-removed.test.mjs` → 13 tests, 13 pass, 0 fail (five consecutive runs).
- `npm test` → exit 0; tests 1437, pass 1437, fail 0, cancelled 0, skipped 0, todo 0 (19.5 s).
- B3 mutation on a `/tmp` copy: removed `backupFile(file);` → 11/13 pass; the Apply/prune test and
  the r4 fail-closed test fail. This proves the new count/mode/content assertions are not satisfied
  by earlier backups.
- B4 mutation on a `/tmp` copy: made `backupFile` create an empty mode-`0600` backup when `statSync`
  fails → 12/13 pass; only the new B4 test fails. This proves it catches a regression in the no-backup
  guard rather than merely testing the mock.
- Confirmed the B4 post-write content assertion at `:197` uses the pre-mock `readFileSync` reference
  saved at `:187`, so it reads the real file; the mock only serves the helper's precondition read.
- `git status --short data/` empty before and after the suite; `find . -name '*.agent2mind.bak.*'`
  (excluding `node_modules`) empty; worktree clean apart from these two report files.
- No server on 7317/7417 started; no external network used; no implementation file edited.

## Unverified

- The B4 branch is only reachable in production if `data/strategy.json` is deleted between the read
  and the write (TOCTOU); no concurrent-deletion or crash-window scenario was exercised. The test
  fabricates the state with a mock (B1).
- A new strategy's `0600` default mode and the `.tmp` + rename path for a brand-new file are not
  asserted (B2); I only probed that a `0644` default stays green.
- Concurrent applies/prunes and backup-name collisions were not exercised. `backupFile` uses a
  millisecond `stamp()` and `copyFileSync` overwrites on collision, so a same-millisecond backup name
  would be in `backupsBefore` and make B3's "exactly one new backup" count 0 (a false failure, not a
  false pass). Not observed in five runs.
- The suite ran as non-root Linux (`uid 999 orca`, umask `0022`) only; Windows/macOS and root-mode
  behavior were not exercised.
- The live CLI/dashboard Apply was not run and the operator's real `data/` was not touched; all
  evidence is the test suite plus the `/tmp` mutation probes.
