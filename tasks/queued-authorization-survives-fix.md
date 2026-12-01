# Task: HQ1 fix round: the shared override test helper must not assert the new field (HQ1-fix)

Type: core

## Goal
Branch `agent/grok/queued-authorization-survives` (head 14522a2, base 2267a3b) is accepted by review B
(`agent/kimi/review-queued-authorization-survives-b`, bed20cf) with one should-fix, B1: the shared helper
`qualifiedOverride` in `test/assessment-supervisor.test.mjs` (~273) asserts
`qualified.steps.jev.namedAgent === named.agent`. `namedAgent` is added by this branch, so on the base the three override
tests stop in the helper (`undefined !== 'codex'`) instead of at the behavior they protect. The regression tests must fail
on the base at their own assertions. Review A (`agent/codebuddy/review-queued-authorization-survives-a`, 5906ab9) accepts
with the same finding (N1) and N2: chained carries and the fallback for an override recorded before this change are
verified only by the reviewers' temporary harnesses, not by the suite.

Files:
- test/assessment-supervisor.test.mjs

## Spec
1. Remove the `namedAgent` assertion from `qualifiedOverride`. Keep every other assertion in the helper.
2. Add one test, "authorize records the agent and model the override names": authorize a JEV-escalated job and assert
   `steps.jev.namedAgent`/`namedModel` equal `steps.local.proposed.agent`/`.model`. It may fail on the base.
3. Add one test (review A N2), "an override survives two availability reassessments in a row": authorize, keep it
   `qualified` across two availability reassessments (e.g. two `capacity freed` ticks where the named lane stays busy
   the first time, or `assessment expired`), then dispatch. Assert `carriedFromRun` is the previous run each time,
   `overriddenBy`/`note` unchanged, and the JEV stub called once in total.
4. Add one test (review A N2), "an override recorded before namedAgent existed is still carried": authorize, then remove
   `namedAgent`/`namedModel` from the stored `steps.jev` (rewrite the job through the store, as other tests in this file
   patch stored jobs), free capacity for the same proposal: dispatched, `via: 'orchestrator-override'`, JEV not called
   again.
5. No change to `src/` and no change to the other new tests' assertions.

## Acceptance criteria
- [ ] With the head's test file on the base implementation (2267a3b `src/assessment.mjs`), the test "an orchestrator
      override survives a capacity reassessment of the same proposal" fails at `next.state` (`awaiting-orchestrator !==
      dispatched`) or at its `jev.calls`, not inside `qualifiedOverride`. Report the failing line.
- [ ] The capacity test still fails on the base; the changed-agent and fleet-change tests pass on the base (they pin
      behavior the base already has).
- [ ] The two N2 tests pass on the head.
- [ ] On the head: `node --test test/assessment-supervisor.test.mjs test/assessment.test.mjs` all pass; `npm test` green.

## How to verify
```bash
node --test test/assessment-supervisor.test.mjs test/assessment.test.mjs && npm test
```

## Constraints
- Only the file above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
