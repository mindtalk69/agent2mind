# Task: JEV-R2 fix round 2: finish the routing-shape fix and update the pipeline fixture (JEV-R2-fix2)

Type: core

## Goal
Continue `tasks/jev-empty-evidence-fix.md` from branch `agent/grok/jev-empty-evidence-fix-r99733f0b1eba3400`
(head edee177). The previous run was killed by a service restart, not by a task error. Its preserved commit already
removes the `lanes`/`taskType` exclusion in `capabilityEvidenceGap` and replaces the wrong test; all of
`test/assessor-fallback.test.mjs` passes.

One existing test now fails, as expected under the corrected rule: `test/assessor.test.mjs:137` "pipeline persists
identity, nullable probability and timestamp, including policy reuse" expects `qualified`, gets
`awaiting-orchestrator`. Its supervisor has no `readRegistrySnapshot` override, so the routing evidence has
`capabilitySnapshot: null`, JEV is skipped by design, and the (unstubbed) MS fallback is unavailable. That test is about
how a JEV verdict is persisted, not about empty evidence, so its fixture must supply capability evidence.

Files:
- src/assessor.mjs
- test/assessor-fallback.test.mjs
- test/assessor.test.mjs

## Spec
1. In the pipeline test, add a `readRegistrySnapshot` override returning a minimal snapshot in which worker `codex`
   of project `fixture` is registered (so `jevEvidence` yields one `registered: true` candidate and a non-null
   `capabilitySnapshot`). Reuse an existing snapshot fixture shape from the tests if one fits (grep `workers:` /
   `registered` under `test/`); otherwise build the smallest object `jevEvidence` in `src/capability-registry.mjs:580`
   accepts. Keep every existing assertion of that test unchanged, including `calls === 1`.
2. Do not change any other test in `test/assessor.test.mjs`. No production change beyond what fix round 1 already
   committed, unless a test exposes a real bug; then say so.

## Acceptance criteria
- [ ] `test/assessor.test.mjs` passes, the pipeline test with its original assertions.
- [ ] `test/assessor-fallback.test.mjs` passes (routing-shaped null-snapshot test skips JEV; registered candidate calls JEV).
- [ ] `node --check src/assessor.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessor-fallback.test.mjs test/assessor.test.mjs test/jev.test.mjs test/jev-evidence.test.mjs test/mai-decision.test.mjs && npm test
```

## Constraints
- Only the files above. No change to `src/assessment.mjs`, `src/jev.mjs`, `src/mai-decision.mjs`,
  `src/capability-registry.mjs` or thresholds. No new dependency. No live JEV/MS calls in tests.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
