# Task: independent security review of T17d follow-ups

Type: review

## Goal
The orchestrator hardened the T17a/T17b fixes from earlier reviews (`tasks/reviews/T17a-review-r2-2026-11-28.md`,
`tasks/reviews/T17b-r2-*-review-2026-11-28.md`, `tasks/reviews/T17b-r3-*-review-2026-11-28.md`). Two reviewers (T26 rule).

Files:
- tasks/reviews/T17d-r2-muse-review-2026-11-28.md
- tasks/reviews/T17d-r2-muse-review-2026-11-28.verdict.json

## Classification and review
- Base: 0b0272a (main). Head: branch `agent/claude/T17d-security` at 7dc2d23 (round 2: agy round-1 REJECT B1 — the private copy was deleted before agent-dispatch --bg re-executes "$(realpath "$0")"; now a kept, content-addressed copy in $STATE/dispatchers; S1 noexec /tmp avoided). Impact: high (security). Read-only.

## Scope
- Inspect `git diff` of the branch against main. Items: (1) supervisor reassessment re-check (src/assessment.mjs tick step 2) — can an untrusted job still be resubmitted with changed paths, and does a trusted job behave exactly as before; (2) privateDispatcherCopy (src/lane.mjs) + its use in bin/agent-project — copy made after the check, 0700, content equal, cleanup on every path (including a dispatcher that fails or is killed), no behaviour change for operator --dispatcher/AGENT2MIND_DISPATCH; (3) the documented non-fix (P.HOME at the shared writer) — is the reasoning sound?
- Judge the documented non-fixes (owned-target P.HOME assertion; fd-exec) honestly.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings (blocking | should-fix | note) with file:line and a reproduced scenario; checks; unverified areas.
- [ ] Verdict file per `docs/review-verdict.md`. Run `node --test test/security-hardening-2.test.mjs` and `npm test`; report counts.

## How to verify
```bash
test -s tasks/reviews/T17d-r2-muse-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/T17d-r2-muse-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-T17d-r2 base=7dc2d23 -->
