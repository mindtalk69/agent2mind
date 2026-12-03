# Task: RG5b — prose after a qualified "no <severity> findings" line is not a finding

Type: core

## Goal
RG5 merged. opencode's accepted review S1 (`agent/opencode/review-dd0b2073f26a0858-opencode`, report under
`tasks/reviews/`): after "There are no blocking findings." a plain prose line such as "All checks passed."
is now rejected even with an empty verdict, whereas after an unqualified "No findings." the same prose is
accepted. Make the qualified line behave like the unqualified one for following prose.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Scope
- After a qualified line, following prose is judged with the same `hidesFinding` rule as after an
  unqualified declaration (a severity word or ID-shaped token still contradicts); a finding heading still
  counts as a finding.
- Every RG5 test and every existing test keeps passing.

## Acceptance criteria
- [ ] "There are no blocking findings." + "All checks passed." + empty verdict → true.
- [ ] "There are no blocking findings." + "One should-fix in auth." + empty verdict → false.
- [ ] The GW4 opencode fixture from RG5 stays true. `npm test` green.

## How to verify
```bash
node --check src/review-gate.mjs
node --test test/review-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
