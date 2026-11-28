# Fix 2: review-gate round-2 review S2 (dsh) + N3, N4 — T29 rule, before merge

Type: core
Base: branch `agent/codex/review-gate-fix` (your branch). Commit on top of it.
Review: `tasks/reviews/review-gate-r2-dsh-review-2026-11-28.md` on branch `agent/dsh/review-review-gate-fix` (accept, 1 should-fix).
muse round 2: accept, no findings.

Files:
- src/review-gate.mjs
- src/assessment.mjs
- test/review-gate.test.mjs

## S2 (should-fix; matters because policy is now `mandatory` and T27 auto-accepts)
`consistent()` fails closed only while `section && !inFinding` (src/review-gate.mjs ~94): after the first heading finding, a later
table row, prose or bare-bullet finding is treated as detail and ignored. Example: `## Findings` / `### S1 - First (should-fix)` /
a table row `| B2 | blocking | ... |` → the blocking B2 is invisible, JSON with only S1 is judged consistent. Any finding-shaped content
(an id like B1/S2/N3 at the start of a table row, bullet or line) inside a Findings section must be parsed or make the report
inconsistent (fail closed). Test exactly that example.

## N3: an indented continuation line of a bullet finding, and a '- None.' bullet under '## Findings', must not make a report
inconsistent (src/review-gate.mjs ~110-118).

## N4: async dispatch error mapping (src/assessment.mjs ~519-524): a non-zero agent-project exit must map to the same
`{ ok: false, error: 'exit_<code>', detail: <tail> }` as the sync path, not `error: 1` with the message. Test it.

## How to verify
```bash
node --check src/review-gate.mjs && node --check src/assessment.mjs
node --test test/review-gate.test.mjs
npm test
```

## Constraints
No other changes; no new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=codex branch=agent/codex/review-gate-fix2 base=agent/codex/review-gate-fix -->
