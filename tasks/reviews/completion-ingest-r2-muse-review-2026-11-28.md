# Completion-ingest-fix independent review (muse, round 2) — PRD T6

- Date: 2026-11-28
- Type: independent read-only review of `agent/codex/completion-ingest-fix`; no implementation file changed, no server on 7317/7417, no external network.
- Base: `cb3dd4e` (`agent(codex): agent/codex/completion-ingest`). Head: `3876ab8` (`agent(codex): agent/codex/completion-ingest-fix`).
- Diffs reviewed in full: `git diff cb3dd4e 3876ab8` (`src/assessment.mjs`, `src/completion.mjs`, `src/coordination.mjs`, `test/completion.test.mjs` — exactly the brief's Files) and the whole T6 change `git diff 9fd2a43 3876ab8`.
- Brief: `tasks/agent-codex-completion-ingest-fix.md` (on main); prior round: dsh REJECT (`2ed2d1b`, B1 blocking + S1/S2/S3 should-fix + N1/N2 notes); AGENTS.md "Current direction" rule 10 (karpathy-guidelines).

## Verdict

**ACCEPT.** Every dsh finding is addressed in the brief's Files: `worker.done` is registered and recorded through the real recorder, the completion claim is a reclaimable lease with current-owner-wins failure persistence, a test goes through the real `normalizeCoordinationEvent`, the codebuddy 429 case is pinned to `rate_limit`, and recovery attempts get deterministic `-r<hash>` branches. Focused suite 21/21 and full suite 1153/1153 pass. No blocking findings; two notes below.

Karpathy-guidelines/scope check: the fix diff is surgical (4 files, all in the brief's `Files:` list, `git diff --check` clean), adds no dependency and no speculative API. `dispatchBranch` is a genuine second call site (used by both `defaultDispatch` and the reassessment dispatch at `:802`), not a single-use abstraction. Each new branch has a test that fails without the fix's production change (lease expiry, real recorder, 429 classification, branch suffix).

## Findings

### B1 — `worker.done` registered and recorded through the real recorder (verified fixed; note)

`src/coordination.mjs:46` adds `'worker.done'` to `EVENT_TYPES`; `src/assessment.mjs:1048` emits it after the `verifying` report as before. My probe: `normalizeCoordinationEvent({ type: 'worker.done' })` now returns `ok: true` (same as `result.reported`, `plan.task.verifying`). The test fake was replaced: `test/completion.test.mjs:46` routes every emitted event through the real `recordCoordination` into a temp coordination file, and `:128-129` assert exactly one recorded `worker.done` plus a `deriveCoordination` handoff status of `result-reported`. The dsh class of false-pass is closed: an unregistered type would now fail the focused suite. Scenario re-check: successful completion (`done`, exit 0, commits 2) → job `verifying`, one `worker.done` in the coordination log.

### S1 — completion claim is a reclaimable lease; only the current owner persists failure/recovery (verified fixed; note)

`src/assessment.mjs:237-244`: `claimCompletion` now stamps `completion.claim = { id: randomUUID(), until: now + leaseMs }` (default `ASSESSMENT_DEFAULTS.leaseMs`, 5 min) and the take-guard is `Date.parse(job.steps.completion?.claim?.until) > now` — legacy markers without a claim parse to `NaN` and are reclaimable immediately. The tick skip at `:1022` uses the same expiry test, so an unexpired claim is still ingested once while an expired one is re-driven. `src/assessment.mjs:918-922`: after the awaited JEV call, `failure()` re-reads the store and returns `{ duplicate: true }` unless its claim id still matches, so a supervisor whose lease expired mid-JEV cannot overwrite the replacement ingestion's failure or start a duplicate recovery. Covered by `test/completion.test.mjs:197` (restart after lease expiry recovers `done`→`verifying` and `failed`→`awaiting-orchestrator`, exactly-once events), `:213` (legacy marker without lease recovers), and `:223` (expired failure claim loses to the replacement ingestion; one `result.reported`). The remaining crash window (claimant dies between `claimCompletion` and the outcome write, inside the lease) still strands the job until lease expiry — inherent to any lease, bounded at 5 min, and the re-drive is idempotent.

### S2 — tests use the real `normalizeCoordinationEvent` (verified fixed; note)

`test/completion.test.mjs:11,46`: the suite now imports `recordCoordination`/`readCoordination`/`deriveCoordination` and the shared `setup()` fake records through the real normalizer, asserting per-test event counts. The S1/S3/N2 tests inherit this, so the whole completion suite exercises the production event contract.

### S3 — codebuddy 429 case pinned to `rate_limit` (verified fixed; note)

`test/completion.test.mjs:178-194`: `state=done exit=0 commits=0` with `HTTP 429: usage exceeds frequency limit` in `.agent.log` → `failure()` called once with the 429 log line, `failureClass: rate_limit`, one `result.reported` carrying `rate_limit`. Matches the real incident shape from the dsh review.

### N2 — recovery branches are deterministic per attempt; first attempt unchanged (verified fixed; note)

`src/assessment.mjs:480-484`: `dispatchBranch` appends `-r<sha16(failedAttempt)>` only when `task.recovery.failedAttempt` is set; `defaultDispatch` (`:489`) and the reassessment dispatch (`:802`) both use it, so first attempts keep `agent/<agent>/<slug>`. `test/completion.test.mjs:243-262` pins: first `agent/codex/parser`, retry `agent/codex/parser-r…`, deterministic across calls, distinct per failed attempt. Dispatcher compatibility read from `/usr/local/bin/agent-dispatch:109-149`: the branch argument is a free string passed to `git worktree add -b`; a `-r<hex>` suffix needs no dispatcher change, and the fresh name dodges the existing-worktree/branch guard at `:130-131` for same-agent retries.

### N3 — `worker.done` is now also a handoff type (new note; benign)

`HANDOFF_TYPES` (`src/coordination.mjs:68`) derives from `EVENT_TYPES`, so `worker.done` joins it; it is handled explicitly in `deriveCoordination` (`:481`, sets `resultAt`) and `coordinationEffects` (`:688`, `return` effect). The focused test (`test/completion.test.mjs:129`) pins the resulting handoff status `result-reported`. Full suite green (1153/1153), so no dashboard consumer regressed. Downstream T27 consumption is still unbuilt and unverified (see below).

## Checks performed

- Read the full fix diff `cb3dd4e..3876ab8` and the whole T6 diff `9fd2a43..3876ab8`; read surrounding `claimCompletion`/tick/`failure`/`decide`/`dispatchBranch` code and `HANDOFF_TYPES`/`deriveCoordination`/`coordinationEffects`.
- `node --check` on `src/assessment.mjs`, `src/coordination.mjs`, `src/completion.mjs` → pass.
- `node --test test/completion.test.mjs` → **21 tests, 21 pass, 0 fail** (was 15 in round 1; +6 new).
- New-test slice `--test-name-pattern='429|lease|legacy|expired failure claim|distinct deterministic'` → 6 pass.
- `npm test` → **1153 tests, 1153 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**.
- `git diff --check cb3dd4e 3876ab8` → clean; `git diff --name-only` → exactly the 4 allowed Files.
- Own probes: `normalizeCoordinationEvent` accepts `worker.done`/`result.reported`/`plan.task.verifying` (`ok: true`); dispatcher script read confirms free-form branch passthrough.
- `src/completion.mjs:44` (N1 fix: skip log tail for `running`, keep it for terminal states) covered by the updated test at `test/completion.test.mjs:81-90`.
- Karpathy-guidelines/scope check as above.

## Areas not verified

- No live agent dispatch/worker execution; no server on 7317/7417; no external network; no live JEV/provider call (fixtures/stubs only). Lease-expiry, two-supervisor race, and 429 probes are synthetic (the new tests).
- No end-to-end run of `defaultDispatch` → real `agent-project` → worktree → tick against the `-r<hash>` branch; dispatcher acceptance inferred from reading the script, not exercised.
- No real plan-backed job through `runJob` + recovery dispatch end to end; plan path exercised via fixture plans in tests.
- T27's consumer of `worker.done` does not exist yet; downstream use unverified.
- Windows paths, multi-account `AGENT2MIND_AGENT_HOME`, remote project roots, `.agent.log` symlink/FIFO edge cases not exercised.
