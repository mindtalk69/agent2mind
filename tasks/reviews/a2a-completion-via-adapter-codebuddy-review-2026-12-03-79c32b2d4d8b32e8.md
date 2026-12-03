# R1 — completion through the runtime adapter + artifact→worktree bridge: independent review (codebuddy/hy3, 2026-12-03)

**Verdict: ACCEPT** — no blocking findings; one `should-fix` and one `note`. Base `affc42923c545056bb6e5781cc43d34b95c1f007`, head `186a876e38a9984985f262de8a97f42117b4ffdf`. Reviewed exactly `git diff affc42923c545056bb6e5781cc43d34b95c1f007 186a876e38a9984985f262de8a97f42117b4ffdf`: four files, +505/−17 (`src/artifact-commit.mjs`, `src/assessment.mjs`, `test/artifact-commit.test.mjs`, `test/assessment-runtime-completion.test.mjs`), no dependency or out-of-scope changes. Judged against `tasks/a2a-completion-via-adapter.md`, `tasks/runtime-adapter-contract.md`, and the surrounding store/assessor code.

Assumptions stated up front (karpathy §1): `HEAD` in this worktree equals the reviewed head and the tree was clean on entry, so line numbers refer to the reviewed head. The A2A adapter from the earlier spike is not present in this checkout (`src/runtimes/` contains only `agent-dispatch.mjs`), so the fake adapter in the new test is the only runtime exercised. Passing tests here prove internal consistency of the bridge, not interoperability with a real A2A worker. Only the two review files were written; no implementation file, server, merge or push.

## Findings

### S1 — A lost completion write after materialization is re-classified as `artifact_branch_exists` and orphans the branch (should-fix)

There is a crash window between the successful git side effect and the persistence that marks the result as ingested. `src/assessment.mjs:1581-1590` calls `materializeArtifacts()` (which creates the worktree, branch and commit), then persists `artifactsIngested: true` via `store.updateClaimedCompletion()`. The reclaim path at `src/assessment.mjs:1567` decides whether to re-materialize solely from that persisted marker: `const ingested = remote && recorded.artifactsIngested`. If the process dies after the commit but before the store write lands, the marker is absent, so the next tick polls the adapter again, sees `done` again, and calls `materializeArtifacts()` a second time. `src/artifact-commit.mjs:84` then refuses its own branch with `artifact_branch_exists`, and `src/assessment.mjs:1586-1588` converts that into a **task failure**, even though the artifacts were committed successfully. The existing resume test (`test/assessment-runtime-completion.test.mjs`, "a persisted artifact completion resumes after its claim expires") covers only the opposite window — write succeeded, return value lost — so this case is not caught.

Reproduced on this checkout with a read-only probe that registered a fake adapter, drove a job to `dispatched`, returned `done` with an artifact, made `store.updateClaimedCompletion` a no-op returning `null` (simulating the write never persisting), then forced the claim to expire and ticked again:

```
after lost write: state= dispatched branch= + agent/codex/probe-task
after reclaim: state= awaiting-orchestrator artifactError= artifact_branch_exists detail= artifact_branch_exists
branch still present= true worktree count= 2
```

Impact: a successful remote run is reported as a task failure, and the branch/worktree are left behind. The watcher cleanup only considers worktrees belonging to jobs still in `dispatched` (`src/assessment.mjs:1872`), so after the state moves to `awaiting-orchestrator` nothing reclaims them. `should-fix`, not blocking: the job is not corrupted and recovery can start a fresh branch, and the brief does not spell out this crash window — but it is a real gap in the lease-based restart story the same code is implementing. Fix direction: before treating an existing branch as foreign, check whether it is this attempt (e.g. `readRunStatus(projectRoot, branch)` yielding a matching `.agent-status` marker) and reuse it as already ingested; or make the marker key off the branch so `materializeArtifacts` can be idempotent. Add a test that drops the completion write while leaving the git side effect.

### N1 — Remote adapter errors and `setup-failed`/`timeout` statuses are polled forever with no escalation (note)

`deps.readStatus` (`src/assessment.mjs:891-902`) returns a status only for `done` and `question`, maps `failed`/`cancelled` to a failure, and silently returns `null` for everything else — including any exception thrown by `getAdapter({ runtime }).status(...)` (swallowed at `:900`). `tick` nevertheless lists `setup-failed` and `timeout` as terminal states at `src/assessment.mjs:1575`, matching what `readRunStatus` can produce (`src/completion.mjs:10`). A remote adapter that reports `setup-failed`, `timeout`, or that keeps throwing (auth/network failure) therefore leaves the job `dispatched` indefinitely, with neither a failure path nor a coordinator notice; there is no remote analogue of the supervisor's `.agent-status` timeout. This is beyond the written R1 minimum, which enumerates only `running|question|done|failed|cancelled|unknown`, so it is a note rather than a should-fix — but it should be settled before any live lane is wired to a remote runtime.

## Acceptance-criteria coverage

| Criterion | Result |
| --- | --- |
| agent-dispatch path unchanged; existing tests pass without edits | Met — `readStatus` delegates to `deps.readRunStatus(task.projectRoot, branch)` when `runtime` is missing or `agent-dispatch`; completion fields and failure classification are unchanged for that path. No existing test file was edited; full suite green. |
| Fake runtime: `running`/`done`+artifacts/`failed`/`question` handled | Met — tests 7–13 cover dispatch ref/branch capture, two non-terminal polls, concurrent `done`, claim-expiry resume, both failure states, both artifact errors, and a single deduplicated question notice. |
| artifact-commit refusals: disallowed path, `..`, absolute, oversize, existing branch, symlinked parent; nothing written | Met — tests 1–6 assert each error code, `assertNoWorktree()`, unchanged source files, and outside-symlink contents untouched. Path, size, count, branch, ref-format and realpath/`O_NOFOLLOW` guards are all ahead of any write, or rolled back. |
| `npm test` green | Met — 1734 pass, 0 fail. |
| No new dependency | Met — `git diff --exit-code <base> <head> -- package.json` clean; new module uses only `node:` builtins and existing imports. |

## Checks performed

- `git diff <base> <head>` (stat + full) and `git diff --name-only`: exactly the four deliverable files; `git rev-parse HEAD` equals the reviewed head; tree clean on entry.
- `node --check src/assessment.mjs && node --check src/artifact-commit.mjs` → OK.
- `node --test test/artifact-commit.test.mjs test/assessment-runtime-completion.test.mjs` → 14 tests, 14 pass, 0 fail.
- `npm test` → 1734 pass, 0 fail, 0 skipped.
- `git diff --exit-code <base> <head> -- package.json` → clean.
- Read `tasks/a2a-completion-via-adapter.md`, `tasks/runtime-adapter-contract.md`, `src/runtime-adapter.mjs`, `src/mcp-guard.mjs`, `src/runs.mjs`, `src/completion.mjs`, `src/runtimes/agent-dispatch.mjs`, and the store/assessor sections around every changed hunk (`:418`, `:528-557`, `:856-915`, `:1330-1404`, `:1553-1634`, `:1867-1955`).
- Static trace of agent-dispatch parity through `readStatus` → `claimCompletion` → success/failure branches; full suite green corroborates it.
- Read-only runtime probe of the crash window in S1 against a temporary git repo and fake adapter; all temp directories removed by the probe.
- Karpathy §2–§4: no speculative rewrites proposed; both findings are traceable to a concrete code path (one with a reproduction), and the review stayed within the two required output files.

## Unverified areas

- No real A2A adapter or agent exists in this checkout (`src/runtime-adapter.mjs` registers only `agent-dispatch`); the fake adapter's status shapes were supplied by the new test, so compatibility with the actual A2A status/artifact payloads was not observed.
- End-to-end behavior past `verifying` for a bridged commit (review gate, `readVerdicts`, gate-push, merge) was not exercised; the new tests stop at `verifying` plus the `.agent-status` marker.
- The TOCTOU window between `writableTarget()`'s `lstat`/`realpath` checks and `fs.mkdir`/`fs.writeFile` was reasoned about, not raced; a concurrent local actor could try to swap an absent parent for a symlink.
- `artifact_cleanup_failed` (`src/artifact-commit.mjs:121-123`) and a `status()` failure that later recovers were not exercised.
- No other reviewer verdict for this task was consulted; this is codebuddy's independent assessment.

## Verdict rationale

The deliverable implements the full written scope: dispatch records `runtime`/`ref`/`branch`, completion is routed through `getAdapter`, all five fake-runtime states are handled, and the artifact bridge refuses unsafe paths and limits before writing anything. The agent-dispatch path is byte-for-byte behaviorally preserved by the delegation in `readStatus`, and every acceptance check passes. The one reproduced defect (S1) needs a crash precisely between the git commit and the store write; it misreports a successful run and leaks a branch but does not corrupt task state, so it is `should-fix` rather than blocking. N1 is a forward-looking gap outside the brief's enumerated states. On that basis the verdict is **accept**.
