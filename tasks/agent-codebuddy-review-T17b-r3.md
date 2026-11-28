# Task: independent security review of T17b round 2 (S-B3 at the api.submit choke point)

Type: review

## Goal
Round 1 was REJECTED (`tasks/reviews/T17b-review-2026-11-28.md` on branch `agent/codebuddy/review-T17b`: F1 coordination_record
bypass, S1 authorize bypass, S2 planId broke the compact-brief flow, S3/N1-N4). Round 2 moved the checks into
`api.submit` for untrusted channels. Decide accept or reject. Two reviewers review this independently (security, T26 rule).

Files:
- tasks/reviews/T17b-r3-codebuddy-review-2026-11-28.md
- tasks/reviews/T17b-r3-codebuddy-review-2026-11-28.verdict.json

## Classification and review
- Base: 590151c (main). Head: branch `agent/claude/T17b-r2` at e55800d (round 3: fixes muse's round-2 B1 and S1 in tasks/reviews/T17b-r2-muse-review-2026-11-28.md). Impact: high (security). Read-only.

## Scope
- Inspect `git diff 590151c e55800d` (src/mcp-guard.mjs, src/assessment.mjs submit/decide/runJob, mcp/capabilities.mjs, tests).
- Try every route into the assessor: MCP assessment_submit, coordination_record → supervisor tick, assessment_decide
  (authorize, retry, reassign, reassess), assessment_failure, hermes-cli, scheduled recovery. Can an untrusted package
  reach dispatch without the path check, or downgrade its channel to 'local'?
- Check the re-check happens before `markDispatched`, canonical paths are what is dispatched, and the compact-brief Hermes
  flow (`docs/hermes-supervisor-instructions.txt:68`) still dispatches.
- Judge the documented same-user limit honestly (nothing claimed beyond what is enforced).
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings (blocking | should-fix | note) with file:line and a reproduced scenario; checks; unverified areas.
- [ ] Verdict file per `docs/review-verdict.md` schema (reject needs >= 1 blocking finding; accept none).
- [ ] Run `node --test test/security-mcp-submit.test.mjs` and `npm test` on the head; report counts.

## How to verify
```bash
test -s tasks/reviews/T17b-r3-codebuddy-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/T17b-r3-codebuddy-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-T17b-r3 base=e55800d -->
