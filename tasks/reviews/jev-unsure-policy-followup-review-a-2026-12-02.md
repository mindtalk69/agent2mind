# Independent review A — JEV-P1b unsure-policy follow-up

**Verdict: ACCEPT**

- Base: `2164dc981c3ee93559adefd36937f8c9ea5f89b3`
- Head: `d7b6117109b857ec7851c66e6b1a0a6be3bb1b9c`
- Reviewer: `kimi/kimi-code/k3.1-pro`
- Scope: exact base-to-head diff, surrounding assessment and plan-gate code, regression tests, and normalization/revision behavior. Line references below are at head `d7b6117`.

## Findings

None. No blocking, should-fix, or note findings.

## Lead questions

### 1. High impact, objections, unavailable/error, and fallback cannot take the policy path

- `normalizeTaskPackage` forces `impact: 'high'` to `impactLevel: 'high'`, regardless of a conflicting explicit level (`src/assessment.mjs:88-90`). A routine package with explicit `impactLevel: 'high'` also remains high when reassessment re-normalizes the stored package (`src/assessment.mjs:1278`); automatic resubmission retains the already-normalized stored task (`src/assessment.mjs:1547`). Thus a JEV-unsure result is held in both cases.
- A linked plan task with `impact: 'high'` overrides a low package level before JEV classification (`src/assessment.mjs:843-845`). The plan gate independently rejects `policy-unsure` for a high-impact plan task (`src/plan.mjs:441-448`).
- A non-agreeing level with confidence `>= 0.4`, or with `inScope < 0.5`, is classified as `objects`; only `jevClass === 'unsure'` can proceed (`src/assessment.mjs:952-966`). Concrete scenarios such as `wrong`/confidence `0.7` and `risky`/`inScope: 0.3` therefore hold even at low impact. Agreeing `best`/`plausible` levels with low scope remain `unsure`, as the operator decided.
- Only `verification.provider === 'jev'` enters classification (`src/assessment.mjs:952`). Missing-provider escalations hold. Unavailable results and thrown errors become `outcome: 'unavailable'` and hold (`src/assessment.mjs:938-951`, `src/assessment.mjs:981-985`). The assessor stamps genuine JEV results as `provider: 'jev'` (`src/assessor.mjs:58-67`), while an MS Decision fallback returns the fallback result with its own provider (`src/assessor.mjs:70-83`), so a fallback escalate cannot proceed under this policy.

### 2. Impact defaults and revision compatibility are correct

- With no valid explicit `impactLevel`, low comes only from `impact: 'low'`; missing, unknown, moderate, and routine impacts become moderate (`src/assessment.mjs:88-90`). No package without an explicit `impactLevel` newly becomes low.
- An explicit valid level wins over non-high `impact`, as required by the follow-up brief. Consequently, an already-explicit combination such as `impact: 'moderate', impactLevel: 'low'` now proceeds as low; this is the specified explicit-level behavior, not an accidental default downgrade. `impact: 'high'` still always wins.
- `taskRevision` adds a hash distinction only for low and for explicit high on a routine package (`src/assessment.mjs:157-167`). A direct base/head comparison confirmed identical revision IDs and normalized fields for existing high, routine, low, moderate, unknown, and missing-impact packages without explicit levels. High and ordinary routine IDs are unchanged; the explicit-high/routine distinction is intentional and prevents collision with the ordinary routine revision.

### 3. The code matches the operator table and configured defaults

- Low proceeds only when `unsurePolicy.low === 'proceed'`; high is unconditionally excluded; moderate proceeds only with non-null confidence strictly below `moderateMaxConfidence` (`src/assessment.mjs:960-965`). Confidence exactly `0.4` holds, as does missing confidence.
- Defaults are `{ low: 'proceed', moderateMaxConfidence: 0.4, high: 'hold' }`, merged through `deps.config.assessor.unsurePolicy` (`src/assessment.mjs:49`, `src/assessment.mjs:713-718`). The override test demonstrates that these values are configurable rather than duplicated literals.
- Objections hold for every impact. Agreeing low-`inScope` checks are unsure, then still follow the impact/confidence table.

### 4. Policy recording, events, summaries, and hold metadata are correct

- `accepted` is computed from the original JEV result before policy conversion (`src/assessment.mjs:950`). A policy-unsure escalation therefore takes the dedicated event branch, not the accepted branch containing `store.writePolicy` (`src/assessment.mjs:969-979`). The regression test also proves two policy-unsure dispatches make two JEV calls and zero `writePolicy` calls.
- `assignment.verified` names `jev-unsure-policy/2026-12-01` and includes probability, confidence, inScope, level, and impact (`src/assessment.mjs:972-977`). The summary names the unsure policy and includes probability, confidence, and impact (`src/assessment.mjs:1576-1577`).
- Every hold still includes `jevClass` (or null when no JEV classification occurred) and the effective `impactLevel` (`src/assessment.mjs:981-985`).

### 5. Regression validity and table coverage

Running the head test file against base `2164dc9` produced **21 pass / 2 fail**:

- `an unsure escalation with no provider stays held` failed because the base dispatched instead of holding.
- `an explicit high impact level holds a routine package when JEV is unsure` failed because the base dispatched instead of holding.

Those are the intended regressions. The new linked-high-plan and low-reassessment coverage tests pass on both base and head, as expected for existing behavior being pinned.

The matrix covers low/moderate/high unsure rows, moderate below/at/above the cutoff, missing confidence, confident and scope objections, unavailable JEV, missing/unknown impact, both operator agreeing-low-`inScope` cases, and agreeing high-confidence behavior. Separate tests cover policy non-reuse, configurable thresholds, MAI fallback, strict provider, explicit high, linked-plan high, low reassessment, revision separation, and the plan gate.

## Checks performed

- `git diff --check 2164dc9 d7b6117` — passed.
- `node --check src/assessment.mjs` at `d7b6117` — passed.
- Brief verification: `node --test test/assessment-jev-policy.test.mjs test/assessment-supervisor.test.mjs` at `d7b6117` — **43/43 passed**, 0 failed.
- Brief verification: `npm test` at `d7b6117` — **1662/1662 passed**, 0 failed, 0 skipped.
- Head test file against base `2164dc9` — **21 passed / 2 failed**, with only the two intended regression tests failing for the expected dispatched-instead-of-held reason.
- Supplemental base/head runtime comparison of normalization and `taskRevision` — unchanged IDs for high/routine/low/moderate/unknown/missing impact without explicit levels; explicit-level precedence checks passed.
- Lead-reported `gate-push` result: **accept**.

## Not independently verified

- I did not rerun `gate-push`; the accept above is the lead-reported result. The review constraints prohibit external network access.
- No live JEV/MS Decision provider call, real worker dispatch, server, or UI flow was exercised. Those paths were reviewed statically; execution tests used injected assessor and dispatch fakes.
