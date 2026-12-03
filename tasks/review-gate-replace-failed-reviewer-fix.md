# Task: RG4b — fix the opencode review findings on RG4

Type: core

## Goal
Gate review of RG4 (`agent/codex/review-gate-replace-failed-reviewer` at 9eefda4; opencode report on branch
`agent/opencode/review-4d6d47d4116f10f4-opencode`) accepted with one should-fix and notes. Fix S1, N1, N3;
N2 optional if trivial. Do not change behaviour outside these.

Files:
- src/assessment.mjs
- test/review-gate-replacement.test.mjs

## Findings to fix
- **S1 (should-fix):** in a mixed hold (`reviewGate.failureHold` null — the parent is held for a failed review
  *and* another reason), a manual `decide retry|reassign` on the failed review returns `ok:true` but queues a
  review that is not registered in `reviewGate.jobs`; the next tick cancels it, nothing recovers, the parent stays
  held. Required: either register the replacement in the gate (swap the id in `jobs`, record `replaced`) while
  the parent stays held for the other reason, or refuse with `{ok:false,error:'parent held for other reasons'}`.
  Never return ok for a replacement that will be cancelled. Pick register-and-keep-held if it fits the code;
  say which in the commit message.
- **N1:** the `gateReplacement` validation in `submit` must not throw when the parent record or its
  `reviewGate` is missing; return the existing `stale-review-gate` error.
- **N3:** `replaceGateReview` must catch a `deps.readFleet` failure and return a structured
  `{ok:false,error:...}` like `api.failure` does.
- **N2 (optional):** do not leave an orphan brief file when submit is rejected.

## Acceptance criteria (each a test)
- [ ] S1: mixed hold + manual retry → no ok-then-cancelled job (registered replacement or explicit refusal).
- [ ] N1: missing parent → stale-review-gate, no throw.
- [ ] N3: readFleet throws → structured error from decide.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/review-gate-replacement.test.mjs
npm test
```

## Constraints
- Base: `agent/codex/review-gate-replace-failed-reviewer`. No changes outside Files. No new dependencies.
