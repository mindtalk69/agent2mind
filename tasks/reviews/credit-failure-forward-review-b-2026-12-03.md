# Independent review b of CR1 (credit failures forwarded; dry agent skipped)

- task: credit-failure-forward (+ CR1-fix round)
- branch: `agent/codex/credit-failure-forward-fix-rd22ff69f5848711c`, head `9aacd6b`, base `4e696d1`
  (CR1 `be9af91` plus a test-only fix round)
- briefs: `tasks/credit-failure-forward.md`, `tasks/credit-failure-forward-fix.md`
- verdict: **accept** (no blocking findings)

I did not read any other review report before writing this.

## Method

Inspected `git diff 4e696d1 9aacd6b` in full (source: `src/assessment.mjs`,
`src/capacity.mjs`; tests: `test/assessment-recovery-budget.test.mjs`,
`test/assessment.test.mjs`, `test/capacity.test.mjs`), plus the surrounding
`failure()` / `decide` / `localEligibility` / `creditFailureCapacity` code at the
target head. Ran the verify on a detached worktree of `9aacd6b` (removed
afterwards); this review branch itself was not modified except for these two
report files.

## Lead questions

1. **Budget (`prior`).** `src/assessment.mjs:1323` counts the size of the set of
   distinct `task.recovery.failedAttempt` ids among jobs for the same
   task/project-root/plan — i.e. only replacement attempts created by
   `retry`/`reassign` (Hermes auto-recovery or an Orchestrator decision, both of
   which write that marker in `decide`, `src/assessment.mjs:1384`). The first
   attempt carries no `failedAttempt` link and is excluded; a reassessment reuses
   the same job id (`reassessed.job.id === manual.job.id` in the test) and adds
   no link, so it is excluded too. Each automatic reassign adds exactly one new
   link, so `prior` grows monotonically and `auto` (`prior < allowed`,
   `src/assessment.mjs:1355`) goes false once the budget is spent — a loop of
   automatic reassigns cannot exceed `maxAttempts`. Proven by the
   `maxAttempts: 1` tests that forward once and then hold with
   `recovery budget used (1/1)`.
2. **Impact bypass.** `forward` is true only for `credits`, or for `rate_limit`
   when the route is already `other` (`src/assessment.mjs:1339`); every other
   class keeps the `impact !== 'high'` rule (`src/assessment.mjs:1355`). A
   short-reset `rate_limit` (same-worker retry) therefore still holds at high
   impact. The replacement is a normal assessment: fresh eligibility that
   excludes the failed/dry agents (`src/assessment.mjs:1340`), JEV consulted on
   every failure with the verdict recorded in the recommendation, dispatch-time
   JEV/unsure policy still applies (the unsure test holds the replacement
   `awaiting-orchestrator`), and plan-backed replacements go through
   `authorizeRecovery` in `decide` (stale attempt returns an error instead of
   dispatching). No gate is skipped.
3. **Dry-agent mark.** Stored as `job.creditFailure = { agent, at, exhausted:
   true }` appended to the assessments journal (`assessments.jsonl`,
   `src/assessment.mjs:507-514`; dirs `0700`, file `0600`, lock-protected, same
   journal as all job data — no new file, no backup beyond the journal itself).
   Reassessment carries the outcomes forward via `previousCreditOutcomes`
   (`src/assessment.mjs:469`), and `latestCreditOutcomes`
   (`src/assessment.mjs:188-209`) rebuilds them from the file on every check,
   so the mark survives a restart (proven by the restart tests). It lasts until
   the cooldown expires (default 6h from `creditFailureCapacity`,
   `src/capacity.mjs:242`, overridable via assessor-config
   `creditCooldownHours`) or a later successful completion (`done`, exit 0,
   commits > 0) on that agent supersedes it; equal timestamps resolve in favour
   of the failure (conservative). A stale mark cannot exclude anyone forever
   (cooldown bounds it); malformed `at` values and future-dated `at` values are
   ignored (`age >= 0` check); a healthy agent that completes work clears
   itself. Forgery would require write access to the `0600` journal, which is
   the same trust boundary as all other job state. The mark never prints a key:
   the capacity source is the literal string ``credits failure ${at}``
   (timestamp only).
4. **All lanes dry.** `forward` still computes fresh eligibility; with an empty
   shortlist `plan.action` is `blocked`, so `auto` is false and the task is
   held `awaiting-orchestrator` — not dispatched, not looped — with
   `no eligible fallback, capacity exhausted for <agents>` naming every dry
   lane (`src/assessment.mjs:1411-1413`), proven by the all-dry test.

## Findings (no blocking findings; accept)

- B1 (note, `src/assessment.mjs:52-59`, `src/capacity.mjs:242`): the 6-hour
  cooldown default lives only in `creditFailureCapacity`'s parameter default;
  `ASSESSMENT_DEFAULTS` has no `creditCooldownHours` entry, so the effective
  production default is undiscoverable from the config surface. Works as
  specified, but adding it to the defaults would document it.
- B2 (note, `src/assessment.mjs:188-209`): `latestCreditOutcomes` scans the
  whole journal on every eligibility check and every failure. Same order as the
  existing `readAll()` scans, so no regression, but worth knowing as the
  journal grows.
- B3 (note, `src/assessment.mjs:1314-1318`): `recordCreditFailure` runs before
  the cancelled/superseded/lease-reclaimed early return, so a 402 on an attempt
  that is then reported duplicate (e.g. cancelled during JEV advice) still
  marks the lane dry. Conservative and correct as capacity evidence — the 402
  really happened — just noting the mark outlives the duplicate report.
- B4 (note, scope gate): `gate-push` on the combined range `4e696d1..9aacd6b`
  against the CR1 brief alone escalates on `test/assessment.test.mjs`, which
  belongs to the `-fix` brief. Each round accepts against its own brief (see
  checks); the branch simply spans two briefs.

## Checks performed (all observed, detached worktree of 9aacd6b)

- `node --test test/assessment.test.mjs test/assessment-recovery-budget.test.mjs`:
  76/76 pass.
- `node --test test/assessment-recovery-budget.test.mjs test/capacity.test.mjs test/assessment-plan-recovery.test.mjs`:
  51/51 pass.
- `npm test`: 1693/1693 pass, 0 fail.
- `gate-push -C <worktree> tasks/credit-failure-forward.md 4e696d1 be9af91`:
  accept (`tests: 0.93`).
- `gate-push -C <worktree> <fix-brief> be9af91 9aacd6b`: accept
  (`tests: 0.89`).
- `test -s` on both report files plus JSON parse (per How to verify): done
  after writing.

## Unverified

- Live multi-agent behaviour (real 402 from a provider, real restart of the
  service process): covered only by fixture tests with injected clocks and new
  store instances on the same file, which is the closest the suite gets.
- JEV model scoring inside `gate-push` (opaque criteria scores `0.93`/`0.89`
  taken at face value; deterministic scope/test checks passed).
