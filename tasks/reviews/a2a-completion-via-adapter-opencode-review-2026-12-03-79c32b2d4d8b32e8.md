# Independent Review: a2a-completion-via-adapter

- **Task**: `a2a-completion-via-adapter` (R1 — completion through the runtime adapter + artifact-to-worktree bridge, agent-dispatch unchanged)
- **Reviewer**: `opencode/opencode-go/glm-5.3-flash`
- **Implementation branch**: `agent/codex/a2a-completion-via-adapter`
- **Reviewed base**: `affc42923c545056bb6e5781cc43d34b95c1f007`
- **Reviewed head**: `186a876e38a9984985f262de8a97f42117b4ffdf`
- **Verdict**: `accept` (0 blocking, 1 should-fix, 4 notes)

## Summary

The diff touches exactly the four allowed files: `src/assessment.mjs`, `src/artifact-commit.mjs`,
`test/artifact-commit.test.mjs`, `test/assessment-runtime-completion.test.mjs`. No new dependency
(`package.json` unchanged), and `src/runtimes/agent-dispatch.mjs` is untouched — the agent-dispatch
path keeps its original dispatch and worktree-status polling (`defaultDispatch` is now reached
through `getAdapter`, but `getAdapter` resolves a lane without `runtime` (or with
`'agent-dispatch'`) to the registered agent-dispatch adapter whose dispatch/status are the original
`defaultDispatch`/`readRunStatus`), and the new default `readStatus` delegates to
`deps.readRunStatus(projectRoot, branch)` for legacy/agent-dispatch jobs (covered by the legacy test).

Completion loop (`tick`, src/assessment.mjs:1559–1634) now: (a) strips the completion claim and
reclaims a previously ingested bridge result without re-materializing (`artifactsIngested`), (b) for
remote runtimes polls `deps.readStatus` → `getAdapter(runtime).status({task, ref, branch})`,
mapping `failed`/`cancelled` → failed evidence and treating other states as "keep polling",
(c) reports `question` states to the coordinator once per distinct detail (`recordRuntimeQuestion`
dedupes by digest), and (d) on remote `done` runs `materializeArtifacts` to commit the returned
artifacts onto a fresh branch/worktree, then finalizes as done or as a task-class failure with the
artifact error surfaced in summaries and failure classification.

## Acceptance criteria check

1. **agent-dispatch path unchanged; existing tests pass without edits** — confirmed. No existing
   test file is modified in the diff; `npm test` is green (1734 pass / 0 fail). The legacy test
   asserts `readRunStatus` is still called with `[projectRoot, branch]` after the new
   `dispatch.runtime`/`dispatch.ref` fields are removed from a stored job.
2. **fake runtime: running/done+artifacts/failed/question handled** — confirmed by
   `test/assessment-runtime-completion.test.mjs`: `running`/`unknown` keep the job dispatched with
   no branch created; `done` with artifacts materializes a reviewable branch (1 commit,
   `worker.done` emitted, `readRunStatus` on the worktree reports `done`); `failed` and
   `cancelled` produce `awaiting-orchestrator` with a `task` failure class; `question` emits exactly
   one coordinator notice across repeated polls and leaves the job dispatched. An interrupted
   finalization resumes from the persisted artifact completion without recreating the branch.
3. **artifact-commit refusals, nothing written** — `test/artifact-commit.test.mjs` covers: path not
   in the task allowlist, `..` traversal, absolute paths (POSIX and `C:`), NUL and backslash,
   `.git`/`.agent-status`, non-text artifacts, >1 MiB per file / >4 MiB total / >32 files, existing
   branch (head preserved), symlinked parent and symlinked leaf, and a commit that would be empty.
   All rejection paths leave zero worktrees, zero branches, and untouched project files. Symlink
   checks necessarily run after worktree creation (they must inspect the real worktree), but the
   rollback path removes the created worktree and branch and the tests assert that.
4. **npm test green; no new dependency** — confirmed (1734/1734; only `node:` builtins imported).

## Security review of the bridge (src/artifact-commit.mjs)

- Path validation before anything is created: allowlist membership first, then `validArtifactPath`
  (relative, no `..`, no empty/`.` components, no `.git`/`.agent-status` component, no `\0`/`\`,
  no drive prefix). Duplicate artifact paths rejected.
- `writableTarget` walks every parent with `lstat` (symlink-to-directory fails `isDirectory`),
  resolves realpaths and rejects escape from the worktree; the final component must be absent or a
  regular file. Writes use `O_NOFOLLOW`, so a symlink swapped into the final component fails.
- Git inputs are hardened: `check-ref-format`, branch may not start with `-`, `dispatchArgErrors`
  on `base`, author matched against `[A-Za-z0-9._-]+`, hooks and fsmonitor suppressed for checkout
  and commit, `--literal-pathspecs` so glob characters in filenames are literal (tested with
  `literal[AB].txt`), and the status file is written `wx` (never overwrites).
- Failure cleanup removes the worktree and branch; a cleanup failure is reported rather than
  silently ignored.
- The worktree path is `worktreeBase(projectRoot)/sanitize(branch)`, matching the existing
  `src/runs.mjs` convention; the sanitized name can collide for two distinct branches, which fails
  safe as `artifact_worktree_exists`.

## Findings

No `blocking` findings.

### S1 — A crash or lease expiry between the artifact commit and its store record misreports a succeeded ingest as `artifact_branch_exists` (should-fix)

`materializeArtifacts` is not idempotent across the window between `git commit`
(src/artifact-commit.mjs:110) and `store.updateClaimedCompletion` persisting
`artifactsIngested: true` (src/assessment.mjs:1588–1589). The completion claim is not extended
during materialization, and restarts are a first-class scenario in this store (the comment at
src/assessment.mjs:537 and the interruption test exercise the post-record case only). If the
process dies or the 5-minute claim lapses in that window, the reclaim finds no `artifactsIngested`
marker, polls the runtime again, gets `done` again, and re-runs `materializeArtifacts`, which now
fails with `artifact_branch_exists` (or `artifact_worktree_exists`) even though the branch holds the
correct commit — recording a task failure for work that succeeded, with orchestrator cleanup
required. Suggested direction: make the ingest idempotent (e.g. if the branch already exists,
verify it contains exactly the expected artifact paths and treat the ingest as already done, or
record the intent before committing). The window is narrow (materialize is bounded by 30 s git
timeouts against a 5-minute lease), hence should-fix rather than blocking.

### N1 — Eligibility does not validate a lane's declared runtime against registered adapters (note)

`localEligibility` copies `lane.runtime` into the shortlist (src/assessment.mjs:713) without
checking `listAdapters()`. A fleet.json lane with a typoed `runtime` is proposed, and dispatch then
fails cleanly with `unknown_runtime` → `awaiting-orchestrator` (no worker started, plan marked
failed). Safe, but the orchestrator learns about it one round later than necessary; a cheap
eligibility-time check would surface it in the assessment itself.

### N2 — Default `readStatus` swallows every adapter error (note)

The catch at src/assessment.mjs:900 treats any adapter exception as "not terminal yet". A remote
runtime whose `status()` fails persistently (bad token, network down, adapter bug) leaves the job
dispatched indefinitely with no evidence or coordinator notice — the same polling-forever semantics
as an agent-dispatch status file that never appears, so it is consistent with existing behavior,
but there is no stale-dispatch timeout for either path. Worth revisiting when R2/R3 land.

### N3 — Symlink/escape checks run after worktree creation (note)

The symlinked-parent and escape checks must inspect the freshly created worktree, so a rejected
artifact set briefly creates (and then removes) a worktree and branch. Tests assert complete
rollback and that nothing outside the worktree is written; the "nothing written" acceptance
criterion holds for artifacts. Recording the ordering explicitly for future readers.

### N4 — Repository docs not updated for the per-lane `runtime` field (note)

`readProjectFleet` now passes a per-lane `runtime` (and `a2a`) through from fleet.json, and the
shortlist exposes it, but README.md/GUIDE.md/docs/HANDOFF.md do not document the new lane field
(fleet-level `runtime.dispatcher` is documented; lane-level adapter ids are not). The brief's
`Files:` allowlist excluded docs, so this is consistent with the assignment; noting it for the
documentation pass.

## Checks performed

- Read the full diff (`git diff affc429..186a876`, 4 files, +505/−17) and confirmed scope matches
  the brief's `Files:` allowlist exactly.
- `node --check src/assessment.mjs && node --check src/artifact-commit.mjs` → passed.
- `node --test test/artifact-commit.test.mjs test/assessment-runtime-completion.test.mjs` → 14/14 pass.
- `npm test` → 1734 pass, 0 fail, 0 skipped.
- Confirmed `src/runtimes/agent-dispatch.mjs` is byte-identical to base (not in the diff) and traced
  the legacy status path (`readStatus` → `deps.readRunStatus(projectRoot, branch)`).
- Read surrounding store helpers (`acknowledgeDispatchAfterCancel`, `recordRuntimeQuestion`,
  `claimCompletion`, `updateClaimedCompletion`) and the `api.failure` classification change
  (artifact errors → task class) in context.
- Security line-by-line review of `validArtifactPath`, `writableTarget`, git arg handling, hook
  suppression, `O_NOFOLLOW`, `wx` status file, and the rollback/cleanup path.
- Verified the reclaim paths: post-record interruption (covered by test) and the pre-record window
  (found S1, not covered).
- Confirmed `package.json` unchanged (no new dependency) and no linter is configured in this repo.

## Unverified areas

- Real A2A runtimes: only the in-process fake adapter (`fake-a2a`) is exercised; no live runtime
  adapter exists yet in this diff (R2/R3 territory).
- Concurrent multi-assessor behavior under real leases was analyzed statically, not executed; S1's
  race window was reasoned from code, not reproduced.
- The `bin/agent-project` runtime.dispatcher surface (`AGENT2MIND_DISPATCH_ALLOW`) is adjacent but
  outside this diff; not re-verified.
- Long-running remote jobs (adapters returning progress over hours) and adapter timeout behavior
  beyond the 30 s git timeouts in the bridge.
