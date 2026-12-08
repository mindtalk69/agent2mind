# Task: reviewer profiles per project (role-profiles R3)

Type: core

## Goal
Plan `tasks/role-profiles.plan.md`, task R3. Today a gate review picks reviewers from the project's
review lanes, ordered by the global `reviewer` role (`preferredReviewerLane`,
`src/review-gate.mjs:27`). The operator wants a project to choose either that behaviour or **one
dedicated reviewer** (operator, 2026-12-06).

Copy the decision-profile pattern that R1 merged (`src/decision-profile.mjs`, the
`decisionProfiles` block in `src/role-config.mjs` around line 90, and `resolveDecisionProfile`).

1. **New `src/reviewer-profile.mjs`:**
   - `REVIEWER_MODES = ['lanes', 'dedicated']`.
   - `validateReviewerProfile(name, profile)`: name `^[a-z0-9-]{1,32}$`; `mode` in REVIEWER_MODES;
     for `dedicated`, `agent` (a string, never `hermes` or `jev`) and `model` (a string) are required,
     and `fallback` is `'lanes'` or `'hold'` (default `'hold'`); for `lanes`, no other keys.
   - `resolveReviewerProfile(policy, roles)`: when `roles.reviewerProfiles` is absent or empty,
     `policy.reviewer` is unset and `roles.defaultReviewerProfile` is unset, return
     `{ ok: true, implicit: true, name: 'default', mode: 'lanes' }`. Otherwise resolve
     `policy.reviewer ?? roles.defaultReviewerProfile ?? 'default'`. An unknown name returns
     `{ ok: false, error }`, never a silent fallback.
2. **`src/role-config.mjs`:** normalize `reviewerProfiles` and `defaultReviewerProfile` exactly like
   `decisionProfiles` (an invalid profile is dropped with a warning).
3. **`reviewersFor(job, { lanes, roles, profile })` in `src/review-gate.mjs`:**
   - With no profile, or `mode: 'lanes'`, the result is **identical to today**.
   - With `mode: 'dedicated'`, the first reviewer is the lane in `lanes` with
     `agent === profile.agent && model === profile.model` (the pool is already filtered for
     readiness and review eligibility). If the implementation came from that agent, or no such lane
     is in the pool:
     - with `fallback: 'hold'`, return no reviewers and a reason
       `dedicated reviewer <agent>/<model> unavailable: <why>`, so the gate holds;
     - with `fallback: 'lanes'`, behave as `mode: 'lanes'` and add that reason.
   - When the task needs more than one reviewer (high impact), the dedicated reviewer is first and
     the rest come from `pickReviewers` over the remaining lanes.
   - The selection records `profile: <name>`.
4. **`src/assessment.mjs`:** at both `reviewersFor` calls (around lines 1373 and 2314), resolve the
   profile with `resolveReviewerProfile(fleet.policy, roles)` and pass it **only when it is not
   implicit**. An unknown profile name holds the gate with the resolver's error (an
   `orchestrator-decision` hold, as for other gate configuration errors).

Tests (new files or new cases; never edit existing assertions):
- the implicit profile gives a selection identical to today (deep-equal on the same fixture);
- `mode: 'lanes'` is the same as the implicit profile;
- dedicated: the matching lane is the first reviewer; high impact adds a second from the lanes;
- dedicated, agent absent from the pool: `hold` gives no reviewers and the reason; `lanes` falls back;
- dedicated agent equal to the implementer: treated as unavailable;
- an unknown `policy.reviewer` holds the gate;
- validation refuses `agent: 'hermes'`, a missing model, an unknown mode and a bad name.

Files:
- src/reviewer-profile.mjs
- src/role-config.mjs
- src/review-gate.mjs
- src/assessment.mjs
- test/reviewer-profile.test.mjs
- test/review-gate.test.mjs

## Context
- Skills to load: none.
- Commit after each numbered change.
- Never use the real `~/.config` in tests.
- No dashboard work: R5 (muse) adds the UI later.

## Classification and review
- Required capabilities: core; Node ≥20.
- Complexity: moderate. Impact: high (every gate review).
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] The tests above pass. `git diff main -- test/` shows no removed lines.
- [ ] `npm test` gives 0 fail. Report the counts.
- [ ] With no reviewer profiles configured, gate selection is unchanged (shown by the deep-equal test).

## How to verify
```bash
for f in src/reviewer-profile.mjs src/role-config.mjs src/review-gate.mjs src/assessment.mjs; do node --check $f || exit 1; done
node --test test/reviewer-profile.test.mjs test/review-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
