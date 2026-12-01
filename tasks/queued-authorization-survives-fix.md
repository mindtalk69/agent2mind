# Task: HQ1 fix round: the shared override test helper must not assert the new field (HQ1-fix)

Type: core

## Goal
Branch `agent/grok/queued-authorization-survives` (head 14522a2, base 2267a3b) is accepted by review B
(`agent/kimi/review-queued-authorization-survives-b`, bed20cf) with one should-fix, B1: the shared helper
`qualifiedOverride` in `test/assessment-supervisor.test.mjs` (~273) asserts
`qualified.steps.jev.namedAgent === named.agent`. `namedAgent` is added by this branch, so on the base the three override
tests stop in the helper (`undefined !== 'codex'`) instead of at the behavior they protect. The regression tests must fail
on the base at their own assertions.

Files:
- test/assessment-supervisor.test.mjs

## Spec
1. Remove the `namedAgent` assertion from `qualifiedOverride`. Keep every other assertion in the helper.
2. Add one test, "authorize records the agent and model the override names": authorize a JEV-escalated job and assert
   `steps.jev.namedAgent`/`namedModel` equal `steps.local.proposed.agent`/`.model`. It may fail on the base.
3. No change to `src/` and no change to the other new tests' assertions.

## Acceptance criteria
- [ ] With the head's test file on the base implementation (2267a3b `src/assessment.mjs`), the test "an orchestrator
      override survives a capacity reassessment of the same proposal" fails at `next.state` (`awaiting-orchestrator !==
      dispatched`) or at its `jev.calls`, not inside `qualifiedOverride`. Report the failing line.
- [ ] The capacity test still fails on the base; the changed-agent and fleet-change tests pass on the base (they pin
      behavior the base already has).
- [ ] On the head: `node --test test/assessment-supervisor.test.mjs test/assessment.test.mjs` all pass; `npm test` green.

## How to verify
```bash
node --test test/assessment-supervisor.test.mjs test/assessment.test.mjs && npm test
```

## Constraints
- Only the file above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
