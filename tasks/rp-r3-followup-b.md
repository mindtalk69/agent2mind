# Task: re-land the R3 follow-up onto main (cherry-pick, no new code)

Type: core

## Goal
The R3 follow-up (`tasks/rp-r3-followup.md`) and its one-assertion fix (`tasks/rp-r3-followup-fix.md`)
are done on stacked branches. Bring both onto current main as one reviewable change:

```bash
git cherry-pick 105f0cfd9a328ffcbf43ad99dedffd700bd7dc49 0d010419743d5bec868913cd1a4021c92761604d
```

- Resolve any conflict in `README.md` by keeping both sides. R2's Laya paragraph merged meanwhile.
- Write no other changes.

Files:
- src/role-config.mjs
- src/reviewer-profile.mjs
- src/hermes-cli.mjs
- README.md
- test/reviewer-profile.test.mjs

## Context
- Skills to load: none.
- Base: main.

## Classification and review
- Required capabilities: core. Complexity: low. Impact: moderate.
- The independent review covers the whole diff against main.

## Acceptance criteria
- [ ] `git diff main --stat` lists only the five files.
- [ ] `npm test` gives 0 fail.

## How to verify
```bash
node --test test/reviewer-profile.test.mjs
grep -n regate README.md src/hermes-cli.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
