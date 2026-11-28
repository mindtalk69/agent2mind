# Fix: review-gate (dsh REJECT B1, B2) + S1, S2, N1, N2 + muse N1, N2

Type: core
Base: branch `agent/codex/review-gate` (your branch). Commit on top of it.
Reviews: dsh REJECT `tasks/reviews/review-gate-dsh-review-2026-11-28.md` (branch `agent/dsh/review-review-gate`);
muse accept `tasks/reviews/review-gate-muse-review-2026-11-28.md` (branch `agent/muse/review-review-gate`).

Files:
- src/review-gate.mjs
- src/assessment.mjs
- test/review-gate.test.mjs

## B1 (blocking, verified): bind the verdict to the reviewed attempt
`readVerdicts` (src/review-gate.mjs ~118) checks task and reviewer but never `verdict.base`/`verdict.head`; report paths are
`<task>-<reviewer>-<date>`, so a same-day recovery could reuse a prior clean report. Require `verdict.head` to equal the reviewed
implementation commit (the implementer branch head at review dispatch, recorded on the review job) and `base` the implementation
base; make the report path unique per attempt (e.g. include the attempt/run or short head sha). Test the reuse scenario.

## B2 (blocking, verified): reviewer selection must match dispatch eligibility
The gate picks from all fleet lanes declaring `review` (muse, agy, dsh, kimi, grok, opencode, codebuddy), but dispatch re-applies
`caps.policy.rules.review` (data/capabilities.json: kimi, codebuddy, grok, muse, dsh) in `localEligibility` (~357), so picking agy or
opencode blocks the review. Select only lanes that will pass the same eligibility (reuse localEligibility or the same rule source),
and test the agy case.

## S1: severity from the heading
A no-id heading like `## Notes (non-blocking)` matches "blocking" (src/review-gate.mjs ~76-81). Match the severity word as the heading's
own label (exact section names Blocking / Should-fix / Notes and their common variants), not any substring.

## S2: findings outside headings/bullets
`consistent` sees only headings and -/*/+ bullets (~69); findings in tables or prose are invisible, so `[]` JSON + a report whose
findings are in a table passes. If the report has a Findings section with content the parser cannot read, treat it as inconsistent
(fail closed → orchestrator), and test it.

## N1: re-read before blocking on failure (~1162), like the verdict path (~1154).
## N2: id-shaped bullets outside findings sections (e.g. "- T27 tests pass" under Checks) must not count as findings (~73).
## muse N1: advisory mode with an unreadable fleet must report it, not silently dispatch nothing (~1111).
## muse N2: a partial reviewer shortfall should dispatch the available review(s) and record the shortfall, then block for the
orchestrator after they report, instead of blocking immediately (~1136).

## How to verify
```bash
node --check src/review-gate.mjs && node --check src/assessment.mjs
node --test test/review-gate.test.mjs
npm test
```

## Constraints
No other changes; no new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=codex branch=agent/codex/review-gate-fix base=agent/codex/review-gate -->
