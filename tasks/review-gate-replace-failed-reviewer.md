# Task: RG4 — a failed gate reviewer is replaced, not a reason to hold the implementation

Type: core

## Goal
Twice on 2026-12-03 a gate review failed for reasons unrelated to the code, and recovering needed the
operator: GW3 (codebuddy exited 0 with no commits after "400 model [hy3] service info not found") and GW5
(opencode killed by a server reboot after writing its verdict). In both cases:
- the gate in src/assessment.mjs (review-gate block, lines ~1849–1890) counts the failed review job as
  `failed` and immediately blocks the implementation as `awaiting-orchestrator`;
- a replacement review (`decide retry`/`reassign` on the review job) is then dropped at once by
  `gateReviewDropSummary` (line ~84: "implementation attempt … is no longer verifying").
So no replacement can ever run without re-running the implementation.
Also, the provider error "model … not found" (and goose's "Function tools with reasoning_effort are not
supported") has no failure class in `FAILURE_RULES` (src/delegation.mjs line ~649) and is reported as `unknown`.

Files:
- src/assessment.mjs
- src/delegation.mjs
- test/review-gate-replacement.test.mjs
- test/delegation.test.mjs

## Classification and review
- Incorrect-result impact: high (review gate: a wrong change could merge unreviewed work). Two independent
  reviewers. Base: main.

## Scope
1. **Automatic replacement, bounded.** When a gate review job fails as a *worker* failure (any failure
   class except `task`; a missing or unparsable verdict file counts as `task`), the gate submits one
   replacement review through the normal path, excluding the failed reviewer agent, the implementer and
   the other gate reviewers. The implementation stays `verifying`; `steps.reviewGate.jobs` swaps the failed
   id for the replacement id and records `replaced: [{ failed, replacement, class, at }]`. At most one
   replacement per review slot; a second worker failure, or no eligible reviewer, blocks as today with
   both failures in the reason.
2. **Manual replacement.** `decide retry|reassign` on a gate review job whose implementation is
   `awaiting-orchestrator` **only** because of that review's failure returns the implementation to
   `verifying` and the new review is not dropped. Any other hold reason (rejected verdict, blocking finding)
   keeps today's drop behaviour.
3. **Model failure class.** Add `['model', …]` to `FAILURE_RULES` for provider replies such as
   `model [x] service info not found`, `model … not found|does not exist|is not supported|unknown model|
   invalid model`, and `function tools with reasoning_effort are not supported`. `recoveryForFailure`:
   `model` → `{ route: 'other', markUnavailable: true, notifyUser: true, why: 'the configured model is not
   served for this agent; repin it' }`. Test output and quoted diffs must not match (reuse the existing
   provider-line guards).
4. A verdict that exists and parses is never replaced: a `reject` or a blocking finding still holds.

## Acceptance criteria (each a test)
- [ ] Review worker exits 0 with no commits and a "service info not found" log → class `model`, one
      replacement dispatched to a different reviewer, implementation still `verifying`; replacement accepts →
      implementation accepted by the gate with the replacement's review ref.
- [ ] Second worker failure in the same slot → `awaiting-orchestrator` naming both failures.
- [ ] A rejecting verdict is not replaced.
- [ ] Manual `decide retry` on the failed review after a hold → implementation back to `verifying`, new review
      not dropped.
- [ ] `classifyFailure` returns `model` for both quoted provider messages and not for a test file or diff
      containing them.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/delegation.mjs
node --test test/review-gate-replacement.test.mjs test/delegation.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Do not relax any verdict, consistency or finding rule.
