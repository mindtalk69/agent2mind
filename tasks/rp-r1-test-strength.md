# Task: R1 follow-up: make the profile-passing tests prove what they claim (role-profiles R1)

Type: tests

## Goal
R1 is merged (170bde7). Both reviewers accepted it with one note each on
`test/assessment-jev-policy.test.mjs`:
- **pi, S1 (around line 74):** the recovery-path assertions inspect the earlier **assignment** call,
  not the recovery call. Spy on `assessor.deps.jev` (or record each call with its stage) and assert
  on the call the **recovery** check made.
- **opencode, S1 (around line 62):** the explicit-profile tests cannot tell "profile passed" from
  "profile dropped": with fallback disabled and an accepting mock, both paths look identical. Assert
  directly that the recorded `deps.jev` call received the explicit profile object (name and
  provider), and that the implicit case received no second argument.

Prove each strengthened test: temporarily revert the matching one-line source change in
`src/assessment.mjs` (the `decisionProfile.implicit ? undefined : ...` ternary on the assignment or
the recovery path), confirm that the test fails, then restore it. Say in the report that you did
this. **Commit no source change.**

Files:
- test/assessment-jev-policy.test.mjs

## Context
- Skills to load: none.
- Do not remove or weaken existing assertions; add or tighten only.
- Never use the real `~/.config` in tests.

## Classification and review
- Required capabilities: tests; Node ≥20.
- Complexity: low. Impact: moderate (guards a high-impact path).
- Review: an independent reviewer through Hermes.
- Base: main.

## Acceptance criteria
- [ ] The recovery-path test asserts on the recovery call's profile argument.
- [ ] The explicit and implicit tests each fail when their source line is reverted (reported).
- [ ] `git diff main --stat` lists only the test file.
- [ ] `npm test` gives 0 fail. Report the counts.

## How to verify
```bash
node --test test/assessment-jev-policy.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
