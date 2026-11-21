# Task: Fix the confirmed findings from the adviseWorkers review

## Goal
Make `test/registry-review-fixes.test.mjs` pass (10 tests, one per finding from
`reports/review-advise-workers.md`) without breaking any existing test. These are correctness fixes
in live routing code: unknown must stay unknown, known-failing must exclude, and stale or borrowed
values must never decide an exclusion.

## Context
- File: `src/capability-registry.mjs` only (buildWorkerProfile, resolveField, adviseWorkers,
  catalogChecks). Read the report sections and the test first.
- Findings to fix (test name prefix):
  - H1 lane-level `ready:false` / `dispatchable:false` must count (lane wins over agent when false).
  - M1 `!!agent.ready`, `!!dispatchable`, `!!available` turn a missing field into false; use null.
  - M2 `readiness.capacity.tokenHeadroom`: 'exhausted' excludes ("capacity exhausted"), 'low' is
    an uncertainty ("capacity low"), anything else ignored.
  - M3 a stale field (f.stale) never decides a hard exclusion; it becomes an uncertainty naming
    "stale".
  - H2 the price check falls back to `price_1m_input_tokens_usd` when `pricing.input` is absent
    (respect laneFact / catalogFacts as for pricing.input).
  - M4 resolveField: null observations take no part in the conflict check or the value.
  - M5 when `modelMatch === 'differs'`, the configured model's benchmark (and the general-index
    fallback) earns 0 points and adds an uncertainty saying the benchmark is not for the running model.
  - M6 a worker with no configured model is excluded with reason "no configured model".
  - L ties: final tiebreak by worker id ascending. Requirements: tools must be an array (a string
    becomes [string], undefined/null becomes []). A partial snapshot (missing readiness/outcomes/
    fields) must not throw in adviseWorkers or catalogChecks.
- Do not change ADVICE_WEIGHTS values, function signatures, or the shape of returned objects.

## Scope
- In scope: `src/capability-registry.mjs`.
- Out of scope — do NOT touch: tests, other src files, docs, data, public. No package-lock.json.

## Acceptance criteria
- [ ] `node --test test/registry-review-fixes.test.mjs` passes 10/10.
- [ ] `node --test` passes in full.

## How to verify
```bash
node --test test/registry-review-fixes.test.mjs
node --test
```

<!-- Orchestrator only: agent=dsh branch=agent/dsh/registry-review-fixes base=base/registry-review-fixes -->
