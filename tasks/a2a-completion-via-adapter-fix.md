# Task: R1 fix — idempotent artifact ingest and visible adapter errors

Type: core

## Goal
codebuddy and opencode both accepted R1 and both independently found the same should-fix. Fix it,
plus the two related notes, before merge. Read both reports in full:
- `tasks/reviews/a2a-completion-via-adapter-codebuddy-review-2026-12-03-79c32b2d4d8b32e8.md`
- `tasks/reviews/a2a-completion-via-adapter-opencode-review-2026-12-03-79c32b2d4d8b32e8.md`

Files:
- src/assessment.mjs
- src/artifact-commit.mjs
- test/artifact-commit.test.mjs
- test/assessment-runtime-completion.test.mjs

## Classification and review
- Incorrect-result impact: high (completion path; recovery after crash).
- Review depth: high-impact, re-review by the same two reviewers.
- Base: agent/codex/a2a-completion-via-adapter (your previous commit).

## Scope (finding → required change)
- S1 (both reviewers): a crash or lease expiry between the artifact commit and the store record makes the
  reclaim call `materializeArtifacts` again, which fails with `artifact_branch_exists` and orphans the
  worktree. Make ingest idempotent: if the branch already exists *and* its worktree `.agent-status` says
  `state=done` with a commit whose tree contains exactly the expected artifact files written by this
  bridge (same author, same paths, same content hashes), return the existing result `{ ok:true, commits:1,
  reused:true }`. Any mismatch → keep `artifact_branch_exists`. Test: simulate the crash (materialize,
  drop the store write, tick again) → job reaches `verifying` once, no second worktree.
- N1 (codebuddy) / N2 (opencode): adapter `status()` errors are swallowed as "not terminal yet" forever.
  Count consecutive status errors per job in `steps.completion.statusErrors`; after 5 consecutive errors
  (reset on any success), send one coordinator notice and move the job to the existing infra-failure path
  (classified `network`), detail = last error code. Also treat adapter states `setup-failed` and `timeout`
  as terminal failures (as agent-dispatch already does).
- opencode N1 (runtime typo only surfaces at dispatch): out of scope — note only.
- opencode N4 (docs): out of scope — the Orchestrator does the docs pass.

## Acceptance criteria
- [ ] Crash-between-commit-and-record test passes; idempotent reuse only for an exact match.
- [ ] 5 consecutive status errors → one notice + failure; a success in between resets the count (tests).
- [ ] setup-failed/timeout from a non-agent-dispatch runtime → failure path (test).
- [ ] agent-dispatch path unchanged; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/artifact-commit.mjs
node --test test/artifact-commit.test.mjs test/assessment-runtime-completion.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1; same worker (codex).

## Constraints
- No new dependencies. No changes outside Files.
