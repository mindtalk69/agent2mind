# Task: independent security review of T17b (S-B3 MCP assessment_submit boundary)

Type: review

## Goal
The orchestrator implemented a fix for blocking finding S-B3 of `tasks/reviews/security-review-2026-11-27.md`
(S-B3) under an orchestrator exception. Review the diff independently: are both holes closed, is
there a bypass, did anything legitimate break?

Files:
- tasks/reviews/T17b-review-2026-11-28.md

## Classification and review
- Base: dac3c5d. Head: branch `agent/claude/T17b-security` at 88a0afb.
- Impact: high (security). Read-only review; write only the report file.

## Scope
- Inspect `git diff dac3c5d 88a0afb` (src/provider-apply.mjs, src/strategy.mjs, src/lane.mjs, bin/agent-project,
  README.md, two new tests) and surrounding code.
- Bypass attempts: projectRoot via symlink into the roots, a project root that is itself a symlink, `..` in brief,
  dispatch without planId via other MCP tools (assessment_decide authorize/retry/reassign, assessment_failure),
  and whether Hermes' legitimate flow (docs/hermes-supervisor-instructions.txt) still works.
- Judge the documented limit: all agents run as one Linux user; is anything claimed beyond what this enforces?
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict: accept / reject; each finding blocking | should-fix | note with file:line and a concrete scenario.
- [ ] Run `node --test test/security-apply-containment.test.mjs test/security-dispatcher-allowlist.test.mjs` and `npm test`
      on the head and report counts.
- [ ] Checks performed and areas not verified.

## How to verify
```bash
test -s tasks/reviews/T17b-review-2026-11-28.md
git diff --stat 88a0afb -- . ':!tasks/reviews/T17b-review-2026-11-28.md' | tail -1
```

## Constraints
- Read-only; no servers on 7317/7417; no external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-T17b base=88a0afb -->
