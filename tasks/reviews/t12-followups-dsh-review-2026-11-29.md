# Independent review: t12-followups (copilot `7284d89` vs base `e750ce3`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** t12-followups
- **Base:** `e750ce3` (`tasks: T12 follow-ups brief (backup, error codes, e2e prune test)`)
- **Head:** `7284d89` (`agent(copilot): agent/copilot/t12-followups`)
- **Brief:** `tasks/agent-copilot-t12-followups.md` (committed on main at `e750ce3`)
- **Verdict:** **ACCEPT** — the three follow-ups (backup before strategy rewrites, fs error code in the read failure, end-to-end Apply/prune test) are implemented inside the brief's `Files:` allowlist, the backup throws as the brief requires, and the read-only-directory fail-closed behavior is the safer and correct reading. `npm test` is 1,364/1,364; `test/strategy-removed.test.mjs` is 12/12 (10 old + 2 new); `node --check src/strategy.mjs` passes; `git status --short data/` is empty before and after the suite. Three non-blocking findings: one should-fix (stale comment now contradicts the fail-closed behavior) and two notes (accepted fail-closed tradeoff; test-strength/coverage gaps).
- Read-only review. Only the two report files were written. No implementation file touched, no server started on 7317/7417, no external network.

## Context

T12 made `docs/agents/fleet.json` the assignment source. `src/strategy.mjs` prunes carried-out
removal markers from `data/strategy.json` in two places: `loadStrategy` (the `removed` prune) and
`pruneRemovedAfterApply` after Apply, both through `writeStrategyAtomic`. The brief asked for three
follow-ups: (1) `writeStrategyAtomic` calls `backupFile` first and a failed backup throws; (2) the
`pruneRemovedAfterApply` read failure keeps the fs code (`cannot read <file>: ENOENT`); (3) an
end-to-end `applyPlan` test that proves the prune writes a mode-600 backup, preserves the strategy
mode, and an unreadable strategy makes `applyPlan` return an error containing the code. The lead
also asked the reviewer to judge the resulting fail-closed behavior in a read-only `data/` directory.

## Scope and diff

- `git diff --stat e750ce3 7284d89` = **2 files, +51/−6**: `src/strategy.mjs` (+5/−2) and
  `test/strategy-removed.test.mjs` (+46/−4). Both are in the brief's `Files:` allowlist; no other
  path changed. `data/` is untouched.
- The source change is exactly: one import (`backupFile`), one call at the top of
  `writeStrategyAtomic` (`src/strategy.mjs:721`), and the try/catch read at
  `src/strategy.mjs:746-748` that throws `cannot read <file>: <code or message>`.
  `saveStrategy`, the shared `read()` helper (`src/strategy.mjs:14`), `loadStrategy` logic, and
  `src/backup.mjs` are unchanged, as the brief requires.
- The test change rewrites the r4 read-only-directory test to expect the fail-closed backup error
  (`test/strategy-removed.test.mjs:116-135`), adds the end-to-end Apply prune test (`:153-174`), and
  adds the Apply read-error-code test (`:176-190`). The 10 pre-existing tests are retained.
- `git diff --check e750ce3 7284d89` is clean. `node --check src/strategy.mjs` passes. No new
  dependency (the import is the repo's own `src/backup.mjs`), no package/lockfile change, no secret
  in the diff, no formatting churn outside the touched tests.
- `git diff e750ce3 7284d89 -- numstat` = `5 2 src/strategy.mjs`, `46 4 test/strategy-removed.test.mjs`.

## Brief verification

| Brief item | Result | Evidence |
|---|---|---|
| `writeStrategyAtomic` backs up an existing file first, mode 600 | **pass** | `src/strategy.mjs:721` calls `backupFile(file)` before the tmp write; `src/backup.mjs:8-16` copies to `<file>.agent2mind.bak.<stamp>` and `chmodSync(out, 0o600)`. The new e2e test asserts an `.agent2mind.bak.*` exists next to the strategy and is mode 600 (`test/strategy-removed.test.mjs:169-172`). |
| A new file gets no backup | **pass by inspection, no direct test** | `backupFile` returns `null` when `statSync` fails (`src/backup.mjs:10`), so a missing file is not copied. `writeStrategyAtomic` is private and both call sites read an existing file first, so no test drives the missing-file branch (see B4). |
| A failed backup throws | **pass** | `backupFile` is called outside `writeStrategyAtomic`'s try, so its `EACCES`/`EPERM`/`ENOSPC`/... propagates to `loadStrategy`'s catch or to `applyPlan`'s catch. The rewritten r4 test asserts the raw `EACCES` code (`test/strategy-removed.test.mjs:131`). |
| `pruneRemovedAfterApply` error text contains the fs code | **pass** | `src/strategy.mjs:746-748` reads with `fs.readFileSync` in try/catch and throws ``cannot read ${file}: ${(e && (e.code || e.message)) || String(e)}``; `read()` is unchanged. Tests assert `/cannot read .*ENOENT/` (`:139`) and `/could not clear.*ENOENT/` through `applyPlan` (`:188`). |
| E2E `applyPlan(plan, { confirm: true })` with a real temp strategy whose project has `removed: ['x']` and a fleet change without lane `x` | **pass** | `test/strategy-removed.test.mjs:153-174` writes `P.DATA_FILE` (temp via `AGENT2MIND_DATA`), a real temp `fleet.json` with `before {lanes:[x]}` / `after {lanes:[codex]}`; after Apply the strategy has no `demo.removed`, a backup exists, and the strategy keeps mode 0640. |
| Unreadable strategy makes `applyPlan` return an error containing the code | **pass** | `test/strategy-removed.test.mjs:176-190` removes `P.DATA_FILE`, applies, asserts `applied === false` and an error matching `could not clear.*ENOENT`. |
| New tests added; the 10 existing tests still pass | **pass** | `node --test test/strategy-removed.test.mjs` → `1..12`, 12 pass, 0 fail (10 pre-existing incl. the rewritten r4 test + 2 new). |
| Tests never write into the repo's real `data/`; clean up temp dirs | **pass** | `test/strategy-removed.test.mjs:8-12` sets `AGENT2MIND_DATA`/`AGENT2MIND_STATE` to a `mkdtemp` before importing `paths.mjs`; `:9` removes the root in `after`, `:173` removes the e2e subdir, `:189` removes the read-error subdir. `git status --short data/` printed nothing before and after `npm test`, and no `*.agent2mind.bak.*` exists anywhere in the repo tree. |
| `npm test` green; `node --check src/strategy.mjs` | **pass** | `npm test` → `1..1364`, `# tests 1364`, `# pass 1364`, `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`, exit 0, 18.9 s. `node --check src/strategy.mjs` → OK. |

## Judge: fail-closed in a read-only `data/` directory (lead note 1)

**Fail-closed is correct here; do not skip the backup to keep the in-place fallback.** The concrete
case is `data/` mode 0555 with `data/strategy.json` mode 0600 (writable file, directory that refuses
new files). Order of events at head:
`pruneRemovedAfterApply` reads the strategy, sees the carried-out removal, calls `writeStrategyAtomic`;
`backupFile` tries `copyFileSync(file, file.agent2mind.bak.<stamp>)`, which needs to create a file in
`data/`, gets `EACCES`, and throws. `writeStrategyAtomic`'s tmp+rename/in-place fallback is never
reached. The strategy file and its removal marker are unchanged.

Why that is right:

- The review gate requires existing writes to be backed up. Skipping the backup when the directory
  refuses new files would overwrite `data/strategy.json` with no copy — exactly the case the gate
  protects — and the in-place `writeFileSync` can still truncate on a crash/ENOSPC.
- The write is marker cleanup, not the primary operation. `applyProviders` has already written the
  project's `fleet.json`; the plan file is authoritative. Leaving `removed: ['x']` on disk is
  harmless: `loadStrategy` still prunes it in memory for the current load (`src/strategy.mjs:102-111`),
  and once `data/` is writable again the prune persists and one backup is taken.
- The failure is visible, not silent: `applyPlan` catches it and pushes
  `could not clear the removal markers Apply carried out: EACCES ...` into `result.errors`
  (`src/strategy.mjs:767-768`), and returns `applied: false`, so `node src/cli.mjs apply --yes` exits 1
  (`src/cli.mjs:104-106`). Residual cost: the overall command reports failure even though the
  `fleet.json` change landed. That is the conservative direction and is acceptable; the alternative
  silently weakens the backup guarantee.
- `loadStrategy`'s swallow is appropriate: a dashboard load in a read-only state should still show
  the in-memory pruned view instead of failing the page.

The rewritten r4 test is therefore testing the intended behavior, not weakening a guarantee.

## Automatic prune backups and test isolation (lead note 2)

`loadStrategy` now takes one backup per actual prune because it writes through
`writeStrategyAtomic`. A prune only runs when a marker's lane has actually disappeared from a parsed
`fleet.json`, and it deletes the marker, so it is one-time per marker and rare; one extra copy of
`data/strategy.json` is acceptable. `pruneRemovedAfterApply` similarly takes one backup only when
`changed` is true. Backups accumulate with no retention, but that is the pre-existing repo-wide
`.agent2mind.bak.<stamp>` policy, and the backup is mode 600 (the strategy file itself can be 0644).

Test isolation is real, not incidental: the temp env is set before the dynamic import
(`test/strategy-removed.test.mjs:10-14`), the repo tree has no `data/*.agent2mind.bak.*` after the
suite, and `git status --short data/` stayed empty. The e2e test's own backup is created under
`$TMP/data`, not the repo.

## Error-code path (lead note 3)

`pruneRemovedAfterApply` now distinguishes the fs failure: `cannot read <file>: ENOENT` for a missing
file, `...: EACCES` for permissions, falling back to `e.message` only if no code exists
(`src/strategy.mjs:746-748`). `applyPlan` keeps pushing the full message into `result.errors`
(`src/strategy.mjs:767-768`), and both new assertions check the code survived
(`test/strategy-removed.test.mjs:188`). The shared `read()` helper remains unchanged.

## Findings

### B1 (should-fix) — the comment and fallback now contradict the tested read-only-directory behavior

**File:** `src/strategy.mjs:715` (comment; fallback at `:727-733`)

**Concrete scenario.** The comment at `:714-716` says "When the directory does not allow a new file
(rename fails) the file is written in place instead (r4 B1)". At head, `backupFile(file)` at `:721`
also has to create a file in that directory, so in the documented scenario (`data/` 0555,
`strategy.json` 0600) `copyFileSync` throws `EACCES` before the tmp/rename block is entered. The
in-place fallback at `:732` is therefore not reachable for the case it was written for; the rewritten
r4 test (`test/strategy-removed.test.mjs:131`) expects exactly that failure. This is a
documentation/maintainability defect, not a behavior regression: the behavior is intentional per the
brief. Fix by updating the comment (and either removing the now-effectively-dead fallback or
documenting the narrow sticky-directory/rename-failure case it still serves) in a follow-up.

### B2 (note) — accepted fail-closed tradeoff: a marker-cleanup failure reports the whole Apply as failed after the fleet write landed

**File:** `src/strategy.mjs:767`

**Concrete scenario.** `data/` is 0555 but a project's `fleet.json` is writable. `applyPlan` writes
the project's fleet change, then `pruneRemovedAfterApply` throws `EACCES` from the backup and
`applyPlan` returns `applied: false` with the error; `node src/cli.mjs apply --yes` exits 1 even
though the primary change was applied. The marker stays pending on disk and self-heals on the next
writable load/prune. I judge fail-closed correct for the reasons in "Judge" above; this note records
the residual reporting cost so a later change does not mistake it for a bug.

### B3 (note) — the e2e backup assertion can be satisfied by backups left by earlier tests

**File:** `test/strategy-removed.test.mjs:169`

**Concrete scenario.** All tests in the file share `$TMP/data`. The `loadStrategy` test at `:16-33`
prunes twice and the `Apply clears ...` test at `:60-67` prunes again, each taking a mode-600 backup
into that same directory before the e2e test runs. The e2e assertion only checks
`backups.length > 0` and the mode of `backups.at(-1)` (directory order is not creation order), so a
regression that skipped the backup only for the `applyPlan` path would still pass on the older
backups. Suggested hardening: snapshot the backup names immediately before `applyPlan` and assert
that a new `strategy.json.agent2mind.bak.*` name appears; then check that new file's mode. The test
still fails if backup support is removed outright, which is why this is a note, not a defect in the
implementation.

### B4 (note) — "a new file gets no backup" is not exercised by a test

**File:** `src/strategy.mjs:721`

**Concrete scenario.** `writeStrategyAtomic` is not exported, and its only callers
(`loadStrategy`'s prune at `:109` and `pruneRemovedAfterApply` at `:759`) read the strategy first, so
the missing-file branch (`backupFile` returns `null` at `src/backup.mjs:10`) is never driven by the
branch's tests. A future edit that made `backupFile` throw or create an empty backup on a missing
file would not be caught here. The acceptance criterion holds by inspection of `backupFile`; a
direct test would need a small export or a test-only seam, which the brief did not require.

## Karpathy guidelines (AGENTS.md "Current direction" rule 10)

1. **Think before coding.** The source change is three surgical edits keyed to the brief's three
   items; the fail-closed consequence is acknowledged in the rewritten r4 test and matches the
   brief's explicit "a failed backup throws". No new behavior beyond the brief was invented.
2. **Simplicity first.** One reuse of the existing `backupFile` helper and one local try/catch; no
   abstraction, config, or dependency added. The tests are ordinary `node:test` cases following the
   existing `P.DATA_FILE` + temp-dir pattern.
3. **Surgical changes.** Only the two allowlisted files changed; `saveStrategy`, `loadStrategy`
   logic, `read()`, and `src/backup.mjs` are untouched. The remaining comment mismatch is flagged as
   B1 rather than silently expanded in scope.
4. **Goal-driven execution with a verify step.** The new tests are the regression proof: backup
   exists and is 0600, strategy mode is preserved, removal is gone, and the read error carries
   `ENOENT`; `node --test test/strategy-removed.test.mjs`, `node --check`, and the full `npm test`
   were run and pass.

## Checks performed

- `git rev-parse` confirms head `7284d89` on `agent/copilot/t12-followups` and base `e750ce3`;
  `git diff e750ce3 7284d89` read in full; `--stat` = 2 files, +51/−6; both paths in the brief's
  `Files:` allowlist; `git diff --check` clean.
- Read `writeStrategyAtomic`, `pruneRemovedAfterApply`, `applyPlan`, `loadStrategy`, `saveStrategy`,
  the `read()` helper, and `src/backup.mjs` in context; inspected callers
  (`src/cli.mjs:104`, `src/server.mjs:737,840,951,986,1384`) to confirm the swallowed/reported paths.
- `node --check src/strategy.mjs` → OK.
- `node --test test/strategy-removed.test.mjs` → 12 tests, 12 pass, 0 fail (10 old incl. rewritten
  r4 + 2 new).
- `npm test` → 1,364 tests, 1,364 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo, exit 0 (18.9 s).
- `git status --short data/` before and after the suite → empty; `find . -name
  '*.agent2mind.bak.*'` (excluding `node_modules`) → none; no tracked or untracked file changed by
  the suite.
- Reviewed test isolation: `AGENT2MIND_DATA`/`AGENT2MIND_STATE` point at a `mkdtemp` root created
  before the module import; `after` and per-test cleanup remove the temp dirs; the e2e test uses
  `P.DATA_FILE`, not the repo's `data/`.
- Judged the fail-closed path against the review gate, the two callers, and the CLI exit code
  (B2); inspected the e2e assertion's provenance (B3) and the missing-file branch (B4).
- No implementation file touched; `git status` was clean apart from the two report files; no server
  on 7317/7417 was started; no external network used.

## Unverified

- The read-only-directory test assumes a non-root user and a POSIX filesystem where mode 0555 denies
  create; the suite passed as `orca` here, but running the suite as root (or on a filesystem that
  ignores directory mode bits) would make `backupFile` succeed and the `EACCES` assertion fail. Not
  tested under root.
- The actual CLI/dashboard Apply against the operator's real read-only `data/` directory was not run;
  the fail-closed conclusion comes from the unit test plus source/caller inspection, not a live
  end-to-end run against the deployed state.
- Concurrent applies/prunes in multiple processes on the same `data/strategy.json` (backup-name
  collisions, last-writer-wins) were not exercised; the suite is single-process per file.
- Backup retention/growth was not measured; no cleanup exists anywhere in the repo, and this branch
  adds one more backup source. Out of scope per the brief.
- The dashboard/UI rendering of `applied: false` with a successful `fleet.json` write was not
  exercised; only the returned object and the CLI exit code were inspected.
