# Task: independent security review of T17a (S-B1 apply containment, S-B2 dispatcher allowlist)

Type: review

## Goal
The orchestrator implemented fixes for two blocking findings of `tasks/reviews/security-review-2026-11-27.md`
(S-B1, S-B2) under an orchestrator exception. Review the diff independently: are both holes closed, is
there a bypass, did anything legitimate break?

Files:
- tasks/reviews/T17a-review-r2-2026-11-28.md

## Classification and review
- Base: 34fdd2937cd07fa682fed97f3db64bfe0d9aad95. Head: branch `agent/claude/T17a-security` at 7d04e2c (round 2: fixes for your F1-F3, N1-N3 in tasks/reviews/T17a-review-r2-2026-11-28.md).
- Impact: high (security). Read-only review; write only the report file.

## Scope
- Inspect `git diff 34fdd29 7d04e2c` (src/provider-apply.mjs, src/strategy.mjs, src/lane.mjs, bin/agent-project,
  README.md, two new tests) and surrounding code.
- S-B1 bypass attempts: targets with symlinked homes, relative `providersPath`/`statePath`, a change whose
  `homeBound` is missing or attacker-controlled, `..` in rendered paths, strategies already on disk.
- S-B2 bypass attempts: symlinks, TOCTOU between check and spawn, empty `AGENT2MIND_DISPATCH` from
  `bin/serve.sh`, the assessment supervisor path (`src/assessment.mjs` defaultDispatch → agent-project).
- Regressions: legitimate project writes outside HOME (env.sh, project docs) must still apply.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict: accept / reject; each finding blocking | should-fix | note with file:line and a concrete scenario.
- [ ] Run `node --test test/security-apply-containment.test.mjs test/security-dispatcher-allowlist.test.mjs` and `npm test`
      on the head and report counts.
- [ ] Checks performed and areas not verified.

## How to verify
```bash
test -s tasks/reviews/T17a-review-r2-2026-11-28.md
git diff --stat 7d04e2c (round 2: fixes for your F1-F3, N1-N3 in tasks/reviews/T17a-review-r2-2026-11-28.md) -- . ':!tasks/reviews/T17a-review-r2-2026-11-28.md' | tail -1
```

## Constraints
- Read-only; no servers on 7317/7417; no external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-T17a-r2 base=7d04e2c -->
