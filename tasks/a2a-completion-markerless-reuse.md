# Task: R1b — reuse a bridged commit whose `.agent-status` marker was never written

Type: core

## Goal
Both R1-fix reviewers (codebuddy, opencode) accepted, and both probed the same should-fix S1. A crash
between `git commit` (src/artifact-commit.mjs, the `commit` call in `materializeArtifacts`) and the
`.agent-status` write leaves a branch with the commit but no marker. `canReuseCommit` returns false at the
marker check, so every retry fails with `artifact_branch_exists` and the artifacts are stranded. The
legacy blob-proof path in the same function already proves a markerless commit from git alone, but the
marker gate stops the code from reaching it.

Read both reports in full (on their review branches):
- `agent/codebuddy/review-606376eef936375a-codebuddy`: `tasks/reviews/a2a-completion-via-adapter-fix-codebuddy-review-2026-12-03-606376eef936375a.md`
- `agent/opencode/review-606376eef936375a-opencode`: `tasks/reviews/a2a-completion-via-adapter-fix-opencode-review-2026-12-03-606376eef936375a.md`

Files:
- src/artifact-commit.mjs
- src/assessment.mjs
- test/artifact-commit.test.mjs
- test/assessment-runtime-completion.test.mjs

## Classification and review
- Incorrect-result impact: high (completion path; recovery after crash).
- Review depth: high-impact; two independent reviewers.
- Base: main (R1 + R1 fix merged at 07faca6).

## Scope (finding → required change)
- **S1 (both):** in `canReuseCommit`, a missing marker no longer returns false right away. Keep every
  check that does not need the marker: worktree registered and not prunable, worktree HEAD == branch
  commit, exactly one parent, author identity and subject exact. Then prove the commit with the existing
  legacy path (exact path set, blob hashes). A marker that exists but does not match still returns false,
  as now. After a markerless reuse succeeds, `materializeArtifacts` writes the marker (`wx`, with the
  digest) so the worktree reads as done. Return `{ ok:true, commits:1, reused:true }` as for marker reuse.
- **codebuddy N1:** an adapter exception that has no `code` keeps its message. In `src/assessment.mjs`,
  use `error.code || error.cause?.code || error.message || 'adapter_status_error'` (the same 300-char cap).
- **codebuddy N2 (tests):** add (a) the markerless crash in `test/artifact-commit.test.mjs`: materialize,
  delete `.agent-status`, call again with the same input → `reused:true`, marker restored, one commit,
  one worktree; with one artifact text changed → `artifact_branch_exists`; (b) a restart that reloads a
  store holding 3 consecutive status errors, then 2 more errors → exactly one notice and the failure path.
- **Out of scope (note only):** opencode N1 (parent not checked against the current base) and N2 (a
  third marker parser; consolidating it with `parseAgentStatus` in src/runs.mjs). Do not change them.

## Acceptance criteria
- [ ] Markerless retry with identical input reuses the commit and restores the marker (test).
- [ ] Markerless retry with any different artifact text, path set or author → `artifact_branch_exists` (test).
- [ ] An uncoded thrown error's message appears in `statusError` (test).
- [ ] Restart with a partial error count reaches exactly one notice on the fifth error (test).
- [ ] agent-dispatch path unchanged; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/artifact-commit.mjs
node --test test/artifact-commit.test.mjs test/assessment-runtime-completion.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1; prefer the R1 implementer (codex) for context; Hermes picks.

## Constraints
- No new dependencies. No changes outside Files.
