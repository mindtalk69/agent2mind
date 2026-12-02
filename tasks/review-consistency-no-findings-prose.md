# Task: the review report check accepts a "No findings." sentence followed by prose (RC1)

Type: core

## Goal
Hermes held an accepting review as `report/verdict findings inconsistent` although report and verdict agree (no
findings). Evidence: `agent/codebuddy/review-d8ec7a4b9db43176-codebuddy`, report
`tasks/reviews/capabilities-credit-isolation-codebuddy-review-2026-12-01-d8ec7a4b9db43176.md`, verdict `findings: []`.
Under `## Findings` the only line is:

`**No findings.** There are no blocking, should-fix, or note findings for this diff. The parameter is wired correctly, ...`

`consistent()` in `src/review-gate.mjs` (~80-140) recognizes a no-findings declaration only when the whole line is
`No findings` / `No <severity> findings` / `None` (regex ~100). A line that starts with that declaration and continues
with prose is treated as unsupported prose inside the findings section, so the check fails closed. The lead reproduced
it: the report prefix is consistent through line 45 and turns inconsistent at line 46.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Spec
1. Treat a findings-section line as a no-findings declaration when its **first sentence** (after removing `*`/backticks)
   is one of the forms already accepted (`No findings`, `No blocking|should-fix|note findings`, `None`), ending in `.`
   or `!`, and the rest of the line is prose that contains no finding ID (the same ID pattern the function already uses,
   anywhere in the line). Everything after the first sentence is ignored for the declaration.
2. Everything else stays as it is: the line still sets `declaredNoFindings`, so later list/table/block syntax in the
   same section still fails closed; any ID-shaped token still makes the line a finding (or a failure); a verdict with
   findings plus a no-findings line stays inconsistent.
3. No other change in `src/review-gate.mjs`.

## Acceptance criteria
- [ ] Test (fails on main): `## Findings\n**No findings.** There are no blocking, should-fix, or note findings for this diff. The suite is green.` with `findings: []` → consistent `true`.
- [ ] Test: `## Findings\nNo findings. S1 was considered and rejected.` with `findings: []` → `false` (ID in the prose).
- [ ] Test: the accepted line above plus a following `- item` bullet in the same section → `false`.
- [ ] Test: the accepted line above with a verdict that has one finding → `false`.
- [ ] Every existing case in `test/review-gate.test.mjs` passes unchanged; `node --check src/review-gate.mjs`; `npm test` green.

## How to verify
```bash
node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
