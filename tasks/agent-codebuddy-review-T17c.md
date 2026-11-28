# Task: independent security review of T17c hardening

Type: review

## Goal
The orchestrator hardened the T17a/T17b fixes from earlier reviews (`tasks/reviews/T17a-review-r2-2026-11-28.md`,
`tasks/reviews/T17b-r2-*-review-2026-11-28.md`, `tasks/reviews/T17b-r3-*-review-2026-11-28.md`). Two reviewers (T26 rule).

Files:
- tasks/reviews/T17c-codebuddy-review-2026-11-28.md
- tasks/reviews/T17c-codebuddy-review-2026-11-28.verdict.json

## Classification and review
- Base: 91df8b8 (main). Head: branch `agent/claude/T17c-security` at 54a621d. Impact: high (security). Read-only.

## Scope
- Inspect `git diff 91df8b8 54a621d`. For each item, is it closed and does anything legitimate break?
  1. `isUntrusted` allowlist (src/mcp-guard.mjs): any route that stores a channel other than 'local' for operator work and
     is now wrongly checked (regression), or a way to obtain 'local' from MCP/coordination?
  2. base/timeout (src/mcp-guard.mjs dispatchArgErrors, src/assessment.mjs normalize + defaultDispatch): bypasses
     (unicode, `@{-1}`, refs/..., very long), and legitimate values wrongly rejected (shas, `origin/main`, `agent/x/y`).
  3. canonical home in provider plan (src/provider-apply.mjs): writes still correct for normal homes; symlinked home case.
  4. relative dispatcher refusal (bin/agent-project).
- Judge the documented non-fixes (owned-target P.HOME assertion; fd-exec) honestly.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings (blocking | should-fix | note) with file:line and a reproduced scenario; checks; unverified areas.
- [ ] Verdict file per `docs/review-verdict.md`. Run `node --test test/security-hardening.test.mjs` and `npm test`; report counts.

## How to verify
```bash
test -s tasks/reviews/T17c-codebuddy-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/T17c-codebuddy-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-T17c base=54a621d -->
