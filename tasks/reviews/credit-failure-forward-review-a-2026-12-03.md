# CR1 review A — credit failures forwarded; dry agent skipped

- reviewer: `dsh/deepseek-flash`
- task: `credit-failure-forward`
- branch: `agent/codex/credit-failure-forward-fix-rd22ff69f5848711c`
- base: `4e696d1`
- head: `9aacd6b` (CR1 `be9af91` + test-only fix round)
- date: 2026-12-03
- verdict: **accept** — no blocking findings

## Scope and method

Read the two briefs (`tasks/credit-failure-forward.md`,
`tasks/credit-failure-forward-fix.md`), the full `git diff 4e696d1 9aacd6b`
(5 files, +369/−45), and the surrounding recovery / eligibility code in
`src/assessment.mjs`, `src/delegation.mjs`, `src/capacity.mjs` and
`src/plan.mjs`. Ran the brief's focused tests, the full suite, `node --check`,
and the pre-push diff gate. Also ran the new recovery-budget test file against
the base implementation to confirm it is a real regression test, and ran
small throwaway probes (outside the repo tests) for budget chains, reassessment,
cooldown, future-dated marks and review-job behaviour. This review is
independent; no other review report was read.

The test-only fix commit `9aacd6b` changes only `test/assessment.test.mjs`
(+16/−3), exactly the file the fix brief allows. No implementation file is
changed by the fix round, and no new dependency is added.

## Verdict

Accept. The branch implements the operator decision without weakening the
existing `task.impact: 'high'` gate for other failure classes, without
changing the review gate, and with a bounded recovery budget. Remaining items
are non-blocking notes (A1–A6), chiefly pre-existing behaviour or deliberate
scope limits.

## Lead questions

### 1. Budget: does `prior` count only replacements, and can it loop?

Yes for normal flows. `failure()` now counts distinct
`job.task.recovery.failedAttempt` values among jobs with the same
`taskId`, `project`, `projectRoot` and `planId` (`src/assessment.mjs:1323-1325`).
`decide()` writes `recovery.failedAttempt = failed job id` for every
`retry`/`reassign` (`src/assessment.mjs:1469-1480`). Therefore:

- the first attempt has no `failedAttempt` and costs nothing;
- a `reassess` reuses the same job id and the same `recovery.failedAttempt`
  (`src/assessment.mjs:1461`, `src/assessment.mjs:1737`), so it costs nothing;
- replacement B costs one slot, replacement C costs two, etc.

`auto` requires `prior < allowed` and `planRecovery` returns `blocked` at
`attempts >= budget`, so an automatic chain cannot exceed `maxAttempts`.
Verified: existing test "maxAttempts 2 allows two automatic recoveries; the
third failure returns to the orchestrator" passes; the new test "a manual
replacement uses one budget slot even if reassessed" passes; my probe of
`maxAttempts: 1` produced B, then held the second failure with
`recovery budget used (1/1)` and created no third job.

Caveats (non-blocking): a package that supplies its own
`recovery.failedAttempt` counts as a replacement, which can only spend budget
sooner; and a change of `planId` starts a new count. Both are safer than the
old count, which treated any package carrying a `recovery` block as a recovery.

### 2. Impact: what bypasses the high-impact rule?

`forward` is exactly
`class === 'credits' || (class === 'rate_limit' && route === 'other')`
(`src/assessment.mjs:1339`). `auto` still contains
`job.task.impact !== 'high'` for every other class
(`src/assessment.mjs:1355`). The new tests cover:

- high-impact `402` → `auto === true`, reassigned to another lane;
- high-impact `429` with a 2-hour reset (`route: 'other'`) → forwarded;
- high-impact `tests failed` (`task`), `unexpected exit` (`unknown`) and
  `429` with a 2-minute reset (`route: 'same'`) → `auto === false`,
  `awaiting-orchestrator`.

The replacement is a normal `api.submit` with `recovery.excludeAgents`, so it
re-enters `localEligibility` (now including the credit overlay), JEV and the
unsure policy, the plan dispatch gate, and later the review gate. The new test
"high-impact credit forwarding still holds the replacement when JEV is unsure"
confirms the JEV/unsure hold at high impact. The review gate is not exercised by
the new credit tests, but its code path is unchanged and `liveEligibility` now
feeds it the credit outcomes, so a dry reviewer is removed from the reviewer
pool.

Caveat A1: "high impact" here means `job.task.impact === 'high'`. A package
with `impact: 'routine'` but `impactLevel: 'high'`, or a plan task with
`impact: 'high'` linked to a low-impact package, is treated as high impact by
the JEV unsure policy (`src/assessment.mjs:943`, `src/assessment.mjs:1059`) but
not by the recovery gate. That inconsistency predates CR1; see A1.

### 3. Dry-agent mark: storage, lifetime, clearing, restart, forgery, keys

- Storage: `recordCreditFailure()` appends
  `creditFailure: { agent, at, exhausted: true }` to the job record in the
  assessment journal (`src/assessment.mjs:507-514`). The journal is
  `assessments.jsonl` (or `$AGENT2MIND_ASSESSMENTS`), written with mode `0600`
  and `chmod 0600` (`src/assessment.mjs:376-382`). There is no separate backup
  file: the journal is append-only, and the mark is part of the job record.
- Scan: `latestCreditOutcomes()` folds every job's `creditFailure`, the
  credit-class `failure` fallback, and every successful completion
  (`done`, exit 0, commits > 0) by timestamp, per agent
  (`src/assessment.mjs:190-210`). Reassessment copies the still-relevant
  outcomes into `previousCreditOutcomes` so the evidence survives the cleared
  `steps` (`src/assessment.mjs:467-470`).
- Lifetime: `creditFailureCapacity()` overlays
  `tokenHeadroom: 'exhausted'` and `tokenSource: 'credits failure <at>'` only
  while `0 <= now - at < creditCooldownHours * 3600e3`
  (`src/capacity.mjs:242-246`). Default is 6 hours. `localEligibility` uses
  that overlay (`src/assessment.mjs:628-631`), so the existing
  `capacity exhausted (...)` reason excludes the lane.
- Clearing: a later successful completion on the agent at a later timestamp, or
  the cooldown expiry. A successful completion is the same evidence `tick`
  uses to accept work (done, exit 0, commits > 0); the tests cover both the
  cooldown and the success path.
- Restart: the mark is in the journal, not in memory; the tests build a new
  store and assessor over the same file and still exclude the agent.
- Stale / forged: a mark with an invalid or future `at` is ignored (`age >= 0`
  is required); an expired mark is ignored; equal timestamps prefer
  `exhausted`. A forged journal record can therefore exclude a lane (or every
  lane) only for at most the configured cooldown, not forever. It cannot cause
  an unbounded exclusion from a task package: `normalizeTaskPackage` does not
  carry `creditFailure` or `previousCreditOutcomes`.
- Keys: no key is read or printed. The only added strings are the agent id and
  the ISO timestamp in `tokenSource`.

Caveats A3 (the record remains after expiry), A4 (small timestamp race) and A5
(config surface) are notes, not defects.

### 4. All lanes dry

When `local` has no shortlist and `exhaustedLanes` (or the failed agent) is
non-empty, `failure()` appends
`; no eligible fallback, capacity exhausted for <a, b, c>` to the hold summary
(`src/assessment.mjs:1411-1413`) and returns `awaiting-orchestrator` with
`orchestrator-decision`. It does not call `decide`, so no replacement is
created. The new test "Hermes holds a credit failure and names every dry lane
when no fallback remains" passes and names `codex`, `pi` and `codebuddy`. The
job is not `qualified`/`awaiting-retry`, so the tick does not loop it.

## Findings

### A1 — note — high impact is read from `task.impact`, not `impactLevel`/linked plan

`src/assessment.mjs:1355` (also `:943` and `:1059`). Scenario: a plan task is
declared `impact: 'high'`, but the assessment package carries
`impact: 'routine'` (legacy/manual package or a plan-linked low package). The
worker fails with a non-credit class such as `network`; `runJob` computes
`impactLevel: 'high'` and will hold a JEV-unsure replacement, but `failure()`
sees `job.task.impact !== 'high'` and auto-reassigns. The same happens for a
package with `impact: 'routine', impactLevel: 'high'`. This is pre-existing
(the old auto line had the same predicate) and the brief says to keep today's
rule, so it is not introduced by CR1. It does mean the "every other class
returns a high-impact task to the Orchestrator" invariant is only true for
`impact: 'high'`. Follow-up would be to use the same effective-impact
computation as `runJob`; that is a behaviour change for a separate task.

### A2 — note — a dry reviewer is marked but its review job is not forwarded

`src/assessment.mjs:1523-1529`. Scenario: a review-gate worker fails with
`402`; `tick` records the dry mark and reports
`Review worker failed ... awaiting-orchestrator`. No replacement review job is
created, so the parent implementation stays `verifying` and the review gate
blocks until the Orchestrator acts. The dry mark is still used for future
tasks/reviewer selection. This appears deliberate: reviews are a separate
route with reviewer-independence rules, and forwarding them would be a new
route, which the brief forbids ("No other change to failure classes or
routes"). Flagging so the operator can decide whether a later CR should cover
review jobs too.

### A3 — note — cooldown expiry suppresses the overlay but does not remove the mark

`src/capacity.mjs:244` and `src/assessment.mjs:389`. Scenario: 7 hours after a
credit failure, a new task correctly proposes the agent again (probe
confirmed), but `store.creditOutcome(agent)` still returns
`{ exhausted: true, ... }`, and the `creditFailure` record remains in the
journal forever. The eligibility behaviour is correct; the note is about
journal growth and the fact that "cleared" means "no longer applied", not
"deleted". No action required for CR1.

### A4 — note — a completion timestamp slightly ahead of the assessor delays the mark

`src/assessment.mjs:1311` and `src/capacity.mjs:244`. Scenario: agent-dispatch
reports `status.finished` at T+5 ms, and `recordCreditFailure` stores T+5 ms.
`creditFailureCapacity` requires `age >= 0`; if the assessor's clock (or an
injected `deps.now()` in a test) is still at T when the next eligibility check
runs, the mark is ignored until the clock catches up. `liveEligibility` calls
`deps.now()` fresh (`src/assessment.mjs:901`), so in production this is a small
clock-skew window; with a frozen test clock it persists until the test advances
time. The `age >= 0` guard is the right defence against future-dated/forged
marks; the window is small and self-healing. A test with an injected clock would
make it explicit.

### A5 — note — `creditCooldownHours` default is not in `ASSESSMENT_DEFAULTS`

`src/capacity.mjs:242` vs `src/assessment.mjs:52-59`. The 6-hour default lives
in `creditFailureCapacity`'s default parameter. `localEligibility` and the
pre-dispatch check pass `deps.config.creditCooldownHours`, which is `undefined`
unless configured, so the default applies and a `{ creditCooldownHours: 2 }`
override works (tested). Behaviour is correct; the assessor's config object
does not advertise the knob, so a maintainer may not find it. Add it to
`ASSESSMENT_DEFAULTS` when a documentation pass touches this area.

### A6 — note — a broad `credits` text match can exclude a healthy agent

`src/delegation.mjs:653` and `src/assessment.mjs:1315`. Scenario: a task that
tests HTTP `402` responses, or a failing suite whose log contains "billing" or
"quota", fails with a test-class error; `classifyFailure` matches the
`credits` rule and the agent is marked dry for the cooldown. This is the
existing definition of a credits failure that the brief asks to use, not a new
classifier. The new consequence (6-hour global exclusion) raises the cost of a
false positive; a later change could require a provider/credit signal or
surface the classification on the hold. No regression test can distinguish a
real 402 from a test log containing 402 without provider evidence.

## Checks performed

- `git diff 4e696d1 9aacd6b` — reviewed all 5 changed files; `git diff
  4e696d1 9aacd6b --check` clean.
- `node --test test/assessment-recovery-budget.test.mjs
  test/capacity.test.mjs test/assessment-plan-recovery.test.mjs` on head —
  **51/51 pass** (my run of the brief's exact focused command; the lead's
  76/76 evidently came from a different focused set, not from a failure here).
- `node --test test/assessment.test.mjs test/assessment-recovery-budget.test.mjs
  test/capacity.test.mjs test/assessment-plan-recovery.test.mjs` on head —
  **104/104 pass**.
- `npm test` on head — **1693/1693 pass, 0 fail**.
- `node --check src/assessment.mjs && node --check src/capacity.mjs` — OK.
- Regression check: the head `test/assessment-recovery-budget.test.mjs` run
  against a clean `4e696d1` tree — **13 of 23 fail**, including the new
  budget, forwarding, cooldown, restart, cancellation and all-dry cases; 10
  existing tests pass. The new tests are genuine regression tests.
- `gate-push -C <worktree> tasks/credit-failure-forward.md 4e696d1 be9af91` —
  **accept**, `criteria.tests 0.92`.
- `gate-push -C <worktree> tasks/credit-failure-forward-fix.md be9af91
  9aacd6b` — **accept**, `criteria.tests 0.89`.
- `gate-push` over the combined `4e696d1..9aacd6b` with either single brief
  escalates on the *other* brief's files (`test/assessment.test.mjs` for the
  CR1 brief; `src/assessment.mjs`, `src/capacity.mjs`,
  `test/assessment-recovery-budget.test.mjs`, `test/capacity.test.mjs` for the
  fix brief). This is a two-brief splitting artifact, not a scope violation:
  the CR1 brief owns the source files and the fix brief owns
  `test/assessment.test.mjs`. Per-brief, the gate accepts both.
- Manual probes: `maxAttempts: 1` credit chain A→B then held at 1/1;
  reassessment of B did not add a slot; `impactLevel: 'high'` + `impact:
  'routine'` + `network` auto-recovered (A1); a review worker's 402 was marked
  dry but the review job stayed `awaiting-orchestrator` (A2); a future-dated
  mark was ignored and a past mark stopped applying after the 7-hour cooldown
  (A3/A4).

## Not verified

- A real provider `402`/billing event and the `agent-dispatch` `finished`
  timestamp under production clock skew; no network/provider access was used.
- A credit-replacement that completes and then enters the review gate end to
  end (the new tests disable the reviewer policy; the code path is unchanged
  and `liveEligibility` now receives credit outcomes, but no test asserts the
  full gate for a credit replacement).
- A full plan-backed high-impact task with a low-impact package and a
  non-credit failure (A1 was shown with `impactLevel` and reasoned for the
  linked-plan case; the plan fixture needs a dispatched plan task).
- A real systemd/service restart (tests use a new store/assessor over the same
  file, which is the relevant persistence unit).
- Dashboard/UI rendering of the new `no eligible fallback` hold and
  `queued for reassessment` reason; no UI files were inspected.
