# Fix: decision-fallback review S1 + N1

Type: core
Base: branch `agent/copilot/decision-fallback` (your branch, head 12bd8b3). Commit on top of it.
Review: `tasks/reviews/decision-fallback-review-2026-11-28.md` on branch `agent/codebuddy/review-decision-fallback` (verdict accept, 1 should-fix).

Files:
- src/assessor.mjs
- test/assessor-fallback.test.mjs
- test/assessor.test.mjs
- test/h2o-decision.test.mjs
- test/mai-decision.test.mjs

## S1 (should-fix): remove the undocumented third opt-out
`src/assessor.mjs:40-41` skips the MS fallback when `config.checkDecision` is set without `config.assessMai`. The brief allows only two opt-outs (`config.fallback === false`, `A2M_ASSESSOR_FALLBACK=off`). Drop the third clause; where existing tests inject a fake `checkDecision` and expect `unavailable`, add `fallback: false` to their config (`test/assessor.test.mjs:15,36,41,48`, `test/h2o-decision.test.mjs:136-183`, `test/mai-decision.test.mjs:66-71`; verify the exact lines).

## N1: test MS escalate
Add a test: JEV unavailable, MS returns `escalate` → result `outcome: 'escalate'`, `decidedBy: 'ms-decision'`, `fallback: true`, `primary` present.

## How to verify
```bash
node --check src/assessor.mjs
node --test test/assessor-fallback.test.mjs test/assessor.test.mjs test/h2o-decision.test.mjs test/mai-decision.test.mjs
npm test
```

## Constraints
No other changes. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=copilot branch=agent/copilot/decision-fallback-fix base=agent/copilot/decision-fallback -->
