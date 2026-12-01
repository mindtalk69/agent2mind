# Independent review — assessment-requeue-loop-followup (RQ1 follow-up)

- **task**: `assessment-requeue-loop-followup`
- **base**: `5be93e9b37ca8d64d6784cd6c2eb2c1e76266e56` — **head**: `7f24c48f1cee54b085edb0e64d5def72f8aa5a24` (branch `agent/codex/assessment-requeue-loop-followup`)
- **reviewer**: codebuddy/hy3 (independent; no other verdict file was read)
- **verdict**: **accept** — no blocking findings, no should-fix findings; two notes.

## Scope checked

`git diff 5be93e9 7f24c48` touches exactly the three declared files: `src/assessment.mjs` (2 functional lines), `test/assessment-decide-guards.test.mjs` (+102), `test/assessment-supervisor.test.mjs` (+18).

1. **F2/N2 trigger** (`src/assessment.mjs:1427`): `checkLocalEligibility(...).status !== 'queue'` → `=== 'eligible'`. `localEligibility` returns only `eligible`, `queue`, `blocked` (`:431`, `:510`, `:521-523`), so a missing/stale caps snapshot, unreadable fleet, or zero eligible lanes no longer masquerades as `capacity freed`. Re-read `checkLocalEligibility` (`:719-725`) and the qualified-job loop (`:1418-1442`): the other four reasons (fleet/caps hash, registry version, TTL) are untouched, and a cause that actually clears still produces exactly one reassessment. The existing busy-lane and conflict tests still pass.
2. **F1 guard coverage** (`test/assessment-decide-guards.test.mjs:248-348`): three new tests cover supersede during `dispatch`, cancel on `dispatch.acknowledged`, and reassess during `dispatch` (both `queued` and `cancelled` replacement states). They exercise `acknowledgeDispatchAfterCancel` (`:292-302`), the `AssessmentRunStopped` catch (`:993-1000`), and the no-ingest path (`claimCompletion` at `:345-349`).
3. **One additional production change** (`src/assessment.mjs:286-288`): `put(duringRun)` now also throws on a run-number mismatch with the stored job. Traced through `save`/`saveRun` (`:701-705`, `:777-778`) and confirmed `duringRun: true` is used only by `runJob`. The reassess test needs this: on the base the old run's acknowledged write overwrites run 2 with run 1.

All four acceptance criteria are met. No blocking defect found.

## Findings

### N1 — The new run-mismatch guard is an extra production change with an observable behavior edge (`note`)

`src/assessment.mjs:288` is beyond the brief's stated one-line trigger change. It is justified — the reassess-during-dispatch test fails on the reviewed base (`stopped.job.run` is `1`, expected `2`, at `test/assessment-decide-guards.test.mjs:328`) and passes with it — but note both effects: it applies to every run-scoped write, including the `block()` error path (`:1026-1028`), and a late dispatch after a *reassess* (same id, `run + 1`) now takes the silent path: `put` throws, `acknowledgeDispatchAfterCancel` returns `null` because `current.run !== run` and the replacement is not terminal, so no `supervision.report` is emitted for that orphan branch. This differs from cancel/supersede, which report it. The new test explicitly asserts an empty inbox and unchanged event count for that case, so the behavior is intentional rather than an oversight. Recording for awareness; no change requested.

### N2 — Two of the three F1 tests add coverage but are not base-failing regression tests (`note`)

`test/assessment-decide-guards.test.mjs:248` and `:273` pass unchanged against the reviewed base source. They are useful branch coverage for `superseded` and the post-`dispatch.acknowledged` ordering (previously unexercised), but only `:306` (reassess) and the caps-outage supervisor test (`:111`) demonstrate a fixed defect. This is consistent with F1 being a coverage gap rather than a bug report; recorded so the regression value of each test is not overstated.

## Checks performed

- `git diff 5be93e9b37ca8d64d6784cd6c2eb2c1e76266e56 7f24c48f1cee54b085edb0e64d5def72f8aa5a24` read in full, plus `git diff --stat` (exactly three files).
- Surrounding code read: `put`/`acknowledgeDispatchAfterCancel`/`submit`/`claim` (`:165-341`), `localEligibility` (`:429-524`), `jobWriters`/`runJob` dispatch and catch (`:701-1028`), `api.run`/`decide`/`tick` (`:1052-1057`, `:1153-1217`, `:1220-1453`), `dispatchBranch` (`:606-611`).
- `node --check src/assessment.mjs`, `node --check test/assessment-decide-guards.test.mjs`, `node --check test/assessment-supervisor.test.mjs` → all ok.
- `node --test test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs` → 41 pass, 0 fail.
- `npm test` → 1584 pass, 0 fail, 0 skipped.
- Base meaningfulness: copied src/test into an isolated temp tree, replaced `src/assessment.mjs` with `git show 5be93e9:src/assessment.mjs`, ran the same two test files → 38 pass, 3 fail. Failures are exactly `capacity reassessment skips a qualified job when the capability snapshot is unavailable` (store records 10 instead of 5 across three ticks), `reassessing a cancelled in-flight dispatch leaves the new run untouched → the replacement run is queued when the old dispatch returns` (`run` 1 instead of 2), and its `cancelled` sub-case. The two other new F1 tests pass on base, as recorded in N2. Temp tree left in `/tmp` only; repository untouched by this check.
- Karpathy review: the change is surgical — one predicate narrowed, one guard widened by a single clause, tests colocated with the behaviors they cover; no new abstraction or dependency. Success criteria were made executable (base-failing tests) before judging the fix.

## Unverified

- Cross-process races (two runners holding the same store file): `withLock` serialization and snapshot invalidation were reviewed by reading only; all probes are single-process with injected fakes.
- No real worker was launched; `deps.dispatch`, `deps.readRunStatus`, `deps.inbox`, caps and fleet are fakes. The claim that a branch launched after a reassess is safe to leave un-reported was not checked against an actual worktree or downstream consumer.
- Other `blocked` causes (unreadable fleet, stale snapshot, no eligible lane) were not individually tested; they share the single `=== 'eligible'` predicate, so the caps-null test is taken as representative.
- Production tick rate / debounce timing and incident-scale store cost were not measured.
