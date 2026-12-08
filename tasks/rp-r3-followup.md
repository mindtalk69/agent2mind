# Task: R3 and gate-lease follow-up: an invalid profile never becomes lane review silently, plus docs

Type: core

## Goal
These are the review notes from R3 (reviewer profiles) and the gate lease, both merged.

1. **pi S1 (R3).** `src/role-config.mjs` (around lines 101–110) drops an invalid reviewer profile
   with a warning. If the only profile is an invalid `default`, `reviewerProfiles` becomes `{}`, and
   `resolveReviewerProfile` (`src/reviewer-profile.mjs`) returns the implicit **lanes** profile. An
   operator who configured a dedicated reviewer silently gets lane review.
   - Fix: the normalizer also records `invalidReviewerProfiles: { <name>: '<errors>' }` (only when
     some were dropped).
   - In `resolveReviewerProfile`, when the name it would resolve
     (`policy.reviewer ?? defaultReviewerProfile ?? 'default'`) is in `invalidReviewerProfiles`,
     return `{ ok: false, error: 'invalid reviewer profile "<name>": <errors>' }`. That holds the
     gate, as an unknown name does today.
   - A configuration with no reviewer profiles at all keeps returning the implicit profile, exactly
     as now.
2. **opencode N1 (lease).** `src/hermes-cli.mjs` usage (around line 28) and `README.md` (the
   decision list around line 1010) do not mention `regate`. Add it:
   `regate (re-run a failed quality gate on the same implementation)`.
3. **opencode N1 (R3).** `README.md` has no section on role profiles. Add a short section,
   "Decision and reviewer profiles", next to the existing roles documentation:
   - `data/roles.json`: `decisionProfiles` and `defaultDecisionProfile`; `reviewerProfiles` and
     `defaultReviewerProfile`;
   - `fleet.json`: `policy.decision` and `policy.reviewer`;
   - the reviewer modes (`lanes`, and `dedicated` with `agent`, `model`, `fallback: hold|lanes`);
   - that a project with neither profile set behaves as before.

   Use one small JSON example. Take the facts from `src/decision-profile.mjs` and
   `src/reviewer-profile.mjs`; invent no option.

Tests (add to `test/reviewer-profile.test.mjs`; never edit existing assertions):
- an invalid sole `default` reviewer profile → the resolver returns `ok: false` with
  "invalid reviewer profile";
- an invalid profile that is not selected, beside a valid selected one, still resolves the valid one;
- no reviewer profiles at all → implicit lanes (unchanged).

Files:
- src/role-config.mjs
- src/reviewer-profile.mjs
- src/hermes-cli.mjs
- README.md
- test/reviewer-profile.test.mjs

## Context
- Skills to load: none.
- Never use the real `~/.config` in tests.
- Run `npm test` before reporting.

## Classification and review
- Required capabilities: core; Node ≥20. Complexity: low. Impact: moderate (gate configuration).
- Review: an independent reviewer through Hermes.
- Base: main.

## Acceptance criteria
- [ ] The three tests pass. `git diff main -- test/` has no removed lines.
- [ ] `grep -n regate README.md src/hermes-cli.mjs` finds both.
- [ ] `npm test` gives 0 fail.

## How to verify
```bash
node --check src/role-config.mjs && node --check src/reviewer-profile.mjs && node --check src/hermes-cli.mjs
node --test test/reviewer-profile.test.mjs
grep -n regate README.md src/hermes-cli.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
